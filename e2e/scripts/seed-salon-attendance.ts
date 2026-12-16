/** Local salon 4.8 browser fixture. Run with DATABASE_URL and E2E_SALON_PASSWORD. */
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { changeArea } from '@/lib/attendance/area'
import { attendanceNavigation } from '@/lib/attendance/navigation'
import { previewRoster, writeRoster } from '@/lib/attendance/roster'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

const tenantId = 'e2e48000-0000-4000-8000-000000000001'
const activityId = 'e2e48000-0000-4000-8000-000000000002'
const branchId = 'e2e48000-0000-4000-8000-000000000003'
const ownerId = 'e2e48000-0000-4000-8000-000000000004'
const userId = 'e2e48000-0000-4000-8000-000000000005'
const slug = 'salon-48-e2e'
const ownerEmail = 'owner@salon48-e2e.test'
const employeeEmail = 'employee@salon48-e2e.test'
const timeZone = 'Asia/Kuwait'
const session = { user: { tenantId, id: ownerId } }

function required(name: 'DATABASE_URL' | 'E2E_SALON_PASSWORD') {
  const value = process.env[name]
  if (!value) throw new Error(name + ' must be set')
  return value
}

async function seedCompany(tx: TenantDb, password: string) {
  await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('app.branch_ids', '*', true)`)
  await tx.insert(schema.tenants).values({
    id: tenantId, name: 'Salon 4.8 E2E', slug, email: ownerEmail, businessType: 'salon',
    timezone: timeZone, currency: 'KWD', setupCompletedAt: new Date(),
  }).onConflictDoNothing({ target: schema.tenants.id })

  await tx.execute(sql`SET LOCAL ROLE app_user`)
  await tx.insert(schema.activities).values({
    id: activityId, tenantId, name: 'Salon', businessType: 'salon', isDefault: true,
  }).onConflictDoNothing({ target: schema.activities.id })
  await tx.insert(schema.branches).values({
    id: branchId, tenantId, activityId, name: 'Kuwait branch', code: 'KW', timezone: timeZone, isDefault: true,
  }).onConflictDoNothing({ target: schema.branches.id })
  const [previous] = await tx.select({ hash: schema.users.passwordHash }).from(schema.users)
    .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, ownerId)))
  const passwordHash = previous && await bcrypt.compare(password, previous.hash)
    ? previous.hash : await bcrypt.hash(password, 10)
  await tx.insert(schema.users).values([
    { id: ownerId, tenantId, email: ownerEmail, passwordHash, fullName: 'Salon Owner', role: 'owner', accessMode: 'company' },
    { id: userId, tenantId, email: employeeEmail, passwordHash, fullName: 'Salon Stylist', role: 'cashier', accessMode: 'company' },
  ]).onConflictDoUpdate({
    target: schema.users.id, set: { passwordHash }, setWhere: eq(schema.users.tenantId, tenantId),
  })
  await tx.insert(schema.employeeProfiles).values({ tenantId, userId, employmentStatus: 'active' }).onConflictDoNothing()

  // Exercise the same enablement, profile and fresh permission checks as the navigation API.
  const owner = await attendanceNavigation(tx, session, COMPANY_SCOPE)
  const employee = await attendanceNavigation(tx, { user: { tenantId, id: userId } }, COMPANY_SCOPE)
  if (!owner?.settings || !owner.management || owner.personal || !employee?.personalRoster) {
    throw new Error('Unexpected attendance access for the fixture users')
  }
}

async function seedSettings(tx: TenantDb) {
  const areas = schema.attendanceAreas
  const [area] = await tx.select().from(areas).where(and(eq(areas.tenantId, tenantId), eq(areas.branchId, branchId)))
  if (!area) {
    const saved = await changeArea(tx, session, COMPANY_SCOPE, ownerId, {
      branchId, latitude: 29.3759, longitude: 47.9774, radiusM: 100, expectedVersion: 0,
    }, randomUUID())
    if (!saved.ok) throw new Error('Could not save attendance area')
  }
  // changePolicy opens its own transaction, so use its schema here.
  await tx.insert(schema.attendancePolicies).values({
    tenantId, updatedBy: ownerId, version: 1, graceMinutes: 10, lookbackDays: 7,
  }).onConflictDoNothing()
}

async function seedToday(tx: TenantDb) {
  const { rows: [clock] } = await tx.execute<{ instant: Date; today: string; localTime: string }>(sql`
    SELECT t AS instant, to_char(t AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS today,
      to_char(t AT TIME ZONE ${timeZone}, 'HH24:MI') AS "localTime" FROM clock_timestamp() AS t
  `)
  const now = new Date(clock.instant)
  const occurrences = schema.attendanceOccurrences
  const today = and(
    eq(occurrences.tenantId, tenantId), eq(occurrences.userId, userId),
    eq(occurrences.workingDate, clock.today), isNull(occurrences.cancelledAt),
  )
  const [existing] = await tx.select().from(occurrences).where(today)
  if (existing) {
    // The occurrence and both endpoints commit together. Never duplicate a visit on rerun.
    if (now < existing.startsAt || now >= existing.endsAt) throw new Error('Today’s saved shift is outside its hours')
    return
  }

  // Equal start/end times are invalid. Use a midnight finish except just after midnight.
  const hours = clock.localTime < '00:02'
    ? { startTime: '00:00', endTime: '23:59' } : { startTime: '00:01', endTime: '00:00' }
  const definitions = schema.attendanceShiftDefinitions
  const [current] = await tx.select().from(definitions).where(and(
    eq(definitions.tenantId, tenantId), eq(definitions.branchId, branchId), eq(definitions.retired, false),
    eq(definitions.name, 'Salon shift'),
  ))
  const saved = await writeRoster(tx, session, COMPANY_SCOPE, {
    key: randomUUID(), actorId: ownerId,
    shift: { branchId, definitionId: current?.id, expectedVersion: current?.version ?? 0,
      name: 'Salon shift', ...hours, retired: false },
  })
  if (!saved.ok) throw new Error('Could not save shift definition')
  const { definitionId, version } = await saved.json()
  const intent = { action: 'publish' as const, branchId, definitionId, definitionVersion: version,
    date: clock.today, userIds: [userId], offsets: [] }
  const preview = await previewRoster(tx, session, COMPANY_SCOPE, intent)
  if (!preview.ok) throw new Error('Could not preview shift')
  const { previewRevision } = await preview.json()
  const published = await writeRoster(tx, session, COMPANY_SCOPE, {
    key: randomUUID(), intent, previewRevision,
  })
  if (!published.ok) throw new Error('Could not publish shift')
  const [shift] = await tx.select().from(occurrences).where(today)
  if (!shift || now < shift.startsAt || now >= shift.endsAt) throw new Error('Expected a current Kuwait shift')
  await seedVisit(tx, shift, now)
}

async function seedVisit(tx: TenantDb, shift: typeof schema.attendanceOccurrences.$inferSelect, now: Date) {
  // projectResults labels an open visit "incomplete". A closed visit inside
  // the running shift produces "in_progress" and the provisional lateness hint.
  // At midnight the two endpoints still need distinct whole-second windows.
  if (now.getTime() - shift.startsAt.getTime() < 1000) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    now = new Date(shift.startsAt.getTime() + 1000)
  }
  const clockInAt = new Date(Math.max(shift.startsAt.getTime(), now.getTime() - 30 * 60_000))
  const wall = (at: Date) => new Date(at.getTime() + shift.startOffsetMinutes * 60_000).toISOString().slice(11, 23)
  const [record] = await tx.insert(schema.attendanceRecords).values({
    tenantId, branchId, userId,
    clockInAt, clockInTimezone: timeZone, clockInLocalDate: shift.workingDate,
    clockInLocalTime: wall(clockInAt), clockInOffsetMinutes: shift.startOffsetMinutes,
    clockOutAt: now, clockOutTimezone: timeZone, clockOutLocalDate: shift.workingDate,
    clockOutLocalTime: wall(now), clockOutOffsetMinutes: shift.startOffsetMinutes,
  }).returning({ id: schema.attendanceRecords.id })

  // Both pieces of manual evidence are required for an unambiguous visit.
  const windowSeconds = 30
  const windowMs = windowSeconds * 1000
  const departureWindow = Math.floor(now.getTime() / 1000) * 1000
  for (const action of ['clock_in', 'clock_out'] as const) {
    const occurredAt = action === 'clock_in' ? clockInAt : now
    const start = departureWindow - Math.ceil((departureWindow - occurredAt.getTime()) / windowMs) * windowMs
    await tx.insert(schema.attendanceWindowConsumptions).values({
      tenantId, branchId, userId, attendanceId: record.id, action, occurredAt, recordedAt: occurredAt,
      source: 'manual', recordedBy: ownerId, reason: 'Salon attendance browser fixture',
      windowSeconds, windowStart: new Date(start), windowEnd: new Date(start + windowMs),
    })
  }
}

async function main() {
  const connectionString = required('DATABASE_URL')
  const url = new URL(connectionString)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Use a local PostgreSQL fixture database')
  }
  const password = required('E2E_SALON_PASSWORD')
  const pool = new pg.Pool({ connectionString })
  try {
    await drizzle(pool, { schema }).transaction(async tx => {
      await seedCompany(tx, password)
      await seedSettings(tx)
      await seedToday(tx)
    })
    console.log('SLUG=' + slug)
    console.log('OWNER_EMAIL=' + ownerEmail)
    console.log('EMP_EMAIL=' + employeeEmail)
  } finally {
    await pool.end()
  }
}

main().catch(error => {
  // Drizzle errors may include SQL parameters. Never print the connection or credentials.
  const cause = error.cause ?? error
  console.error('Attendance seed failed', cause.code ?? (error.cause ? 'Database error' : error.message), cause.constraint ?? '')
  process.exitCode = 1
})
