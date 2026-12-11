import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import type { TenantSessionContext } from '@/lib/db/tenant-context'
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
import { linkCheckoutTimeoutSignal } from '@/lib/payments/gateways/checkout-timeout'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { gatewayAppBaseUrl } from '@/lib/payments/gateways/app-url'
import { tenantOrderRef } from '@/lib/payments/gateways/order-ref'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import {
  UNSETTLED_ONLINE_PAYMENT_STATUSES,
} from '@/lib/payments/gateways/tenant-online-payments'
import type { GatewayConnection } from '@/lib/payments/gateways/types'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, scopeOf, visibleRow, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'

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
 *
 * The work is in three steps, and the provider is asked in the middle one,
 * with no transaction of the company open:
 *
 *   1. the sale is read and the row of the link is written, and the
 *      transaction is committed;
 *   2. the provider is asked for a checkout, outside of any transaction, so
 *      a webhook that arrives before the commit finds the row and a failure
 *      of the provider never rolls the row back under a checkout that stays
 *      alive;
 *   3. the address of the customer and the reference of the provider are
 *      written on the row, in a short transaction of its own.
 */

/** How long a link stays open. */
const LINK_TTL_HOURS = 24
const LINK_TTL_MS = LINK_TTL_HOURS * 60 * 60 * 1000

/**
 * How long a link that carries no address of the customer stays open.
 *
 * The address is written right after the provider is asked, so a link
 * without one is a creation that was cut in the middle: the customer never
 * got it, and it holds the sale hostage for nothing. The grace is longer
 * than the answer of the provider takes, so a link that is being created is
 * never closed under the feet of the member of the company.
 */
const LINK_CREATION_GRACE_MINUTES = 2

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

/** What the first step of the link decided. */
type LinkPreparation =
  | { kind: 'error'; status: number; body: Record<string, unknown> }
  | {
      kind: 'ready'
      linkId: string
      orderRef: string
      amount: string
      currency: string
      expiresAt: string
      connection: GatewayConnection
      invoiceNo: string
      branchId: string
      customer: { name?: string; email?: string; phone?: string } | null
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

    // Step 1: the sale is read and the row of the link is written. The
    // transaction is committed before the provider is asked.
    const prepared = await withTenant(session, async (db): Promise<LinkPreparation> => {
      const currency = await getTenantCurrency(db, tenantId)

      const [sale] = await db
        .select()
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      // Station 1.9b, disposition P: the link is a child of the sale, so the
      // parent is checked first and a hidden parent answers like a missing one.
      if (!visibleRow(scopeOf(session), sale)) {
        return { kind: 'error', status: 404, body: { error: 'Sale not found' } }
      }

      // Station 1.9c.ii (R-B5): the link is created for the money that is
      // really still due on the sale, so the read runs with the branch scope
      // of the transaction lifted and names the elevated mode. A link that
      // carried the narrowed amount could ask the customer for money that
      // another branch already collected.
      //
      // Stage 3 critique, item 2: the invoice is authorised above, so the money
      // of the invoice is read at COMPANY scope, the way the screen of the
      // invoice and the settlement of the provider read it. A collection that
      // was taken in another branch counts here too, so the maximum of the
      // link can never be higher than what the customer still owes.
      const allocations = await withScopeElevated(
        db as unknown as ScopeElevationClient,
        async () =>
          readSalePaymentAllocations(
            { elevated: true },
            COMPANY_SCOPE,
            db,
            tenantId,
            saleId,
            currency,
          ),
      )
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
          kind: 'error',
          status: 400,
          body: {
            error: 'This sale cannot be paid online',
            code: 'SALE_NOT_PAYABLE',
          },
        }
      }

      let amount = outstanding
      if (requestedAmount !== undefined && requestedAmount !== null && requestedAmount !== '') {
        const parsedAmount = parseMoneyInput(toAmountText(requestedAmount), currency)
        if (!parsedAmount.ok) {
          return {
            kind: 'error',
            status: 400,
            body: { error: 'The amount is not a valid amount', code: 'INVALID_AMOUNT' },
          }
        }
        amount = parsedAmount.value
      }

      if (compareMoney(amount, '0', currency) <= 0) {
        return {
          kind: 'error',
          status: 400,
          body: { error: 'The amount has to be more than zero', code: 'INVALID_AMOUNT' },
        }
      }

      if (compareMoney(amount, outstanding, currency) > 0) {
        return {
          kind: 'error',
          status: 400,
          body: {
            error: 'The amount is more than what is still due on this sale',
            code: 'AMOUNT_OVER_OUTSTANDING',
            outstanding,
          },
        }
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
          kind: 'error',
          status: 409,
          body: {
            error: 'This provider is not connected for this company',
            code: 'CONNECTOR_NOT_READY',
          },
        }
      }

      // The secrets of the connection are read with the privileged client:
      // they are encrypted at rest and never travel through the tenant
      // session. A connection that carries no usable secret is not a
      // connection.
      let connection: GatewayConnection | null
      try {
        connection = await loadTenantConnection(connectionRow.id, connectionRow.mode)
      } catch (error) {
        logError('api/sales/[id]/payment-link', error)
        return {
          kind: 'error',
          status: 503,
          body: { error: 'The payment connections cannot be read right now' },
        }
      }

      if (!connection) {
        return {
          kind: 'error',
          status: 409,
          body: {
            error: 'This provider is not connected for this company',
            code: 'CONNECTOR_NOT_READY',
          },
        }
      }

      if (connection.baseCurrency !== currency) {
        return {
          kind: 'error',
          status: 400,
          body: {
            error: 'The currency of the connection is not the currency of the company',
            code: 'CURRENCY_MISMATCH',
          },
        }
      }

      // A link that is older than a day is closed before a new one is made:
      // the customer may still pay it, and that money waits for a person.
      //
      // A link that carries no address of the customer is closed much
      // sooner: it is a creation that was cut in the middle, and it would
      // hold the sale hostage for a whole day for nothing.
      await db
        .update(gatewayTransactions)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(
          and(
            eq(gatewayTransactions.tenantId, tenantId),
            eq(gatewayTransactions.saleId, saleId),
            eq(gatewayTransactions.status, 'pending'),
            or(
              lt(
                gatewayTransactions.createdAt,
                sql`now() - (${LINK_TTL_HOURS} * interval '1 hour')`,
              ),
              and(
                isNull(gatewayTransactions.paymentUrl),
                lt(
                  gatewayTransactions.createdAt,
                  sql`now() - (${LINK_CREATION_GRACE_MINUTES} * interval '1 minute')`,
                ),
              ),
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

        // A link that is being created carries no address yet: the answer is
        // that the creation is in progress, and not a link that cannot be
        // used.
        const openUrl = open?.paymentUrl ?? null

        return {
          kind: 'error',
          status: 409,
          body: {
            error: 'This sale already has an open payment link',
            code: 'PAYMENT_IN_PROGRESS',
            url: openUrl,
            pending: openUrl === null,
            orderRef: open?.orderRef ?? null,
            amount: open?.amount ?? null,
            expiresAt: open?.createdAt
              ? new Date(open.createdAt.getTime() + LINK_TTL_MS).toISOString()
              : null,
          },
        }
      }

      const link = inserted as unknown as { id: string; createdAt: Date }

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

      return {
        kind: 'ready',
        linkId: link.id,
        orderRef,
        amount,
        currency,
        expiresAt: new Date(link.createdAt.getTime() + LINK_TTL_MS).toISOString(),
        connection,
        invoiceNo: sale.invoiceNo,
        branchId: sale.branchId,
        customer: customer
          ? {
              name: customer.name ?? 'Customer',
              email: customer.email ?? '',
              ...(customer.phone ? { phone: customer.phone } : {}),
            }
          : null,
      }
    })

    if (prepared.kind === 'error') {
      return NextResponse.json(prepared.body, { status: prepared.status })
    }

    // Step 2: the provider is asked, with no transaction of the company
    // open. A webhook that arrives right now finds the row of the link.
    const base = gatewayAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL, prepared.connection.mode)
    if (base === '') {
      await markLinkFailed(session, prepared.linkId)
      return NextResponse.json(
        { error: 'The address of the application is not set up' },
        { status: 503 },
      )
    }

    const returnUrl = base + '/pay/' + prepared.orderRef

    // The provider is given a deadline: a provider that hangs must not hold
    // the request of a member of the company for ever. The deadline is well
    // inside the grace of a link that carries no address of the customer, so
    // a link that is being created is never closed under the feet of the
    // member of the company.
    //
    // Only this route asks a provider to start a payment, so only this
    // route gives its call a deadline: the other callers of the same
    // connector keep their own behaviour.
    const fetchImpl = getGatewayFetchImpl()
    const gateway = createGateway(prepared.connection, (url, init) =>
      fetchImpl(url, { ...init, signal: linkCheckoutTimeoutSignal() }),
    )

    let checkout
    try {
      checkout = await gateway.createCheckout({
        amountMinor: toMinor(prepared.amount, prepared.currency),
        currency: prepared.currency,
        orderRef: prepared.orderRef,
        customer: {
          name: prepared.customer?.name ?? 'Customer',
          email: prepared.customer?.email ?? '',
          ...(prepared.customer?.phone ? { phone: prepared.customer.phone } : {}),
        },
        callbackUrl: returnUrl,
        errorUrl: returnUrl,
        webhookUrl: prepared.connection.webhookUrl,
        language: 'EN',
      })
    } catch (error) {
      logError('api/sales/[id]/payment-link', error)
      await markLinkFailed(session, prepared.linkId)
      return NextResponse.json(
        { error: 'The payment provider could not be reached' },
        { status: 502 },
      )
    }

    // The provider names the currency of the invoice when it names one: a
    // checkout in another currency is not the payment of this sale, and the
    // row is closed instead of being applied.
    if (checkout.currency && checkout.currency !== prepared.currency) {
      // The reference of the provider is kept: the invoice of the provider
      // exists, and the money of the customer may arrive under it.
      await markLinkFailed(session, prepared.linkId, checkout.providerRef)
      return NextResponse.json(
        {
          error: 'The provider answered in another currency than the one of the company',
          code: 'CURRENCY_MISMATCH',
        },
        { status: 502 },
      )
    }

    // Step 3: the address of the customer and the reference of the provider
    // are written on the row, in a short transaction of their own.
    //
    // A failure of this step is a failure of the link: the customer has no
    // address to pay, so the row is closed instead of waiting for a day
    // with nothing in it. The reference of the provider is kept, because the
    // money of the customer may arrive under it.
    let written = false
    try {
      written = await withTenant(session, async (db) => {
        // The row is written only while it is open: a link that was closed
        // in the meantime (a retry closed it) never gets an address of the
        // customer, because the customer is already waiting for another one.
        const updated = await db
          .update(gatewayTransactions)
          .set({
            providerRef: checkout.providerRef,
            paymentUrl: checkout.redirectUrl,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(gatewayTransactions.id, prepared.linkId),
              eq(gatewayTransactions.status, 'pending'),
            ),
          )
          .returning({ id: gatewayTransactions.id })

        if (updated.length === 0) {
          // The link was closed while the provider was answering. The
          // reference of the provider is still kept on the row: the money of
          // the customer may arrive under it, and a person has to see it.
          if (checkout.providerRef) {
            await db
              .update(gatewayTransactions)
              .set({
                providerRef: sql`coalesce(${gatewayTransactions.providerRef}, ${checkout.providerRef})`,
                updatedAt: new Date(),
              })
              .where(eq(gatewayTransactions.id, prepared.linkId))
          }
          return false
        }

        await logActivityTx(db as never, {
          tenantId,
          userId,
          action: 'create',
          entityType: 'sale',
          entityId: saleId,
          entityName: prepared.invoiceNo,
          metadata: { provider, orderRef: prepared.orderRef, amount: prepared.amount },
        })

        return true
      })
    } catch (error) {
      logError('api/sales/[id]/payment-link', error)
      // The link is closed even when the closing itself fails: the route
      // answers 502 either way, and the reference of the provider is kept
      // when the row can still be written.
      try {
        await markLinkFailed(session, prepared.linkId, checkout.providerRef)
      } catch (markError) {
        logError('api/sales/[id]/payment-link', markError)
      }
      return NextResponse.json(
        { error: 'The payment link could not be saved' },
        { status: 502 },
      )
    }

    if (!written) {
      return NextResponse.json(
        {
          error: 'This payment link was closed while it was being created',
          code: 'PAYMENT_LINK_CLOSED',
        },
        { status: 409 },
      )
    }

    logAndBroadcast(tenantId, 'sale', 'updated', saleId, { branchIds: [prepared.branchId] })

    return NextResponse.json({
      url: checkout.redirectUrl,
      orderRef: prepared.orderRef,
      amount: prepared.amount,
      expiresAt: prepared.expiresAt,
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales/[id]/payment-link', error)
    return NextResponse.json({ error: 'Failed to create the payment link' }, { status: 500 })
  }
}

/**
 * Closes a link whose checkout never came.
 *
 * The row stays in the file of the sale: the customer may still pay it, and
 * that money waits for a person. A closed link is closed like every other
 * closed link, so a late payment of the customer on it waits for a person
 * instead of being applied to the sale.
 *
 * Only a row that is still open is closed, so a row that somebody else
 * settled in the meantime is never touched.
 *
 * The reference of the provider is kept by id, even when the row is not open
 * any more: the money of the customer may arrive under it, and a person has
 * to see it.
 */
async function markLinkFailed(
  session: TenantSessionContext,
  linkId: string,
  providerRef?: string | null,
): Promise<void> {
  await withTenant(session, async (db) => {
    if (providerRef) {
      await db
        .update(gatewayTransactions)
        .set({
          providerRef: sql`coalesce(${gatewayTransactions.providerRef}, ${providerRef})`,
          updatedAt: new Date(),
        })
        .where(eq(gatewayTransactions.id, linkId))
    }

    await db
      .update(gatewayTransactions)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(
        and(
          eq(gatewayTransactions.id, linkId),
          eq(gatewayTransactions.status, 'pending'),
        ),
      )
  })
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

    // The link of a sale is the money of the sale: the member of the
    // company has to be allowed to record a payment of the sale to see it.
    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: saleId } = paramsParsed.data

    const tenantId = session.user.tenantId

    const view = await withTenant(session, async (db) => {
      const [sale] = await db
        .select({ id: sales.id, total: sales.total, branchId: sales.branchId })
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      // Station 1.9b, disposition P: a sale outside the scope answers like a
      // sale that does not exist.
      if (!visibleRow(scopeOf(session), sale)) return null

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
    //
    // A connection that cannot be read is not a connection that is not
    // configured: the answer is that the screen cannot be built right now.
    const providers = []
    for (const connectionRow of view.connectionRows) {
      let configured = false
      try {
        configured = !!(await loadTenantConnection(connectionRow.id, connectionRow.mode))
      } catch (error) {
        logError('api/sales/[id]/payment-link', error)
        return NextResponse.json(
          { error: 'The payment connections cannot be read right now' },
          { status: 503 },
        )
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

    // The rows that wait for a person are the rows that carry the flag of
    // the review: a payment that was taken and was not applied, a second
    // payment of a sale that was paid in full, and a payment that came back
    // or was taken back, whatever the status of the row is.
    const review = view.rows
      .filter(
        (row) =>
          row.reviewRequired ||
          (UNSETTLED_ONLINE_PAYMENT_STATUSES as readonly string[]).includes(row.status),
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
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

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
