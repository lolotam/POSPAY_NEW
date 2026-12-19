import { createHash } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { canonicalLockId } from '@/lib/payments/gateways/sale-lock'
import { NextResponse } from 'next/server'
import { gatewayTransactions, posOpeningEntries, posProfileUsers, posProfiles, serviceAppointments, serviceDeposits,
  serviceDepositWork } from '@/lib/db/schema'
import type { TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, runIdempotentWrite } from '@/lib/idempotency/server'
import { lockBookingStaffKey } from '../booking/transaction'
import { authorizeDepositBranches, type DepositPurpose } from './access'

export const depositWriteScopes = {
  terms: 'service-deposit:terms',
  collect: 'service-deposit:collect',
  refund: 'service-deposit:refund',
  selectRefund: 'service-deposit:select-refund',
  confirmRefund: 'service-deposit:confirm-refund',
  reconcileRefund: 'service-deposit:reconcile-refund',
  disposition: 'service-deposit:disposition',
  adjustment: 'service-deposit:adjustment',
  approval: 'service-deposit:approval',
  link: 'service-deposit:link',
  waitlistJoin: 'service-waitlist:join',
  waitlistPromote: 'service-waitlist:promote',
  waitlistMessage: 'service-waitlist:message',
} as const

function canonicalDepositUuid(id: string) {
  const value = canonicalLockId(id)
  const unwrapped = value.startsWith('{') && value.endsWith('}') ? value.slice(1, -1) : value
  if (!/^[a-f0-9]{4}(?:-?[a-f0-9]{4}){7}$/.test(unwrapped)) throw new Error('DEPOSIT_INVALID_UUID')
  const digits = unwrapped.replaceAll('-', '')
  return [digits.slice(0, 8), digits.slice(8, 12), digits.slice(12, 16),
    digits.slice(16, 20), digits.slice(20)].join('-')
}

// Follow docs/pospay/LOCK_ORDER.md (#332). Set the booking lock timeout before the first lock.
export async function lockServiceDeposit(tx: Pick<TenantDb, 'execute'>, tenantId: string, appointmentId: string) {
  const key = createHash('sha256').update(
    `pospay:service-deposit:${canonicalDepositUuid(tenantId)}:${canonicalDepositUuid(appointmentId)}`,
  ).digest()
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${key.readInt32BE(0)}, ${key.readInt32BE(4)}) /* service-deposit */`)
}

/** Existing appointments: staff key first, deposit key second, then validate the staff hint. */
export async function lockAppointmentDeposit(tx: TenantDb, tenantId: string, appointmentId: string) {
  const where = and(eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.id, appointmentId))
  const readStaff = async () => (await tx.select({ staffId: serviceAppointments.staffUserId })
    .from(serviceAppointments).where(where))[0]?.staffId
  const staffId = await readStaff()
  if (!staffId) throw new Error('DEPOSIT_CHANGED')
  await lockBookingStaffKey(tx, tenantId, staffId)
  await lockServiceDeposit(tx, tenantId, appointmentId)
  if (await readStaff() !== staffId) throw new Error('DEPOSIT_CHANGED')
}

export async function hasDepositProviderReview(tx: TenantDb, tenantId: string, depositId: string) {
  const [review] = await tx.select({ id: gatewayTransactions.id }).from(gatewayTransactions).where(and(
    eq(gatewayTransactions.tenantId, tenantId), eq(gatewayTransactions.depositId, depositId),
    eq(gatewayTransactions.reviewRequired, true),
  )).limit(1)
  return Boolean(review)
}

export async function hasUncertainDepositCheckout(tx: TenantDb, tenantId: string, depositId: string) {
  const [work] = await tx.select({ id: serviceDepositWork.id }).from(serviceDepositWork)
    .innerJoin(gatewayTransactions, and(eq(gatewayTransactions.tenantId, tenantId),
      eq(gatewayTransactions.id, serviceDepositWork.gatewayTransactionId)))
    .where(and(eq(serviceDepositWork.tenantId, tenantId), eq(gatewayTransactions.depositId, depositId),
      inArray(gatewayTransactions.status, ['pending', 'cancelled']), eq(serviceDepositWork.kind, 'link_create'),
      inArray(serviceDepositWork.state, ['processing', 'unknown'])))
    .limit(1)
  return Boolean(work)
}

/** Use for cash and terminal receipts before acquiring the deposit key. */
export async function lockDepositOpening(tx: TenantDb, input: {
  tenantId: string; branchId: string; openingId: string; profileId: string; userId: string
}) {
  const { tenantId, branchId, openingId, profileId, userId } = input
  const [opening] = await tx.select({ id: posOpeningEntries.id }).from(posOpeningEntries).where(and(
    eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.branchId, branchId),
    eq(posOpeningEntries.id, openingId), eq(posOpeningEntries.posProfileId, profileId),
    eq(posOpeningEntries.userId, userId), eq(posOpeningEntries.status, 'open'),
  )).for('update')
  if (!opening) return null
  const [register] = await tx.select({ id: posProfiles.id }).from(posProfiles)
    .innerJoin(posProfileUsers, and(eq(posProfileUsers.tenantId, tenantId),
      eq(posProfileUsers.posProfileId, profileId), eq(posProfileUsers.userId, userId)))
    .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.branchId, branchId),
      eq(posProfiles.id, profileId), eq(posProfiles.status, 'active'))).for('share')
  return register ? opening : null
}

/** Re-read after the appointment locks. Null expected version means no deposit exists yet. */
export async function readLockedDeposit(tx: TenantDb, input: {
  tenantId: string; appointmentId: string; expectedVersion: number | null
}) {
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, input.tenantId), eq(serviceDeposits.appointmentId, input.appointmentId),
  )).for('update')
  if ((deposit?.version ?? null) !== input.expectedVersion) throw new Error('DEPOSIT_CHANGED')
  return deposit ?? null
}

type DepositWrite = {
  session: TenantSessionContext
  appointmentId: string
  key: string
  action: Exclude<keyof typeof depositWriteScopes, `waitlist${string}`>
  purpose: DepositPurpose
  intent: unknown
  branchId: string
  refundId?: string
}

/** Resolve branch and expected version again under the business locks inside write. */
export async function writeDepositReceipt(tx: TenantDb, input: DepositWrite, write: () => Promise<NextResponse>) {
  const { session, action, key, intent, purpose, branchId } = input
  const { tenantId } = session.user
  const appointmentId = canonicalDepositUuid(input.appointmentId)
  const failure = (code: string, status: number) => NextResponse.json({ code }, {
    status, headers: { 'Cache-Control': 'private, no-store' },
  })
  async function authorize(operationBranch: string) {
    const [current] = await tx.select({ branchId: serviceAppointments.branchId }).from(serviceAppointments).where(and(
      eq(serviceAppointments.tenantId, tenantId), eq(serviceAppointments.id, appointmentId),
    ))
    return current && authorizeDepositBranches(tx, session, purpose,
      purpose === 'payout' && input.refundId ? [operationBranch] : [current.branchId, operationBranch])
  }
  const access = await authorize(branchId)
  if (!access) return failure('NOT_FOUND', 404)
  const scope = depositWriteScopes[action]
  const routeResources = { appointmentId, ...(input.refundId && { refundId: input.refundId }) }
  const response = await runIdempotentWrite(tx, {
    tenantId, key, scope, userId: access.actor.id, membershipId: access.actor.membershipId,
    membershipActive: true, routeResources, requestHash: hashRequest(scope, routeResources, intent),
  }, write, {
    scope: access.scope,
    resourceIdFromBody: () => appointmentId,
    operationBranch: () => branchId,
    authorizeReplay: async evidence => {
      if (evidence.resourceId !== appointmentId || !evidence.branchId || !await authorize(evidence.branchId)) {
        return failure('REPLAY_FORBIDDEN', 403)
      }
      return null
    },
  })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
