import { and, eq, ne, notInArray, sql } from 'drizzle-orm'
import { withTenantTransaction, type TenantContext } from '@/lib/db/tenant-context'
import { isSystemTenant, systemTenant } from '@/lib/db/system-tenant'
import { COMPANY_SCOPE, requireBranchAccess, scopeOf, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { gatewayTransactions, payments, restaurantBillParts, sales, tenants } from '@/lib/db/schema'
import { addMoney, compareMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { postPaymentToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { paymentInsert } from '@/lib/branches/inserts'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { appendedEvents, lastEventValue } from './events'
import { lockSaleForPayment } from './sale-lock'
import {
  providerTraits,
  type GatewayProvider,
  type GatewayStatusResult,
  type GatewayVerifiedEvent,
} from './types'

/**
 * The application of a payment that a company took on its own provider.
 *
 * The money of the customer is applied to the sale of the company: a payment
 * row is written, the sale is paid, the ledger is told about it, and the row
 * of the link becomes a success. Everything happens in ONE transaction of the
 * company, so the payment of the sale and the money of the customer are never
 * apart.
 *
 * The lock order of the billing paths is
 *   the lock of the sale -> gateway_transactions -> sales -> customers -> payments
 * (the order of the tables is in `src/lib/billing/lock-order.ts`): the lock of
 * the sale comes first, so the path that creates a link of the sale and this
 * path never read and write the money of the sale at the same time; then the
 * row of the link is locked, then the sale, then the customer (when it is
 * touched), then the payment. The path that deletes a company locks the rows
 * of the gateway before the rows of the sales, and two paths that take two of
 * the same locks in a different order can deadlock.
 *
 * The state of a row only ever changes here: from the signed webhook of the
 * provider, or from the check of the status that a member of the company
 * asks for. Both read the status of the payment from the provider, server to
 * server, and never from the body of a request.
 */

/**
 * The handle of the transaction of the company, and of the step inside it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TxHandle = any

/** The row of the link of a payment of a company. */
export interface TenantPaymentRow {
  id: string
  orderRef: string
  provider: GatewayProvider
  providerRef: string | null
  amount: string
  currency: string
  tenantId: string | null
  saleId: string | null
  createdBy: string | null
  status: string
}

/** What the application of a payment of a company did. */
export type TenantPaymentOutcome =
  | { kind: 'not_found' }
  | { kind: 'already_final'; status: string }
  | { kind: 'duplicate' }
  | { kind: 'needs_review'; reason: string }
  | { kind: 'applied'; saleId: string; paymentId: string; branchId: string }

/**
 * What the caller of the apply may allow.
 *
 * The retry of a row that waits for a person is a decision of a person, so
 * the caller has to say that a person asked. The webhook never says it: the
 * money of the customer was taken without anybody of the company asking for
 * it, so a row that waits for a person waits.
 */
export interface ApplyTenantSalePaymentOptions {
  /**
   * A member of the company asked about the row again, so a row that waits
   * for a review may be applied again.
   */
  allowReviewRetry?: boolean
  /**
   * The person of the company that asks for the payment to be applied.
   *
   * The transaction then runs with the branch scope of that person, and the
   * branch of the sale is checked against it. Without it the payment is
   * applied by the system (the signed webhook of the provider), which sees
   * every branch of the company.
   */
  context?: TenantContext
}

/**
 * The statuses a row never leaves on its own.
 *
 * A row that waits for a person is not one of them: the money was taken, so
 * the row may be applied again, and the apply is what decides whether it can
 * become a success.
 */
const FINAL_ROW_STATUSES: (
  | 'success'
  | 'duplicate'
  | 'refunded'
  | 'charged_back'
  | 'cancelled'
)[] = ['success', 'duplicate', 'refunded', 'charged_back', 'cancelled']

/**
 * The reason of a row whose customer paid a link that was closed.
 *
 * The reason is the same everywhere it is written and everywhere it is read,
 * so the row that waits because of a closed link is found again by its
 * reason and not by a wording that may change.
 */
export const CLOSED_LINK_REVIEW_REASON = 'The customer paid a link that was closed'

/**
 * The reason of a row whose money may belong to another link of its sale.
 *
 * The reason is the same everywhere it is written and everywhere it is read,
 * so the row that waits because another link is open is found again by its
 * reason and not by a wording that may change.
 */
export const OTHER_OPEN_LINK_REVIEW_REASON = 'Another payment link of this sale is still open'

/**
 * The row was settled by somebody else while this apply was running.
 *
 * The error leaves the transaction of the company, so the payment, the sale
 * and the ledger are rolled back together: a row that names no payment never
 * carries one.
 */
class RowAlreadyFinalError extends Error {
  constructor(readonly status: string) {
    super('The row of the payment is already settled')
    this.name = 'RowAlreadyFinalError'
  }
}

/**
 * Applies a paid payment of a company to its sale.
 */
export async function applyTenantSalePayment(
  row: TenantPaymentRow,
  event: GatewayVerifiedEvent | null,
  status: GatewayStatusResult,
  options: ApplyTenantSalePaymentOptions = {},
): Promise<TenantPaymentOutcome> {
  const tenantId = row.tenantId
  if (!tenantId) {
    return {
      kind: 'needs_review',
      reason: 'The row of the payment names no company',
    }
  }

  const allowReviewRetry = options.allowReviewRetry === true

  // The transaction runs for the person that asks, or for the system when
  // nobody asks: the signed webhook of the provider carries no person, so it
  // sees every branch of the company.
  const context: TenantContext =
    options.context ??
    systemTenant(tenantId, 'the webhook of the provider applies the payment of the customer')

  let outcome: TenantPaymentOutcome

  try {
    outcome = await withTenantTransaction(context, async (tx) => {
    // The lock of the sale comes before every row lock of this transaction:
    // the path that creates a link of this sale takes the same lock, so the
    // money that is still due is never read while a payment of the sale is
    // being applied.
    if (row.saleId) {
      await lockSaleForPayment(tx, tenantId, row.saleId)
    }

    // The row of the link comes first: it is the row that every other write
    // of this transaction belongs to.
    const [locked] = await tx
      .select()
      .from(gatewayTransactions)
      .where(
        and(
          eq(gatewayTransactions.id, row.id),
          eq(gatewayTransactions.tenantId, tenantId),
        ),
      )
      .for('update')

    if (!locked) {
      return { kind: 'not_found' as const }
    }

    // A row that is settled never moves again. A replay of the same webhook
    // finds the row here and changes nothing.
    if (locked.status === 'success') {
      return { kind: 'already_final' as const, status: locked.status }
    }
    if (
      locked.status === 'duplicate' ||
      locked.status === 'refunded' ||
      locked.status === 'charged_back'
    ) {
      return { kind: 'already_final' as const, status: locked.status }
    }

    // A row that already names a payment, or that a refund or a dispute has
    // blocked, is never applied again. The money of the customer is settled
    // by somebody else: it waits for a person, and the event of the provider
    // is only written down.
    if (locked.activationBlocked || locked.paymentId) {
      const reason = locked.paymentId
        ? 'The payment of this link was already applied'
        : (locked.reviewReason ?? 'The payment of this link is blocked')
      await recordTenantEvent(tx, locked, event, 'needs_review', reason)
      return { kind: 'needs_review' as const, reason }
    }

    const saleId = locked.saleId
    if (!saleId) {
      const reason = 'The row of the payment names no sale'
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    // A row that waits for a person waits until a person moves it. The
    // webhook does not move it: a replay of a delivery that was already
    // handled must never apply the money of the customer a second time.
    if (locked.status === 'needs_review') {
      if (!allowReviewRetry) {
        const reason = locked.reviewReason ?? 'The row of the payment waits for a review'
        await recordTenantEvent(tx, locked, event, 'needs_review', reason)
        return { kind: 'needs_review' as const, reason }
      }

      // A link that was closed and was paid anyway is never applied: the
      // money of the customer is not the money of this sale.
      if (wasClosedLink(locked)) {
        const reason = CLOSED_LINK_REVIEW_REASON
        await recordTenantEvent(tx, locked, event, 'needs_review', reason)
        return { kind: 'needs_review' as const, reason }
      }

      // Another link of the same sale is open: the money of this row belongs
      // to the open link, and the company has to say which one it is.
      if (await otherOpenLinkExists(tx, tenantId, saleId, locked.id)) {
        await recordTenantEvent(tx, locked, event, 'needs_review', OTHER_OPEN_LINK_REVIEW_REASON)
        return { kind: 'needs_review' as const, reason: OTHER_OPEN_LINK_REVIEW_REASON }
      }
    }

    // A link that was closed (it expired, or the company asked for a new
    // one) that is paid anyway: the money of the customer is taken, so the
    // row waits for a person instead of being swallowed.
    if (locked.status === 'cancelled') {
      const reason = CLOSED_LINK_REVIEW_REASON
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    // A row that is not open any more (its creation failed, or the company
    // closed it by hand) is never applied while another link of the same
    // sale is still open: the money of the customer may belong to the open
    // link, and the company has to say which one it is.
    if (locked.status !== 'pending') {
      if (await otherOpenLinkExists(tx, tenantId, saleId, locked.id)) {
        const reason = OTHER_OPEN_LINK_REVIEW_REASON
        await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
        return { kind: 'needs_review' as const, reason }
      }
    }

    const [sale] = await tx
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      .for('update')

    if (!sale) {
      const reason = 'The sale of the payment is gone'
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    // K6: the money of the customer is written in the branch of the sale, so
    // the branch of the sale is checked against the scope of the person that
    // asks. The system (the webhook of the provider) writes what the provider
    // paid, whatever the branch of the sale is.
    if (!isSystemTenant(context)) {
      requireBranchAccess(scopeOf(context), sale.branchId)
    }

    // Terminal preparation holds this same invoice lock through publication.
    // Keep the provider event for review without taking a reverse order lock.
    if (sale.restaurantBillPartId) {
      const [part] = await tx.select({ pending: restaurantBillParts.pendingAttemptKey })
        .from(restaurantBillParts).where(and(eq(restaurantBillParts.tenantId, tenantId),
          eq(restaurantBillParts.branchId, sale.branchId), eq(restaurantBillParts.id, sale.restaurantBillPartId)))
      if (!part || part.pending) {
        const reason = 'Split invoice requires terminal reconciliation'
        await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
        return { kind: 'needs_review' as const, reason }
      }
    }

    if (sale.status === 'void' || sale.isReturn) {
      const reason = 'The sale of the payment was voided'
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    const currency = await getTenantCurrency(tx, tenantId)

    // The money of the row is the money of the locked row, never the copy the
    // caller carried: the row is the authority on what was paid.
    if (locked.currency !== currency) {
      const reason = 'The currency of the payment is not the currency of the company'
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    // Station 1.9c.ii (R-B2): the mode is named. The money of the sale is
    // read from every branch: the system (the webhook of the provider) sees
    // the whole company, and a person sees what the branch scope of the
    // transaction allows.
    //
    // Stage 3 critique, item 2: the invoice is authorised above, so the money
    // of the invoice is read at COMPANY scope, whoever asks. The manual check
    // of the link and this settlement then read the same basis, and a
    // collection that was taken in another branch counts in both. The read
    // writes nothing: the scope of the transaction is restored right after it.
    const allocations = await withScopeElevated(tx as unknown as ScopeElevationClient, () =>
      readSalePaymentAllocations({ elevated: true }, COMPANY_SCOPE, tx, tenantId, saleId, currency),
    )
    const { outstanding } = saleOutstanding(moneyText(sale.total, currency), allocations, currency)

    // The sale is already paid in full: the money of this payment is a
    // second payment of the same sale. It is recorded for a person and never
    // applied: no payment row, no credit of the customer.
    if (compareMoney(outstanding, '0', currency) <= 0) {
      const reason = 'The sale was already paid in full'
      await markTenantRow(tx, locked, tenantId, context, event, 'duplicate', reason, status.providerRef)
      return { kind: 'duplicate' as const }
    }

    // The money of the customer is more than what was due: another payment
    // came first. The money is taken, so it waits for a person.
    if (compareMoney(locked.amount, outstanding, currency) > 0) {
      const reason = 'The payment is more than what was due on the sale'
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    let paymentId: string | null = null

    try {
      // The payment, the sale and the ledger are one step: when the ledger
      // refuses (a closed fiscal year, a missing account), the payment is
      // rolled back with it and the row waits for a person.
      await tx.transaction(async (inner: TxHandle) => {
        const [tenant] = await inner
          .select({ timezone: tenants.timezone })
          .from(tenants)
          .where(eq(tenants.id, tenantId))
          .limit(1)

        const [inserted] = await inner
          .insert(payments)
          .values(
            paymentInsert({
              tenantId,
              saleId,
              branchId: sale.branchId,
              amount: toDbAmount(locked.amount, currency, { integerDigits: 11 }),
              method: 'online',
              splitCollectionUnassigned: !!sale.restaurantBillPartId,
              reference: paymentReference(locked, status),
              receivedBy: locked.createdBy,
            }),
          )
          .returning({ id: payments.id })

        paymentId = inserted.id

        const total = moneyText(sale.total, currency)
        const paid = addMoney(sale.paidAmount, locked.amount, currency)
        const capped = compareMoney(paid, total, currency) > 0 ? total : paid

        await inner
          .update(sales)
          .set({
            paidAmount: toDbAmount(capped, currency, { integerDigits: 11 }),
            status: compareMoney(capped, total, currency) >= 0 ? 'completed' : 'partial',
          })
          .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))

        const configError = await requireAccountingConfig(inner, tenantId, 'payment', {
          readThroughHandle: true,
        })
        if (configError) {
          throw new Error('The accounting of the company is not ready for a payment')
        }

        const entries = await postPaymentToGL(inner, tenantId, {
          paymentId: inserted.id,
          paymentDate: paymentDateIn(status.paidAt, tenant?.timezone ?? null),
          amount: moneyNumber(locked.amount, currency),
          paymentMethod: 'online',
          partyType: 'customer',
          partyId: sale.customerId ?? null,
          referenceNumber: sale.invoiceNo,
          costCenterId: sale.costCenterId,
        })
        if (!entries) {
          throw new Error('The ledger of the company is not ready for a payment')
        }
      })
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'The payment could not be applied to the sale'
      await markTenantRow(tx, locked, tenantId, context, event, 'needs_review', reason, status.providerRef)
      logError(
        'api/payments/webhook',
        new Error('The payment of order ' + row.orderRef + ' needs a review: ' + reason),
      )
      return { kind: 'needs_review' as const, reason }
    }

    // The row becomes a success in the same statement that names the payment
    // it created: a row that is a success always names its payment, and a row
    // that was settled by somebody else in the meantime is never overwritten.
    const updated = await tx
      .update(gatewayTransactions)
      .set({
        status: 'success',
        paymentId,
        providerRef: providerTraits(row.provider).providerRefPerAttempt
          ? status.providerRef || locked.providerRef
          : locked.providerRef ?? status.providerRef,
        succeededAt: locked.succeededAt ?? status.paidAt ?? new Date(),
        // The row that becomes a success is no longer waiting for a person:
        // the review it carried is closed with it.
        reviewRequired: false,
        reviewReason: null,
        reviewFlaggedAt: null,
        lastEvent: lastEventValue(event?.raw ?? null),
        events: appendedEvents({
          at: new Date().toISOString(),
          eventCode: event?.eventCode ?? null,
          outcome: 'success',
          paymentId,
        }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(gatewayTransactions.id, row.id),
          eq(gatewayTransactions.tenantId, tenantId),
          notInArray(gatewayTransactions.status, FINAL_ROW_STATUSES),
        ),
      )
      .returning({ id: gatewayTransactions.id })

    if (updated.length === 0) {
      // Somebody else settled the row while this apply was running. The
      // payment, the sale and the ledger of this transaction are rolled back
      // with it: a row that names no payment never carries one.
      throw new RowAlreadyFinalError(locked.status)
    }

    return { kind: 'applied' as const, saleId, paymentId: paymentId as unknown as string, branchId: sale.branchId }
    })
  } catch (error) {
    if (error instanceof RowAlreadyFinalError) {
      return { kind: 'already_final', status: error.status }
    }
    throw error
  }

  if (outcome.kind === 'applied') {
    logAndBroadcast(tenantId, 'sale', 'updated', outcome.saleId, { branchIds: [outcome.branchId] })
  }

  if (outcome.kind === 'duplicate') {
    logError(
      'api/payments/webhook',
      new Error('Duplicate payment for order ' + row.orderRef + ': recorded for review, not applied'),
    )
  }

  return outcome
}

/**
 * The reference of the provider that is written on the payment of the sale.
 *
 * It is never empty: a connector that answers without a reference of its own
 * gives the order reference of the row, so the payment of the sale always
 * names the payment it came from.
 */
function paymentReference(locked: { provider: string; providerRef: string | null; orderRef: string }, status: GatewayStatusResult): string {
  const reference = status.providerRef || locked.providerRef || locked.orderRef
  return locked.provider + ':' + reference
}

/**
 * Whether another link of the same sale is still open.
 *
 * Only a link that is still open can be the link the customer pays: the
 * money of a row that was closed belongs to nobody until a person says so.
 */
async function otherOpenLinkExists(
  tx: TxHandle,
  tenantId: string,
  saleId: string,
  rowId: string,
): Promise<boolean> {
  const [otherOpen] = await tx
    .select({ id: gatewayTransactions.id })
    .from(gatewayTransactions)
    .where(
      and(
        eq(gatewayTransactions.tenantId, tenantId),
        eq(gatewayTransactions.ownerScope, 'tenant'),
        eq(gatewayTransactions.saleId, saleId),
        eq(gatewayTransactions.status, 'pending'),
        ne(gatewayTransactions.id, rowId),
      ),
    )
    .limit(1)

  return Boolean(otherOpen)
}

/**
 * Whether the row waits because its customer paid a link that was closed.
 *
 * The reason of the row is the authority, and the trail of the events is
 * read too: the reason of a row keeps the first one, so a row that waited
 * for another reason before it was closed still carries the closed link in
 * its trail.
 */
function wasClosedLink(row: { reviewReason: string | null; events: unknown }): boolean {
  if (row.reviewReason === CLOSED_LINK_REVIEW_REASON) return true
  if (!Array.isArray(row.events)) return false
  return row.events.some((entry) => {
    if (!entry || typeof entry !== 'object') return false
    return (entry as { reason?: unknown }).reason === CLOSED_LINK_REVIEW_REASON
  })
}

/**
 * Records a row that waits for a person.
 *
 * The row never leaves that state on its own: the money was taken, so it
 * stays in the review until a person moves it. A row that was settled is
 * never pushed back into the review.
 */
async function markTenantRow(
  tx: TxHandle,
  row: {
    id: string
    provider: GatewayProvider
    providerRef: string | null
    saleId: string | null
  },
  tenantId: string,
  context: TenantContext,
  event: GatewayVerifiedEvent | null,
  target: 'needs_review' | 'duplicate',
  reason: string,
  confirmedRef: string | null,
): Promise<void> {
  const perAttempt = providerTraits(row.provider).providerRefPerAttempt
  const reference = confirmedRef || row.providerRef || null

  await tx
    .update(gatewayTransactions)
    .set({
      status: target,
      providerRef: perAttempt && reference ? reference : sql`coalesce(${gatewayTransactions.providerRef}, ${reference})`,
      reviewRequired: true,
      reviewReason: sql`coalesce(${gatewayTransactions.reviewReason}, ${reason})`,
      reviewFlaggedAt: sql`coalesce(${gatewayTransactions.reviewFlaggedAt}, now())`,
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents({
        at: new Date().toISOString(),
        eventCode: event?.eventCode ?? null,
        outcome: target,
        reason,
      }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gatewayTransactions.id, row.id),
        notInArray(gatewayTransactions.status, [
          'success',
          'duplicate',
          'refunded',
          'charged_back',
        ]),
      ),
    )

  // The money of the customer was taken and is not settled on the sale: the
  // sale may not be charged a second time, so the other links of the sale
  // are suspended. A link that is still open would take the money of the
  // customer again while a person has not settled the first payment.
  //
  // The transaction holds the lock of the sale, and the path that issues a
  // link of the sale takes the very same lock: the link is never open
  // beside a link whose money is waiting for a person.
  if (row.saleId) {
    await suspendOtherOpenLinks(tx, tenantId, row.saleId, row.id, context)
  }
}

/**
 * Suspends the other open links of a sale.
 *
 * One sale is paid once: while the money of a link of the sale is taken and
 * is not settled, no other link of that sale may stay open.
 *
 * The links are closed, never deleted: the customer may still pay one of
 * them, and that money waits for a person like the money of every late
 * payment of a closed link.
 */
export async function suspendOtherOpenLinks(
  tx: TxHandle,
  tenantId: string,
  saleId: string,
  rowId: string,
  context: TenantContext,
): Promise<void> {
  // The parent row is the sale: its branch is read in the same transaction
  // and checked against the scope of the person that asks (station 1.9). A
  // sale the person may not see carries no link of theirs either.
  const [sale] = await tx
    .select({ branchId: sales.branchId })
    .from(sales)
    .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
    .limit(1)

  if (!sale) return

  if (!isSystemTenant(context)) {
    requireBranchAccess(scopeOf(context), sale.branchId)
  }

  await tx
    .update(gatewayTransactions)
    .set({ status: 'cancelled', updatedAt: new Date() })
    .where(
      and(
        eq(gatewayTransactions.tenantId, tenantId),
        eq(gatewayTransactions.ownerScope, 'tenant'),
        eq(gatewayTransactions.saleId, saleId),
        eq(gatewayTransactions.status, 'pending'),
        ne(gatewayTransactions.id, rowId),
      ),
    )
}

/**
 * Writes the event of the provider into the trail of the row.
 *
 * The state of the row does not change: the event is written down, and the
 * row stays where it is.
 */
async function recordTenantEvent(
  tx: TxHandle,
  row: { id: string },
  event: GatewayVerifiedEvent | null,
  outcome: string,
  reason: string,
): Promise<void> {
  await tx
    .update(gatewayTransactions)
    .set({
      lastEvent: lastEventValue(event?.raw ?? null),
      events: appendedEvents({
        at: new Date().toISOString(),
        eventCode: event?.eventCode ?? null,
        outcome,
        reason,
      }),
      updatedAt: new Date(),
    })
    .where(eq(gatewayTransactions.id, row.id))
}

/**
 * The day of the payment in the time of the company.
 *
 * The provider says when the money arrived; the ledger of the company is
 * written in the day of the company, not in the day of the server.
 */
function paymentDateIn(paidAt: Date | null, timezone: string | null): string {
  const date = paidAt ?? new Date()
  if (!timezone) return date.toISOString().split('T')[0]
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  } catch {
    return date.toISOString().split('T')[0]
  }
}
