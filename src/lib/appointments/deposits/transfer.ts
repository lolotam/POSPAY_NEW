import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { serviceDeposits } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { fromMinor } from '@/lib/money/money'
import { readDepositLiability } from './liability'
import { appendDepositEvent } from './posting'

/** The caller already holds the appointment key and has re-authorised both branches. */
export async function recordDepositMove(tx: TenantDb, context: {
  tenantId: string; appointmentId: string; from: string; to: string; actorId: string; key: string; now: Date
}) {
  const { tenantId, appointmentId, from, to, actorId, key, now } = context
  if (from === to) return
  const [deposit] = await tx.select().from(serviceDeposits).where(and(
    eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.appointmentId, appointmentId),
  )).for('update')
  if (!deposit) return
  const { facts, remaining } = await readDepositLiability(tx, deposit)
  const liability = fromMinor(remaining, deposit.currency)
  await appendDepositEvent(tx, {
    id: randomUUID(), operationId: key, tenantId, depositId: deposit.id, sequence: (facts.at(-1)?.sequence ?? 0) + 1,
    kind: 'move', amount: '0', currency: deposit.currency, actorId, actorKind: 'staff', occurredAt: now,
    branchId: to, fromBranchId: from, toBranchId: to, postingState: 'not_applicable',
  }, {
    appointmentId, customerId: deposit.customerId, collectingBranchId: deposit.collectingBranchId,
    currentBookingBranchId: to, initiatorId: actorId, status: deposit.state, purpose: 'booking_branch_move',
    beforeLiability: liability, afterLiability: liability,
  })
  await tx.update(serviceDeposits).set({ version: deposit.version + 1, updatedAt: now })
    .where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id)))
}
