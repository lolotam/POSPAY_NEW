import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { leaveAllowances, leaveMovements } from '@/lib/db/schema'
import type { Adjustment, Opening } from '@/lib/validation/schemas/leave'
import { failure, leaveWrite, paginate } from './http'
import { and, eq, sql } from 'drizzle-orm'
import { eligibleEmployee, resolveActor } from '@/lib/attendance/access'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { companyHR, startLeaveChange, finishLeaveLocks, lockAllowances, personalBranches, type AnnualKey } from './access'
import { findLeaveType } from './types'

export function yearSlices(days: readonly string[]) {
  const counts = new Map<number, number>()
  for (const date of days) {
    const year = Number(date.slice(0, 4))
    counts.set(year, (counts.get(year) ?? 0) + 1)
  }
  return [...counts].sort(([a], [b]) => a - b).map(([year, days]) => ({ year, days }))
}

function quantity(value: string) {
  const result = Number(value)
  if (!Number.isSafeInteger(result) || result < 0) throw new Error('INVALID_BALANCE')
  return result
}

// One snapshot for the opening, movement revision and pending claims. No
// pending claim enters the signed ledger. Never coerce an unset opening to zero.
export async function balance(tx: TenantDb, tenantId: string, { userId, typeId, year }: AnnualKey) {
  const { rows: [row] } = await tx.execute<{
    id: string | null; opening: number | null; available: string | null; movements: string; pending: string
  }>(sql`
    SELECT a.id, a.opening_days AS opening, (a.opening_days + coalesce(sum(m.delta_days),0))::text AS available,
      coalesce(string_agg(m.id::text, ',' ORDER BY m.recorded_at,m.id),'') AS movements,
      (SELECT count(*)::text FROM leave_dates d JOIN leave_requests r
         ON r.tenant_id=d.tenant_id AND r.id=d.request_id AND r.user_id=d.user_id
       WHERE d.tenant_id=${tenantId} AND d.user_id=${userId} AND r.type_id=${typeId}
         AND r.state='pending' AND d.active AND extract(year FROM d.day)=${year}) AS pending
    FROM (SELECT 1) seed LEFT JOIN leave_allowances a ON a.tenant_id=${tenantId}
      AND a.user_id=${userId} AND a.type_id=${typeId} AND a.calendar_year=${year}
    LEFT JOIN leave_movements m ON m.tenant_id=a.tenant_id AND m.allowance_id=a.id
    GROUP BY a.id,a.opening_days`)
  const revision = row.id && createHash('sha256').update(JSON.stringify([row.id, row.opening, row.movements])).digest('hex')
  return { id: row.id, opening: row.opening, revision, pending: quantity(row.pending),
    available: row.available === null ? null : quantity(row.available) }
}

export async function allowanceProjection(tx: TenantDb, session: TenantSessionContext, key: AnnualKey) {
  const actor = await resolveActor(tx, session)
  if (!actor) return null
  const { tenantId } = session.user
  if (actor.id === key.userId) {
    if (!(await personalBranches(tx, session)).length) return null
  } else if (!await companyHR(tx, session) || !await eligibleEmployee(tx, tenantId, key.userId)) return null
  const type = await findLeaveType(tx, tenantId, key.typeId, true)
  if (!type) return null
  return { ...key, type, ...await balance(tx, tenantId, key) }
}

// Caller already holds the user and earlier resource locks. Test each year
// independently, including unpaid types. No cross-year or cross-type netting.
export async function checkSlices(tx: TenantDb, tenantId: string, userId: string, typeId: string,
  slices: { year: number; days: number }[]) {
  if (!slices.length || new Set(slices.map(s => s.year)).size !== slices.length) return false
  const keys = slices.map(({ year }) => ({ userId, typeId, year }))
  await lockAllowances(tx, tenantId, keys)
  for (const { year, days } of slices) {
    if (!Number.isSafeInteger(days) || days <= 0) return false
    const { available } = await balance(tx, tenantId, { userId, typeId, year })
    if (available === null || available < days) return false
  }
  return true
}

// A cancellation reverses only the original debit, including its year and
// allowance identity. The unique movement key also rejects concurrent credits.
export async function movementPlan(tx: TenantDb, tenantId: string, key: AnnualKey, requestId: string,
  change: { kind: 'debit'; days: number } | { kind: 'credit' }) {
  await lockAllowances(tx, tenantId, [key])
  const { id, available } = await balance(tx, tenantId, key)
  if (!id || available === null) return null
  const { rows } = await tx.execute<{ kind: string; days: number }>(sql`
    SELECT kind, delta_days AS days FROM leave_movements
    WHERE tenant_id=${tenantId} AND allowance_id=${id} AND request_id=${requestId}`)
  const debit = rows.find(r => r.kind === 'debit')
  if (rows.some(r => r.kind === 'credit')) return null
  if (change.kind === 'credit' ? !debit : debit || change.days <= 0 || !Number.isSafeInteger(change.days)) return null
  const deltaDays = change.kind === 'credit' ? -debit!.days : -change.days
  const balanceAfter = available + deltaDays
  if (!Number.isSafeInteger(balanceAfter) || balanceAfter < 0) return null
  return { allowanceId: id, calendarYear: key.year, requestId, deltaDays, balanceBefore: available, balanceAfter }
}

export async function movementHistory(tx: TenantDb, tenantId: string, userId: string, allowanceId: string | null, hr = false) {
  if (!allowanceId) return []
  // Use the actual cancellation audit even if several writes shared a millisecond.
  const result = await tx.execute<{ id: string }>(sql`
    SELECT m.id,m.kind,m.delta_days AS "deltaDays",m.calendar_year AS "calendarYear",m.reason,
      m.recorded_at AS "recordedAt",${hr ? sql`m.actor_id AS "actorId",` : sql``}
      CASE WHEN m.kind='credit' THEN m.delta_days END AS "daysReturned",
      (entry->>'balanceBefore')::float8 AS "balanceBefore", (entry->>'balanceAfter')::float8 AS "balanceAfter"
    FROM leave_movements m LEFT JOIN LATERAL (
      SELECT item AS entry FROM activity_logs l, jsonb_array_elements(l.metadata->'movements') item
      WHERE l.tenant_id=m.tenant_id AND l.entity_type='leave_request' AND l.entity_id=m.request_id
        AND item->>'movementId'=m.id::text LIMIT 1
    ) audit ON true
    WHERE m.tenant_id=${tenantId} AND m.user_id=${userId} AND m.allowance_id=${allowanceId}
    ORDER BY m.recorded_at,m.id`)
  return result.rows
}

export async function readAllowance(tx: TenantDb, session: TenantSessionContext,
  query: AnnualKey & { cursor?: string; pageSize?: number }) {
  const auth = await companyHR(tx, session)
  if (!auth) return failure('LEAVE_FORBIDDEN', 403)
  const { tenantId } = session.user
  const { userId, typeId, year } = query
  const summary = await allowanceProjection(tx, session, { userId, typeId, year })
  if (!summary) return failure('LEAVE_UNAVAILABLE', 404)
  const history = await movementHistory(tx, tenantId, userId, summary.id, true)
  const filters = { ...query, revision: summary.revision }
  const page = paginate(history, tenantId, auth.actor.id, 'leave.history', filters)
  if (!page) return failure('INVALID_CURSOR', 400)
  return NextResponse.json({ ...summary, history: page.items, nextCursor: page.nextCursor })
}

const denied = () => failure('LEAVE_FORBIDDEN', 403)
const stale = () => failure('STALE_VERSION', 409)
export async function adjustAllowance(tx: TenantDb, session: TenantSessionContext, id: string, input: Adjustment, key: string) {
  if (!await companyHR(tx, session)) return denied()
  const a = leaveAllowances
  const [row] = await tx.select({ userId: a.userId, typeId: a.typeId, year: a.calendarYear }).from(a)
    .where(and(eq(a.tenantId, session.user.tenantId), eq(a.id, id)))
  if (!row) return failure('BALANCE_UNSET', 409)
  return editBalance(tx, session, row, { ...input, id }, key)
}

export function openAllowance(tx: TenantDb, session: TenantSessionContext, input: Opening, key: string) {
  const { userId, typeId, year } = input
  return editBalance(tx, session, { userId, typeId, year }, input, key)
}

async function editBalance(tx: TenantDb, session: TenantSessionContext, annual: AnnualKey,
  input: Opening | (Adjustment & { id: string }), key: string) {
  const { userId, typeId, year } = annual
  const { tenantId } = session.user
  const auth = await companyHR(tx, session, userId)
  if (!auth || !await startLeaveChange(tx, tenantId, [auth.actor.id, userId], false)) return denied()
  const { actor, scope } = auth
  const fresh = async () => {
    const current = await companyHR(tx, session, userId)
    return current?.actor.id === actor.id && current.actor.membershipId === actor.membershipId
  }
  if (!await fresh()) return denied()
  const operation = 'id' in input ? 'leave.adjustment.v1' : 'leave.allowance.v1'
  return leaveWrite(tx, actor, { tenantId, operation, key, resources: { userId, typeId,
    ...('id' in input ? { allowanceId: input.id } : {}) }, intent: input }, {
    scope, authorizeReplay: async stored => stored.resourceId && await fresh()
      && (await balance(tx, tenantId, annual)).id === stored.resourceId ? null : denied(),
  }, async audit => {
    const now = new Date(await finishLeaveLocks(tx, tenantId, { types: [typeId], allowances: [annual] }))
    if (!await fresh()) return denied()
    const type = await findLeaveType(tx, tenantId, typeId, true)
    if (!type) return failure('LEAVE_UNAVAILABLE', 404)
    const before = await balance(tx, tenantId, annual)
    if ('id' in input) {
      if (before.id !== input.id || before.available === null) return failure('BALANCE_UNSET', 409)
      if (before.revision !== input.expectedRevision) return stale()
      const after = before.available + input.deltaDays
      if (after < 0 || !Number.isSafeInteger(after)) return failure('INSUFFICIENT_DAYS', 409)
      const [movement] = await tx.insert(leaveMovements).values({
        tenantId, userId, typeId, calendarYear: year, allowanceId: input.id, actorId: actor.id,
        kind: 'adjust', deltaDays: input.deltaDays, reason: input.reason, recordedAt: now,
      }).returning({ id: leaveMovements.id })
      await audit({ action: 'create', entityType: 'leave_movement', entityId: movement.id, createdAt: now,
        metadata: { ...annual, allowanceId: input.id, deltaDays: input.deltaDays, balanceBefore: before.available, balanceAfter: after } })
    } else {
      if (type.retired || before.id) return stale()
      const [row] = await tx.insert(leaveAllowances).values({ tenantId, userId, typeId, calendarYear: year,
        openingDays: input.openingDays, createdBy: actor.id, createdAt: now }).onConflictDoNothing().returning()
      if (!row) return stale()
      await audit({ action: 'create', entityType: 'leave_allowance', entityId: row.id, createdAt: now, metadata: { ...input } })
    }
    const { id, revision, available } = await balance(tx, tenantId, annual)
    return NextResponse.json({ id, revision, available })
  })
}
