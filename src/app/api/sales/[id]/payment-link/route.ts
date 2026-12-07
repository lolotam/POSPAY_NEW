import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq, lt, sql } from 'drizzle-orm'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { customers, gatewayTransactions, paymentConnections, sales } from '@/lib/db/schema'
import { compareMoney, parseMoneyInput, toDbAmount, toMinor } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { logActivityTx } from '@/lib/utils/activity-log'
import { isUniqueViolation } from '@/lib/branches/errors'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { createPaymentLinkSchema } from '@/lib/validation/schemas/sales'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { gatewayAppBaseUrl } from '@/lib/payments/gateways/app-url'
import { tenantOrderRef } from '@/lib/payments/gateways/order-ref'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'

/**
 * POST /api/sales/[id]/payment-link - the link the customer pays on.
 *
 * The customer pays on the hosted page of the provider of the company. The
 * company never sees the card of the customer: the money goes from the
 * customer to the account of the provider of the company, and the signed
 * webhook of the provider is what applies the payment to the sale.
 *
 * The money of the link is the money of the sale: the amount is the amount
 * that is still due, or a part of it. One sale has one open link at a time,
 * and the link that is open is handed out again instead of a second checkout
 * being started for the same sale.
 */

/** How long a link stays open. */
const LINK_TTL_HOURS = 24
const LINK_TTL_MS = LINK_TTL_HOURS * 60 * 60 * 1000

/** The index that holds one open link per sale. */
const OPEN_LINK_CONSTRAINT = 'gateway_transactions_open_link_per_sale_key'

/**
 * The handle of the step of the insert of the link.
 *
 * The step runs inside the transaction of the company, so its handle is the
 * handle of a transaction: the type of the handle of a transaction is not
 * named in one place of the product, so it is named here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TenantStep = any

interface LinkResult {
  status: number
  body: Record<string, unknown>
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: saleId } = paramsParsed.data

    const parsed = await validateBody(request, createPaymentLinkSchema)
    if (!parsed.success) return parsed.response
    const { provider, amount: requestedAmount } = parsed.data

    const tenantId = session.user.tenantId
    const userId = await resolveUserIdRequired(session)

    const quotaError = await requireQuota(tenantId, 'essential')
    if (quotaError) return quotaError

    const result = await withTenant(tenantId, async (db) => {
      const currency = await getTenantCurrency(db, tenantId)

      const [sale] = await db
        .select()
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      if (!sale) {
        return { status: 404, body: { error: 'Sale not found' } } satisfies LinkResult
      }

      const allocations = await readSalePaymentAllocations(db, tenantId, saleId, currency)
      const { outstanding } = saleOutstanding(
        moneyText(sale.total, currency),
        allocations,
        currency,
      )

      // A voided sale, a return and a sale that is paid in full take no money.
      if (
        sale.status === 'void' ||
        sale.isReturn ||
        compareMoney(outstanding, '0', currency) <= 0
      ) {
        return {
          status: 400,
          body: {
            error: 'This sale cannot be paid online',
            code: 'SALE_NOT_PAYABLE',
          },
        } satisfies LinkResult
      }

      let amount = outstanding
      if (requestedAmount !== undefined && requestedAmount !== null && requestedAmount !== '') {
        const parsedAmount = parseMoneyInput(toAmountText(requestedAmount), currency)
        if (!parsedAmount.ok) {
          return {
            status: 400,
            body: { error: 'The amount is not a valid amount', code: 'INVALID_AMOUNT' },
          } satisfies LinkResult
        }
        amount = parsedAmount.value
      }

      if (compareMoney(amount, '0', currency) <= 0) {
        return {
          status: 400,
          body: { error: 'The amount has to be more than zero', code: 'INVALID_AMOUNT' },
        } satisfies LinkResult
      }

      if (compareMoney(amount, outstanding, currency) > 0) {
        return {
          status: 400,
          body: {
            error: 'The amount is more than what is still due on this sale',
            code: 'AMOUNT_OVER_OUTSTANDING',
            outstanding,
          },
        } satisfies LinkResult
      }

      const [connectionRow] = await db
        .select()
        .from(paymentConnections)
        .where(
          and(
            eq(paymentConnections.tenantId, tenantId),
            eq(paymentConnections.provider, provider),
          ),
        )
      if (!connectionRow) {
        return {
          status: 409,
          body: {
            error: 'This provider is not connected for this company',
            code: 'CONNECTOR_NOT_READY',
          },
        } satisfies LinkResult
      }

      // The secrets of the connection are read with the privileged client:
      // they are encrypted at rest and never travel through the tenant
      // session. A connection that carries no usable secret is not a
      // connection.
      let connection
      try {
        connection = await loadTenantConnection(connectionRow.id, connectionRow.mode)
      } catch (error) {
        logError('api/sales/[id]/payment-link', error)
        return {
          status: 503,
          body: { error: 'The payment connections cannot be read right now' },
        } satisfies LinkResult
      }

      if (!connection) {
        return {
          status: 409,
          body: {
            error: 'This provider is not connected for this company',
            code: 'CONNECTOR_NOT_READY',
          },
        } satisfies LinkResult
      }

      if (connection.baseCurrency !== currency) {
        return {
          status: 400,
          body: {
            error: 'The currency of the connection is not the currency of the company',
            code: 'CURRENCY_MISMATCH',
          },
        } satisfies LinkResult
      }

      // A link that is older than a day is closed before a new one is made:
      // the customer may still pay it, and that money waits for a person.
      await db
        .update(gatewayTransactions)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(
          and(
            eq(gatewayTransactions.tenantId, tenantId),
            eq(gatewayTransactions.saleId, saleId),
            eq(gatewayTransactions.status, 'pending'),
            lt(
              gatewayTransactions.createdAt,
              sql`now() - (${LINK_TTL_HOURS} * interval '1 hour')`,
            ),
          ),
        )

      const orderRef = tenantOrderRef(tenantId)
      let inserted: { id: string; createdAt: Date } | null = null

      try {
        // The insert is a step of its own: a sale that already has an open
        // link fails the unique index, and the transaction of the step is
        // rolled back to its savepoint so that the link that is open can be
        // read.
        await db.transaction(async (inner: TenantStep) => {
          const rows = await inner
            .insert(gatewayTransactions)
            .values({
              provider,
              ownerScope: 'tenant',
              tenantId,
              connectionId: tenantConnectionId(connectionRow.id, connectionRow.mode),
              accountId: null,
              periodMonths: null,
              saleId,
              createdBy: userId,
              orderRef,
              amount: toDbAmount(amount, currency, { integerDigits: 11 }),
              currency,
              status: 'pending',
            })
            .returning({
              id: gatewayTransactions.id,
              createdAt: gatewayTransactions.createdAt,
            })
          inserted = rows[0]
        })
      } catch (error) {
        if (!isUniqueViolation(error, OPEN_LINK_CONSTRAINT)) throw error

        const [open] = await db
          .select()
          .from(gatewayTransactions)
          .where(
            and(
              eq(gatewayTransactions.tenantId, tenantId),
              eq(gatewayTransactions.saleId, saleId),
              eq(gatewayTransactions.status, 'pending'),
            ),
          )
          .limit(1)

        return {
          status: 409,
          body: {
            error: 'This sale already has an open payment link',
            code: 'PAYMENT_IN_PROGRESS',
            url: open?.paymentUrl ?? null,
            orderRef: open?.orderRef ?? null,
            amount: open?.amount ?? null,
            expiresAt: open?.createdAt
              ? new Date(open.createdAt.getTime() + LINK_TTL_MS).toISOString()
              : null,
          },
        } satisfies LinkResult
      }

      const link = inserted as unknown as { id: string; createdAt: Date }

      const base = gatewayAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL, connection.mode)
      if (base === '') {
        await db
          .update(gatewayTransactions)
          .set({ status: 'failed', updatedAt: new Date() })
          .where(eq(gatewayTransactions.id, link.id))
        return {
          status: 503,
          body: { error: 'The address of the application is not set up' },
        } satisfies LinkResult
      }

      const returnUrl = base + '/pay/' + orderRef

      const customer = sale.customerId
        ? (
            await db
              .select()
              .from(customers)
              .where(
                and(eq(customers.id, sale.customerId), eq(customers.tenantId, tenantId)),
              )
              .limit(1)
          )[0]
        : undefined

      const gateway = createGateway(connection, getGatewayFetchImpl())

      let checkout
      try {
        checkout = await gateway.createCheckout({
          amountMinor: toMinor(amount, currency),
          currency,
          orderRef,
          customer: {
            name: customer?.name ?? 'Customer',
            email: customer?.email ?? '',
            ...(customer?.phone ? { phone: customer.phone } : {}),
          },
          callbackUrl: returnUrl,
          errorUrl: returnUrl,
          webhookUrl: connection.webhookUrl,
          language: 'EN',
        })
      } catch (error) {
        logError('api/sales/[id]/payment-link', error)
        await db
          .update(gatewayTransactions)
          .set({ status: 'failed', updatedAt: new Date() })
          .where(eq(gatewayTransactions.id, link.id))
        return {
          status: 502,
          body: { error: 'The payment provider could not be reached' },
        } satisfies LinkResult
      }

      await db
        .update(gatewayTransactions)
        .set({
          providerRef: checkout.providerRef,
          paymentUrl: checkout.redirectUrl,
          updatedAt: new Date(),
        })
        .where(eq(gatewayTransactions.id, link.id))

      await logActivityTx(db as never, {
        tenantId,
        userId,
        action: 'create',
        entityType: 'sale',
        entityId: saleId,
        entityName: sale.invoiceNo,
        metadata: { provider, orderRef, amount },
      })

      return {
        status: 200,
        body: {
          url: checkout.redirectUrl,
          orderRef,
          amount,
          expiresAt: new Date(link.createdAt.getTime() + LINK_TTL_MS).toISOString(),
        },
      } satisfies LinkResult
    })

    if (result.status === 200) {
      logAndBroadcast(tenantId, 'sale', 'updated', saleId)
    }

    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    logError('api/sales/[id]/payment-link', error)
    return NextResponse.json({ error: 'Failed to create the payment link' }, { status: 500 })
  }
}

/**
 * GET /api/sales/[id]/payment-link - the links of the sale.
 *
 * It answers what the screen of the sale shows: the providers the company may
 * pay with, the link that is open, and the rows of the sale that wait for a
 * person. It never calls the provider and it never writes a row.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: saleId } = paramsParsed.data

    const tenantId = session.user.tenantId

    const view = await withTenant(tenantId, async (db) => {
      const [sale] = await db
        .select({ id: sales.id, total: sales.total })
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      if (!sale) return null

      const connectionRows = await db
        .select()
        .from(paymentConnections)
        .where(eq(paymentConnections.tenantId, tenantId))

      const rows = await db
        .select()
        .from(gatewayTransactions)
        .where(
          and(
            eq(gatewayTransactions.tenantId, tenantId),
            eq(gatewayTransactions.ownerScope, 'tenant'),
            eq(gatewayTransactions.saleId, saleId),
          ),
        )
        .orderBy(desc(gatewayTransactions.createdAt))

      return { sale, connectionRows, rows }
    })

    if (!view) {
      return NextResponse.json({ error: 'Sale not found' }, { status: 404 })
    }

    // A provider is offered when the company has a connection of it that
    // carries a usable secret. A hidden provider is not refused here: the
    // decision of the platform hides a provider from the offering, it never
    // breaks a connection that is already working.
    const providers = []
    for (const connectionRow of view.connectionRows) {
      let configured = false
      try {
        configured = !!(await loadTenantConnection(connectionRow.id, connectionRow.mode))
      } catch (error) {
        logError('api/sales/[id]/payment-link', error)
      }
      providers.push({
        provider: connectionRow.provider,
        label: providerLabel(connectionRow.provider),
        configured,
      })
    }

    const link = view.rows[0]
      ? {
          id: view.rows[0].id,
          provider: view.rows[0].provider,
          orderRef: view.rows[0].orderRef,
          status: view.rows[0].status,
          amount: view.rows[0].amount,
          currency: view.rows[0].currency,
          url: view.rows[0].paymentUrl,
          createdAt: view.rows[0].createdAt,
          expiresAt: new Date(
            view.rows[0].createdAt.getTime() + LINK_TTL_MS,
          ).toISOString(),
        }
      : null

    const review = view.rows
      .filter((row) =>
        ['needs_review', 'duplicate', 'refunded', 'charged_back'].includes(row.status),
      )
      .map((row) => ({
        id: row.id,
        status: row.status,
        reason: row.reviewReason,
        amount: row.amount,
        currency: row.currency,
        createdAt: row.createdAt,
      }))

    return NextResponse.json({ providers, link, review })
  } catch (error) {
    logError('api/sales/[id]/payment-link', error)
    return NextResponse.json({ error: 'Failed to read the payment links' }, { status: 500 })
  }
}

/**
 * The name of a provider, as the screen shows it.
 */
function providerLabel(provider: string): string {
  if (provider === 'myfatoorah') return 'MyFatoorah'
  if (provider === 'tap') return 'Tap'
  if (provider === 'upayments') return 'UPayments'
  return provider
}
