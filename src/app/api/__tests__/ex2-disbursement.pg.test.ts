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
import { POST as cancel } from '@/app/api/employee-advances/[id]/cancel/route'
import { POST as disburse } from '@/app/api/employee-advances/[id]/disburse/route'
import { POST as approve } from '@/app/api/employee-advances/[id]/approve/route'
import { PUT as editAdvance } from '@/app/api/employee-advances/[id]/route'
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
const marker = 'EX2 rejected advance COMMIT'
type Action = 'disburse' | 'cancel'
type Identity = { pid: number; xid: string }
type Writer = {
  action: Action | 'approve' | 'edit'; actor: string; begin?: Identity; end?: Identity; mutation?: Identity; outcome?: string
  statusRead?: unknown; role?: string; tenant?: string; atCommit?: number; legs?: number
  hold?: () => Promise<void>; reject?: boolean
}
let nextWriter: Writer | undefined

function record(data: object) {
  appendFileSync(process.env.W03_SCHEDULES!, JSON.stringify(data) + '\n')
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
      if (/^commit$/i.test(text)) {
        writer.atCommit = events.filter(e => e.tenantId === writer.tenant).length
        await writer.hold?.()
        if (writer.reject && writer.mutation) throw new Error(marker)
      }
      const result = await client.query(query, values).catch(error => {
        sqlErrors.push(error.code)
        throw error
      })
      if (/^begin\b/i.test(text)) writer.begin = await identity()
      if (/^(commit|rollback)$/i.test(text)) writer.outcome = text.toLowerCase()
      if (/^select[\s\S]*from "employee_advances"/i.test(text)) {
        const row = result.rows[0]
        writer.statusRead = Array.isArray(row) ? row[result.fields.findIndex(col => col.name === 'status')] : row?.status
        const context = (await client.query("select current_user as role, current_setting('app.tenant_id') as tenant")).rows[0]
        writer.role = context.role
        writer.tenant = context.tenant
      }
      if (/^insert into "gl_entries"/i.test(text)) writer.legs = (writer.legs ?? 0) + (result.rowCount ?? 0)
      if (/^update "employee_advances"/i.test(text) && result.rowCount === 1) writer.mutation = await identity()
      return result
    },
  }
}

async function drain() {
  await new Promise<void>(resolve => setImmediate(resolve))
  await Promise.all(mockAudits.splice(0))
}

async function seed() {
  const tenant = randomUUID(), owner = randomUUID(), hr = randomUUID(), employee = randomUUID(), profile = randomUUID()
  const year = randomUUID(), doc = randomUUID(), bank = randomUUID(), advance = randomUUID(), cash = randomUUID()
  const wallet = randomUUID(), branch = randomUUID(), activity = randomUUID(), voucher = `ADV-${doc.slice(0, 8)}`
  await pool.query(`insert into tenants (id,name,slug,email,business_type,currency,timezone,status)
    values ($1,'Salon',$2,$3,'salon','KWD','Asia/Kuwait','active')`, [tenant, `salon-${tenant}`, `${tenant}@example.test`])
  await pool.query(`insert into activities (id,tenant_id,name,business_type,is_default,is_active)
    values ($1,$2,'Salon','salon',true,true)`, [activity, tenant])
  await pool.query(`insert into branches (id,tenant_id,activity_id,name,code,is_default,is_active,timezone)
    values ($1,$2,$3,'Main','MN',true,true,'Asia/Kuwait')`, [branch, tenant, activity])
  await pool.query(`insert into accounts (id,email,password_hash,full_name,currency,wallet_balance)
    values ($1,$2,$3,'Owner','KWD','7.000')`, [wallet, `${owner}@example.test`, randomUUID()])
  await pool.query(`insert into users (id,tenant_id,email,password_hash,full_name,role,access_mode,is_active,account_id)
    values ($1,$3,$4,$6,'Owner','owner','company',true,$7), ($2,$3,$5,$6,'Stylist','cashier','company',true,null),
           ($8,$3,$9,$6,'HR','hr_manager','company',true,null)`,
  [owner, employee, tenant, `${owner}@example.test`, `${employee}@example.test`, randomUUID(), wallet, hr, `${hr}@example.test`])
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
  return { tenant, owner, hr, employee, profile, branch, year, doc, voucher, advance, bank, cash, wallet }
}
type Fixture = Awaited<ReturnType<typeof seed>>

async function post(f: Fixture, writer: Writer) {
  const { action, actor } = writer
  const owner = actor === f.owner
  jest.mocked(authWithCompany).mockResolvedValueOnce({ user: {
    id: actor, tenantId: f.tenant, role: owner ? 'owner' : 'hr_manager', isOwner: owner, businessType: 'salon',
  } } as Awaited<ReturnType<typeof authWithCompany>>)
  const body = action === 'cancel' ? { cancellationReason: reason }
    : { disbursementMethod: 'bank_transfer', disbursementReference: `BANK-${actor}` }
  const route = action === 'cancel' ? cancel : disburse
  nextWriter = writer
  const response = await route(new NextRequest(`https://example.test/api/employee-advances/${f.doc}/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: f.doc }) })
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
  const year = await rows('select id,is_closed,closed_by from fiscal_years where tenant_id=$1')
  const audit = await rows('select id,user_id,tenant_id,entity_type,action,entity_id from activity_logs where tenant_id=$1 order by id')
  const sent = events.filter(e => e.tenantId === f.tenant)
  return { advances, gl, balances, wallet, credits, recoveries, year, audit, sent }
}
type State = Awaited<ReturnType<typeof snapshot>>

async function opening(f: Fixture) {
  const before = await snapshot(f)
  expect(before).toMatchObject({
    advances: [{ id: f.doc, tenant_id: f.tenant, status: 'approved', approved_amount: '5.000', balance_amount: '0.000' }],
    gl: [], credits: [], recoveries: [], audit: [], sent: [], year: [{ id: f.year, is_closed: false, closed_by: null }],
    balances: [f.advance, f.bank, f.cash].map(id => ({ id, currency: 'KWD', balance: '0.000' })),
    wallet: [{ id: f.wallet, currency: 'KWD', wallet_balance: '7.000' }],
  })
  return before
}

function economics(state: State) {
  const { advances, gl, balances, wallet, credits, recoveries, year } = state
  return { advances, gl, balances, wallet, credits, recoveries, year }
}

function summary(state: State) {
  const doc = state.advances[0]
  return {
    count: state.advances.length, status: doc.status, actor: doc.disbursed_by, reference: doc.disbursement_reference,
    amount: doc.disbursed_amount, outstanding: doc.balance_amount, cancelledBy: doc.cancelled_by,
    reason: doc.cancellation_reason, balances: state.balances.map(a => a.balance),
    legs: state.gl.map(r => [r.voucher_number, r.account_id, r.party_id, r.debit, r.credit]).sort(),
    sent: state.sent.map(e => `${e.entityType}:${e.action}:${e.id}`).sort(),
    audit: state.audit.map(a => `${a.entity_type}:${a.action}:${a.entity_id}`).sort(),
  }
}

function oracle(f: Fixture, payer: string | null, canceller: string | null) {
  const sent: string[] = []
  const legs: (string | null)[][] = []
  const ledger = [`gl-entry:created:${f.doc}`, `account:updated:${f.advance}`, `account:updated:${f.bank}`]
  if (payer) {
    legs.push([f.voucher, f.advance, f.employee, '5.000', '0.000'], [f.voucher, f.bank, null, '0.000', '5.000'])
    sent.push(...ledger, `employee-advance:updated:${f.doc}`, `gl-entry:created:${f.doc}`)
  }
  if (canceller) {
    if (payer) {
      legs.push([`REV-${f.voucher}`, f.advance, f.employee, '0.000', '5.000'], [`REV-${f.voucher}`, f.bank, null, '5.000', '0.000'])
      sent.push(...ledger)
    }
    sent.push(`employee-advance:updated:${f.doc}`, `gl-entry:updated:${f.doc}`)
  }
  return {
    count: 1, status: canceller ? 'cancelled' : 'disbursed', actor: payer, reference: payer ? `BANK-${payer}` : null,
    amount: payer ? '5.000' : null, outstanding: payer ? '5.000' : '0.000', cancelledBy: canceller,
    reason: canceller ? reason : null, balances: payer && !canceller ? ['5.000', '-5.000', '0.000'] : ['0.000', '0.000', '0.000'],
    legs: legs.sort(), sent: sent.sort(), audit: sent.map(e => e.replaceAll('-', '_').split(':')[0] + ':' + e.split(':')[1].slice(0, -1) + ':' + e.split(':')[2]).sort(),
  }
}

async function observe(leader: Writer, follower: Writer, done: () => boolean) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const { rows } = await admin.query(`select pid,backend_xid::text xid,state,wait_event_type,wait_event,
      pg_blocking_pids(pid) blockers,query as statement from pg_stat_activity
      where datname=$1 and pid=any($2::integer[]) order by pid`, [dbName, [leader.begin?.pid, follower.begin?.pid]])
    const waiter = rows.find(row => row.pid === follower.begin?.pid)
    if (waiter?.wait_event_type === 'Lock' && waiter.blockers.includes(leader.begin?.pid)) return { blocked: true, rows }
    if (done() && waiter) return { blocked: false, rows }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('No observed blocker or completed follower')
}

async function race(first: Action, second: Action, rollback: boolean, reverseActors: boolean) {
  const f = await seed()
  const before = await opening(f)
  const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const leader: Writer = { actor: reverseActors ? f.hr : f.owner, action: first, reject: rollback, hold: async () => {
    held.resolve()
    await release.promise
  } }
  const follower: Writer = { actor: reverseActors ? f.owner : f.hr, action: second }
  const one = post(f, leader)
  let two: ReturnType<typeof post> | undefined
  let done = false
  let observation: Awaited<ReturnType<typeof observe>>
  let beforeRelease: object
  try {
    await Promise.race([held.promise, one.then(res => { throw new Error('Leader missed barrier: ' + JSON.stringify(res)) })])
    await expect(pool.query('select id from employee_advances where tenant_id=$1 and id=$2 for update nowait', [f.tenant, f.doc]))
      .rejects.toMatchObject({ code: '55P03' })
    // Activity INSERTs can wait on the leader's tenant_usage lock. Only drain them after release.
    await new Promise<void>(resolve => setImmediate(resolve))
    two = post(f, follower).finally(() => { done = true })
    observation = await observe(leader, follower, () => done)
    beforeRelease = { followerRead: follower.statusRead, done, sent: events.filter(e => e.tenantId === f.tenant) }
  } finally {
    release.resolve()
    await Promise.allSettled([one, two])
  }
  const results = [await one, await two!]
  const after = await snapshot(f)
  record({ f, first, second, rollback, reverseActors, probe: '55P03', leader, follower, observation, beforeRelease, results, before, after })
  expect(leader.begin?.pid).not.toBe(follower.begin?.pid)
  expect(leader.begin?.xid).not.toBe(follower.begin?.xid)
  for (const writer of [leader, follower]) {
    expect(writer.begin).toBeDefined()
    expect(writer.end).toEqual(writer.begin)
    expect(writer).toMatchObject({ role: 'app_user', tenant: f.tenant })
  }
  expect(leader.mutation).toEqual(leader.begin)
  expect(leader.outcome).toBe(rollback ? 'rollback' : 'commit')
  expect(observation.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...leader.begin, state: 'idle in transaction' }),
    expect.objectContaining({ ...follower.begin, wait_event_type: 'Lock', blockers: [leader.begin!.pid] }),
  ]))
  expect(after.advances[0]).toMatchObject({ tenant_id: f.tenant, id: f.doc, user_id: f.employee })
  for (const leg of after.gl) expect(leg).toMatchObject({ tenant_id: f.tenant, fiscal_year_id: f.year,
    voucher_type: 'employee_advance', voucher_id: f.doc })
  expect(after).toMatchObject({ wallet: before.wallet, credits: [], recoveries: [], year: before.year })
  const payer = !rollback && first === 'disburse' ? leader.actor : rollback && second === 'disburse' ? follower.actor : null
  const canceller = !rollback && first === 'cancel' ? leader.actor : second === 'cancel' ? follower.actor : null
  const refused = !rollback && second === 'disburse'
  return {
    observed: { first, second, rollback, reverseActors, statuses: results.map(r => r.status), follower: follower.outcome, ...summary(after) },
    expected: { first, second, rollback, reverseActors, statuses: [rollback ? 500 : 200, refused ? 400 : 200],
      follower: refused ? 'rollback' : 'commit', ...oracle(f, payer, canceller) },
  }
}

type LifecycleWriter = Writer & { action: 'approve' | 'edit' | 'cancel' }

async function requested(status: 'draft' | 'pending_approval') {
  const f = await seed()
  await pool.query(`update employee_advances set status=$3, approved_amount=null, requested_at=now(),
    created_by=$4, recovery_installments=2, recovery_amount_per_installment='2.500'
    where tenant_id=$1 and id=$2`, [f.tenant, f.doc, status, status === 'draft' ? f.owner : f.employee])
  const before = await snapshot(f)
  expect(before).toMatchObject({
    advances: [{ id: f.doc, tenant_id: f.tenant, user_id: f.employee, status, requested_amount: '5.000',
      approved_amount: null, approved_by: null, approved_at: null, balance_amount: '0.000',
      recovery_installments: 2, recovery_amount_per_installment: '2.500' }],
    balances: [f.advance, f.bank, f.cash].map(id => ({ id, currency: 'KWD', balance: '0.000' })),
    wallet: [{ id: f.wallet, currency: 'KWD', wallet_balance: '7.000' }], year: [{ id: f.year, is_closed: false }],
    gl: [], credits: [], recoveries: [], audit: [], sent: [],
  })
  return { f, before }
}

async function lifecycle(f: Fixture, writer: LifecycleWriter) {
  if (writer.action === 'cancel') return post(f, writer)
  const owner = writer.actor === f.owner
  jest.mocked(authWithCompany).mockResolvedValueOnce({ user: {
    id: writer.actor, tenantId: f.tenant, role: owner ? 'owner' : 'hr_manager', isOwner: owner, businessType: 'salon',
  } } as Awaited<ReturnType<typeof authWithCompany>>)
  const editing = writer.action === 'edit'
  const body = editing ? { requestedAmount: '4.500', recoveryInstallments: 3, notes: 'Draft revision' }
    : { approvedAmount: owner ? '5.000' : '4.000', approvalNotes: `Approval ${writer.actor}` }
  const path = `employee-advances/${f.doc}${editing ? '' : '/approve'}`
  const route = editing ? editAdvance : approve
  nextWriter = writer
  const response = await route(new NextRequest(`https://example.test/api/${path}`, {
    method: editing ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: f.doc }) })
  return { status: response.status, body: await response.json() }
}

function lifecycleRefusal(action: 'approve' | 'edit') {
  return { status: 400, body: { error: action === 'approve' ? 'Advance cannot be approved in current status'
    : 'Only draft or pending advances can be edited' } }
}

function soleMutation(f: Fixture, before: State, winner: LifecycleWriter) {
  const owner = winner.actor === f.owner
  const change = winner.action === 'approve' ? {
    status: 'approved', approved_amount: owner ? '5.000' : '4.000', approved_by: winner.actor,
    approval_notes: `Approval ${winner.actor}`, approved_at: expect.any(Date),
    recovery_amount_per_installment: owner ? '2.500' : '2.000',
  } : winner.action === 'edit' ? {
    requested_amount: '4.500', recovery_installments: 3, recovery_amount_per_installment: '1.500', notes: 'Draft revision',
  } : { status: 'cancelled', cancelled_by: winner.actor, cancelled_at: expect.any(Date), cancellation_reason: reason }
  const types = winner.action === 'cancel' ? ['employee-advance', 'gl-entry'] : ['employee-advance']
  return {
    ...economics(before), advances: [{ ...before.advances[0], ...change, updated_at: expect.any(Date) }],
    sent: types.map(entityType => expect.objectContaining({ tenantId: f.tenant, id: f.doc, entityType, action: 'updated' })),
    audit: types.map(type => expect.objectContaining({ tenant_id: f.tenant, entity_id: f.doc,
      entity_type: type.replace('-', '_'), action: 'update' })),
  }
}

function ordered(state: State) {
  return { ...state, audit: [...state.audit].sort((a, b) => a.entity_type.localeCompare(b.entity_type)) }
}

;(pgUrl ? describe : describe.skip)('EX2 5.000 KWD employee advance disbursement', () => {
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

  describe('EX2-APPROVAL', () => {
    test.each(['approve', 'edit', 'cancel'] as const)('serial %s control and terminal-state guards', async action => {
      const { f, before } = await requested(action === 'approve' ? 'pending_approval' : 'draft')
      const winner: LifecycleWriter = { action, actor: f.owner }
      const accepted = await lifecycle(f, winner)
      const single = await snapshot(f)
      record({ approvalSerial: action, f, before, winner, accepted, single })
      expect(accepted).toMatchObject({ status: 200, body: { id: f.doc, tenantId: f.tenant } })
      expect(ordered(single)).toEqual(soleMutation(f, before, winner))
      if (action !== 'edit') {
        for (const attempt of ['approve', 'edit'] as const) {
          const response = await lifecycle(f, { action: attempt, actor: f.hr })
          const after = await snapshot(f)
          record({ approvalSerial: action, attempt, response, after })
          expect(response).toEqual(lifecycleRefusal(attempt))
          expect(after).toEqual(single)
        }
      }
      expect(logError).not.toHaveBeenCalled()
    })

    describe.each([false, true])('leader rollback=%s', rollback => {
      test.each([
        ['approve', 'approve', 'owner'], ['approve', 'approve', 'hr'], ['approve', 'edit', 'owner'],
        ['cancel', 'approve', 'owner'], ['cancel', 'edit', 'owner'],
      ] as const)('%s before %s, %s first: wait and preserve the sole winner', async (first, second, actor) => {
        const initial = second === 'approve' ? 'pending_approval' : 'draft'
        const { f, before } = await requested(initial)
        const held = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
        const leader: LifecycleWriter = { action: first, actor: f[actor], reject: rollback, hold: async () => {
          held.resolve()
          await release.promise
        } }
        const follower: LifecycleWriter = { action: second, actor: actor === 'owner' ? f.hr : f.owner }
        const one = lifecycle(f, leader)
        let two: ReturnType<typeof lifecycle> | undefined
        let done = false
        let wait: Awaited<ReturnType<typeof observe>>
        let beforeRelease: object
        try {
          await Promise.race([held.promise, one.then(res => { throw new Error('Leader missed barrier: ' + JSON.stringify(res)) })])
          await expect(pool.query('select id from employee_advances where tenant_id=$1 and id=$2 for update nowait', [f.tenant, f.doc]))
            .rejects.toMatchObject({ code: '55P03' })
          await new Promise<void>(resolve => setImmediate(resolve))
          two = lifecycle(f, follower).finally(() => { done = true })
          wait = await observe(leader, follower, () => done)
          beforeRelease = { done, followerRead: follower.statusRead, sent: events.filter(e => e.tenantId === f.tenant) }
        } finally {
          release.resolve()
          await Promise.allSettled([one, two])
        }
        const results = [await one, await two!]
        const after = await snapshot(f)
        record({ approvalRace: true, f, initial, before, rollback, leader, follower, probe: '55P03', wait, beforeRelease, results, after })
        expect(leader.begin?.pid).not.toBe(follower.begin?.pid)
        expect(leader.begin?.xid).not.toBe(follower.begin?.xid)
        for (const writer of [leader, follower]) {
          expect(writer.begin).toBeDefined()
          expect(writer.end).toEqual(writer.begin)
          expect(writer).toMatchObject({ role: 'app_user', tenant: f.tenant })
        }
        expect(leader.statusRead).toBe(initial)
        expect(leader.mutation).toEqual(leader.begin)
        expect(leader.outcome).toBe(rollback ? 'rollback' : 'commit')
        expect(wait.blocked).toBe(true)
        expect(wait.rows).toEqual(expect.arrayContaining([
          expect.objectContaining({ ...leader.begin, state: 'idle in transaction' }),
          expect.objectContaining({ ...follower.begin, wait_event_type: 'Lock', blockers: [leader.begin!.pid],
            statement: expect.stringMatching(/employee_advances/i) }),
        ]))
        expect(logError).toHaveBeenCalledTimes(rollback ? 1 : 0)
        if (rollback) expect(JSON.stringify(jest.mocked(logError).mock.calls, (_key, value) =>
          value instanceof Error ? { message: value.message, cause: value.cause } : value)).toContain(marker)
        const success = expect.objectContaining({ status: 200, body: expect.objectContaining({ id: f.doc, tenantId: f.tenant }) })
        const winner = rollback ? follower : leader
        expect({ results, secondMutation: follower.mutation, state: ordered(after) }).toEqual({
          results: [rollback ? { status: 500, body: { error: `Failed to ${first} employee advance` } } : success,
            rollback ? success : lifecycleRefusal(second)],
          secondMutation: rollback ? follower.begin : undefined, state: soleMutation(f, before, winner),
        })
      })
    })

    test('rejected approval COMMIT restores pending state without dispatch or activity', async () => {
      const { f, before } = await requested('pending_approval')
      const writer: LifecycleWriter = { action: 'approve', actor: f.owner, reject: true }
      const start = events.length
      const response = await lifecycle(f, writer)
      const after = await snapshot(f)
      const dispatched = events.slice(start)
      record({ approvalCommitRejected: true, f, writer, before, response, after, dispatched })
      expect(writer.begin).toBeDefined()
      expect(writer).toMatchObject({ mutation: writer.begin, end: writer.begin, tenant: f.tenant,
        role: 'app_user', statusRead: 'pending_approval', outcome: 'rollback' })
      expect(response).toEqual({ status: 500, body: { error: 'Failed to approve employee advance' } })
      expect(logError).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(jest.mocked(logError).mock.calls, (_key, value) =>
        value instanceof Error ? { message: value.message, cause: value.cause } : value)).toContain(marker)
      expect(economics(after)).toEqual(economics(before))
      expect({ atCommit: writer.atCommit, dispatched, audit: after.audit }).toEqual({ atCommit: 0, dispatched: [], audit: [] })
    })
  })

  test('AC1 serial and concurrent disbursement and cancellation have the same single-winner economics and effects', async () => {
    const f = await seed()
    const before = await opening(f)
    const writer: Writer = { action: 'disburse', actor: f.owner }
    const paid = await post(f, writer)
    const single = await snapshot(f)
    const repeat = await post(f, { action: 'disburse', actor: f.hr })
    const unchanged = await snapshot(f)
    const reversed = await post(f, { action: 'cancel', actor: f.hr })
    const cancelled = await snapshot(f)
    record({ serial: true, f, before, writer, paid, single, repeat, unchanged, reversed, cancelled })
    expect(paid).toMatchObject({ status: 200, body: { id: f.doc, tenantId: f.tenant, disbursedBy: f.owner } })
    expect(summary(single)).toEqual(oracle(f, f.owner, null))
    expect(repeat).toEqual({ status: 400, body: { error: 'Only approved advances can be disbursed' } })
    expect(unchanged).toEqual(single)
    expect(reversed.status).toBe(200)
    expect(summary(cancelled)).toEqual(oracle(f, f.owner, f.hr))
    expect(logError).not.toHaveBeenCalled()
    const cases = []
    for (const rollback of [false, true]) {
      cases.push(await race('disburse', 'disburse', rollback, false))
      cases.push(await race('disburse', 'disburse', rollback, true))
      cases.push(await race('cancel', 'disburse', rollback, false))
      cases.push(await race('disburse', 'cancel', rollback, true))
    }
    expect(cases.map(c => c.observed)).toEqual(cases.map(c => c.expected))
  })

  test('AC2 COMMIT fault rolls back both GL legs and advance, without dispatch or activity; retry posts once', async () => {
    const f = await seed()
    const before = await opening(f)
    const start = events.length
    const writer: Writer = { action: 'disburse', actor: f.owner, reject: true }
    const response = await post(f, writer)
    const after = await snapshot(f)
    const dispatched = events.slice(start)
    record({ commitRejected: true, f, writer, response, before, after, dispatched })
    expect(writer.begin).toBeDefined()
    expect(writer).toMatchObject({ mutation: writer.begin, end: writer.begin, role: 'app_user', tenant: f.tenant,
      outcome: 'rollback', legs: 2 })
    expect(response).toEqual({ status: 500, body: { error: 'Failed to disburse employee advance' } })
    expect(logError).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(jest.mocked(logError).mock.calls, (_key, value) =>
      value instanceof Error ? { message: value.message, cause: value.cause } : value)).toContain(marker)
    expect(economics(after)).toEqual(economics(before))
    const retry = await post(f, { action: 'disburse', actor: f.owner })
    const final = await snapshot(f)
    record({ retry, final })
    expect(retry.status).toBe(200)
    expect({ atCommit: writer.atCommit, dispatched, audit: after.audit, final: summary(final) }).toEqual({
      atCommit: 0, dispatched: [], audit: before.audit, final: oracle(f, f.owner, null),
    })
  })
})
