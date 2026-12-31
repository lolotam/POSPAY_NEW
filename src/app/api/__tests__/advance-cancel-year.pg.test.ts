/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { localhostUrl, withOfflineBootstrap } from '@/lib/db/test-support/offline-bootstrap'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => ({ connect: mockConnect }) }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/utils/activity-log', () => {
  const actual = jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
  return { ...actual, logActivity: (args: Parameters<typeof actual.logActivity>[0]) => {
    const task = actual.logActivity(args)
    mockAudits.push(task)
    return task
  } }
})

import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { PUT as closeYear } from '@/app/api/accounting/fiscal-years/[id]/route'
import { POST as cancel } from '@/app/api/employee-advances/[id]/cancel/route'
import { POST as disburse } from '@/app/api/employee-advances/[id]/disburse/route'
import type { BroadcastMessage } from '@/lib/websocket/broadcast'

jest.setTimeout(120_000)
const pgUrl = process.env.TEST_PG_URL
const dbName = 'qa_advance_' + randomUUID().replaceAll('-', '')
const oldRole = process.env.DATABASE_APP_ROLE
const oldProcessor = globalThis.__broadcastProcessor
const mockAudits: Promise<void>[] = []
const events: BroadcastMessage[] = []
const sqlErrors: string[] = []
let admin: Pool, pool: Pool, created = false
const reason = 'Duplicate advance request'
const sentinel = 'EX1 rollback after successful UPDATE'

type Action = 'close' | 'cancel'
type Identity = { pid: number; xid: string }
type Actor = {
  action: Action; begin?: Identity; year?: Identity; end?: Identity; outcome?: string
  beforeCommit?: () => void
  hold?: () => Promise<void>
}
let nextWriter: Actor | undefined

function record(data: object) {
  const line = JSON.stringify(data)
  if (process.env.W03_SCHEDULES) appendFileSync(process.env.W03_SCHEDULES, line + '\n')
  else console.log(line)
}

async function mockConnect() {
  const writer = nextWriter
  nextWriter = undefined
  const client = await pool.connect()
  if (!writer) return client
  const identity = async () => (await client.query<Identity>(
    'select pg_backend_pid() pid, pg_current_xact_id()::text xid',
  )).rows[0]
  return {
    release: () => client.release(),
    async query(query: string | QueryConfig, values?: unknown[]) {
      const text = (typeof query === 'string' ? query : query.text).trim()
      if (/^(commit|rollback)$/i.test(text) && !sqlErrors.length) writer.end = await identity()
      if (writer.action === 'close' && /^commit$/i.test(text)) writer.beforeCommit?.()
      const result = await client.query(query, values).catch(error => {
        sqlErrors.push(error.code)
        throw error
      })
      if (/^begin\b/i.test(text)) writer.begin = await identity()
      if (/^(commit|rollback)$/i.test(text)) writer.outcome = text.toLowerCase()
      if (/^update "fiscal_years"|from "fiscal_years"[\s\S]*for (key share|share|update|no key update)/i.test(text)) {
        writer.year = await identity()
      }
      // Stop after the actual mutation, before the route can publish or commit.
      const mutation = writer.action === 'close' ? /^update "fiscal_years"/i : /^update "employee_advances"/i
      if (writer.hold && mutation.test(text) && result.rowCount === 1) await writer.hold()
      return result
    },
  }
}

async function drain() {
  await new Promise<void>(resolve => setImmediate(resolve))
  await Promise.all(mockAudits.splice(0))
}

async function seed() {
  const tenant = randomUUID(), actor = randomUUID(), employee = randomUUID(), profile = randomUUID()
  const year = randomUUID(), doc = randomUUID(), bank = randomUUID(), advance = randomUUID(), cash = randomUUID()
  const wallet = randomUUID(), branch = randomUUID(), activity = randomUUID(), voucher = `ADV-${doc.slice(0, 8)}`
  await pool.query(`insert into tenants (id,name,slug,email,business_type,currency,timezone,status)
    values ($1,'Salon',$2,$3,'salon','KWD','Asia/Kuwait','active')`, [tenant, `salon-${tenant}`, `${tenant}@example.test`])
  await pool.query(`insert into activities (id,tenant_id,name,business_type,is_default,is_active)
    values ($1,$2,'Salon','salon',true,true)`, [activity, tenant])
  await pool.query(`insert into branches (id,tenant_id,activity_id,name,code,is_default,is_active,timezone)
    values ($1,$2,$3,'Main','MN',true,true,'Asia/Kuwait')`, [branch, tenant, activity])
  await pool.query(`insert into accounts (id,email,password_hash,full_name,currency,wallet_balance)
    values ($1,$2,$3,'Owner','KWD','7.000')`, [wallet, `${actor}@example.test`, randomUUID()])
  await pool.query(`insert into users (id,tenant_id,email,password_hash,full_name,role,access_mode,is_active,account_id)
    values ($1,$3,$4,$6,'Owner','owner','company',true,$7), ($2,$3,$5,$6,'Stylist','cashier','company',true,null)`,
  [actor, employee, tenant, `${actor}@example.test`, `${employee}@example.test`, randomUUID(), wallet])
  await pool.query(`insert into employee_profiles (id,tenant_id,user_id,base_salary,salary_frequency,employment_status)
    values ($1,$2,$3,'300.000','monthly','active')`, [profile, tenant, employee])
  await pool.query(`insert into fiscal_years (id,tenant_id,name,start_date,end_date,is_closed)
    values ($1,$2,'Current',date_trunc('year',current_date)::date,(date_trunc('year',current_date)+interval '1 year - 1 day')::date,false)`, [year, tenant])
  await pool.query(`insert into chart_of_accounts (id,tenant_id,name,account_number,root_type,account_type,is_group,currency,is_active)
    values ($1,$4,'Advance','A-1','asset','current_asset',false,'KWD',true),
           ($2,$4,'Bank','A-2','asset','current_asset',false,'KWD',true),
           ($3,$4,'Cash','A-3','asset','current_asset',false,'KWD',true)`, [advance, bank, cash, tenant])
  await pool.query(`insert into accounting_settings (id,tenant_id,current_fiscal_year_id,default_employee_advance_account_id,
    default_bank_account_id,default_cash_account_id) values ($1,$2,$3,$4,$5,$6)`, [randomUUID(), tenant, year, advance, bank, cash])
  await pool.query(`insert into employee_advances (id,tenant_id,advance_no,employee_profile_id,user_id,employee_name,
    requested_amount,approved_amount,status) values ($1,$2,$3,$4,$5,'Stylist','5.000','5.000','approved')`,
  [doc, tenant, voucher, profile, employee])
  jest.mocked(authWithCompany).mockResolvedValue({ user: {
    id: actor, tenantId: tenant, role: 'owner', isOwner: true, businessType: 'salon',
  } } as Awaited<ReturnType<typeof authWithCompany>>)
  return { tenant, actor, employee, profile, branch, year, doc, voucher, advance, bank, cash, wallet }
}
type Fixture = Awaited<ReturnType<typeof seed>>

async function request(f: Fixture, action: Action | 'disburse') {
  const closing = action === 'close'
  const id = closing ? f.year : f.doc
  const path = closing ? `accounting/fiscal-years/${id}` : `employee-advances/${id}/${action}`
  const body = closing ? { isClosed: true } : action === 'cancel'
    ? { cancellationReason: reason } : { disbursementMethod: 'bank_transfer' }
  const route = closing ? closeYear : action === 'cancel' ? cancel : disburse
  const response = await route(new NextRequest(`https://example.test/api/${path}`, {
    method: closing ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) })
  const { code, error } = await response.json()
  return { status: response.status, code, error }
}

async function snapshot(f: Fixture) {
  await drain()
  const rows = async (sql: string, key: string = f.tenant) => (await pool.query(sql, [key])).rows
  const advance = (await rows('select * from employee_advances where tenant_id=$1'))[0]
  const gl = await rows(`select id,tenant_id,account_id,voucher_type,voucher_id,voucher_number,fiscal_year_id,
    posting_date::text,party_id,debit,credit,remarks from gl_entries where tenant_id=$1 order by id`)
  const balances = await rows('select id,currency,balance from chart_of_accounts where tenant_id=$1 order by account_number')
  const wallet = await rows('select id,currency,wallet_balance from accounts where id=$1', f.wallet)
  const credits = await rows('select * from credit_transactions where account_id=$1', f.wallet)
  const recoveries = await rows('select * from advance_recovery_records where tenant_id=$1')
  const year = (await rows('select id,is_closed,closed_by from fiscal_years where tenant_id=$1'))[0]
  const audit = await rows('select id,entity_type,action,entity_id from activity_logs where tenant_id=$1 order by id')
  const sent = events.filter(e => e.tenantId === f.tenant)
  return { advance, gl, balances, wallet, credits, recoveries, year, audit, sent }
}
type State = Awaited<ReturnType<typeof snapshot>>

function checkEvents(before: State, after: State, added: string[]) {
  const broadcast = after.sent.map(e => `${e.entityType}:${e.action}:${e.id}`)
  expect(after.sent.slice(0, before.sent.length)).toEqual(before.sent)
  expect(broadcast.slice(before.sent.length).sort()).toEqual([...added].sort())
  expect(after.audit).toEqual(expect.arrayContaining(before.audit))
  expect(after.audit.map(a => `${a.entity_type}:${a.action}:${a.entity_id}`).sort()).toEqual(
    after.sent.map(e => `${e.entityType.replaceAll('-', '_')}:${e.action.slice(0, -1)}:${e.id}`).sort(),
  )
}

async function opening() {
  const f = await seed()
  const initial = await snapshot(f)
  expect(initial.gl).toEqual([])
  expect(initial.balances.map(a => a.balance)).toEqual(['0.000', '0.000', '0.000'])
  expect(await request(f, 'disburse')).toMatchObject({ status: 200 })
  const before = await snapshot(f)
  expect(before.advance).toMatchObject({ id: f.doc, status: 'disbursed', disbursed_amount: '5.000', balance_amount: '5.000' })
  expect(before.wallet).toEqual([{ id: f.wallet, currency: 'KWD', wallet_balance: '7.000' }])
  expect(before.credits).toEqual([])
  expect(before.recoveries).toEqual([])
  expect(before.year).toEqual({ id: f.year, is_closed: false, closed_by: null })
  expect(before.balances).toEqual([f.advance, f.bank, f.cash].map((id, i) => ({ id, currency: 'KWD', balance: ['5.000', '-5.000', '0.000'][i] })))
  expect(before.gl).toHaveLength(2)
  const link = { tenant_id: f.tenant, fiscal_year_id: f.year, voucher_type: 'employee_advance', voucher_id: f.doc, voucher_number: f.voucher }
  expect(before.gl).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...link, account_id: f.advance, party_id: f.employee, debit: '5.000', credit: '0.000' }),
    expect.objectContaining({ ...link, account_id: f.bank, debit: '0.000', credit: '5.000' }),
  ]))
  checkEvents(initial, before, [`gl-entry:created:${f.doc}`, `account:updated:${f.advance}`, `account:updated:${f.bank}`,
    `employee-advance:updated:${f.doc}`, `gl-entry:created:${f.doc}`])
  await pool.query('update accounting_settings set default_bank_account_id=$2,default_employee_advance_account_id=$2 where tenant_id=$1', [f.tenant, f.cash])
  return { f, before }
}

function checkResult(f: Fixture, before: State, after: State, closed: boolean, reversed: boolean) {
  expect(after.year).toEqual({ id: f.year, is_closed: closed, closed_by: closed ? f.actor : null })
  expect(after.wallet).toEqual(before.wallet)
  expect(after.credits).toEqual(before.credits)
  expect(after.recoveries).toEqual(before.recoveries)
  const added = closed ? [`fiscal-year:updated:${f.year}`] : []
  if (!reversed) {
    expect(after.advance).toEqual(before.advance)
    expect(after.gl).toEqual(before.gl)
    expect(after.balances).toEqual(before.balances)
  } else {
    expect(after.advance).toMatchObject({ id: f.doc, status: 'cancelled', cancelled_by: f.actor, cancellation_reason: reason })
    expect(after.balances).toEqual(before.balances.map(a => ({ ...a, balance: '0.000' })))
    expect(after.gl).toHaveLength(4)
    expect(after.gl).toEqual(expect.arrayContaining([...before.gl, ...before.gl.map(row => ({
      ...row, id: expect.any(String), debit: row.credit, credit: row.debit,
      remarks: `Reversal: ${row.remarks}`, voucher_number: `REV-${f.voucher}`,
    }))]))
    added.push(`gl-entry:created:${f.doc}`, `account:updated:${f.advance}`, `account:updated:${f.bank}`,
      `employee-advance:updated:${f.doc}`, `gl-entry:updated:${f.doc}`)
  }
  checkEvents(before, after, added)
}

async function observe(leader: Actor, follower: Actor, done: () => boolean) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const { rows } = await admin.query(`select pid,backend_xid::text xid,state,wait_event_type,wait_event,
      pg_blocking_pids(pid) blockers,left(query,200) statement from pg_stat_activity
      where datname=$1 and pid=any($2::integer[]) order by pid`, [dbName, [leader.begin?.pid, follower.begin?.pid]])
    const waiter = rows.find(row => row.pid === follower.begin?.pid)
    if (waiter?.wait_event_type === 'Lock' && waiter.blockers.includes(leader.begin?.pid)) return { blocked: true, rows }
    if (done() && waiter) return { blocked: false, rows }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('No observed blocker or completed follower')
}

;(pgUrl ? describe : describe.skip)('EX1 native 5.000 KWD employee advance vs fiscal close', () => {
  beforeAll(async () => {
    const url = localhostUrl(pgUrl!)
    if (url.hostname !== '127.0.0.1' || !/^w03_[0-9a-f]{20}$/.test(url.username) || url.pathname !== '/postgres') {
      throw new Error('Disposable loopback runner required')
    }
    admin = new Pool({ connectionString: url.toString(), max: 1 })
    await withOfflineBootstrap(admin, async client => {
      const { rows } = await client.query('show server_version_num')
      expect(rows[0].server_version_num).toBe('180007')
      await client.query(`create database "${dbName}" template template0`)
      created = true
      url.pathname = '/' + dbName
      const ddl = new Pool({ connectionString: url.toString(), max: 1, options: '-c synchronous_commit=off' })
      try {
        const journal = readMigrationFiles({ migrationsFolder: join(process.cwd(), 'drizzle') })
        for (const migration of journal) for (const sql of migration.sql) if (sql.trim()) await ddl.query(sql)
        record({ dbName, migrations: journal.length })
      } finally { await ddl.end() }
    })
    pool = new Pool({ connectionString: url.toString(), max: 10, statement_timeout: 15000, lock_timeout: 10000 })
    process.env.DATABASE_APP_ROLE = 'app_user'
    globalThis.__broadcastProcessor = message => events.push(message)
  })
  beforeEach(() => {
    jest.mocked(logError).mockClear()
    sqlErrors.length = 0
  })
  afterEach(async () => {
    nextWriter = undefined
    if (!pool) return
    await drain()
    const { rows } = await admin.query('select pid from pg_stat_activity where datname=$1 and xact_start is not null', [dbName])
    record({ transactions: rows, sqlErrors, borrowed: pool.totalCount - pool.idleCount })
    expect(sqlErrors).not.toContain('40P01')
    expect(sqlErrors).toEqual([])
    expect(rows).toEqual([])
    expect(pool.totalCount).toBe(pool.idleCount)
  })
  afterAll(async () => {
    globalThis.__broadcastProcessor = oldProcessor
    if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = oldRole
    try {
      await pool?.end()
      if (created) await admin.query(`drop database "${dbName}"`)
    } finally { await admin?.end() }
  })

  test('EX1-COMMIT rejected close rolls back without dispatch or audit', async () => {
    const f = await seed()
    const before = await snapshot(f)
    expect(before.year).toEqual({ id: f.year, is_closed: false, closed_by: null })
    const start = events.length
    const marker = 'EX1-COMMIT rejected at fiscal close COMMIT'
    let updated = false
    const writer: Actor = {
      action: 'close',
      hold: async () => { updated = true },
      beforeCommit: () => { if (updated) throw new Error(marker) },
    }
    nextWriter = writer
    const response = await request(f, 'close')
    const after = await snapshot(f)
    const dispatched = events.slice(start)
    record({ commitRejected: true, writer, updated, response, before, after, dispatched })
    expect(updated).toBe(true)
    expect(writer.begin).toBeDefined()
    expect(writer.year).toEqual(writer.begin)
    expect(writer.end).toEqual(writer.begin)
    expect(writer.outcome).toBe('rollback')
    expect(response.status).toBe(500)
    expect(logError).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(jest.mocked(logError).mock.calls, (_key, value) =>
      value instanceof Error ? { message: value.message, cause: value.cause } : value)).toContain(marker)
    expect(after.year).toEqual(before.year)
    expect({ dispatched, audit: after.audit }).toEqual({ dispatched: [], audit: before.audit })
    expect(after).toEqual(before)
  })

  test('EX1-COMMIT successful close dispatches once after commit and repeat is silent', async () => {
    const f = await seed()
    const before = await snapshot(f)
    expect(before.year).toEqual({ id: f.year, is_closed: false, closed_by: null })
    const start = events.length
    let sentAtCommit: number | undefined
    const writer: Actor = { action: 'close', beforeCommit: () => { sentAtCommit = events.length - start } }
    nextWriter = writer
    expect(await request(f, 'close')).toMatchObject({ status: 200 })
    const closed = await snapshot(f)
    expect(writer.outcome).toBe('commit')
    checkResult(f, before, closed, true, false)
    expect(events.slice(start)).toEqual([expect.objectContaining({
      tenantId: f.tenant, entityType: 'fiscal-year', action: 'updated', id: f.year,
    })])
    expect(await request(f, 'close')).toMatchObject({ status: 200 })
    const repeated = await snapshot(f)
    record({ commitControl: true, writer, sentAtCommit, closed, repeated })
    expect(repeated).toEqual(closed)
    expect(events.length - start).toBe(1)
    expect(logError).not.toHaveBeenCalled()
    expect(sentAtCommit).toBe(0)
  })

  test('serial control: committed close rejects cancellation with zero delta', async () => {
    const { f, before } = await opening()
    expect(await request(f, 'close')).toMatchObject({ status: 200 })
    const closed = await snapshot(f)
    checkResult(f, before, closed, true, false)
    const response = await request(f, 'cancel')
    const after = await snapshot(f)
    record({ serial: true, f, response, closed, after })
    expect(response).toMatchObject({ status: 409, code: 'GL_FISCAL_YEAR_CLOSED' })
    expect(after).toEqual(closed)
    expect(logError).not.toHaveBeenCalled()
  })

  test.each([
    ['close', false], ['cancel', false], ['close', true], ['cancel', true],
  ] as const)('%s first, rollback=%s: real wait and serial outcome', async (first, rollback) => {
    const { f, before } = await opening()
    const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
    const leader: Actor = { action: first, hold: async () => {
      held.resolve()
      await release.promise
      if (rollback) throw new Error(sentinel)
    } }
    const follower: Actor = { action: first === 'close' ? 'cancel' : 'close' }
    nextWriter = leader
    const one = request(f, first)
    let two: ReturnType<typeof request> | undefined
    let completed = false
    let observation: Awaited<ReturnType<typeof observe>>
    try {
      await Promise.race([held.promise, one.then(res => { throw new Error('Leader missed barrier: ' + JSON.stringify(res)) })])
      await expect(pool.query('select id from fiscal_years where tenant_id=$1 and id=$2 for update nowait', [f.tenant, f.year]))
        .rejects.toMatchObject({ code: '55P03' })
      nextWriter = follower
      two = request(f, follower.action).finally(() => { completed = true })
      observation = await observe(leader, follower, () => completed)
    } finally {
      release.resolve()
      await Promise.allSettled([one, two])
    }
    const results = { [first]: await one, [follower.action]: await two }
    const after = await snapshot(f)
    record({ f, first, rollback, probe: '55P03', leader, follower, observation, results, before, after })
    expect(leader.begin?.pid).not.toBe(follower.begin?.pid)
    expect(leader.begin?.xid).not.toBe(follower.begin?.xid)
    for (const writer of [leader, follower]) {
      expect(writer.begin).toBeDefined()
      expect(writer.year).toEqual(writer.begin)
      expect(writer.end).toEqual(writer.begin)
    }
    const refused = first === 'close' && !rollback
    expect(leader.outcome).toBe(rollback ? 'rollback' : 'commit')
    expect(follower.outcome).toBe(refused ? 'rollback' : 'commit')
    expect(results.close).toMatchObject({ status: first === 'close' && rollback ? 500 : 200 })
    expect(results.cancel).toMatchObject(refused ? { status: 409, code: 'GL_FISCAL_YEAR_CLOSED' }
      : { status: first === 'cancel' && rollback ? 500 : 200 })
    expect(logError).toHaveBeenCalledTimes(rollback ? 1 : 0)
    if (rollback) expect(JSON.stringify(jest.mocked(logError).mock.calls, (_key, value) =>
      value instanceof Error ? { message: value.message, cause: value.cause } : value)).toContain(sentinel)
    checkResult(f, before, after, first !== 'close' || !rollback, first === 'cancel' ? !rollback : rollback)
    expect(observation.blocked).toBe(true)
    expect(observation.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...leader.begin, state: 'idle in transaction' }),
      expect.objectContaining({ ...follower.begin, wait_event_type: 'Lock', blockers: [leader.begin!.pid] }),
    ]))
  })
})
