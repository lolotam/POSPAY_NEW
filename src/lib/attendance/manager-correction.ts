import { NextResponse } from 'next/server'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { branchFilter, loadBranchScope, type BranchScope } from '@/lib/branches/scope'
import { loadBranchStaff } from '@/lib/branches/staff'
import { accountTenants, activities, branches, employeeProfiles, tenants, users } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'
import { covers, eligibleEmployee, refuse, resolveActor } from './access'
import { calendar } from './clock'
import { isAttendanceEnabledFor } from './enablement'
import { branchFields, openInterval } from './history'
import { failure } from './http'

export async function correctionOptions(tx: TenantDb, session: TenantSessionContext, requestScope: BranchScope,
  { branchId, employeeUserId }: { branchId?: string; employeeUserId?: string }) {
  const { tenantId } = session.user
  const actor = await resolveActor(tx, session)
  if (!actor || actor.id === employeeUserId || (await requireFreshPermission(tx, {
    userId: actor.id, accountId: actor.accountId, permission: 'manageEmployees',
  })).kind !== 'granted') return failure(refuse('CORRECTION_FORBIDDEN', 403))

  const scope = await loadBranchScope(tx, tenantId, actor.id)
  const rows = await tx.select({ branch: branchFields, activityId: activities.id,
    branchTimeZone: branches.timezone, tenantTimeZone: tenants.timezone })
    .from(branches)
    .innerJoin(tenants, eq(tenants.id, branches.tenantId))
    .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId)))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true), eq(activities.isActive, true),
      branchId ? eq(branches.id, branchId) : and(branchFilter(scope, branches.id), branchFilter(requestScope, branches.id))))
    .orderBy(branches.code, branches.id)
  const options = rows.filter(row => isAttendanceEnabledFor({ tenantId, activityId: row.activityId }))
    .map(row => ({ ...row.branch, timeZone: resolveEffectiveTimeZone(row) }))
  if (!branchId) return NextResponse.json({ branches: options })
  const [branch] = options
  if (!branch) return failure(refuse('BRANCH_UNAVAILABLE', 404))
  if (!covers(scope, branchId) || !covers(requestScope, branchId)) return failure(refuse('BRANCH_FORBIDDEN', 403))

  if (!employeeUserId) {
    const staff = (await loadBranchStaff(tx, tenantId, branchId)).filter(person => person.id !== actor.id)
    // Count inactive duplicates too, as in resolveActor. Do this in one
    // statement for the picker instead of issuing queries per employee.
    const eligible = staff.length ? await tx.select({ id: users.id }).from(users)
      .innerJoin(employeeProfiles, and(eq(employeeProfiles.tenantId, tenantId),
        eq(employeeProfiles.userId, users.id), eq(employeeProfiles.employmentStatus, 'active')))
      .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true), inArray(users.id, staff.map(person => person.id)),
        sql`(${users.accountId} IS NULL OR (
          (SELECT count(*) FROM ${users} AS linked WHERE linked.tenant_id = ${tenantId}
            AND linked.account_id = ${users.accountId}) = 1
          AND (SELECT count(*) = 1 AND bool_and(m.is_active) FROM ${accountTenants} AS m
            WHERE m.tenant_id = ${tenantId} AND m.account_id = ${users.accountId})
        ))`)) : []
    const ids = new Set(eligible.map(row => row.id))
    const employees = staff.filter(person => ids.has(person.id)).map(({ id, fullName }) => ({ id, fullName }))
    return NextResponse.json({ branchId, employees })
  }
  if (!await eligibleEmployee(tx, tenantId, employeeUserId) ||
      !covers(await loadBranchScope(tx, tenantId, employeeUserId), branchId)) {
    return failure(refuse('EMPLOYEE_UNAVAILABLE', 404))
  }
  const open = await openInterval(tx, tenantId, employeeUserId)
  const clock = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp()::text AS instant`)
  const serverNow = new Date(clock.rows[0]?.instant)
  if (!Number.isFinite(serverNow.getTime())) return failure(refuse('CLOCK_UNAVAILABLE', 503))
  const { timeZone } = branch
  const businessDate = calendar({ occurredAt: serverNow, timeZone }).localDate
  const selection = { branchId, employeeUserId, timeZone, serverNow, businessDate }
  if (open && open.branchId !== branchId) return NextResponse.json({
    ...selection, allowedActions: [], expectedAttendanceId: null, reason: 'ASSISTANCE_REQUIRED',
  })
  return NextResponse.json({ ...selection, allowedActions: [open ? 'clock_out' : 'clock_in'], expectedAttendanceId: open?.id ?? null })
}
