/** Local salon 4.9 browser fixture. Run with DATABASE_URL and E2E_SALON_PASSWORD. */
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { readAttendanceFacts } from '@/lib/attendance/results'
import { previewRoster, writeRoster } from '@/lib/attendance/roster'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { openAllowance } from '@/lib/leave/allowances'
import { changeGrant } from '@/lib/leave/approval-grants'
import { branchCalendar } from '@/lib/leave/calendar'
import { decideLeave } from '@/lib/leave/decisions'
import { decideOvertime, overtimeSource } from '@/lib/leave/overtime'
import { previewLeave, submitLeave } from '@/lib/leave/requests'
import { createType } from '@/lib/leave/types'

const tenantId = 'e2e49000-0000-4000-8000-000000000001'
const activityId = 'e2e49000-0000-4000-8000-000000000002'
const branchId = 'e2e49000-0000-4000-8000-000000000003'
const secondBranchId = 'e2e49000-0000-4000-8000-000000000004'
const payrollId = 'e2e49000-0000-4000-8000-000000000010'
const slug = 'salon-49-e2e'
const timeZone = 'Asia/Kuwait'
const typeName = 'Annual Leave'
const people = {
  OWNER_EMAIL: { id: 'e2e49000-0000-4000-8000-000000000005', email: 'owner@salon49-e2e.test', fullName: 'Salon Owner', role: 'owner' },
  APPROVER_EMAIL: { id: 'e2e49000-0000-4000-8000-000000000006', email: 'approver@salon49-e2e.test', fullName: 'Salon Approver', role: 'manager' },
  HR_EMAIL: { id: 'e2e49000-0000-4000-8000-000000000007', email: 'hr@salon49-e2e.test', fullName: 'Salon HR Manager', role: 'hr_manager' },
  EMP_EMAIL: { id: 'e2e49000-0000-4000-8000-000000000008', email: 'employee@salon49-e2e.test', fullName: 'Salon Stylist', role: 'cashier' },
  SECOND_EMP_EMAIL: { id: 'e2e49000-0000-4000-8000-000000000009', email: 'assistant@salon49-e2e.test', fullName: 'Salon Assistant', role: 'cashier' },
} as const
const owner = session(people.OWNER_EMAIL.id)
const approver = session(people.APPROVER_EMAIL.id)
const hr = session(people.HR_EMAIL.id)
const employee = session(people.EMP_EMAIL.id)
const staff = [
  { userId: employee.user.id, branchId },
  { userId: people.SECOND_EMP_EMAIL.id, branchId: secondBranchId },
]

class FixtureError extends Error {}

function session(id: string) {
  return { user: { tenantId, id } }
}

function required(name: 'DATABASE_URL' | 'E2E_SALON_PASSWORD') {
  const value = process.env[name]
  if (!value) throw new FixtureError(name + ' must be set')
  return value
}

async function result<T>(response: Response, operation: string): Promise<T> {
  if (!response.ok) {
    const { code } = await response.json()
    const detail = typeof code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(code) ? ` ${code}` : ''
    throw new FixtureError(`${operation} failed (${response.status})${detail}`)
  }
  return response.json()
}

async function seedCompany(tx: TenantDb, password: string) {
  await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('app.branch_ids', '*', true)`)
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${slug}, 0))`)
  await tx.insert(schema.tenants).values({
    id: tenantId, name: 'Salon 4.9 E2E', slug, email: people.OWNER_EMAIL.email, businessType: 'salon',
    timezone: timeZone, currency: 'KWD', setupCompletedAt: new Date(),
  }).onConflictDoNothing({ target: schema.tenants.id })

  await tx.execute(sql`SET LOCAL ROLE app_user`)
  // Both active branches use the attendance-enabled salon activity.
  await tx.insert(schema.activities).values({
    id: activityId, tenantId, name: 'Salon', businessType: 'salon', isDefault: true,
  }).onConflictDoNothing({ target: schema.activities.id })
  await tx.insert(schema.branches).values([
    { id: branchId, tenantId, activityId, name: 'Kuwait branch', code: 'KW', timezone: timeZone, isDefault: true },
    { id: secondBranchId, tenantId, activityId, name: 'Salmiya branch', code: 'SL', timezone: timeZone },
  ]).onConflictDoNothing({ target: schema.branches.id })

  const [previous] = await tx.select({ hash: schema.users.passwordHash }).from(schema.users)
    .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, owner.user.id)))
  const passwordHash = previous && await bcrypt.compare(password, previous.hash)
    ? previous.hash : await bcrypt.hash(password, 10)
  await tx.insert(schema.users).values(Object.values(people).map(person => ({
    ...person, tenantId, passwordHash, accessMode: 'company' as const,
  }))).onConflictDoUpdate({
    target: schema.users.id, set: { passwordHash },
    setWhere: and(eq(schema.users.tenantId, tenantId), ne(schema.users.passwordHash, passwordHash)),
  })
  await tx.insert(schema.employeeProfiles).values(staff.map(({ userId }) => ({
    tenantId, userId, employmentStatus: 'active' as const,
  }))).onConflictDoNothing()
  await tx.insert(schema.attendancePolicies).values({
    tenantId, updatedBy: owner.user.id, version: 1, graceMinutes: 0, lookbackDays: 7,
  }).onConflictDoNothing()

  const grants = schema.leaveApprovalGrants
  const [grant] = await tx.select().from(grants)
    .where(and(eq(grants.tenantId, tenantId), eq(grants.userId, approver.user.id)))
  if (!grant?.enabled) {
    await result(await changeGrant(tx, owner, {
      userId: approver.user.id, enabled: true, expectedVersion: grant?.version ?? 0,
    }, randomUUID()), 'Grant leave and overtime approval')
  }
}

async function roster(tx: TenantDb, { userId, branchId }: typeof staff[number], date: string) {
  const occurrences = schema.attendanceOccurrences
  const match = and(eq(occurrences.tenantId, tenantId), eq(occurrences.userId, userId),
    eq(occurrences.branchId, branchId), eq(occurrences.workingDate, date), isNull(occurrences.cancelledAt))
  const [existing] = await tx.select().from(occurrences).where(match)
  if (existing) return existing

  const name = 'Salon day shift'
  const definitions = schema.attendanceShiftDefinitions
  const [definition] = await tx.select({ definitionId: definitions.id, version: definitions.version })
    .from(definitions).where(and(eq(definitions.tenantId, tenantId), eq(definitions.branchId, branchId),
      eq(definitions.name, name), eq(definitions.retired, false)))
  const { definitionId, version } = definition ?? await result<{ definitionId: string; version: number }>(
    await writeRoster(tx, owner, COMPANY_SCOPE, { key: randomUUID(), actorId: owner.user.id,
      shift: { branchId, name, startTime: '09:00', endTime: '17:00', retired: false, expectedVersion: 0 },
    }), 'Create salon shift')
  const intent = { action: 'publish' as const, branchId, definitionId, definitionVersion: version,
    date, userIds: [userId], offsets: [] }
  const { previewRevision } = await result<{ previewRevision: string }>(
    await previewRoster(tx, owner, COMPANY_SCOPE, intent), 'Preview roster')
  await result(await writeRoster(tx, owner, COMPANY_SCOPE, { key: randomUUID(), intent, previewRevision }), 'Publish roster')
  const [shift] = await tx.select().from(occurrences).where(match)
  if (!shift) throw new FixtureError('Published shift is missing')
  return shift
}

async function seedOvertimeVisit(tx: TenantDb, shift: typeof schema.attendanceOccurrences.$inferSelect) {
  const { userId, branchId, workingDate, startOffsetMinutes: offset, startsAt: clockInAt } = shift
  const clockOutAt = new Date(shift.endsAt.getTime() + 75 * 60_000)
  const wallTime = (at: Date) => new Date(at.getTime() + offset * 60_000).toISOString().slice(11, 23)
  const [record] = await tx.insert(schema.attendanceRecords).values({
    tenantId, branchId, userId,
    clockInAt, clockInLocalDate: workingDate, clockInLocalTime: wallTime(clockInAt),
    clockInTimezone: timeZone, clockInOffsetMinutes: offset,
    clockOutAt, clockOutLocalDate: workingDate, clockOutLocalTime: wallTime(clockOutAt),
    clockOutTimezone: timeZone, clockOutOffsetMinutes: offset,
  }).returning({ id: schema.attendanceRecords.id })
  await tx.insert(schema.attendanceWindowConsumptions).values((['clock_in', 'clock_out'] as const).map(action => {
    const at = action === 'clock_in' ? clockInAt : clockOutAt
    return { tenantId, branchId, userId, attendanceId: record.id, action, occurredAt: at, recordedAt: at,
      source: 'manual' as const, recordedBy: owner.user.id, reason: 'Salon overtime browser fixture',
      windowSeconds: 30, windowStart: at, windowEnd: new Date(at.getTime() + 30_000) }
  }))
  const { rows: [clock] } = await tx.execute<{ asOf: string }>(sql`
    SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "asOf"
  `)
  const facts = await readAttendanceFacts(tx, approver, COMPANY_SCOPE, {
    userId, branchId, from: workingDate, to: workingDate, asOf: clock.asOf,
  }, 'recorded')
  const fact = facts.find(row => row.occurrenceId === shift.id)
  if (!fact) throw new FixtureError('Overtime attendance fact is missing')
  const source = await overtimeSource(tx, fact)
  if (source.proposedMinutes !== 75) throw new FixtureError('Expected a 75-minute overtime candidate')
  return source.sourceRevision
}

function daysBefore(day: string, count: number) {
  return new Date(Date.parse(day) - count * 86_400_000).toISOString().slice(0, 10)
}

async function seedBalances(tx: TenantDb, typeId: string, year: number) {
  const allowances = schema.leaveAllowances
  for (const { userId } of staff) {
    const [existing] = await tx.select({ id: allowances.id }).from(allowances).where(and(
      eq(allowances.tenantId, tenantId), eq(allowances.userId, userId), eq(allowances.typeId, typeId), eq(allowances.calendarYear, year)))
    if (!existing) {
      await result(await openAllowance(tx, hr, { userId, typeId, year, openingDays: 20 }, randomUUID()), 'Open annual allowance')
    }
  }
}

async function requestLeave(tx: TenantDb, typeId: string, date: string, reason: string) {
  const input = { branchId, typeId, startDate: date, endDate: date, reason }
  const { previewRevision } = await result<{ previewRevision: string }>(
    await previewLeave(tx, employee, COMPANY_SCOPE, input), 'Preview leave request')
  return result<{ id: string; version: number }>(await submitLeave(tx, employee, COMPANY_SCOPE,
    { ...input, previewRevision }, randomUUID()), 'Submit leave request')
}

async function seedStation(tx: TenantDb) {
  const { today } = await branchCalendar(tx, tenantId, branchId)
  for (const person of staff) await roster(tx, person, today)

  const types = schema.leaveTypes
  const [existingType] = await tx.select({ id: types.id }).from(types)
    .where(and(eq(types.tenantId, tenantId), eq(types.name, typeName)))
  const { id: typeId } = existingType ?? await result<{ id: string }>(
    await createType(tx, hr, { name: typeName, paid: true }, randomUUID()), 'Create annual leave type')
  const year = Number(today.slice(0, 4))
  await seedBalances(tx, typeId, year)

  // The draft is inserted last in the same transaction as the original scenario.
  // Later runs add today's roster and current-year balances while retaining that scenario.
  const [draft] = await tx.select({ id: schema.payrollRuns.id }).from(schema.payrollRuns)
    .where(and(eq(schema.payrollRuns.tenantId, tenantId), eq(schema.payrollRuns.id, payrollId)))
  if (draft) return

  const yesterday = daysBefore(today, 1)
  const previousYear = Number(yesterday.slice(0, 4))
  if (previousYear !== year) await seedBalances(tx, typeId, previousYear)
  await roster(tx, staff[0], yesterday)
  const approved = await requestLeave(tx, typeId, yesterday, 'Salon E2E approved leave')
  await result(await decideLeave(tx, approver, COMPANY_SCOPE, approved.id,
    { action: 'approve', expectedVersion: approved.version }, randomUUID()), 'Approve leave and debit allowance')
  await requestLeave(tx, typeId, today, 'Salon E2E pending leave')

  await seedOvertimeVisit(tx, await roster(tx, staff[1], yesterday))
  const decided = await roster(tx, staff[0], daysBefore(today, 2))
  const sourceRevision = await seedOvertimeVisit(tx, decided)
  await result(await decideOvertime(tx, approver, COMPANY_SCOPE, decided.id,
    { action: 'approve', sourceRevision }, randomUUID()), 'Approve overtime')

  await tx.insert(schema.payrollRuns).values({
    id: payrollId, tenantId, runNo: 'SALON-49-E2E', payrollYear: year, payrollMonth: Number(today.slice(5, 7)),
    createdBy: hr.user.id, status: 'draft',
  })
}

async function main() {
  const connectionString = required('DATABASE_URL')
  const url = URL.parse(connectionString)
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new FixtureError('Use a local PostgreSQL fixture database')
  }
  const password = required('E2E_SALON_PASSWORD')
  const pool = new pg.Pool({ connectionString })
  try {
    await drizzle(pool, { schema }).transaction(async tx => {
      await seedCompany(tx, password)
      await seedStation(tx)
    })
    console.log('SLUG=' + slug)
    for (const [name, { email }] of Object.entries(people)) console.log(`${name}=${email}`)
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  // Database and connection errors can contain SQL parameters or credentials.
  console.error('Leave seed failed', error instanceof FixtureError ? error.message : 'Database or fixture error')
  process.exitCode = 1
})
