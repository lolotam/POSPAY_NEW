import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { eligibleEmployee, resolveActor } from '@/lib/attendance/access'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { companyHR, lockAllowances, personalBranches, type AnnualKey } from './access'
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
