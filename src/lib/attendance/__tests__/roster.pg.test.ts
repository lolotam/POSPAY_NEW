/** @jest-environment node */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { POST as preview } from '@/app/api/attendance/roster/preview/route'
import { POST as publish } from '@/app/api/attendance/roster/route'

const url = process.env.SALON413_PG_URL
const suite = url ? describe : describe.skip
const worker = new AsyncLocalStorage<string>()
const tenantId = randomUUID(), activityId = randomUUID()
const application = 'roster_' + tenantId
let pool: Pool
let observer: Pool
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => pool }))
jest.mock('@/lib/auth', () => ({ authWithCompany: async () => ({ user: { id: worker.getStore(), tenantId } }) }))

async function send(id: string, handler: typeof publish, body: object) {
  const response = await worker.run(id, () => handler(new Request('https://example.test/api/attendance/roster', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(body),
  })))
  return { status: response.status, data: await response.json() }
}

async function blockedBy(pid: number, pattern: string) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const result = await observer.query(`SELECT pid FROM pg_stat_activity WHERE application_name=$1
      AND wait_event_type='Lock' AND $2::int=ANY(pg_blocking_pids(pid)) AND query ILIKE $3`,
    [application, pid, pattern])
    if (result.rowCount === 1) return result.rows[0].pid as number
  }
  throw new Error('Missing lock wait on ' + pattern)
}

suite('publication across mutually hidden branches', () => {
  beforeAll(async () => {
    const target = new URL(url!)
    if (!['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
      [...target.searchParams.keys()].some(key => key !== 'sslmode')) throw new Error('Disposable loopback PostgreSQL required')
    observer = new Pool({ connectionString: url, max: 3 })
    if (!(await observer.query("SELECT to_regclass('public.attendance_occurrences') AS table_name")).rows[0].table_name) {
      const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
      for (const { tag } of journal.entries) await applyJournaledMigration({ exec: sql => observer.query(sql) }, tag)
    }
    process.env.DATABASE_APP_ROLE = 'app_user'
    pool = new Pool({ connectionString: url, application_name: application, options: '-c statement_timeout=30000' })
    const db = drizzle(observer)
    await db.insert(schema.tenants).values({ id: tenantId, name: application, slug: 'race-' + tenantId,
      email: tenantId + '@example.test', timezone: 'Asia/Kuwait', businessType: 'restaurant' })
    await db.insert(schema.activities).values({ id: activityId, tenantId, name: 'Cafe', businessType: 'restaurant', isDefault: true })
  }, 180000)

  afterAll(async () => { await pool?.end(); await observer?.end() })

  test.each([[false, false], [true, false], [false, true], [true, true]])(
    'winner reversed %s, same working date %s', async (reverse, sameDate) => {
      const db = drizzle(observer)
      const userId = randomUUID()
      await db.insert(schema.users).values({ id: userId, tenantId, fullName: 'Shared', role: 'cashier',
        email: userId + '@example.test', passwordHash: randomUUID(), accessMode: 'company' })
      await db.insert(schema.employeeProfiles).values({ tenantId, userId, employmentStatus: 'active' })
      const attempts = []
      for (const night of [true, false]) {
        const branchId = randomUUID(), manager = randomUUID(), definitionId = randomUUID()
        await db.insert(schema.branches).values({ id: branchId, tenantId, activityId, code: branchId.slice(0, 8),
          timezone: night ? 'Asia/Kuwait' : 'Asia/Dubai', name: branchId })
        await db.insert(schema.users).values({ id: manager, tenantId, fullName: 'Manager', role: 'manager',
          accessMode: 'scoped', email: manager + '@example.test', passwordHash: randomUUID() })
        await db.insert(schema.userScopes).values({ tenantId, userId: manager, branchId })
        await db.insert(schema.attendancePolicies).values({ tenantId, updatedBy: manager, version: 1, graceMinutes: 0 })
          .onConflictDoNothing()
        await db.insert(schema.attendanceShiftDefinitions).values({ id: definitionId, tenantId, branchId,
          updatedBy: manager, retired: false, version: 1, name: branchId,
          startTime: night ? '20:00' : sameDate ? '10:00' : '02:30', endTime: night ? '02:00' : '12:00' })
        const intent = { action: 'publish', date: night || sameDate ? '2099-01-10' : '2099-01-11',
          branchId, definitionId, definitionVersion: 1, userIds: [userId] }
        const draft = await send(manager, preview, intent)
        expect(draft.status).toBe(200)
        attempts.push({ manager, body: { ...intent, previewRevision: draft.data.previewRevision } })
      }
      const [a, b] = reverse ? attempts.reverse() : attempts
      const blocker = await observer.connect()
      let first, second
      try {
        await blocker.query('BEGIN')
        const lock = await blocker.query('SELECT pg_backend_pid() AS pid FROM attendance_policies WHERE tenant_id=$1 FOR UPDATE', [tenantId])
        first = send(a.manager, publish, a.body)
        const writer = await blockedBy(lock.rows[0].pid, '%attendance_policies%for share%')
        second = send(b.manager, publish, b.body)
        await blockedBy(writer, '%users%for no key update%')
      } finally {
        await blocker.query('ROLLBACK')
        blocker.release()
      }
      expect((await first).status).toBe(200)
      expect(await second).toEqual({ status: 409, data: { code: 'ROSTER_CONFLICT', error: 'roster conflict' } })
      const check = await observer.query('SELECT branch_id FROM attendance_occurrences WHERE tenant_id=$1 AND user_id=$2', [tenantId, userId])
      expect(check.rows).toEqual([{ branch_id: a.body.branchId }])
    }, 45000)
})
