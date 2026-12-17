/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import { AbortWrite } from '@/lib/idempotency/server'
import { changeGrant } from '../approval-grants'
import { stationPgUrl } from '../test-support/leave-overtime'

const url = process.env.SALON49_PG_URL
const suite = url ? describe : describe.skip

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

function connection() {
  return new Client({ connectionString: stationPgUrl(), connectionTimeoutMillis: 5000, statement_timeout: 20000 })
}

async function setupDatabase() {
  const setup = connection()
  try {
    await setup.connect()
    const { rows: [state] } = await setup.query(`SELECT to_regclass('public.leave_approval_grants') ready,
      to_regclass('public.tenants') existing`)
    if (state.ready) return
    if (state.existing) throw new Error('Use an empty or fully migrated disposable database')
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
    for (const { tag } of journal.entries) {
      await applyJournaledMigration({ exec: statement => setup.query(statement) }, tag)
    }
  } finally { await setup.end() }
}

async function observe(observer: Client, holder: number, waiter: number, finished: () => boolean) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (finished()) throw new Error('Grant writer finished before the users lock was released')
    const { rows: [row] } = await observer.query(`SELECT query, pg_blocking_pids(pid) blockers
      FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock'`, [waiter])
    if (!row) continue
    expect(row.blockers).toEqual([holder])
    expect(row.query).toMatch(/from "users".*order by "users"."id" for no key update/i)
    return
  }
  throw new Error('No users lock observed for the second grant writer')
}

async function race(rollback: boolean) {
  const tenantId = randomUUID(), owner = randomUUID(), userId = randomUUID()
  const activityId = randomUUID(), branchId = randomUUID(), first = randomUUID(), second = randomUUID()
  const observer = connection(), a = connection(), b = connection(), verify = connection()
  const session = { user: { id: owner, tenantId } }
  async function begin(client: Client) {
    await client.connect()
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await client.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids','*',true)", [tenantId])
    await client.query('SET LOCAL ROLE app_user')
    const { rows: [row] } = await client.query('select current_user, pg_backend_pid() pid')
    expect(row.current_user).toBe('app_user')
    return row.pid
  }
  const write = (client: Client, key: string) => changeGrant(drizzle(client, { schema }), session,
    { userId, enabled: true, expectedVersion: 0 }, key)
  let seeded = false
  try {
    await observer.connect()
    const db = drizzle(observer)
    await db.transaction(async tx => {
      await tx.insert(schema.tenants).values({ id: tenantId, name: tenantId, slug: 'test-' + tenantId,
        email: tenantId + '@example.test', businessType: 'retail' })
      await tx.insert(schema.activities).values({ id: activityId, tenantId, name: 'Store', businessType: 'retail', isDefault: true })
      await tx.insert(schema.branches).values({ id: branchId, activityId, tenantId, name: 'Store', code: 'shop' })
      for (const id of [owner, userId]) {
        await tx.insert(schema.users).values({ id, tenantId, fullName: id, email: id + '@example.test',
          role: id === owner ? 'owner' : 'cashier', accessMode: 'company', passwordHash: randomUUID() })
      }
    })
    seeded = true
    const holder = await begin(a), waiter = await begin(b)
    const initial = await write(a, first)
    expect(initial.status).toBe(200)
    let finished = false
    const contender = write(b, second).catch((error: unknown) => {
      if (error instanceof AbortWrite) return error.response
      throw error
    }).finally(() => { finished = true })
    // Negative control: remove only the ordered users lock in startLeaveChange.
    // The observed statement must then fail even if a later advisory lock waits.
    try {
      await observe(observer, holder, waiter, () => finished)
    } catch (error) {
      await a.query('ROLLBACK')
      await contender
      throw error
    }
    await a.query(rollback ? 'ROLLBACK' : 'COMMIT')
    const result = await contender
    expect(result.status).toBe(rollback ? 200 : 409)
    if (rollback) expect(await result.json()).toMatchObject({ version: 1, enabled: true })
    else expect(await result.json()).toEqual({ code: 'STALE_VERSION' })
    await b.query(rollback ? 'COMMIT' : 'ROLLBACK')
    await verify.connect()
    expect((await verify.query(`SELECT g.enabled, g.version, i.key, i.status, l.entity_id::text=g.id::text audited
      FROM leave_approval_grants g JOIN idempotency_keys i ON i.tenant_id=g.tenant_id
      JOIN activity_logs l ON l.tenant_id=g.tenant_id WHERE g.tenant_id=$1 AND g.user_id=$2`,
    [tenantId, userId])).rows).toEqual([{ enabled: true, version: 1, key: rollback ? second : first,
      status: 'done', audited: true }])
  } finally {
    await Promise.all([a.end(), b.end(), verify.end()])
    try {
      if (seeded) await drizzle(observer).transaction(async tx => {
        for (const table of [schema.activityLogs, schema.idempotencyKeys, schema.leaveApprovalGrants,
          schema.users, schema.branches, schema.activities]) await tx.delete(table).where(eq(table.tenantId, tenantId))
        await tx.delete(schema.tenants).where(eq(schema.tenants.id, tenantId))
      })
    } finally { await observer.end() }
  }
}

suite('approval grants against PostgreSQL', () => {
  beforeAll(setupDatabase, 180000)
  test('committed grant makes the waiting version stale', () => race(false), 60000)
  test('rolled-back grant lets the waiting writer create version one', () => race(true), 60000)
})
