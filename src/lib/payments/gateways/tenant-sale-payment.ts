import { and, eq, notInArray, sql } from 'drizzle-orm'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { gatewayTransactions, payments, sales, tenants } from '@/lib/db/schema'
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
 *   gateway_transactions -> sales -> customers -> payments
 * (the whole order is in `src/lib/billing/lock-order.ts`): the row of the link
 * is locked first, then the sale, then the customer (when it is touched),
 * then the payment. The path that deletes a company locks the rows of the
 * gateway before the rows of the sales, and two paths that take two of the
 * same locks in a different order can deadlock.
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
  | { kind: 'applied'; saleId: string; paymentId: string }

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
 * Applies a paid payment of a company to its sale.
 */
export async function applyTenantSalePayment(
  row: TenantPaymentRow,
  event: GatewayVerifiedEvent | null,
  status: GatewayStatusResult,
): Promise<TenantPaymentOutcome> {
  const tenantId = row.tenantId
  if (!tenantId) {
    return {
      kind: 'needs_review',
      reason: 'The row of the payment names no company',
    }
  }

  const outcome = await withTenantTransaction(tenantId, async (tx) => {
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

    // A link that was closed (it expired, or the company asked for a new
    // one) that is paid anyway: the money of the customer is taken, so the
    // row waits for a person instead of being swallowed.
    if (locked.status === 'cancelled') {
      const reason = 'The customer paid a link that was closed'
      await markTenantRow(tx, locked, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    const saleId = locked.saleId
    if (!saleId) {
      const reason = 'The row of the payment names no sale'
      await markTenantRow(tx, locked, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    const [sale] = await tx
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      .for('update')

    if (!sale) {
      const reason = 'The sale of the payment is gone'
      await markTenantRow(tx, locked, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    if (sale.status === 'void' || sale.isReturn) {
      const reason = 'The sale of the payment was voided'
      await markTenantRow(tx, locked, event, 'needs_review', reason, status.providerRef)
      return { kind: 'needs_review' as const, reason }
    }

    const currency = await getTenantCurrency(tx, tenantId)
    const allocations = await readSalePaymentAllocations(tx, tenantId, saleId, currency)
    const { outstanding } = saleOutstanding(moneyText(sale.total, currency), allocations, currency)

    // The sale is already paid in full: the money of this payment is a
    // second payment of the same sale. It is recorded for a person and never
    // applied: no payment row, no credit of the customer.
    if (compareMoney(outstanding, '0', currency) <= 0) {
      const reason = 'The sale was already paid in full'
      await markTenantRow(tx, locked, event, 'duplicate', reason, status.providerRef)
      return { kind: 'duplicate' as const }
    }

    // The money of the customer is more than what was due: another payment
    // came first. The money is taken, so it waits for a person.
    if (compareMoney(row.amount, outstanding, currency) > 0) {
      const reason = 'The payment is more than what was due on the sale'
      await markTenantRow(tx, locked, event, 'needs_review', reason, status.providerRef)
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
              amount: toDbAmount(row.amount, currency, { integerDigits: 11 }),
              method: 'online',
              reference: row.provider + ':' + status.providerRef,
              receivedBy: locked.createdBy,
            }),
          )
          .returning({ id: payments.id })

        paymentId = inserted.id

        const total = moneyText(sale.total, currency)
        const paid = addMoney(sale.paidAmount, row.amount, currency)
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
          amount: moneyNumber(row.amount, currency),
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
      await markTenantRow(tx, locked, event, 'needs_review', reason, status.providerRef)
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
      return { kind: 'already_final' as const, status: locked.status }
    }

    return { kind: 'applied' as const, saleId, paymentId: paymentId as unknown as string }
  })

  if (outcome.kind === 'applied') {
    logAndBroadcast(tenantId, 'sale', 'updated', outcome.saleId)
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
  },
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
