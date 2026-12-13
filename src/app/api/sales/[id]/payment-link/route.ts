import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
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
import { emailSchema, idParamSchema } from '@/lib/validation/schemas/common'
import { createPaymentLinkSchema } from '@/lib/validation/schemas/sales'
import { createGateway } from '@/lib/payments/gateways/index'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { linkCheckoutTimeoutSignal } from '@/lib/payments/gateways/checkout-timeout'
import { loadTenantConnection } from '@/lib/payments/gateways/db-connection-source'
import {
  parseTenantConnectionId,
  tenantConnectionId,
} from '@/lib/payments/gateways/tenant-connections'
import { gatewayAppBaseUrl } from '@/lib/payments/gateways/app-url'
import { tenantOrderRef } from '@/lib/payments/gateways/order-ref'
import { lockSaleForPayment } from '@/lib/payments/gateways/sale-lock'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import {
  UNSETTLED_ONLINE_PAYMENT_STATUSES,
} from '@/lib/payments/gateways/tenant-online-payments'
import {
  isProviderReferenceNotFound,
  type GatewayConnection,
  type GatewayStatusResult,
} from '@/lib/payments/gateways/types'
import {
  applyGatewayStatus,
  type GatewayTransactionRow,
} from '@/lib/payments/gateways/webhook'
import { providerFailureAnswer } from '@/lib/payments/gateways/provider-failure'
import {
  customerFieldRequiredMessage,
  isCustomerEmail,
  missingCustomerFields,
  requiredCustomerFields,
} from '@/lib/payments/gateways/customer-requirements'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  COMPANY_SCOPE,
  requireCompanyScreen,
  scopeOf,
  visibleRow,
  withScopeElevated,
  type ScopeElevationClient,
} from '@/lib/branches/scope'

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
 * The index that holds one email per customer of a company.
 *
 * The address a member of the company typed may already belong to another
 * customer of the company: the write is refused then, and the refusal has a
 * code of its own.
 */
const CUSTOMER_EMAIL_CONSTRAINT = 'customers_tenant_email_unique'

/**
 * The evidence that the money of a link of a sale was taken and is not settled
 * on the sale yet.
 *
 * The customer paid with a card and the money is waiting for a person, so the
 * sale must not be charged again until a person settles it. The flag of the
 * review is the authority, and it is set on every row whose money was taken
 * and could not be applied to the sale: a row that waits for a person, a
 * second payment of a sale that was paid in full, a payment that came back or
 * was taken back, and a payment the provider confirmed with another amount or
 * another currency than the one of the row (that row is a failure that carries
 * the flag, so the status alone would never name it). The statuses are the
 * second way of naming the same rows, for the rows that were parked before the
 * flag existed.
 *
 * It is the same definition the rest of the product reads
 * (`unsettledOnlinePaymentCondition`), so a row that keeps a company from
 * being deleted is a row that keeps a sale from being charged again.
 */
function moneyTakenCondition(tenantId: string, saleId: string) {
  return and(
    eq(gatewayTransactions.tenantId, tenantId),
    eq(gatewayTransactions.ownerScope, 'tenant'),
    eq(gatewayTransactions.saleId, saleId),
    or(
      eq(gatewayTransactions.reviewRequired, true),
      inArray(gatewayTransactions.status, [...UNSETTLED_ONLINE_PAYMENT_STATUSES]),
    ),
  )
}

/** Whether a row of a link carries the evidence that its money was taken and is not settled. */
function moneyWasTaken(row: { reviewRequired: boolean; status: string }): boolean {
  return (
    row.reviewRequired ||
    (UNSETTLED_ONLINE_PAYMENT_STATUSES as readonly string[]).includes(row.status)
  )
}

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
      /** The customer of the sale, or null when the sale carries none. */
      customerId: string | null
      /** The customer that will be sent to the provider. */
      customer: { name: string; email: string; phone?: string }
    }

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  /** The company of the request, so an error is logged under its tenant and not as a system error. */
  let logTenantId: string | undefined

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
    const {
      provider,
      amount: requestedAmount,
      customerEmail: typedEmail,
      saveCustomerEmail,
    } = parsed.data

    // The email the member of the company typed for this link. It is checked
    // before anything is read or written: a text that is not an address is
    // refused with a stable code the screen has words for.
    const linkEmail = (typedEmail ?? '').trim()
    if (linkEmail !== '' && !isCustomerEmail(linkEmail)) {
      return NextResponse.json(
        {
          error: 'The email of the customer is not a valid email',
          code: 'INVALID_CUSTOMER_EMAIL',
          message: {
            en: 'Enter a valid email address for the customer',
            ar: 'أدخل بريدًا إلكترونيًا صحيحًا للعميل',
          },
        },
        { status: 400 },
      )
    }

    // Writing the email the member of the company typed on the customer is a
    // change of the customer: it needs the permission of the screen of the
    // customer, and it is validated and normalised with the very schema that
    // screen uses, so the address is stored the same way wherever it comes
    // from. The refusal comes before anything is read or written: a link the
    // customer can pay is never created by a request that was refused.
    const wantsEmailSave = saveCustomerEmail === true && linkEmail !== ''
    let emailToSave: string | null = null
    if (wantsEmailSave) {
      const customerPermError = requirePermission(session, 'manageCustomers')
      if (customerPermError) return customerPermError

      const emailParsed = emailSchema.safeParse(linkEmail)
      if (!emailParsed.success) {
        return NextResponse.json(
          {
            error: 'The email of the customer is not a valid email',
            code: 'INVALID_CUSTOMER_EMAIL',
            message: {
              en: 'Enter a valid email address for the customer',
              ar: 'أدخل بريدًا إلكترونيًا صحيحًا للعميل',
            },
          },
          { status: 400 },
        )
      }
      emailToSave = emailParsed.data
    }

    const tenantId = session.user.tenantId
    logTenantId = tenantId
    const userId = await resolveUserIdRequired(session)

    const quotaError = await requireQuota(tenantId, 'essential')
    if (quotaError) return quotaError

    // Step 0: the links of this sale that are older than a day are asked
    // about at the provider, so a replacement is only issued when the
    // provider confirms that the session of the payment is over. The provider
    // is asked outside of any transaction of the company, exactly like the
    // checkout itself.
    const expiry = await readExpiryOfTheSale(session, tenantId, saleId)
    if (expiry.kind === 'error') {
      return NextResponse.json(expiry.body, { status: expiry.status })
    }
    const expiredIds = expiry.expiredIds

    // Step 1: the sale is read and the row of the link is written. The
    // transaction is committed before the provider is asked.
    const prepared = await withTenant(session, async (db): Promise<LinkPreparation> => {
      // The lock of the money of the sale comes before every read and every
      // write of this transaction, and it is the lock the settlement of a
      // payment of this sale takes as well: what is still due is read under
      // the lock, and the row of the link is written under it, so a payment
      // that is applied to an older link of the sale can never land between
      // the read and the insert and leave the new link asking the customer
      // for money that was already taken.
      //
      // A customer is a company-wide record, so a person of one branch does
      // not change the email of a customer the whole company shares: the
      // refusal comes before anything is written.
      await lockSaleForPayment(db, tenantId, saleId)
      if (wantsEmailSave) {
        requireCompanyScreen(scopeOf(session))
      }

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

      // A link of this sale whose money was taken and that is not settled on
      // the sale yet: the customer already paid this sale with a card, and the
      // money is waiting for a person. Starting another checkout would ask
      // the customer for the same money a second time, so the link is refused
      // here, before anything is written and before the provider is asked.
      //
      // The evidence is read under the lock of the sale, so a payment that is
      // being applied to a link of this sale right now is either already
      // settled (and what is still due is read lower with it) or not yet
      // taken: there is no answer in between.
      const [taken] = await db
        .select({ id: gatewayTransactions.id, status: gatewayTransactions.status })
        .from(gatewayTransactions)
        .where(moneyTakenCondition(tenantId, saleId))
        .limit(1)

      if (taken) {
        return {
          kind: 'error',
          status: 409,
          body: {
            error: 'This sale has a payment that was taken and is not settled yet',
            code: 'PAYMENT_ALREADY_TAKEN',
            linkId: taken.id,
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
        logError('api/sales/[id]/payment-link', error, { tenantId })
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

      // The customer of the sale is read before anything is written, and the
      // customer that will be sent to the provider is the one that is checked:
      // the email typed for this link when there is one, and the email of the
      // customer otherwise.
      const customerRow = sale.customerId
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

      const customer = {
        name: customerRow?.name ?? 'Customer',
        email: linkEmail !== '' ? linkEmail : (customerRow?.email ?? ''),
        ...(customerRow?.phone ? { phone: customerRow.phone } : {}),
      }

      // A provider that requires a field of the customer refuses a checkout
      // without it, and its refusal says nothing a member of the company can
      // act on. The server checks the fields of the provider first: the answer
      // says what to add, and the provider is never asked for a checkout it
      // would refuse.
      const missing = missingCustomerFields(provider, customer)
      if (missing.length > 0) {
        return {
          kind: 'error',
          status: 422,
          body: {
            error: 'The customer is missing a field the provider requires',
            code: 'CUSTOMER_FIELD_REQUIRED',
            field: missing[0],
            provider,
            message: customerFieldRequiredMessage(provider, missing[0]),
          },
        }
      }

      // The links of this sale that may not be paid any more are closed
      // before a new one is made: the customer may still pay one of them, and
      // that money waits for a person.
      //
      // A link that carries no address of the customer is closed much
      // sooner: it is a creation that was cut in the middle, and it would
      // hold the sale hostage for a whole day for nothing.
      //
      // A link that is older than a day is closed by the rule of the day when
      // it carries no session: it was never confirmed by the provider, and
      // nothing was ever taken on it.
      //
      // A link that carries a session is closed only when the provider
      // confirmed that the session is over: the confirmation was asked for
      // before this transaction, with the provider outside of it.
      const closedByRule = [
        and(
          isNull(gatewayTransactions.paymentUrl),
          lt(
            gatewayTransactions.createdAt,
            sql`now() - (${LINK_CREATION_GRACE_MINUTES} * interval '1 minute')`,
          ),
        ),
        and(
          isNull(gatewayTransactions.providerSessionId),
          lt(
            gatewayTransactions.createdAt,
            sql`now() - (${LINK_TTL_HOURS} * interval '1 hour')`,
          ),
        ),
      ]
      if (expiredIds.length > 0) {
        closedByRule.push(inArray(gatewayTransactions.id, expiredIds))
      }

      await db
        .update(gatewayTransactions)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(
          and(
            eq(gatewayTransactions.tenantId, tenantId),
            eq(gatewayTransactions.saleId, saleId),
            eq(gatewayTransactions.status, 'pending'),
            or(...closedByRule),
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
        customerId: sale.customerId ?? null,
        customer,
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
        customer: prepared.customer,
        callbackUrl: returnUrl,
        errorUrl: returnUrl,
        webhookUrl: prepared.connection.webhookUrl,
        language: 'EN',
      })
    } catch (error) {
      // The failure of the provider stays in the log, under the tenant of
      // the company: the log names the status of the answer and the code of
      // the provider, and it never travels to the screen.
      logError('api/sales/[id]/payment-link', error, { tenantId })
      await markLinkFailed(session, prepared.linkId)

      // The kind of the failure is decided by the connector, with the
      // provider, the operation and the code of the answer: a provider that
      // read the request and refused it is a 422 (the member of the company
      // has something to correct), and a fault of the provider is a 502.
      const answer = providerFailureAnswer(error)
      return NextResponse.json(answer.body, { status: answer.status })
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
            // The session of the payment is the reference the provider can be
            // asked about before any attempt exists, and it survives an
            // attempt that failed. It is never replaced.
            providerSessionId: sql`coalesce(${gatewayTransactions.providerSessionId}, ${checkout.providerSessionId ?? null})`,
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
          if (checkout.providerRef || checkout.providerSessionId) {
            await db
              .update(gatewayTransactions)
              .set({
                providerRef: sql`coalesce(${gatewayTransactions.providerRef}, ${checkout.providerRef ?? null})`,
                providerSessionId: sql`coalesce(${gatewayTransactions.providerSessionId}, ${checkout.providerSessionId ?? null})`,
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
      logError('api/sales/[id]/payment-link', error, { tenantId })
      // The link is closed even when the closing itself fails: the route
      // answers 502 either way, and the reference of the provider is kept
      // when the row can still be written.
      try {
        await markLinkFailed(session, prepared.linkId, checkout.providerRef)
      } catch (markError) {
        logError('api/sales/[id]/payment-link', markError, { tenantId })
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

    // The email the member of the company typed for this link is written on
    // the customer only when the request asked for it, the member of the
    // company is allowed to change a customer, and only once the link exists.
    // The address written is the one `emailSchema` normalised.
    //
    // The write is a step of its own: the address may already belong to
    // another customer of the company, and a link the customer can pay must
    // not be lost because of a write the member of the company asked for on
    // the side.
    const customerId = prepared.customerId
    const email = emailToSave
    let emailSaved = false
    let emailSaveCode: string | null = null
    if (email !== null && customerId) {
      try {
        const outcome = await withTenant(session, async (db) => {
          // The address of a customer is written only when the customer has
          // none: a member of the company never replaces the address of a
          // customer that the whole company shares.
          const [current] = await db
            .select({ id: customers.id, name: customers.name, email: customers.email })
            .from(customers)
            .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)))
            .limit(1)

          if (!current) return { kind: 'missing' as const }
          if (!isBlankEmail(current.email)) return { kind: 'already' as const }

          const updated = await db
            .update(customers)
            .set({ email, updatedAt: new Date() })
            .where(
              and(
                eq(customers.id, customerId),
                eq(customers.tenantId, tenantId),
                // The address of the customer is still the one it had, or it
                // is still empty: nobody else wrote an address in between.
                or(isNull(customers.email), sql`btrim(${customers.email}) = ''`),
              ),
            )
            .returning({ id: customers.id })

          // Somebody else wrote an address while this write was prepared: the
          // address of the customer is not replaced.
          if (updated.length === 0) return { kind: 'already' as const }

          await logActivityTx(db as never, {
            tenantId,
            userId,
            action: 'update',
            entityType: 'customer',
            entityId: customerId,
            entityName: current.name ?? undefined,
          })

          return { kind: 'saved' as const }
        })

        if (outcome.kind === 'saved') {
          emailSaved = true
          // The screens of the company show the address of the customer.
          logAndBroadcast(tenantId, 'customer', 'updated', customerId)
        } else if (outcome.kind === 'already') {
          emailSaveCode = 'EMAIL_ALREADY_SET'
        } else {
          emailSaveCode = 'EMAIL_NOT_SAVED'
        }
      } catch (error) {
        // The address the member of the company typed may belong to another
        // customer of the company: the unique index of the company refuses
        // the write then.
        //
        // The error of the database carries the address in its message and in
        // its stack, and the log of an error may be read by the analysis of
        // the product: only a fixed message is written down here, and the
        // address never travels to the log.
        emailSaveCode = isUniqueViolation(error, CUSTOMER_EMAIL_CONSTRAINT)
          ? 'EMAIL_ALREADY_IN_USE'
          : 'EMAIL_NOT_SAVED'
        logError(
          'api/sales/[id]/payment-link',
          new Error('The email of the customer could not be saved'),
          { tenantId },
        )
      }
    }

    logAndBroadcast(tenantId, 'sale', 'updated', saleId, { branchIds: [prepared.branchId] })

    return NextResponse.json({
      url: checkout.redirectUrl,
      orderRef: prepared.orderRef,
      amount: prepared.amount,
      expiresAt: prepared.expiresAt,
      emailSaved,
      ...(emailSaveCode ? { emailSaveCode } : {}),
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales/[id]/payment-link', error, { tenantId: logTenantId })
    return NextResponse.json({ error: 'Failed to create the payment link' }, { status: 500 })
  }
}

/**
 * What the sale says about the links that are older than a day.
 */
type ExpiryOfTheSale =
  | { kind: 'ok'; expiredIds: string[] }
  | { kind: 'error'; status: number; body: Record<string, unknown> }

/**
 * The links of a sale that are older than a day, and what the provider says
 * about them.
 *
 * A link that is older than a day is closed so a new one may be issued, but
 * only when the provider confirms that the session of the payment is over:
 * the customer may still pay an old link, and the money of such a payment
 * waits for a person.
 *
 * A link the provider cannot be asked about (it carries no session) is closed
 * by the rule of the day: nothing was ever taken on it.
 *
 * The sale is read first: a sale outside the scope of the person is a sale
 * that does not exist, and nothing about it is told to the screen.
 */
async function readExpiryOfTheSale(
  session: TenantSessionContext,
  tenantId: string,
  saleId: string,
): Promise<ExpiryOfTheSale> {
  const view = await withTenant(session, async (db) => {
    const [sale] = await db
      .select({ id: sales.id, branchId: sales.branchId })
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
    if (!visibleRow(scopeOf(session), sale)) return { kind: 'hidden' as const }

    // The money of a link of this sale was taken and is not settled: the
    // sale may not be charged again, and the provider is never asked.
    const [taken] = await db
      .select({ id: gatewayTransactions.id })
      .from(gatewayTransactions)
      .where(moneyTakenCondition(tenantId, saleId))
      .limit(1)
    if (taken) return { kind: 'taken' as const, id: taken.id }

    // The whole row is read: a session that carries money is settled
    // through the normal path of a payment, and that path needs the row.
    const expired = await db
      .select()
      .from(gatewayTransactions)
      .where(
        and(
          eq(gatewayTransactions.tenantId, tenantId),
          eq(gatewayTransactions.ownerScope, 'tenant'),
          eq(gatewayTransactions.saleId, saleId),
          eq(gatewayTransactions.status, 'pending'),
          lt(
            gatewayTransactions.createdAt,
            sql`now() - (${LINK_TTL_HOURS} * interval '1 hour')`,
          ),
        ),
      )

    return { kind: 'known' as const, expired }
  })

  if (view.kind === 'hidden') return { kind: 'ok', expiredIds: [] }

  if (view.kind === 'taken') {
    return {
      kind: 'error',
      status: 409,
      body: {
        error: 'This sale has a payment that was taken and is not settled yet',
        code: 'PAYMENT_ALREADY_TAKEN',
        linkId: view.id,
      },
    }
  }

  const expiredIds: string[] = []
  for (const link of view.expired) {
    if (!link.providerSessionId) continue

    const confirmation = await confirmSessionIsOver(link, tenantId)
    if (confirmation.kind === 'error') {
      return { kind: 'error', status: confirmation.status, body: confirmation.body }
    }

    if (confirmation.kind === 'settle' || confirmation.kind === 'review') {
      // The money of the customer was taken, or it came back: the row is
      // settled, or it is flagged for a person, through the normal path of a
      // payment. Such a link is never closed as a link that nobody paid, and
      // the sale is not charged again: the guards of the sale decide the
      // answer of the request below.
      await settleSessionOfTheLink(link, tenantId, confirmation.status)
      continue
    }

    if (confirmation.kind !== 'over') {
      // The session of the payment may still be paid: the sale is not
      // charged again, and the old link stays the one open link of the sale.
      return {
        kind: 'error',
        status: 409,
        body: {
          error: 'The payment link of this sale is still open at the provider',
          code: 'PAYMENT_LINK_STILL_OPEN',
          linkId: link.id,
        },
      }
    }
    expiredIds.push(link.id)
  }

  return { kind: 'ok', expiredIds }
}

/**
 * Settles the money of a session of a link.
 *
 * The money of the customer is settled the way every payment is settled: the
 * row of the link is applied to its sale, or it waits for a person. The link
 * itself is never closed here: a link that carries money is not a link that
 * nobody paid.
 */
async function settleSessionOfTheLink(
  link: GatewayTransactionRow,
  tenantId: string,
  status: GatewayStatusResult,
): Promise<void> {
  try {
    await applyGatewayStatus(link, status, null)
  } catch (error) {
    logError('api/sales/[id]/payment-link', error, { tenantId })
  }
}

/**
 * Whether a customer carries no address at all.
 *
 * An address that is only spaces is no address: the write of an address may
 * go ahead, and the address that is written replaces nothing.
 */
function isBlankEmail(email: string | null): boolean {
  return email === null || email.trim() === ''
}

/**
 * What the provider says about the session of a payment.
 *
 * - `over`: the session is over and the money of the customer was never
 *   taken, so the link may be closed and replaced.
 * - `open`: the session may still be paid, so the link stays the open link
 *   of its sale.
 * - `settle`: the money of the customer was taken, so the payment is settled
 *   through the normal path of a payment.
 * - `review`: the money of the customer came back or was taken back, so the
 *   row waits for a person.
 * - `error`: the provider could not be asked.
 */
type SessionConfirmation =
  | { kind: 'over' }
  | { kind: 'open' }
  | { kind: 'settle'; status: GatewayStatusResult }
  | { kind: 'review'; status: GatewayStatusResult }
  | { kind: 'error'; status: number; body: Record<string, unknown> }

/**
 * Whether the provider confirms that the session of a payment is over.
 *
 * The session is over when the provider says that nothing will change any
 * more (the payment link expired and no other attempt can be made on it), and
 * when the money of the customer was not taken.
 *
 * A session that carries money is never over: a session that was paid is
 * settled, and a session whose money came back waits for a person. Such a
 * link is not a link that nobody paid, and it is never closed as one.
 *
 * A provider that does not know the session confirms it as well: nothing can
 * be paid on a session it does not know.
 */
async function confirmSessionIsOver(
  link: { id: string; connectionId: string; providerSessionId: string | null },
  tenantId: string,
): Promise<SessionConfirmation> {
  if (!link.providerSessionId) return { kind: 'open' }

  const connectionRef = parseTenantConnectionId(link.connectionId)
  if (!connectionRef) return { kind: 'open' }

  let connection: GatewayConnection | null
  try {
    connection = await loadTenantConnection(connectionRef.connectionId, connectionRef.mode)
  } catch (error) {
    logError('api/sales/[id]/payment-link', error, { tenantId })
    return {
      kind: 'error',
      status: 503,
      body: { error: 'The payment connections cannot be read right now' },
    }
  }
  if (!connection) return { kind: 'open' }

  try {
    const gateway = createGateway(connection, getGatewayFetchImpl())
    const status = await gateway.fetchStatus(link.providerSessionId, 'sessionRef')

    // The money of the customer was taken: the payment is settled, and the
    // link is never closed as a link that nobody paid.
    if (status.status === 'paid') return { kind: 'settle', status }

    // The money of the customer came back or was taken back: the row waits
    // for a person, and the link is never closed either.
    if (status.status === 'refunded' || status.status === 'charged_back') {
      return { kind: 'review', status }
    }

    return status.terminal === true ? { kind: 'over' } : { kind: 'open' }
  } catch (error) {
    if (isProviderReferenceNotFound(error)) return { kind: 'over' }
    logError('api/sales/[id]/payment-link', error, { tenantId })
    const answer = providerFailureAnswer(error)
    return { kind: 'error', status: answer.status, body: answer.body }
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
  /** The company of the request, so an error is logged under its tenant and not as a system error. */
  let logTenantId: string | undefined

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
    logTenantId = tenantId

    const view = await withTenant(session, async (db) => {
      const [sale] = await db
        .select({
          id: sales.id,
          total: sales.total,
          branchId: sales.branchId,
          customerId: sales.customerId,
        })
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      // Station 1.9b, disposition P: a sale outside the scope answers like a
      // sale that does not exist.
      if (!visibleRow(scopeOf(session), sale)) return null

      // The screen asks for the fields of the customer a provider requires
      // before it starts a link: a customer that fills none of them is a
      // customer the member of the company has to complete first.
      const [customer] = sale.customerId
        ? await db
            .select({ name: customers.name, email: customers.email })
            .from(customers)
            .where(
              and(eq(customers.id, sale.customerId), eq(customers.tenantId, tenantId)),
            )
            .limit(1)
        : []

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

      return { sale, connectionRows, rows, customer: customer ?? null }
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
        logError('api/sales/[id]/payment-link', error, { tenantId })
        return NextResponse.json(
          { error: 'The payment connections cannot be read right now' },
          { status: 503 },
        )
      }
      providers.push({
        provider: connectionRow.provider,
        label: providerLabel(connectionRow.provider),
        configured,
        requiredCustomerFields: requiredCustomerFields(connectionRow.provider),
      })
    }

    // The address of the provider is never handed out for a link that was
    // already paid: a customer that opens it again would be asked for the
    // money of a link that is settled. It is never handed out for a link
    // whose money was taken and is not settled either: the customer already
    // paid that link, and opening it again would take the money of the sale a
    // second time while a person has not settled the first one.
    //
    // The evidence is read on every row of the sale, and not only on the
    // newest one: the money may have been taken on an older link of the sale
    // (the customer paid a link that was closed), and the newest link is
    // then a link that would take the money of the sale a second time.
    const moneyUnsettled = view.rows.some((row) => moneyWasTaken(row))

    const newest = view.rows[0]
    const link = newest
      ? {
          id: newest.id,
          provider: newest.provider,
          orderRef: newest.orderRef,
          status: newest.status,
          amount: newest.amount,
          currency: newest.currency,
          // The address of the provider is only handed out for a link that
          // is still open: a link that was closed (it was paid, it failed,
          // it expired or it was replaced) is not a link the customer may
          // pay, and opening it again would take the money of the sale a
          // second time.
          url:
            newest.status !== 'pending' ||
            newest.paymentId !== null ||
            moneyUnsettled
              ? null
              : newest.paymentUrl,
          createdAt: newest.createdAt,
          expiresAt: new Date(
            newest.createdAt.getTime() + LINK_TTL_MS,
          ).toISOString(),
        }
      : null

    // The rows that wait for a person are the rows that carry the evidence
    // that their money was taken and is not settled: a payment that was taken
    // and was not applied, a second payment of a sale that was paid in full,
    // a payment that came back or was taken back, and a payment the provider
    // confirmed with another amount or another currency, whatever the status
    // of the row is.
    const review = view.rows
      .filter((row) => moneyWasTaken(row))
      .map((row) => ({
        id: row.id,
        status: row.status,
        reason: row.reviewReason,
        amount: row.amount,
        currency: row.currency,
        createdAt: row.createdAt,
      }))

    return NextResponse.json({
      providers,
      link,
      review,
      // The screen names the fields the customer fills: the address itself is
      // never handed to the screen by this route.
      customer: {
        hasName: (view.customer?.name ?? '').trim() !== '',
        hasEmail: (view.customer?.email ?? '').trim() !== '',
      },
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales/[id]/payment-link', error, { tenantId: logTenantId })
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
