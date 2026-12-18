import { randomUUID } from 'node:crypto'
import { and, eq, ne, or, sql } from 'drizzle-orm'
import { resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import { bookingClock } from '@/lib/appointments/booking/create'
import { setBookingLockTimeout } from '@/lib/appointments/booking/http'
import { findDepositBooking } from '@/lib/appointments/deposits/collection'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'
import { readDepositFacts } from '@/lib/appointments/deposits/liability'
import { lockAppointmentDeposit } from '@/lib/appointments/deposits/transaction'
import { withTenant } from '@/lib/db'
import { gatewayTransactions, serviceDeposits } from '@/lib/db/schema'
import { systemTenant } from '@/lib/db/system-tenant'
import type { TenantDb } from '@/lib/db/tenant-context'
import { depositStoredAmount } from '@/lib/appointments/deposits/balance'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { fromMinor } from '@/lib/money/money'
import { depositCaptureMismatch } from './deposit-evidence'
import type { GatewayConnection, GatewayStatusResult, GatewayVerifiedEvent } from './types'
import type { GatewayTransactionRow, GatewayWebhookOutcome } from './webhook'

export async function underGatewayDepositLock<T>(tenantId: string, depositId: string,
  write: (tx: TenantDb) => Promise<T>) {
  return withTenant(systemTenant(tenantId, 'record deposit gateway review'), async tx => {
    const [target] = await tx.select({ appointmentId: serviceDeposits.appointmentId }).from(serviceDeposits)
      .where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, depositId)))
    if (!target) return undefined
    await setBookingLockTimeout(tx)
    await lockAppointmentDeposit(tx, tenantId, target.appointmentId)
    return write(tx)
  })
}

/** Called only after signature verification and server-to-server inquiry. */
export async function applyVerifiedDepositCapture(hint: GatewayTransactionRow, connection: GatewayConnection,
  status: GatewayStatusResult, event: GatewayVerifiedEvent): Promise<GatewayWebhookOutcome> {
  if (!hint.depositId || !hint.tenantId || hint.ownerScope !== 'tenant' || connection.ownerScope !== 'tenant' ||
      connection.id !== hint.connectionId || connection.tenantId !== hint.tenantId ||
      connection.provider !== hint.provider) return { kind: 'not_found' }
  if (!event.handled || event.kind !== 'payment') return { kind: 'ignored' }
  if (event.paymentStatus && event.paymentStatus !== 'paid') return { kind: 'pending' }
  if (status.status !== 'paid') return { kind: 'pending' }
  const tenantId = hint.tenantId
  const depositKey = and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, hint.depositId))
  const attemptKey = and(eq(gatewayTransactions.tenantId, tenantId), eq(gatewayTransactions.id, hint.id))
  const result = await withTenant(systemTenant(tenantId, 'verified deposit payment webhook'), async tx => {
    const [target] = await tx.select({ appointmentId: serviceDeposits.appointmentId })
      .from(serviceDeposits).where(depositKey)
    if (!target) return { outcome: { kind: 'not_found' } } as const
    await setBookingLockTimeout(tx)
    await lockAppointmentDeposit(tx, tenantId, target.appointmentId)
    const [deposit] = await tx.select().from(serviceDeposits).where(depositKey).for('update')
    const [attempt] = await tx.select().from(gatewayTransactions).where(attemptKey).for('update')
    if (!deposit || !attempt || attempt.depositId !== deposit.id || !attempt.depositBranchId ||
      attempt.connectionId !== connection.id || attempt.provider !== connection.provider) {
      return { outcome: { kind: 'not_found' } } as const
    }
    const now = await bookingClock(tx)
    async function review(reason: string) {
      await tx.update(gatewayTransactions).set({
        reviewRequired: true, reviewReason: reason, reviewFlaggedAt: now, updatedAt: now,
      }).where(and(attemptKey, eq(gatewayTransactions.reviewRequired, false)))
      return { outcome: { kind: 'needs_review', reason }, publish: undefined } as const
    }
    const mismatch = depositCaptureMismatch(attempt, status, event)
    if (mismatch) return review(mismatch)
    const paymentId = status.providerTransactionId
    if (!paymentId) return review('payment_id_missing')
    if (attempt.status === 'success' && attempt.providerTransactionId === paymentId) {
      return { outcome: { kind: 'duplicate' } } as const
    }
    const booking = await findDepositBooking(tx, tenantId, target.appointmentId)
    if (!booking || !['scheduled', 'confirmed', 'arrived'].includes(booking.status) ||
        attempt.status !== 'pending' || attempt.depositClosedAt ||
        deposit.state !== 'link_pending') return review('capture_after_close')
    if (!attempt.depositExpiresAt || attempt.depositExpiresAt <= now) {
      await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
        depositCloseReason: 'expired', updatedAt: now }).where(attemptKey)
      await tx.update(serviceDeposits).set({ state: 'awaiting', version: deposit.version + 1, updatedAt: now })
        .where(depositKey)
      return review('capture_after_expiry')
    }
    if (attempt.reviewRequired) return review('unresolved_provider_review')
    if (attempt.currency !== deposit.currency || attempt.amount !== deposit.agreedAmount) return review('terms_changed')
    const providerKey = JSON.stringify([attempt.connectionId, attempt.provider, paymentId])
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${providerKey}, 348180))`)
    const [used] = await tx.select({ id: gatewayTransactions.id }).from(gatewayTransactions).where(and(
      eq(gatewayTransactions.tenantId, tenantId), eq(gatewayTransactions.connectionId, attempt.connectionId),
      eq(gatewayTransactions.provider, attempt.provider), ne(gatewayTransactions.id, attempt.id),
      or(eq(gatewayTransactions.providerTransactionId, paymentId), eq(gatewayTransactions.providerRef, status.providerRef)),
    ))
    if (used) return review('provider_payment_already_used')
    // The money of the link lands on the bank account of the company, but
    // only a company that books its sales needs one: with the switch off there
    // is no voucher to write, so no account is needed.
    const settings = await readCustomerAdvancesAccount(tx, tenantId)
    const tenderAccountId = await resolveBankAccountId(tx, tenantId, deposit.currency)
    if (settings?.autoPostSales && !tenderAccountId) throw new Error('DEPOSIT_GATEWAY_BANK_ACCOUNT_MISSING')
    const amount = fromMinor(depositStoredAmount(attempt.amount, attempt.currency), attempt.currency)
    const facts = await readDepositFacts(tx, deposit)
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now)
    const publish = await appendDepositEvent(tx, {
      id: randomUUID(), tenantId, depositId: deposit.id, branchId: attempt.depositBranchId,
      actorKind: 'gateway', kind: 'collect', operationId: attempt.id, sequence: (facts.at(-1)?.sequence ?? 0) + 1,
      method: 'online', gatewayTransactionId: attempt.id, amount, currency: attempt.currency,
      occurredAt: now, postingState: 'disabled',
    }, {
      appointmentId: target.appointmentId, customerId: deposit.customerId, collectingBranchId: attempt.depositBranchId,
      currentBookingBranchId: booking.branchId, initiatorId: attempt.createdBy, purpose: 'payment_link',
      status: 'held', beforeLiability: '0', afterLiability: amount, gatewayReference: paymentId,
    }, { date, tenderAccountId: tenderAccountId ?? undefined })
    await tx.update(serviceDeposits).set({ state: 'held', collected: attempt.amount,
      collectingBranchId: attempt.depositBranchId, version: deposit.version + 1, updatedAt: now }).where(depositKey)
    await tx.update(gatewayTransactions).set({ status: 'success', providerTransactionId: paymentId,
      providerRef: status.providerRef, providerOrderId: status.providerRef, succeededAt: now, updatedAt: now })
      .where(attemptKey)
    return { outcome: { kind: 'applied', subscriptionId: null }, publish } as const
  })
  result.publish?.()
  return result.outcome
}
