import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { gatewayTransactions, serviceAppointments, serviceDepositRefunds, serviceDeposits } from '@/lib/db/schema'
import { visibleRow, type BranchScope } from '@/lib/branches/scope'
import { fromMinor, toMinor } from '@/lib/money/money'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { hashRequest } from '@/lib/idempotency/server'
import { bookingClock } from '../booking/create'
import { bookingFailure, bookingSuccess, setBookingLockTimeout } from '../booking/http'
import { lockBookingUsers } from '../booking/transaction'
import { authorizeDepositBranches } from './access'
import { depositMinor } from './balance'
import { findDepositBooking, resolveDepositTender, tenantPaymentInfo } from './collection'
import { readDepositLiability } from './liability'
import { appendDepositEvent } from './posting'
import { hasDepositProviderReview, lockDepositOpening, lockAppointmentDeposit, writeDepositReceipt } from './transaction'

const method = z.enum(['cash', 'card', 'knet', 'wamd', 'bank_transfer'])
const fields = {
  action: z.enum(['waive', 'increase', 'decrease']),
  expectedVersion: z.number().int().positive().max(2147483647),
  amount: z.string().max(32),
  reason: z.string().trim().min(1).max(500),
  method: method.optional(),
}
export const approvalRequest = z.strictObject({ ...fields, actorId: z.uuid().optional() })
export const adjustmentRequest = z.strictObject({ ...fields, approvalId: z.uuid(),
  openingId: z.uuid().optional(), profileId: z.uuid().optional(),
  reference: z.string().trim().min(1).max(160).optional(), salonMobile: z.string().optional(),
  confirmed: z.literal(true).optional(),
})
type Request = { issue: true; input: z.infer<typeof approvalRequest> } | { issue: false; input: z.infer<typeof adjustmentRequest> }
type Deposit = typeof serviceDeposits.$inferSelect
type Booking = typeof serviceAppointments.$inferSelect
const ttl = 15 * 60_000
const digest = (binding: unknown) => hashRequest('deposit-approval:v1', {}, binding)

function bindingFor(booking: Booking, deposit: Deposit, actorId: string, input: Request['input'], amount: bigint, sourceId?: string) {
  return {
    actorId, action: input.action, method: input.method ?? null, reason: input.reason,
    version: deposit.version, appointmentVersion: booking.version, appointmentId: booking.id,
    branchId: booking.branchId, collectingBranchId: deposit.collectingBranchId, depositId: deposit.id,
    amount: fromMinor(amount, deposit.currency), currency: deposit.currency, agreedAmount: deposit.agreedAmount,
    collected: deposit.collected, sourceId: sourceId ?? null,
  }
}

async function closeWaivedLink(tx: TenantDb, deposit: Deposit, now: Date) {
  const attempt = and(eq(gatewayTransactions.tenantId, deposit.tenantId), eq(gatewayTransactions.depositId, deposit.id))
  const attempts = await tx.select({ status: gatewayTransactions.status, succeededAt: gatewayTransactions.succeededAt,
    reviewRequired: gatewayTransactions.reviewRequired }).from(gatewayTransactions).where(attempt).for('update')
  if (attempts.some(row => row.succeededAt || row.reviewRequired || row.status === 'success')) return false
  await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
    depositCloseReason: 'manager_waiver', updatedAt: now }).where(and(attempt, eq(gatewayTransactions.status, 'pending')))
  return true
}

export async function writeDepositException(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  id: string, key: string, request: Request) {
  const { tenantId } = session.user
  const { input } = request
  const booking = await findDepositBooking(tx, tenantId, id)
  // The deposit is a child row of the appointment: the branch of the parent is
  // checked here, against the scope of the person.
  if (!booking || !visibleRow(scope, booking)) return { response: bookingFailure('NOT_FOUND', 404) }
  const where = and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.appointmentId, id))
  const [hint] = await tx.select().from(serviceDeposits).where(where)
  if (!hint) return { response: bookingFailure('NOT_FOUND', 404) }
  const branchId = hint.collectingBranchId ?? booking.branchId
  const purpose = request.issue ? 'approve' : input.action === 'decrease' ? 'payout' : 'collect'
  await setBookingLockTimeout(tx)
  let notify: (() => void) | undefined
  const response = await writeDepositReceipt(tx, { session, appointmentId: id, branchId, key, purpose,
    action: request.issue ? 'approval' : 'adjustment', intent: input }, async () => {
    const access = await authorizeDepositBranches(tx, session, purpose, [booking.branchId, branchId])
    if (!access) return bookingFailure('NOT_FOUND', 404)
    const attempt = !request.issue ? request.input : null
    const counter = input.action === 'increase' && !!input.method && ['cash', 'card', 'knet'].includes(input.method)
    if (attempt && counter && (!attempt.openingId || !attempt.profileId || !await lockDepositOpening(tx, {
      tenantId, branchId, userId: access.actor.id, openingId: attempt.openingId, profileId: attempt.profileId,
    }))) return bookingFailure('DEPOSIT_SHIFT_REQUIRED', 409)
    if (attempt && !counter && (attempt.openingId || attempt.profileId)) return bookingFailure('INVALID_INPUT', 422)
    await lockAppointmentDeposit(tx, tenantId, id)
    if (!await lockBookingUsers(tx, tenantId, [access.actor.id])) return bookingFailure('NOT_FOUND', 404)
    const current = await findDepositBooking(tx, tenantId, id)
    const [deposit] = await tx.select().from(serviceDeposits).where(where).for('update')
    if (!current || !deposit || current.branchId !== booking.branchId || current.version !== booking.version
      || (deposit.collectingBranchId ?? current.branchId) !== branchId || deposit.version !== input.expectedVersion) {
      return bookingFailure('DEPOSIT_CHANGED', 409)
    }
    if (!await authorizeDepositBranches(tx, session, purpose, [current.branchId, branchId])) return bookingFailure('NOT_FOUND', 404)
    if (await hasDepositProviderReview(tx, tenantId, deposit.id)) return bookingFailure('DEPOSIT_PROVIDER_REVIEW', 409)
    const now = await bookingClock(tx)
    if (!['scheduled', 'confirmed', 'arrived'].includes(current.status)) return bookingFailure('DEPOSIT_CHANGED', 409)
    let delta: bigint
    try { delta = depositMinor(input.amount, deposit.currency) } catch { return bookingFailure('DEPOSIT_INVALID_AMOUNT', 422) }
    const { facts, remaining, free } = await readDepositLiability(tx, deposit)
    const source = facts.find(event => event.kind === 'collect')
    const collected = toMinor(deposit.collected, deposit.currency)
    const waiver = input.action === 'waive'
    if (waiver && (!['awaiting', 'link_pending'].includes(deposit.state) || collected > BigInt(0) || source)) {
      return bookingFailure('DEPOSIT_CHANGED', 409)
    }
    if (!waiver && (deposit.state !== 'held' || !source || !deposit.collectingBranchId)) {
      return bookingFailure('DEPOSIT_CHANGED', 409)
    }
    if (delta <= BigInt(0)
      || (waiver && delta !== toMinor(deposit.agreedAmount, deposit.currency))
      || (input.action === 'decrease' && delta > free)
      || (input.action === 'increase' && (!input.method || collected + delta > toMinor(deposit.quotedTotal, deposit.currency)))
      || (input.action !== 'increase' && input.method)) return bookingFailure('DEPOSIT_REMAINING_CAP', 422)
    const approver = request.issue ? access.actor.id : null
    const actorId = request.issue ? request.input.actorId ?? access.actor.id : access.actor.id
    const binding = bindingFor(current, deposit, actorId, input, delta, source?.id)
    const approval = attempt ? facts.find(event => event.id === attempt.approvalId && event.kind === 'approve') : null
    if (attempt && (!approval || !approval.approverId || digest(approval.approvalEvidence) !== digest(binding)
      || now.getTime() - approval.occurredAt.getTime() >= ttl || facts.some(event => event.sourceEventId === approval.id))) {
      return bookingFailure('DEPOSIT_APPROVAL_CHANGED', 409)
    }
    const eventId = randomUUID()
    const eventKind = request.issue ? 'approve' : waiver ? 'waive' : input.action === 'decrease' ? 'decision' : 'adjust_in'
    const moneyIn = eventKind === 'adjust_in'
    const manual = input.method === 'wamd' || input.method === 'bank_transfer'
    let accountId: string | null = null
    if (attempt && moneyIn && input.method) {
      if (manual && (!attempt.confirmed || !attempt.reference)) return bookingFailure('INVALID_INPUT', 422)
      if (!manual && (attempt.reference || attempt.confirmed || attempt.salonMobile)) return bookingFailure('INVALID_INPUT', 422)
      if (input.method === 'wamd') {
        const tenant = await tenantPaymentInfo(tx, tenantId, true)
        if (tenant?.country !== 'KW' || tenant.currency !== 'KWD' || deposit.currency !== 'KWD'
          || !tenant.salonMobile || tenant.salonMobile !== attempt.salonMobile) return bookingFailure('DEPOSIT_WAMD_CHANGED', 409)
      }
      if (input.method === 'bank_transfer' && attempt.salonMobile) return bookingFailure('INVALID_INPUT', 422)
      // Station 0189: follow accounting_settings -> tenant_usage (slot 12) ->
      // modes_of_payment -> chart_of_accounts (slot 13) before resolveDepositTender
      // locks modes_of_payment FOR SHARE.
      await readCustomerAdvancesAccount(tx, tenantId)
      await lockTenantUsageForGL(tx, tenantId)
      accountId = await resolveDepositTender(tx, tenantId, deposit.currency, input.method)
      if (!accountId) return bookingFailure('DEPOSIT_TENDER_UNAVAILABLE', 422)
    }
    if (eventKind === 'waive' && !await closeWaivedLink(tx, deposit, now)) return bookingFailure('DEPOSIT_CHANGED', 409)
    if (eventKind === 'decision') {
      await tx.insert(serviceDepositRefunds).values({
        tenantId, depositId: deposit.id, operationId: key, purpose: 'adjustment', amount: binding.amount,
        currency: deposit.currency, branchId, requestedBy: actorId, approvedBy: approval?.approverId,
        reason: input.reason, state: 'due',
      })
    }
    notify = await appendDepositEvent(tx, {
      id: eventId, tenantId, depositId: deposit.id, operationId: key, sequence: (facts.at(-1)?.sequence ?? 0) + 1,
      kind: eventKind, actorId: access.actor.id, approverId: approver ?? approval?.approverId, actorKind: 'staff',
      branchId, occurredAt: now, postingState: 'not_applicable', reason: input.reason, sourceEventId: approval?.id,
      approvalEvidence: eventKind === 'approve' || eventKind === 'waive' ? binding : null,
      amount: moneyIn ? binding.amount : '0', currency: deposit.currency, method: moneyIn ? input.method : null,
      posOpeningEntryId: moneyIn ? attempt?.openingId : null, transferReference: moneyIn ? attempt?.reference : null,
      salonWamdMobileSnapshot: moneyIn ? attempt?.salonMobile : null,
    }, {
      appointmentId: id, customerId: deposit.customerId, collectingBranchId: deposit.collectingBranchId,
      currentBookingBranchId: current.branchId, initiatorId: actorId, purpose: input.action, status: eventKind,
      beforeLiability: fromMinor(remaining, deposit.currency),
      afterLiability: fromMinor(moneyIn ? remaining + delta : remaining, deposit.currency),
    }, accountId ? { date: new Intl.DateTimeFormat('sv-SE', { timeZone: booking.timeZone }).format(now),
      tenderAccountId: accountId, originalAdvanceAccountId: source?.advanceAccountId ?? undefined } : undefined)
    if (request.issue) return bookingSuccess({ approvalId: eventId, version: deposit.version }, 201)
    const nextState = waiver ? 'zero' : input.action === 'decrease' ? 'refund_due' : 'held'
    await tx.update(serviceDeposits).set({ state: nextState, version: deposit.version + 1, updatedAt: now,
      ...(moneyIn && { collected: fromMinor(collected + delta, deposit.currency) }) }).where(where)
    return bookingSuccess({ id: eventId, state: nextState, version: deposit.version + 1 })
  })
  return { response, notify }
}
