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
const sentinel = 'IV02-YEAR rejected leader COMMIT'
type Action = 'close' | 'disburse'
type Identity = { pid: number; xid: string }
type Writer = {
  action: Action; begin?: Identity; end?: Identity; mutation?: Identity; outcome?: string
  lock?: Identity & { id: string; closed: boolean; role: string; tenant: string; statement: string }
  legs: string[]; hold?: () => Promise<void>
}
let nextWriter: Writer | undefined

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
      if (/^commit$/i.test(text)) await writer.hold?.()
      if (/^(commit|rollback)$/i.test(text) && !sqlErrors.length) writer.end = await identity()
      const result = await client.query(query, values).catch(error => {
        sqlErrors.push(error.code)
        throw error
      })
      if (/^begin\b/i.test(text)) writer.begin = await identity()
      if (/^(commit|rollback)$/i.test(text)) writer.outcome = text.toLowerCase()
      const field = (name: string) => {
        const row = result.rows[0]
        return Array.isArray(row) ? row[result.fields.findIndex(col => col.name === name)] : row?.[name]
      }
      if (/from "fiscal_years"[\s\S]*for (key share|update)\b/i.test(text)) {
        const context = (await client.query("select current_user as role, current_setting('app.tenant_id') as tenant")).rows[0]
        writer.lock = { ...await identity(), id: field('id'), closed: field('is_closed'), statement: text,
          role: context.role, tenant: context.tenant }
      }
      if (/^insert into "gl_entries"/i.test(text)) writer.legs.push(field('id'))
      const mutation = writer.action === 'close' ? /^update "fiscal_years"/i : /^update "employee_advances"/i
      if (mutation.test(text) && result.rowCount === 1) writer.mutation = await identity()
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

async function request(f: Fixture, writer: Writer) {
  const closing = writer.action === 'close'
  const id = closing ? f.year : f.doc
  const path = closing ? 'accounting/fiscal-years/' + id : 'employee-advances/' + id + '/disburse'
  const body = closing ? { isClosed: true } : { disbursementMethod: 'bank_transfer', disbursementReference: 'BANK-' + f.doc }
  const route = closing ? closeYear : disburse
  nextWriter = writer
  const response = await route(new NextRequest(`https://example.test/api/${path}`, {
    method: closing ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) })
  return { status: response.status, body: await response.json() }
}

async function snapshot(f: Fixture) {
  await drain()
  const rows = async (sql: string, key: string = f.tenant) => (await pool.query(sql, [key])).rows
  const advances = await rows('select * from employee_advances where tenant_id=$1')
  const gl = await rows(`select id,tenant_id,account_id,voucher_type,voucher_id,voucher_number,fiscal_year_id,
    posting_date::text,party_id,debit,credit,remarks from gl_entries where tenant_id=$1 order by id`)
  const balances = await rows('select id,currency,balance from chart_of_accounts where tenant_id=$1 order by account_number')
  const wallet = await rows('select id,currency,wallet_balance from accounts where id=$1', f.wallet)
  const credits = await rows('select * from credit_transactions where account_id=$1', f.wallet)
  const recoveries = await rows('select * from advance_recovery_records where tenant_id=$1')
  const year = await rows('select *,start_date::text as start_day,end_date::text as end_day from fiscal_years where tenant_id=$1')
  const audit = await rows('select id,entity_type,action,entity_id from activity_logs where tenant_id=$1 order by id')
  const sent = events.filter(e => e.tenantId === f.tenant)
  return { advances, gl, balances, wallet, credits, recoveries, year, audit, sent }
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

async function observe(leader: Writer, follower: Writer, done: () => boolean) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    // A row lock may belong to a subtransaction. Match lock owners by PID and the actual waited XID.
    const { rows } = await admin.query(`select h.pid as holder, h.backend_xid::text as holder_xid, h.state as holder_state,
      w.pid as waiter, w.backend_xid::text as waiter_xid, w.state as waiter_state, w.wait_event_type, w.wait_event,
      pg_blocking_pids(w.pid) as blockers, w.query as statement, l.transactionid::text as waited_xid,
      g.transactionid::text as granted_xid, l.mode as wait_mode, g.mode as grant_mode
      from pg_stat_activity h join pg_stat_activity w on w.datname=h.datname
      left join pg_locks l on l.pid=w.pid and l.locktype='transactionid' and not l.granted
      left join pg_locks g on g.pid=h.pid and g.locktype='transactionid' and g.granted and g.transactionid=l.transactionid
      where h.datname=$1 and h.pid=$2 and w.pid=$3`, [dbName, leader.begin?.pid, follower.begin?.pid])
    const wait = rows[0]
    if (wait?.granted_xid && wait.blockers.includes(leader.begin?.pid)) return wait
    if (done() || Date.now() >= deadline) return wait ?? null
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  return null
}

function checkState(f: Fixture, before: State, after: State, paid: boolean, closed: boolean, payer: Writer) {
  const year = before.year[0]
  expect(after.year).toEqual([closed ? { ...year, is_closed: true, closed_by: f.actor, closed_at: expect.any(Date) } : year])
  expect(after.wallet).toEqual(before.wallet)
  expect(after.credits).toEqual([])
  expect(after.recoveries).toEqual([])
  const added = closed ? ['fiscal-year:updated:' + f.year] : []
  if (!paid) {
    expect(after.advances).toEqual(before.advances)
    expect(after.gl).toEqual([])
    expect(after.balances).toEqual(before.balances)
  } else {
    expect(after.advances).toEqual([{ ...before.advances[0], status: 'disbursed', disbursed_amount: '5.000',
      balance_amount: '5.000', disbursed_by: f.actor, disbursed_at: expect.any(Date), updated_at: expect.any(Date),
      disbursement_method: 'bank_transfer', disbursement_reference: 'BANK-' + f.doc }])
    expect(after.balances).toEqual(before.balances.map((a, i) => ({ ...a, balance: ['5.000', '-5.000', '0.000'][i] })))
    const link = { tenant_id: f.tenant, fiscal_year_id: f.year, voucher_type: 'employee_advance', voucher_id: f.doc,
      voucher_number: f.voucher }
    expect(after.gl).toHaveLength(2)
    expect(after.gl).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...link, id: payer.legs[0], account_id: f.advance, party_id: f.employee, debit: '5.000', credit: '0.000' }),
      expect.objectContaining({ ...link, id: payer.legs[1], account_id: f.bank, party_id: null, debit: '0.000', credit: '5.000' }),
    ]))
    expect(after.gl[0].posting_date).toEqual(after.gl[1].posting_date)
    expect(after.gl[0].posting_date >= year.start_day && after.gl[0].posting_date <= year.end_day).toBe(true)
    added.push('gl-entry:created:' + f.doc, 'account:updated:' + f.advance, 'account:updated:' + f.bank,
      'employee-advance:updated:' + f.doc, 'gl-entry:created:' + f.doc)
  }
  checkEvents(before, after, added)
}

;(pgUrl ? describe : describe.skip)('IV02-YEAR disbursement POST vs direct fiscal close PUT', () => {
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

  test.each([
    ['close', false], ['disburse', false], ['close', true], ['disburse', true],
  ] as const)('%s first, rollback=%s: actual fiscal wait and single 5.000 KWD outcome', async (first, rollback) => {
    const f = await seed()
    const before = await snapshot(f)
    expect(before).toMatchObject({
      advances: [{ id: f.doc, tenant_id: f.tenant, user_id: f.employee, status: 'approved', approved_amount: '5.000',
        disbursed_amount: null, balance_amount: '0.000' }],
      year: [{ id: f.year, tenant_id: f.tenant, is_closed: false, closed_at: null, closed_by: null }],
      balances: [f.advance, f.bank, f.cash].map(id => ({ id, currency: 'KWD', balance: '0.000' })),
      wallet: [{ id: f.wallet, currency: 'KWD', wallet_balance: '7.000' }],
      gl: [], credits: [], recoveries: [], audit: [], sent: [],
    })
    const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
    const leader: Writer = { action: first, legs: [], hold: async () => {
      held.resolve()
      await release.promise
      if (rollback) throw new Error(sentinel)
    } }
    const follower: Writer = { action: first === 'close' ? 'disburse' : 'close', legs: [] }
    const start = events.length
    const one = request(f, leader)
    let two: ReturnType<typeof request> | undefined
    let done = false
    let wait: Awaited<ReturnType<typeof observe>>
    let pending: object
    try {
      await Promise.race([held.promise, one.then(res => { throw new Error('Leader missed barrier: ' + JSON.stringify(res)) })])
      await expect(pool.query('select id from fiscal_years where tenant_id=$1 and id=$2 for update nowait', [f.tenant, f.year]))
        .rejects.toMatchObject({ code: '55P03' })
      two = request(f, follower).finally(() => { done = true })
      wait = await observe(leader, follower, () => done)
      pending = { done, sent: events.slice(start), audits: mockAudits.length }
    } finally {
      release.resolve()
      await Promise.allSettled([one, two])
    }
    const results = { [first]: await one, [follower.action]: await two }
    const after = await snapshot(f)
    const errors = jest.mocked(logError).mock.calls.map(([path, error]) => ({ path,
      message: (error as Error).message, code: (error as { code?: string }).code,
      cause: ((error as Error).cause as Error | undefined)?.message }))
    record({ f, first, rollback, probe: '55P03', leader, follower, wait, pending, results, errors, before, after })
    const refused = first === 'close' && !rollback
    const closed = first !== 'close' || !rollback
    const paid = first === 'disburse' ? !rollback : rollback
    const payer = first === 'disburse' ? leader : follower
    for (const writer of [leader, follower]) {
      expect(writer.begin).toBeDefined()
      expect(writer.end).toEqual(writer.begin)
      expect(writer.lock).toMatchObject({ ...writer.begin, id: f.year, closed: writer === payer && refused,
        role: 'app_user', tenant: f.tenant, statement: expect.stringMatching(writer.action === 'close' ? /for update/i : /for key share/i) })
      expect(writer.mutation).toEqual(writer === payer && refused ? undefined : writer.begin)
      expect(writer.legs).toHaveLength(writer === payer && !refused ? 2 : 0)
    }
    expect(leader.begin!.pid).not.toBe(follower.begin!.pid)
    expect(leader.begin!.xid).not.toBe(follower.begin!.xid)
    expect(wait).toMatchObject({ holder: leader.begin!.pid, holder_xid: leader.begin!.xid, holder_state: 'idle in transaction',
      waiter: follower.begin!.pid, waiter_xid: follower.begin!.xid, waiter_state: 'active', blockers: [leader.begin!.pid],
      wait_event_type: 'Lock', wait_event: 'transactionid', waited_xid: expect.stringMatching(/^\d+$/),
      wait_mode: 'ShareLock', grant_mode: 'ExclusiveLock' })
    expect(wait.granted_xid).toBe(wait.waited_xid)
    expect(wait.statement).toBe(follower.lock!.statement)
    expect(pending).toEqual({ done: false, sent: [], audits: 0 })
    expect(leader.outcome).toBe(rollback ? 'rollback' : 'commit')
    expect(follower.outcome).toBe(refused ? 'rollback' : 'commit')
    expect(results.close).toMatchObject(closed ? { status: 200, body: { id: f.year, isClosed: true, closedBy: f.actor } }
      : { status: 500, body: { error: 'Failed to update fiscal year' } })
    expect(results.disburse).toMatchObject(paid ? { status: 200, body: { id: f.doc, tenantId: f.tenant, disbursedBy: f.actor } }
      : { status: 500, body: { error: 'Failed to disburse employee advance' } })
    expect(errors).toHaveLength(rollback || refused ? 1 : 0)
    if (rollback) expect([errors[0].message, errors[0].cause]).toContain(sentinel)
    if (refused) expect(errors[0]).toMatchObject({ path: 'api/employee-advances/[id]/disburse', code: 'GL_FISCAL_YEAR_CLOSED' })
    checkState(f, before, after, paid, closed, payer)
  })
})
