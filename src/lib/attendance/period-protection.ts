import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { TenantDb } from '@/lib/db/tenant-context'

type Period = { from: string; to: string }

// Take the barrier in a separate statement, before user or payroll locks.
// The following READ COMMITTED statement must see changes committed while waiting.
export async function lockAttendancePeriods(tx: TenantDb, tenantId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${'attendance-payroll:' + tenantId}, 0))`)
}

export async function lockPayrollPeriods(tx: TenantDb, tenantId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'attendance-payroll:' + tenantId}, 0))`)
}

// Call under the exclusive barrier, in a fresh statement after any wait.
// A formal reversal may release its own run and unpaid submissions only.
// Payment evidence and independent closures still protect the affected people.
export async function payrollRunProtected(tx: TenantDb, tenantId: string,
  period: { payrollYear: number; payrollMonth: number }, users: readonly string[], reversingId?: string) {
  const { payrollYear: year, payrollMonth: month } = period
  if (month < 1 || month > 12 || year < 1 || year > 9999) return true
  const start = sql`make_date(${year}, ${month}, 1)`
  const result = await tx.execute<{ blocked: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM payroll_runs r
      WHERE r.tenant_id = ${tenantId} AND r.status IN ('processing', 'completed')
        AND r.id IS DISTINCT FROM ${reversingId ?? null}::uuid
        AND ((r.payroll_year = ${year} AND r.payroll_month = ${month})
          OR r.payroll_month NOT BETWEEN 1 AND 12 OR r.payroll_year NOT BETWEEN 1 AND 9999)
    ) OR EXISTS (
      SELECT 1 FROM salary_slips s
      WHERE s.tenant_id = ${tenantId} AND s.user_id = ANY(${sql.param(users)}::uuid[])
        AND ((s.start_date < ${start} + interval '1 month' AND s.end_date >= ${start})
          OR (s.payroll_year = ${year} AND s.payroll_month = ${month}) OR s.start_date > s.end_date)
        AND (s.paid_at IS NOT NULL OR s.start_date > s.end_date
          OR (s.status = 'submitted' AND (${reversingId ?? null}::uuid IS NULL
            OR s.payroll_run_id IS DISTINCT FROM ${reversingId ?? null}::uuid)))
    ) AS blocked`)
  return result.rows[0]?.blocked !== false
}

const date = z.iso.date()

export async function periodsProtected(tx: TenantDb, tenantId: string, userId: string, ranges: readonly Period[]) {
  if (!ranges.length || ranges.some(({ from, to }) =>
    !date.safeParse(from).success || !date.safeParse(to).success || from > to)) return true
  // Departments and employment types are mutable. Without a historical exclusion
  // snapshot, even a filtered processing run may cover this employee.
  const result = await tx.execute<{ blocked: boolean }>(sql`
    WITH affected AS (
      SELECT "from" AS first_day, "to" AS last_day,
        extract(year from "from") * 100 + extract(month from "from") AS first_month,
        extract(year from "to") * 100 + extract(month from "to") AS last_month
      FROM jsonb_to_recordset(${JSON.stringify(ranges)}::jsonb) AS periods("from" date, "to" date)
    ), subject AS (
      SELECT id FROM employee_profiles WHERE tenant_id = ${tenantId} AND user_id = ${userId}
    )
    SELECT (SELECT count(*) FROM subject) <> 1 OR EXISTS (
      SELECT 1 FROM payroll_runs r JOIN affected a ON
        (r.payroll_year * 100 + r.payroll_month BETWEEN a.first_month AND a.last_month
          OR r.payroll_month NOT BETWEEN 1 AND 12 OR r.payroll_year NOT BETWEEN 1 AND 9999)
      WHERE r.tenant_id = ${tenantId} AND r.status IN ('processing','completed')
    ) OR EXISTS (
      SELECT 1 FROM salary_slips s
      LEFT JOIN payroll_runs r ON r.tenant_id = ${tenantId} AND r.id = s.payroll_run_id
      JOIN affected a ON (s.start_date <= a.last_day AND s.end_date >= a.first_day
        OR (s.payroll_year * 100 + s.payroll_month BETWEEN a.first_month AND a.last_month
          AND (s.payroll_year <> extract(year from s.start_date) OR s.payroll_month <> extract(month from s.start_date)))
        OR s.start_date > s.end_date)
      WHERE s.tenant_id = ${tenantId}
        AND (s.user_id = ${userId} OR s.employee_profile_id IN (SELECT id FROM subject))
        AND (s.status = 'submitted' OR s.paid_at IS NOT NULL OR s.start_date > s.end_date
          OR s.user_id <> ${userId} OR s.employee_profile_id NOT IN (SELECT id FROM subject)
          OR s.payroll_month NOT BETWEEN 1 AND 12 OR s.payroll_year NOT BETWEEN 1 AND 9999
          OR s.payroll_year <> extract(year from s.start_date) OR s.payroll_month <> extract(month from s.start_date)
          OR (s.payroll_run_id IS NOT NULL AND (r.id IS NULL OR r.payroll_year <> s.payroll_year
            OR r.payroll_month <> s.payroll_month OR r.status IN ('processing','completed'))))
    ) AS blocked`)
  return result.rows[0]?.blocked !== false
}

export async function manualPeriodProtected(tx: TenantDb, tenantId: string, userId: string, branchId: string,
  start: Date, end: Date, startDay: string, endDay: string) {
  // Retain both original calendar dates even when the branch changed zone.
  const affected = await tx.execute<Period>(sql`
    SELECT working_date::text AS "from", end_date::text AS "to"
    FROM attendance_occurrences
    WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND branch_id = ${branchId}
      AND cancelled_at IS NULL AND (working_date IN (${startDay}, ${endDay})
      OR (starts_at < ${end.toISOString()} AND ends_at > ${start.toISOString()}))`)
  return periodsProtected(tx, tenantId, userId, [
    startDay <= endDay ? { from: startDay, to: endDay } : { from: endDay, to: startDay },
    ...affected.rows,
  ])
}
