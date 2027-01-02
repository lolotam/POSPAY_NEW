/** @jest-environment node */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient } from 'pg'
import type { CompanySession } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { setupDatabase, trackPostgresCompetitor } from '@/lib/appointments/booking/test-support/postgres'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { errorContractHeaders } from '@/lib/errors/contract'
import { hashRequest } from '@/lib/idempotency'
import { paymentReconciliationReconcileSchema } from '@/lib/validation/schemas/accounting'
import { broadcastChange, logAndBroadcast, type BroadcastMessage } from '@/lib/websocket/broadcast'
import type { LogActivityParams } from '@/lib/utils/activity-log'
import { logActivity } from '@/lib/utils/activity-log'
import { POST as cancelPaymentEntry } from '../accounting/payment-entries/[id]/cancel/route'
import { POST as apply } from '../accounting/payment-reconciliation/reconcile/route'
import { POST as unapply } from '../accounting/payment-reconciliation/unreconcile/route'
import { PUT as voidSale } from '../sales/[id]/route'
import { POST as collect } from '../sales/[id]/payments/route'
import { POST as createSale } from '../sales/route'

const context = new AsyncLocalStorage<{ client: PoolClient; session: CompanySession }>()
let mockPool: Pool

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => context.getStore()?.session ?? null),
  resolveUserIdRequired: jest.fn(async (session: CompanySession) => session.user.id),
}))
jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => ({ connect: async () => {
    const request = context.getStore()
    if (!request) throw new Error('No pinned route connection')
    return request.client
  } }),
  getSharedPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => {
  const actual = jest.requireActual<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
  return {
    ...actual,
    broadcastChange: jest.fn(actual.broadcastChange),
    logAndBroadcast: jest.fn(actual.logAndBroadcast),
  }
})
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log'),
  logActivity: jest.fn(async ({ entityType, entityId, action }: LogActivityParams) => {
    recordDispatch('activity', entityType, entityId, action)
  }),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn(), logInfo: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

const target = process.env.TEST_PG_URL
const run = target ? describe : describe.skip
const SALE_ROW = /\bfrom\s+"sales"[\s\S]*\bfor update\b/i
const ROLLBACK = 'EX1 injected before the outer commit'
const APPLIED = '2.003'
const COLLECTED = '1.001'

type Operation = 'apply' | 'void' | 'unapply' | 'collect'
type Reply = { status: number; body: Record<string, unknown> }
type Actor = { id: string; tenant: string; role: CompanySession['user']['role'] }
type Identity = { pid: number; xid: string | null }

type TraceEntry = { step: string; identity?: Identity; type?: string; id?: string; action?: string }
const traces = new WeakMap<PoolClient, TraceEntry[]>()
const published: BroadcastMessage[] = []

function recordDispatch(step: 'processor' | 'activity', type: string, id: string | undefined, action: string) {
  const request = context.getStore()
  if (request) traces.get(request.client)?.push({ step, type, id, action })
}

function gate() {
  let signal!: () => void
  let release!: () => void
  const reached = new Promise<void>(resolve => { signal = resolve })
  const open = new Promise<void>(resolve => { release = resolve })
  return { reached, release, hold: async () => { signal(); await open } }
}

async function identity(client: PoolClient): Promise<Identity> {
  const { rows } = await client.query<Identity>('select pg_backend_pid() as pid, pg_current_xact_id_if_assigned()::text as xid')
  return rows[0]
}

function connection(client: PoolClient, options: { pause?: ReturnType<typeof gate>; rollback?: boolean; sale?: string } = {}) {
  const proxy = Object.create(client) as PoolClient
  const states: string[] = []
  const trace: TraceEntry[] = []
  traces.set(proxy, trace)
  let before: Identity | undefined
  let after: Identity | undefined
  let rolledBack = false
  let injected = false
  proxy.release = () => {}
  proxy.query = (async (...args: unknown[]) => {
    const first = args[0] as string | { text: string; values?: unknown[] }
    const text = typeof first === 'string' ? first : first.text
    const values = args[1] ?? (typeof first === 'string' ? undefined : first.values)
    const saleLock = !!options.sale && SALE_ROW.test(text) && Array.isArray(values) && values.includes(options.sale)
    if (saleLock && !before) before = await identity(client)
    if (after && /^commit\s*;?$/i.test(text.trim())) {
      trace.push({ step: 'before outer commit', identity: await identity(client) })
    }
    if (options.rollback && /^commit\s*;?$/i.test(text.trim())) {
      injected = true
      throw new Error(ROLLBACK)
    }
    try {
      const result = await Reflect.apply(client.query, client, args)
      if (injected && /^rollback\s*;?$/i.test(text.trim())) rolledBack = true
      if (options.sale && /^(?:savepoint|release savepoint)\s/i.test(text.trim())) {
        trace.push({ step: text.trim().toLowerCase(), identity: await identity(client) })
      }
      if (options.sale && /^(?:commit|rollback)\s*;?$/i.test(text.trim())) {
        trace.push({ step: rolledBack ? 'outer rollback' : text.trim().toLowerCase().replace(/;$/, '') })
      }
      if (saleLock && !after) {
        after = await identity(client)
        await options.pause?.hold()
      }
      return result
    } catch (error) {
      if (typeof (error as { code?: string }).code === 'string') states.push((error as { code: string }).code)
      throw error
    }
  }) as PoolClient['query']
  return { proxy, states, trace, before: () => before, after: () => after, rolledBack: () => rolledBack }
}

function request(path: string, method: string, body: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method, body: JSON.stringify(body),
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
  })
}

async function reply(response: Response): Promise<Reply> {
  return { status: response.status, body: await response.json() }
}

function isRollback(error: unknown): boolean {
  for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
    if (cause.message === ROLLBACK) return true
  }
  return false
}

run('A-P04.2 sale allocation and void on PostgreSQL', () => {
  let oldRole = process.env.DATABASE_APP_ROLE
  const previousProcessor = Object.getOwnPropertyDescriptor(globalThis, '__broadcastProcessor')
  const previousFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  let httpAttempts = 0
  beforeAll(async () => {
    if (!/^postgresql:\/\/w03_[a-f0-9]{20}:[a-f0-9]{48}@127\.0\.0\.1:[0-9]{1,5}\/postgres$/.test(target ?? '') ||
        Object.keys(process.env).some(key => /^PG[A-Z_]+$/i.test(key))) {
      throw new Error('Use only the isolated lane TEST_PG_URL')
    }
    globalThis.__broadcastProcessor = message => {
      published.push({ ...message, branchIds: message.branchIds?.slice() })
      recordDispatch('processor', message.entityType, message.id, message.action)
    }
    globalThis.fetch = async () => {
      httpAttempts++
      throw new Error('HTTP disabled in the EX2 processor observer')
    }
    oldRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    mockPool = new Pool({ connectionString: target, max: 8, connectionTimeoutMillis: 5000,
      statement_timeout: 20_000, idle_in_transaction_session_timeout: 30_000 })
    const client = await mockPool.connect()
    try {
      expect((await client.query('show server_version_num')).rows).toEqual([{ server_version_num: '180007' }])
      await setupDatabase(client)
    } finally { client.release() }
  }, 120_000)

  afterAll(async () => {
    try { await mockPool?.end() } finally {
      if (previousProcessor) Object.defineProperty(globalThis, '__broadcastProcessor', previousProcessor)
      else Reflect.deleteProperty(globalThis, '__broadcastProcessor')
      if (previousFetch) Object.defineProperty(globalThis, 'fetch', previousFetch)
      else Reflect.deleteProperty(globalThis, 'fetch')
      if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = oldRole
      __resetAppRoleCheckForTests()
    }
    expect(httpAttempts).toBe(0)
  })

  function as<T>(actor: Actor, client: PoolClient, work: () => Promise<T>) {
    const session: CompanySession = { user: {
      id: actor.id, accountId: null, role: actor.role, tenantId: actor.tenant, tenantSlug: actor.tenant,
      tenantName: 'EX1', name: 'EX1 staff', email: actor.id + '@example.test', businessType: 'retail',
      aiEnabled: false, isSuperAdmin: false, isOwner: actor.role === 'owner', mode: 'company',
    } }
    return context.run({ client, session }, work)
  }

  async function single<T>(actor: Actor, work: () => Promise<T>) {
    const client = await mockPool.connect()
    try { return await as(actor, connection(client).proxy, work) } finally { client.release() }
  }

  async function seedTenant() {
    const id = randomUUID()
    await mockPool.query(`insert into tenants (id,slug,name,email,business_type,currency,tax_rate,tax_inclusive,timezone)
      values ($1,$2,'EX1',$3,'retail','KWD','0',false,'UTC')`, [id, id, id + '@example.test'])
    return id
  }

  async function seedActor(tenant: string, role: Actor['role'], branch?: string): Promise<Actor> {
    const id = randomUUID()
    await mockPool.query(`insert into users (id,tenant_id,email,password_hash,full_name,role,access_mode)
      values ($1,$2,$3,'fixture','EX1 staff',$4,$5)`, [id, tenant, id + '@example.test', role, branch ? 'scoped' : 'company'])
    if (branch) await mockPool.query('insert into user_scopes (tenant_id,user_id,branch_id) values ($1,$2,$3)', [tenant, id, branch])
    return { id, tenant, role }
  }

  async function fixture() {
    published.length = 0
    jest.mocked(broadcastChange).mockClear()
    jest.mocked(logAndBroadcast).mockClear()
    jest.mocked(logError).mockClear()
    const tenant = await seedTenant()
    const owner = await seedActor(tenant, 'owner')
    const accountant = await seedActor(tenant, 'accounts_manager')
    const [branch, otherBranch, activity, warehouse, item, customer, profile, shift, fiscal, cash, ar, revenue, stock, cogs, receipt, payable] =
      Array.from({ length: 16 }, () => randomUUID())
    await mockPool.query('insert into tenant_usage (tenant_id) values ($1) on conflict do nothing', [tenant])
    await mockPool.query("insert into activities (id,tenant_id,name,business_type,is_default) values ($1,$2,'Retail','retail',true)", [activity, tenant])
    await mockPool.query(`insert into branches (id,tenant_id,activity_id,name,code,is_default)
      values ($1,$3,$4,'Main','main',true),($2,$3,$4,'Other','other',false)`, [branch, otherBranch, tenant, activity])
    await mockPool.query("insert into warehouses (id,tenant_id,branch_id,name,code,is_default) values ($1,$2,$3,'Main','main',true)", [warehouse, tenant, branch])
    await mockPool.query("insert into items (id,tenant_id,name,selling_price,cost_price,track_stock) values ($1,$2,'Tracked merchandise','10.007','3.005',true)", [item, tenant])
    await mockPool.query("insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock) values ($1,$2,$3,'5.000')", [tenant, warehouse, item])
    await mockPool.query("insert into customers (id,tenant_id,name,credit_limit) values ($1,$2,'EX1 Buyer','50.000')", [customer, tenant])
    await mockPool.query(`insert into fiscal_years (id,tenant_id,name,start_date,end_date,is_closed)
      values ($1,$2,'EX1',current_date-365,current_date+365,false)`, [fiscal, tenant])
    await mockPool.query(`insert into chart_of_accounts (id,tenant_id,name,account_number,root_type,account_type,currency)
      values ($2,$1,'Cash','1000','asset','cash','KWD'),($3,$1,'Receivable','1100','asset','receivable','KWD'),
      ($4,$1,'Revenue','4100','income','income_account','KWD'),($5,$1,'Inventory','1200','asset','stock','KWD'),
      ($6,$1,'COGS','5100','expense','cost_of_goods_sold','KWD'),($7,$1,'Accounts Payable','2110','liability','payable','KWD')`,
    [tenant, cash, ar, revenue, stock, cogs, payable])
    await mockPool.query(`insert into accounting_settings (tenant_id,current_fiscal_year_id,auto_post_sales,
      default_cash_account_id,default_receivable_account_id,default_income_account_id,default_stock_account_id,default_cogs_account_id,
      default_payable_account_id)
      values ($1,$2,true,$3,$4,$5,$6,$7,$8)`, [tenant, fiscal, cash, ar, revenue, stock, cogs, payable])
    await mockPool.query(`insert into modes_of_payment (tenant_id,name,type,method_key,default_account_id,is_enabled)
      values ($1,'Cash','cash','cash',$2,true)`, [tenant, cash])
    await mockPool.query(`insert into pos_profiles (id,tenant_id,name,branch_id,warehouse_id,status)
      values ($1,$2,'EX1 register',$3,$4,'active')`, [profile, tenant, branch, warehouse])
    await mockPool.query(`insert into pos_profile_users (tenant_id,pos_profile_id,user_id,is_default)
      values ($1,$2,$3,true)`, [tenant, profile, owner.id])
    await mockPool.query(`insert into pos_opening_entries (id,tenant_id,entry_number,pos_profile_id,user_id,warehouse_id,branch_id,status,opening_time)
      values ($1,$2,'EX1 opening',$3,$4,$5,$6,'open',now())`, [shift, tenant, profile, owner.id, warehouse, branch])
    await mockPool.query(`insert into pos_opening_balances (tenant_id,opening_entry_id,payment_method,opening_amount)
      values ($1,$2,'cash','20.000')`, [tenant, shift])
    const opened = await single(owner, async () => reply(await createSale(request('sales', 'POST', {
      warehouseId: warehouse, customerId: customer, paymentMethod: 'credit', amountPaid: '0.000',
      subtotal: '10.007', discount: '0.000', tax: '0.000', total: '10.007',
      cartItems: [{ itemId: item, name: 'Tracked merchandise', quantity: 1, unitPrice: 10.007, discount: 0 }],
    }))))
    expect(opened).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    const sale = String(opened.body.id)
    await mockPool.query(`insert into payment_entries (id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date,
      paid_amount,received_amount,unallocated_amount,total_allocated_amount,status,created_by,paid_from_account_id,paid_to_account_id)
      values ($1,$2,'EX1 source','receive','customer',$3,current_date,$4,$4,$4,'0.000','submitted',$5,$6,$7)`,
    [receipt, tenant, customer, APPLIED, accountant.id, ar, cash])
    return { tenant, branch, otherBranch, warehouse, item, customer, shift, sale, receipt, owner, accountant, cash, ar, revenue, stock, cogs }
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>
  const applyRequests = new WeakMap<Fixture, { key: string | null; body: object }>()

  async function call(f: Fixture, operation: Operation, ref?: string) {
    const params = { params: Promise.resolve({ id: f.sale }) }
    switch (operation) {
      case 'void': return reply(await voidSale(request('sales/' + f.sale, 'PUT', { voidReason: 'EX1 cancellation' }), params))
      case 'collect': return reply(await collect(request('sales/' + f.sale + '/payments', 'POST', { amount: COLLECTED, method: 'cash' }), params))
      case 'apply': {
        const body = { allocations: [
          { paymentEntryId: f.receipt, referenceType: 'sale', referenceId: f.sale, allocatedAmount: APPLIED },
        ] }
        const req = request('accounting/payment-reconciliation/reconcile', 'POST', body)
        applyRequests.set(f, { key: req.headers.get('Idempotency-Key'), body })
        return reply(await apply(req))
      }
      case 'unapply': return reply(await unapply(request('accounting/payment-reconciliation/unreconcile', 'POST', { paymentEntryReferenceIds: [ref] })))
    }
  }

  const actorOf = (f: Fixture, operation: Operation) => operation === 'void' || operation === 'collect' ? f.owner : f.accountant
  const eventsOf = (f: Fixture) => published.filter(message => message.tenantId === f.tenant)
    .map(({ tenantId: tenant, entityType: type, action, id, branchIds: branches }) => ({ tenant, type, action, id, branches }))
  const attemptsOf = (f: Fixture) => jest.mocked(logAndBroadcast).mock.calls.filter(([tenant]) => tenant === f.tenant)
    .map(([tenant, type, action, id, options]) => ({ tenant, type, action, id, branches: options?.branchIds }))

  async function snapshot(f: Fixture, observer: Pick<Pool, 'query'> = mockPool) {
    const rows = async (select: string, table: string, order: string) =>
      (await observer.query(`select ${select} from ${table} where tenant_id=$1 order by ${order}`, [f.tenant])).rows
    const [sales, source, refs, ledger, gl, stock, movements, customer, wallet, loyalty, payments, activity, idem] = await Promise.all([
      rows('id,branch_id,customer_id,total,paid_amount,status', 'sales', 'id'),
      rows('id,party_id,paid_amount,unallocated_amount,total_allocated_amount,status', 'payment_entries', 'id'),
      rows('id,payment_entry_id,reference_type,reference_id,allocated_amount', 'payment_entry_references', 'id'),
      rows('id,account_id,party_id,voucher_type,voucher_id,against_voucher_type,against_voucher_id,amount', 'payment_ledger', 'id'),
      rows('id,account_id,party_id,voucher_type,voucher_id,voucher_number,debit,credit,remarks', 'gl_entries', 'id'),
      rows('warehouse_id,item_id,current_stock,reserved_stock', 'warehouse_stock', 'id'),
      rows('id,branch_id,warehouse_id,item_id,type,quantity,reference_type,reference_id', 'stock_movements', 'id'),
      rows('id,balance,loyalty_points', 'customers', 'id'),
      rows('*', 'customer_credit_transactions', 'id'),
      rows('*', 'loyalty_transactions', 'id'),
      rows('id,branch_id,sale_id,pos_opening_entry_id,amount,applied_amount,method', 'payments', 'id'),
      rows('*', 'activity_logs', 'id'),
      rows('*', 'idempotency_keys', 'scope,key'),
    ])
    return { sales, source, refs, ledger, gl, stock, movements, customer, wallet, loyalty, payments, activity, idem }
  }

  type Snapshot = Awaited<ReturnType<typeof snapshot>>

  function reconciliationKeys(f: Fixture, original: Snapshot, applied: Snapshot) {
    const sent = applyRequests.get(f)
    if (!sent?.key) throw new Error('Missing reconcile request key')
    expect(original.idem.some(row => row.key === sent.key)).toBe(false)
    const receipt = {
      tenant_id: f.tenant, user_id: f.accountant.id, membership_id: null, branch_id: null,
      scope: 'accounting.payment-reconciliation.reconcile', key: sent.key,
      request_hash: hashRequest('POST /api/accounting/payment-reconciliation/reconcile', {},
        paymentReconciliationReconcileSchema.parse(sent.body)),
      route_resources: {}, resource_id: null, status: 'done', response_status: 200,
      response_body: { success: true, reconciled: 1 }, created_at: expect.any(Date),
    }
    // Snapshots order by scope and key; the accounting receipt precedes the sale receipt.
    expect(applied.idem).toStrictEqual([receipt, ...original.idem])
    return [{ ...receipt, created_at: applied.idem[0].created_at }, ...original.idem]
  }

  async function opening(f: Fixture) {
    const snap = await snapshot(f)
    expect(snap.sales).toEqual([{ id: f.sale, branch_id: f.branch, customer_id: f.customer, total: '10.007', paid_amount: '0.000', status: 'pending' }])
    expect(snap.stock).toEqual([{ warehouse_id: f.warehouse, item_id: f.item, current_stock: '4.000', reserved_stock: '0.000' }])
    expect(snap.movements).toEqual([expect.objectContaining({ branch_id: f.branch, warehouse_id: f.warehouse, item_id: f.item, reference_id: f.sale, type: 'out' })])
    expect(snap.gl).toEqual(expect.arrayContaining([
      expect.objectContaining({ voucher_id: f.sale, account_id: f.ar, party_id: f.customer, debit: '10.007', credit: '0.000' }),
      expect.objectContaining({ voucher_id: f.sale, account_id: f.revenue, debit: '0.000', credit: '10.007' }),
    ]))
    expect(snap.refs).toEqual([])
    expect(snap.ledger).toEqual([])
    expect(snap.payments).toEqual([])
    return snap
  }

  function checkBalance(f: Fixture, snap: Snapshot, paid: string, status: string, allocated: boolean) {
    expect(snap.sales).toEqual([{ id: f.sale, branch_id: f.branch, customer_id: f.customer, total: '10.007', paid_amount: paid, status }])
    expect(snap.source).toEqual([{ id: f.receipt, party_id: f.customer, paid_amount: APPLIED, status: 'submitted',
      unallocated_amount: allocated ? '0.000' : APPLIED, total_allocated_amount: allocated ? APPLIED : '0.000' }])
    expect(snap.refs).toEqual(allocated ? [expect.objectContaining({ payment_entry_id: f.receipt, reference_type: 'sale', reference_id: f.sale, allocated_amount: APPLIED })] : [])
    expect(snap.ledger).toEqual(allocated ? [expect.objectContaining({ account_id: f.ar, party_id: f.customer, voucher_type: 'payment_entry', voucher_id: f.receipt,
      against_voucher_type: 'sale', against_voucher_id: f.sale, amount: '-2.003' })] : [])
  }

  function checkVoid(f: Fixture, before: Snapshot, after: Snapshot) {
    checkBalance(f, after, '0.000', 'void', false)
    expect(after.stock).toEqual([{ ...before.stock[0], current_stock: '5.000' }])
    expect(after.movements.filter(row => row.reference_type === 'sale_void')).toEqual([expect.objectContaining({
      branch_id: f.branch, warehouse_id: f.warehouse, item_id: f.item, reference_id: f.sale, type: 'in', quantity: '1.000',
    })])
    expect(after.movements).toHaveLength(before.movements.length + 1)
    const reversals = after.gl.filter(row => !before.gl.some(original => original.id === row.id))
    expect(reversals).toHaveLength(before.gl.length)
    for (const original of before.gl) expect(reversals).toEqual(expect.arrayContaining([expect.objectContaining({
      voucher_type: original.voucher_type, voucher_id: original.voucher_id, account_id: original.account_id,
      party_id: original.party_id, debit: original.credit, credit: original.debit,
    })]))
    expect(after.payments).toEqual([])
    expect(after.wallet).toEqual(before.wallet)
    expect(after.loyalty).toEqual(before.loyalty)
  }

  function expectOk(response: Reply, operation: Operation) {
    expect(response.status === 200 ? { status: 200 } : response).toEqual({ status: 200 })
    if (operation === 'apply') expect(response.body).toMatchObject({ success: true, reconciled: 1 })
    if (operation === 'unapply') expect(response.body).toMatchObject({ success: true, unreconciled: 1 })
  }

  function expectBlockedVoid(response: Reply) {
    expect({ status: response.status, code: response.body.code ?? (response.body.issue as { code?: string })?.code })
      .toEqual({ status: 409, code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' })
  }

  async function active(f: Fixture) {
    expectOk(await single(f.accountant, () => call(f, 'apply')), 'apply')
    const snap = await snapshot(f)
    checkBalance(f, snap, APPLIED, 'partial', true)
    return String(snap.refs[0].id)
  }

  async function race(f: Fixture, first: Operation, second: Operation, rollback = false, ref?: string) {
    const before = await snapshot(f)
    const eventStart = eventsOf(f).length
    const attemptStart = attemptsOf(f).length
    const observer = await mockPool.connect()
    const a = await mockPool.connect()
    const b = await mockPool.connect()
    const firstGate = gate()
    const secondGate = gate()
    const lead = connection(a, { sale: f.sale, pause: firstGate, rollback })
    const follow = connection(b, { sale: f.sale, pause: secondGate })
    const [aPid, bPid, oPid] = await Promise.all([identity(a), identity(b), identity(observer)])
    const aTracker = trackPostgresCompetitor(observer, aPid.pid)
    const bTracker = trackPostgresCompetitor(observer, bPid.pid)
    const wait = async (barrier: ReturnType<typeof gate>, outcome: Promise<Reply>, label: string) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([barrier.reached, outcome.then(result => { throw new Error(`${label}: settled before lock: ${JSON.stringify(result)}`) }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: lock barrier not reached`)), 7000) })])
      } finally { if (timer) clearTimeout(timer) }
    }
    const issue = async (op: Operation, client: PoolClient): Promise<Reply> => {
      try { return await as(actorOf(f, op), client, () => call(f, op, ref)) } catch (error) {
        if (isRollback(error)) return { status: 500, body: { injected: ROLLBACK } }
        throw error
      }
    }
    let aRun: Promise<Reply> | undefined
    let bRun: Promise<Reply> | undefined
    try {
      expect(new Set([aPid.pid, bPid.pid, oPid.pid]).size).toBe(3)
      aRun = aTracker.track(issue(first, lead.proxy))
      await wait(firstGate, aRun, first)
      const aAfter = lead.after()
      expect(aAfter).toEqual({ pid: aPid.pid, xid: expect.stringMatching(/^\d+$/) })
      bRun = bTracker.track(issue(second, follow.proxy))
      let blocking: { xid: string; holder_pid: number; query: string; blockers: number[]; backend_xid: string | null } | undefined
      for (let deadline = Date.now() + 7000; Date.now() < deadline && !blocking; await delay(20)) {
        const { rows } = await observer.query<typeof blocking & object>(`select l.transactionid::text as xid, h.pid as holder_pid, a.query,
          pg_blocking_pids(a.pid) as blockers, a.backend_xid::text as backend_xid
          from pg_stat_activity a join pg_locks l on l.pid=a.pid and not l.granted and l.locktype='transactionid'
          join pg_locks h on h.locktype='transactionid' and h.transactionid=l.transactionid
            and h.granted and h.mode='ExclusiveLock' and h.pid=$1
          where a.pid=$2 and a.wait_event_type='Lock' and a.wait_event='transactionid' and h.pid=any(pg_blocking_pids(a.pid))`,
        [aPid.pid, bPid.pid])
        blocking = rows[0]
      }
      expect(blocking).toMatchObject({
        xid: expect.stringMatching(/^\d+$/), holder_pid: aPid.pid, query: expect.stringMatching(SALE_ROW), blockers: [aPid.pid],
      })
      firstGate.release()
      const left = await aRun
      await wait(secondGate, bRun, second)
      const between = await snapshot(f, observer)
      const firstEvents = eventsOf(f).slice(eventStart)
      const firstAttempts = attemptsOf(f).slice(attemptStart)
      secondGate.release()
      const right = await bRun
      const after = await snapshot(f, observer)
      const secondEvents = eventsOf(f).slice(eventStart + firstEvents.length)
      console.info('EX1 schedule', JSON.stringify({ first, second, rollback, saleId: f.sale, tenantId: f.tenant, branchId: f.branch,
        firstBefore: lead.before(), firstAfter: aAfter, secondBefore: follow.before(), secondAfter: follow.after(), wait: blocking,
        left: left.status, right: right.status, rightBody: right.status === 200 && second !== 'apply' ? undefined : right.body,
        betweenSale: between.sales[0], afterSale: after.sales[0],
        betweenRefs: between.refs, afterRefs: after.refs, betweenLedger: between.ledger, afterLedger: after.ledger,
        firstAttempts, secondAttempts: attemptsOf(f).slice(attemptStart + firstAttempts.length),
        firstTrace: lead.trace, secondTrace: follow.trace,
        firstEvents, secondEvents, rolledBack: lead.rolledBack() }))
      expect(follow.after()).toEqual({ pid: bPid.pid, xid: expect.stringMatching(/^\d+$/) })
      expect([...lead.states, ...follow.states]).toEqual([])
      expect((await observer.query('select pid from pg_stat_activity where pid=any($1::int[]) and xact_start is not null', [[aPid.pid, bPid.pid]])).rows).toEqual([])
      if (rollback) {
        expect(left.status).toBe(500)
        expect(lead.rolledBack()).toBe(true)
        expect(between).toEqual(before)
      }
      if (first === 'void' || first === 'collect') {
        if (rollback || left.status === 200) {
          expect(lead.trace).toEqual(expect.arrayContaining([
            { step: expect.stringMatching(/^release savepoint /), identity: aAfter },
            { step: 'before outer commit', identity: aAfter },
            { step: rollback ? 'outer rollback' : 'commit' },
          ]))
        }
        if (first === 'collect' && !rollback && left.status === 200) {
          const commit = lead.trace.findIndex(entry => entry.step === 'commit')
          expect(lead.trace.findIndex(entry => entry.step === 'processor')).toBeGreaterThan(commit)
          expect(firstEvents).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'gl-entry', action: 'created', id: between.payments[0].id }),
            expect.objectContaining({ type: 'sale', action: 'updated', id: f.sale, branches: [f.branch] }),
          ]))
        }
      }
      return { before, between, after, left, right, firstEvents, secondEvents }
    } finally {
      firstGate.release()
      secondGate.release()
      try {
        await Promise.allSettled([aTracker.cancelAndWait(), bTracker.cancelAndWait()])
        await Promise.allSettled([aRun, bRun])
      } finally {
        a.release()
        b.release()
        observer.release()
      }
    }
  }

  it.each([
    ['apply', 'void', false], ['void', 'apply', false],
    ['apply', 'void', true], ['void', 'apply', true],
  ] as const)('EX1 %s before %s (first rollback: %s)', async (first, second, rollback) => {
    const f = await fixture()
    const original = await opening(f)
    const r = await race(f, first, second, rollback)
    const winner = rollback ? second : first
    const success = rollback ? r.right : r.left
    expectOk(success, winner)
    const winnerState = rollback ? r.after : r.between
    const winnerEvents = rollback ? r.secondEvents : r.firstEvents
    const losingEvents = rollback ? r.firstEvents : r.secondEvents
    if (winner === 'apply') {
      checkBalance(f, winnerState, APPLIED, 'partial', true)
      const idem = reconciliationKeys(f, original, winnerState)
      expect(winnerState).toEqual({ ...original, idem, sales: winnerState.sales, source: winnerState.source, refs: winnerState.refs, ledger: winnerState.ledger })
      expect(winnerEvents).toEqual([
        { tenant: f.tenant, type: 'payment-entry', action: 'updated', id: f.receipt, branches: undefined },
        { tenant: f.tenant, type: 'sale', action: 'updated', id: f.sale, branches: [f.branch] },
      ])
    } else {
      checkVoid(f, original, winnerState)
      expect(winnerEvents).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'sale', id: f.sale, branches: [f.branch] })]))
    }
    if (!rollback) {
      expect({ refused: r.right.status >= 400 && r.right.status < 500, noResidual: JSON.stringify(r.after) === JSON.stringify(r.between), losingEvents })
        .toEqual({ refused: true, noResidual: true, losingEvents: [] })
      if (second === 'void') expectBlockedVoid(r.right)
    } else expect(losingEvents).toEqual([])
  }, 75_000)

  it.each([
    ['unapply', 'void', false], ['void', 'unapply', false], ['unapply', 'void', true],
  ] as const)('EX1 explicit %s before %s (first rollback: %s)', async (first, second, rollback) => {
    const f = await fixture()
    const original = await opening(f)
    const ref = await active(f)
    const r = await race(f, first, second, rollback, ref)
    if (rollback) {
      expectBlockedVoid(r.right)
      expect(r.after).toEqual(r.before)
      expect(r.secondEvents).toEqual([])
      expect(r.firstEvents).toEqual([])
    } else if (first === 'void') {
      expectBlockedVoid(r.left)
      expect(r.between).toEqual(r.before)
      expect(r.firstEvents).toEqual([])
      expectOk(r.right, 'unapply')
      checkBalance(f, r.after, '0.000', 'pending', false)
      expect(r.after).toEqual({ ...original, idem: reconciliationKeys(f, original, r.before) })
      expect(r.secondEvents.map(event => event.id)).toEqual([f.receipt, f.sale])
    } else {
      expectOk(r.left, 'unapply')
      checkBalance(f, r.between, '0.000', 'pending', false)
      expect(r.between).toEqual({ ...original, idem: reconciliationKeys(f, original, r.before) })
      expect(r.firstEvents.map(event => event.id)).toEqual([f.receipt, f.sale])
      expectOk(r.right, 'void')
      checkVoid(f, original, r.after)
    }
  }, 75_000)

  it.each([
    ['collect', 'unapply', false], ['unapply', 'collect', false], ['collect', 'unapply', true],
  ] as const)('EX1 direct cash %s before %s (first rollback: %s)', async (first, second, rollback) => {
    const f = await fixture()
    const original = await opening(f)
    const ref = await active(f)
    const r = await race(f, first, second, rollback, ref)
    expectOk(r.right, second)
    if (rollback) {
      expect(r.firstEvents).toEqual([])
      expect(r.after).toEqual({ ...original, idem: reconciliationKeys(f, original, r.before) })
      return
    }
    expectOk(r.left, first)
    checkBalance(f, r.after, COLLECTED, 'partial', false)
    expect(r.after.payments).toEqual([expect.objectContaining({ branch_id: f.branch, sale_id: f.sale,
      pos_opening_entry_id: f.shift, amount: COLLECTED, applied_amount: COLLECTED, method: 'cash' })])
    const payment = r.after.payments[0].id
    expect(r.after.gl.filter(row => row.voucher_id === payment)).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: f.cash, debit: COLLECTED, credit: '0.000' }),
      expect.objectContaining({ account_id: f.ar, debit: '0.000', credit: COLLECTED, party_id: f.customer }),
    ]))
    expect(r.after.stock).toEqual(original.stock)
    expect(r.after.movements).toEqual(original.movements)
    expect(r.after.wallet).toEqual(original.wallet)
    expect(r.after.loyalty).toEqual(original.loyalty)
    expect((first === 'unapply' ? r.firstEvents : r.secondEvents).map(event => event.id)).toEqual([f.receipt, f.sale])
  }, 75_000)

  it('EX1 denies non-accounting, wrong branch and wrong tenant without side effects', async () => {
    const f = await fixture()
    await opening(f)
    const nonAccountant = await seedActor(f.tenant, 'cashier')
    const otherBranch = await seedActor(f.tenant, 'manager', f.otherBranch)
    const foreign = await seedActor(await seedTenant(), 'owner')
    const before = await snapshot(f)
    const quiet = eventsOf(f).length
    for (const actor of [nonAccountant, otherBranch, foreign]) {
      const denied = await single(actor, () => call(f, 'apply'))
      if (actor === foreign) expect(denied).toStrictEqual({
        status: 404, body: { error: 'This record does not exist or is outside your scope.', reason: 'ROW_NOT_FOUND' },
      })
      else expect(denied.status).toBe(403)
      expect(await snapshot(f)).toEqual(before)
    }
    for (const actor of [otherBranch, foreign]) {
      const denied = await single(actor, () => call(f, 'void'))
      expect(denied.status).toBe(404)
      expect(await snapshot(f)).toEqual(before)
    }
    expect(eventsOf(f)).toHaveLength(quiet)
    const ref = await active(f)
    const applied = await snapshot(f)
    const afterApply = eventsOf(f).length
    for (const actor of [nonAccountant, otherBranch, foreign]) {
      const denied = await single(actor, () => call(f, 'unapply', ref))
      if (actor === foreign) expect(denied).toMatchObject({ status: 200, body: { unreconciled: 0 } })
      else expect(denied.status).toBe(403)
      expect(await snapshot(f)).toEqual(applied)
    }
    expect(eventsOf(f)).toHaveLength(afterApply)
    expectOk(await single(f.accountant, () => call(f, 'unapply', ref)), 'unapply')
  }, 75_000)

  it('IV07-VOID publishes each reversal only after outer commit on same-key retry and rejects exact replay', async () => {
    const f = await fixture()
    const before = await opening(f)
    const key = randomUUID()
    const voidReason = 'IV07 cancellation'
    const { logActivity } = await import('@/lib/utils/activity-log')
    const writer = await mockPool.connect()
    const observer = await mockPool.connect()
    try {
      const { pid } = await identity(writer)
      expect((await identity(observer)).pid).not.toBe(pid)
      const read = async () => ({
        state: await snapshot(f, observer),
        accounts: (await observer.query(`select id, balance, updated_at from chart_of_accounts
          where tenant_id=$1 order by id`, [f.tenant])).rows,
        sale: (await observer.query(`select id, void_reason, voided_at from sales
          where tenant_id=$1 and id=$2`, [f.tenant, f.sale])).rows,
      })
      const initial = await read()
      expect(initial.state).toStrictEqual(before)
      expect(initial.sale).toStrictEqual([{ id: f.sale, void_reason: null, voided_at: null }])
      expect(before.gl).toHaveLength(4)
      expect(before.gl.map(row => row.account_id).sort()).toEqual([f.ar, f.revenue, f.stock, f.cogs].sort())
      for (const row of before.gl) expect(row).toMatchObject({ voucher_type: 'sale', voucher_id: f.sale })
      expect(initial.accounts).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: f.ar, balance: '10.007' }),
        expect.objectContaining({ id: f.revenue, balance: '-10.007' }),
        expect.objectContaining({ id: f.cogs, balance: '3.005' }),
        expect.objectContaining({ id: f.stock, balance: '-3.005' }),
      ]))

      const ledger = [
        { tenant: f.tenant, type: 'gl-entry', action: 'created', id: f.sale, branches: undefined },
        ...[f.ar, f.revenue, f.stock, f.cogs].map(id => ({
          tenant: f.tenant, type: 'account', action: 'updated', id, branches: undefined,
        })),
      ]
      const expected = [
        ...ledger,
        { tenant: f.tenant, type: 'sale', action: 'updated', id: f.sale, branches: [f.branch] },
        { tenant: f.tenant, type: 'item', action: 'updated', id: f.item, branches: [f.branch] },
        { tenant: f.tenant, type: 'warehouse-stock', action: 'updated', id: f.warehouse, branches: [f.branch] },
      ]
      // Account traversal is unordered; every expected identity is distinct.
      function exactly(actual: unknown[], wanted: unknown[]) {
        expect(actual).toHaveLength(wanted.length)
        expect(actual).toEqual(expect.arrayContaining(wanted))
      }
      async function put(rollback: boolean) {
        const route = connection(writer, { sale: f.sale, rollback })
        const eventStart = published.length
        const combined = jest.mocked(logAndBroadcast).mock
        const direct = jest.mocked(broadcastChange).mock
        const combinedStart = combined.calls.length
        const directStart = direct.calls.length
        const activityStart = jest.mocked(logActivity).mock.calls.length
        const req = request('sales/' + f.sale, 'PUT', { voidReason })
        req.headers.set('Idempotency-Key', key)
        const result = await as(f.owner, route.proxy, async () => reply(await voidSale(req, {
          params: Promise.resolve({ id: f.sale }),
        })))
        const data = await read()
        expect((await observer.query('select pid from pg_stat_activity where pid=$1 and xact_start is not null', [pid])).rows).toEqual([])
        expect(route.states).toEqual([])
        expect(route.after()).toEqual({ pid, xid: expect.stringMatching(/^\d+$/) })
        const events = published.slice(eventStart).map(({ tenantId: tenant, entityType: type, action, id, branchIds: branches }) =>
          ({ tenant, type, action, id, branches }))
        // Log-and-broadcast calls use the internal publisher, so their effects do not
        // also appear in the exported direct publisher's invocation history.
        const attempts = [
          ...combined.calls.slice(combinedStart).map(([tenant, type, action, id, options], index) => ({
            order: combined.invocationCallOrder[combinedStart + index],
            attempt: { tenant, type, action, id, branches: options?.branchIds },
          })),
          ...direct.calls.slice(directStart).map(([tenant, type, action, id, , options], index) => ({
            order: direct.invocationCallOrder[directStart + index],
            attempt: { tenant, type, action, id, branches: options?.branchIds },
          })),
        ].sort((left, right) => left.order - right.order).map(({ attempt }) => attempt)
        const activities = jest.mocked(logActivity).mock.calls.slice(activityStart).map(([{ tenantId, entityType, entityId, action }]) =>
          ({ tenantId, entityType, entityId, action }))
        const dispatches = route.trace.filter(entry => entry.step === 'processor' || entry.step === 'activity')
        return { result, data, route, events, attempts, activities, dispatches }
      }

      const failed = await put(true)
      expect(failed.result).toStrictEqual({ status: 500, body: { error: 'Failed to void sale', issue: { code: 'SALE_VOID_FAILED' } } })
      expect(jest.mocked(logError).mock.calls.some(([source, error]) => source === 'api/sales/[id]' && isRollback(error))).toBe(true)
      expect(failed.route.rolledBack()).toBe(true)
      expect(failed.route.trace.slice(-3)).toEqual([
        { step: expect.stringMatching(/^release savepoint /), identity: failed.route.after() },
        { step: 'before outer commit', identity: failed.route.after() },
        { step: 'outer rollback' },
      ])
      exactly(failed.attempts, ledger)
      expect(failed.events).toEqual([])
      expect(failed.activities).toEqual([])
      expect(failed.dispatches).toEqual([])
      expect(failed.data).toStrictEqual(initial)

      const saved = await put(false)
      expect(saved.result).toMatchObject({ status: 200, body: { id: f.sale, status: 'void', voidReason, voidedAt: expect.any(String) } })
      expect(saved.route.after()?.xid).not.toBe(failed.route.after()?.xid)
      const commits = saved.route.trace.filter(entry => entry.step === 'commit')
      expect(commits).toHaveLength(1)
      const commit = saved.route.trace.indexOf(commits[0])
      expect(saved.route.trace.slice(commit - 2, commit + 1)).toEqual([
        { step: expect.stringMatching(/^release savepoint /), identity: saved.route.after() },
        { step: 'before outer commit', identity: saved.route.after() },
        { step: 'commit' },
      ])
      expect(saved.route.trace.slice(commit + 1)).toStrictEqual(saved.dispatches)
      exactly(saved.attempts, expected)
      exactly(saved.events, expected)
      const activities = expected.map(({ tenant, type, id, action }) => ({
        tenantId: tenant, entityType: type.replace(/-/g, '_'), entityId: id,
        action: type === 'sale' ? 'cancel' : action === 'created' ? 'create' : 'update',
      }))
      exactly(saved.activities, activities)
      exactly(saved.dispatches, [
        ...expected.map(({ type, id, action }) => ({ step: 'processor', type, id, action })),
        ...activities.map(({ entityType: type, entityId: id, action }) => ({ step: 'activity', type, id, action })),
      ])
      checkVoid(f, before, saved.data.state)
      expect(saved.data.state.gl).toHaveLength(8)
      expect(saved.data.state.gl).toEqual(expect.arrayContaining(before.gl))
      expect(saved.data.state.idem).toStrictEqual(before.idem)
      expect(saved.data.sale).toStrictEqual([{ id: f.sale, void_reason: voidReason, voided_at: expect.any(Date) }])
      expect(saved.data.accounts.map(({ id, balance }) => ({ id, balance }))).toEqual(
        initial.accounts.map(({ id }) => ({ id, balance: '0.000' })))

      const replay = await put(false)
      expect(replay.result).toStrictEqual({ status: 400, body: {
        error: 'This sale has already been voided', issue: { code: 'SALE_ALREADY_VOIDED' },
      } })
      expect(replay.route.trace.at(-1)).toEqual({ step: 'rollback' })
      expect(replay.attempts).toEqual([])
      expect(replay.events).toEqual([])
      expect(replay.activities).toEqual([])
      expect(replay.dispatches).toEqual([])
      expect(replay.data).toStrictEqual(saved.data)
    } finally {
      observer.release()
      writer.release()
    }
  }, 75_000)

  it('R1-P2 commits sale void and continues dispatch when the sale processor throws synchronously', async () => {
    const f = await fixture()
    const before = await opening(f)
    const activityStart = jest.mocked(logActivity).mock.calls.length
    const writer = await mockPool.connect()
    const processor = globalThis.__broadcastProcessor
    const dispatch = jest.fn((message: BroadcastMessage) => {
      if (message.entityType === 'sale' && message.id === f.sale && message.action === 'updated') {
        recordDispatch('processor', message.entityType, message.id, message.action)
        throw new Error('R1-P2 injected synchronous sale publication failure')
      }
      processor?.(message)
    })
    globalThis.__broadcastProcessor = dispatch
    try {
      const route = connection(writer, { sale: f.sale })
      const response = await as(f.owner, route.proxy, () => call(f, 'void'))
      expect(response).toMatchObject({ status: 200, body: { id: f.sale, status: 'void' } })
      checkVoid(f, before, await snapshot(f))
      const commit = route.trace.findIndex(({ step }) => step === 'commit')
      expect(commit).toBeGreaterThanOrEqual(0)
      expect(route.trace.findIndex(({ step, type, id }) => step === 'processor' && type === 'sale' && id === f.sale))
        .toBeGreaterThan(commit)

      const attempts = dispatch.mock.calls.map(([{ tenantId: tenant, entityType: type, action, id, branchIds: branches }]) =>
        ({ tenant, type, action, id, branches })).filter(({ type }) =>
        type === 'sale' || type === 'item' || type === 'warehouse-stock')
      const activity = jest.mocked(logActivity).mock.calls.slice(activityStart)
        .filter(([{ entityType }]) => entityType === 'sale')
        .map(([{ tenantId, userId, entityId, action }]) => ({ tenantId, userId, entityId, action }))
      expect({ attempts, activity }).toStrictEqual({
        attempts: [
          { tenant: f.tenant, type: 'sale', action: 'updated', id: f.sale, branches: [f.branch] },
          { tenant: f.tenant, type: 'item', action: 'updated', id: f.item, branches: [f.branch] },
          { tenant: f.tenant, type: 'warehouse-stock', action: 'updated', id: f.warehouse, branches: [f.branch] },
        ],
        activity: [{ tenantId: f.tenant, userId: f.owner.id, entityId: f.sale, action: 'cancel' }],
      })
    } finally {
      globalThis.__broadcastProcessor = processor
      writer.release()
    }
  }, 75_000)

  it('IV07-UNAPPLY suppresses rollback notifications and publishes receipt then invoice after commit', async () => {
    const f = await fixture()
    const original = await opening(f)
    const ref = await active(f)
    const eventStart = eventsOf(f).length
    const attemptStart = attemptsOf(f).length
    const timeline = (trace: TraceEntry[]) => trace.filter(({ step }) =>
      ['before outer commit', 'outer rollback', 'commit', 'processor'].includes(step))

    const writer = await mockPool.connect()
    try {
      const observer = await mockPool.connect()
      try {
        const { pid } = await identity(writer)
        expect((await identity(observer)).pid).not.toBe(pid)
        const beforeCommit = { step: 'before outer commit', identity: { pid, xid: expect.stringMatching(/^\d+$/) } }
        const before = await snapshot(f, observer)
        const globalAttemptStart = jest.mocked(logAndBroadcast).mock.calls.length
        const failed = connection(writer, { sale: f.sale, rollback: true })
        const failure = await as(f.accountant, failed.proxy, () => call(f, 'unapply', ref)).catch((error: unknown) => {
          if (!isRollback(error)) throw error
          return true
        })
        expect(failure).toBe(true)
        expect(timeline(failed.trace)).toEqual([beforeCommit, { step: 'outer rollback' }])
        expect(await snapshot(f, observer)).toEqual(before)
        expect(jest.mocked(logAndBroadcast).mock.calls.slice(globalAttemptStart)).toEqual([])
        expect(attemptsOf(f).slice(attemptStart)).toEqual([])
        expect(eventsOf(f).slice(eventStart)).toEqual([])

        const retry = connection(writer, { sale: f.sale })
        expect(await as(f.accountant, retry.proxy, () => call(f, 'unapply', ref))).toStrictEqual({
          status: 200, body: { success: true, unreconciled: 1 },
        })
        const after = await snapshot(f, observer)
        expect(after).toEqual({ ...original, idem: before.idem })
        const expected = [
          { tenant: f.tenant, type: 'payment-entry', action: 'updated', id: f.receipt, branches: undefined },
          { tenant: f.tenant, type: 'sale', action: 'updated', id: f.sale, branches: [f.branch] },
        ]
        expect(attemptsOf(f).slice(attemptStart)).toStrictEqual(expected)
        expect(eventsOf(f).slice(eventStart)).toStrictEqual(expected)
        expect(timeline(retry.trace)).toEqual([
          beforeCommit,
          { step: 'commit' },
          ...expected.map(({ type, action, id }) => ({ step: 'processor', type, action, id })),
        ])
      } finally { observer.release() }
    } finally { writer.release() }
  }, 75_000)

  it('IV07-PE publishes an ordinary receipt cancellation only after the outer commit', async () => {
    const f = await fixture()
    await active(f)
    await mockPool.query(`with original as (
      insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, party_type, party_id,
        voucher_type, voucher_id, voucher_number, fiscal_year_id, remarks)
      select p.tenant_id, p.posting_date, leg.account_id, leg.debit, leg.credit, leg.party_type, leg.party_id,
        'payment_entry', p.id, p.entry_number, settings.current_fiscal_year_id, 'IV07 receipt'
      from payment_entries p join accounting_settings settings on settings.tenant_id=p.tenant_id
      cross join (values
        ($3::uuid, $6::numeric, 0::numeric, null::party_type, null::uuid),
        ($4::uuid, 0::numeric, $6::numeric, 'customer'::party_type, $5::uuid)
      ) as leg(account_id, debit, credit, party_type, party_id)
      where p.tenant_id=$1 and p.id=$2
      returning account_id, debit, credit
    ) update chart_of_accounts a set balance=a.balance+o.debit-o.credit
      from original o where a.tenant_id=$1 and a.id=o.account_id`, [f.tenant, f.receipt, f.cash, f.ar, f.customer, APPLIED])
    const reason = 'IV07 ordinary receipt cancellation'
    const cancel = async () => reply(await cancelPaymentEntry(
      request('accounting/payment-entries/' + f.receipt + '/cancel', 'POST', { cancellationReason: reason }),
      { params: Promise.resolve({ id: f.receipt }) },
    ))
    const book = async (client: PoolClient) => ({
      receipt: (await client.query('select * from payment_entries where tenant_id=$1 and id=$2', [f.tenant, f.receipt])).rows,
      invoice: (await client.query(`select id, status, paid_amount, total-paid_amount as outstanding
        from sales where tenant_id=$1 and id=$2`, [f.tenant, f.sale])).rows,
      gl: (await client.query(`select * from gl_entries where tenant_id=$1 and voucher_id=$2 and voucher_type='payment_entry'
        order by id`, [f.tenant, f.receipt])).rows,
      balances: (await client.query(`select id, balance from chart_of_accounts where tenant_id=$1
        and id in ($2,$3) order by account_number`, [f.tenant, f.cash, f.ar])).rows,
      ledger: (await client.query(`select * from payment_ledger where tenant_id=$1 and voucher_id=$2
        and voucher_type='payment_entry' order by id`, [f.tenant, f.receipt])).rows,
    })
    const activities = () => jest.mocked(logActivity).mock.calls
      .filter(([entry]) => entry.tenantId === f.tenant)
      .map(([{ entityType, entityId, action }]) => ({ entityType, entityId, action }))
    const observer = await mockPool.connect()
    try {
      await delay(0)
      const before = await book(observer)
      const baseline = await snapshot(f, observer)
      const observerId = await identity(observer)
      expect(before.receipt).toMatchObject([{ id: f.receipt, status: 'submitted', cancelled_at: null, cancellation_reason: null }])
      expect(before.invoice).toEqual([{ id: f.sale, status: 'partial', paid_amount: APPLIED, outstanding: '8.004' }])
      expect(before.ledger).toMatchObject([{ against_voucher_id: f.sale, amount: '-2.003' }])
      expect(before.gl).toHaveLength(2)
      expect(before.gl).toEqual(expect.arrayContaining([
        expect.objectContaining({ account_id: f.cash, debit: APPLIED, credit: '0.000', party_id: null }),
        expect.objectContaining({ account_id: f.ar, debit: '0.000', credit: APPLIED, party_id: f.customer }),
      ]))
      expect(before.balances).toEqual([{ id: f.cash, balance: APPLIED }, { id: f.ar, balance: '8.004' }])

      const issue = async (rollback: boolean) => {
        const client = await mockPool.connect()
        const pinned = connection(client, { sale: f.sale, rollback })
        const eventStart = eventsOf(f).length
        const activityStart = activities().length
        const effects = () => ({ events: eventsOf(f).slice(eventStart), activity: activities().slice(activityStart) })
        const observeCommit = async () => ({
          writer: await identity(client), staged: await book(client), visible: await book(observer), effects: effects(),
        })
        const commits: Awaited<ReturnType<typeof observeCommit>>[] = []
        const query = pinned.proxy.query
        pinned.proxy.query = (async (...args: unknown[]) => {
          const first = args[0] as string | { text: string }
          if (/^commit\s*;?$/i.test((typeof first === 'string' ? first : first.text).trim())) {
            commits.push(await observeCommit())
          }
          return Reflect.apply(query, pinned.proxy, args)
        }) as PoolClient['query']
        try {
          const response = await as(f.accountant, pinned.proxy, cancel).catch((error: unknown) => {
            if (rollback && isRollback(error)) return null
            throw error
          })
          await delay(0)
          expect(pinned.states).toEqual([])
          expect(pinned.rolledBack()).toBe(rollback)
          expect(commits).toHaveLength(1)
          const [boundary] = commits
          expect(boundary.writer).toEqual(pinned.after())
          expect(boundary.writer.pid).not.toBe(observerId.pid)
          expect(boundary.writer.xid).toMatch(/^\d+$/)
          expect(boundary.visible).toEqual(before)
          expect(pinned.trace).toContainEqual({ step: 'before outer commit', identity: boundary.writer })
          expect(pinned.trace).toContainEqual({ step: rollback ? 'outer rollback' : 'commit' })
          expect(await identity(client)).toEqual({ pid: boundary.writer.pid, xid: null })
          return { response, boundary, trace: pinned.trace.slice(), ...effects() }
        } finally { client.release() }
      }

      const expectReversed = (state: Awaited<ReturnType<typeof book>>) => {
        expect(state.receipt).toEqual([{ ...before.receipt[0], status: 'cancelled', cancelled_at: expect.any(Date),
          cancelled_by: f.accountant.id, cancellation_reason: reason, updated_at: expect.any(Date) }])
        expect(state.invoice).toEqual([{ id: f.sale, status: 'pending', paid_amount: '0.000', outstanding: '10.007' }])
        expect(state.ledger).toEqual([])
        expect(state.balances).toEqual([{ id: f.cash, balance: '0.000' }, { id: f.ar, balance: '10.007' }])
        expect(state.gl).toHaveLength(4)
        expect(state.gl).toEqual(expect.arrayContaining(before.gl))
        const reversed = state.gl.filter(row => !before.gl.some(original => original.id === row.id))
        expect(reversed).toEqual(expect.arrayContaining(before.gl.map(original => expect.objectContaining({
          voucher_type: 'payment_entry', voucher_id: f.receipt, voucher_number: 'REV-EX1 source', remarks: 'Reversal: IV07 receipt',
          fiscal_year_id: original.fiscal_year_id, posting_date: original.posting_date, account_id: original.account_id,
          party_type: original.party_type, party_id: original.party_id, debit: original.credit, credit: original.debit,
        }))))
      }

      const failed = await issue(true)
      expect(failed.response).toBeNull()
      expectReversed(failed.boundary.staged)
      expect(await book(observer)).toEqual(before)
      expect(await snapshot(f, observer)).toEqual(baseline)

      const retried = await issue(false)
      expect(retried.response).toMatchObject({ status: 200, body: { id: f.receipt, status: 'cancelled', cancellationReason: reason } })
      const committed = await book(observer)
      expectReversed(committed)
      expect(committed).toEqual(retried.boundary.staged)
      const committedSnapshot = await snapshot(f, observer)
      expect(committedSnapshot.refs).toEqual(baseline.refs)
      expect(committedSnapshot.activity).toEqual(baseline.activity)

      const eventCount = eventsOf(f).length
      const activityCount = activities().length
      expect(await single(f.accountant, cancel)).toEqual({ status: 400, body: { error: 'Only submitted entries can be cancelled' } })
      await delay(0)
      expect(await book(observer)).toEqual(committed)
      expect(await snapshot(f, observer)).toEqual(committedSnapshot)
      expect(eventsOf(f)).toHaveLength(eventCount)
      expect(activities()).toHaveLength(activityCount)

      const quiet = { events: [], activity: [] }
      expect({ failedAtCommit: failed.boundary.effects, failedAfterRollback: { events: failed.events, activity: failed.activity },
        retryAtCommit: retried.boundary.effects }).toEqual({ failedAtCommit: quiet, failedAfterRollback: quiet, retryAtCommit: quiet })
      const expectedEvents = [
        { tenant: f.tenant, type: 'gl-entry', action: 'created', id: f.receipt, branches: undefined },
        { tenant: f.tenant, type: 'account', action: 'updated', id: f.cash, branches: undefined },
        { tenant: f.tenant, type: 'account', action: 'updated', id: f.ar, branches: undefined },
        { tenant: f.tenant, type: 'payment-entry', action: 'updated', id: f.receipt, branches: undefined },
        { tenant: f.tenant, type: 'sale', action: 'updated', id: f.sale, branches: [f.branch] },
      ]
      expect(retried.events).toHaveLength(expectedEvents.length)
      expect(retried.events).toEqual(expect.arrayContaining(expectedEvents))
      expect(retried.activity).toHaveLength(expectedEvents.length)
      expect(retried.activity).toEqual(expect.arrayContaining(expectedEvents.map(({ type, id, action }) => ({
        entityType: type.replace(/-/g, '_'), entityId: id, action: action === 'created' ? 'create' : 'update',
      }))))
      const delivered = (entry: TraceEntry) => entry.step === 'processor' || entry.step === 'activity'
      const commit = retried.trace.findIndex(entry => entry.step === 'commit')
      expect(failed.trace.filter(delivered)).toEqual([])
      expect(retried.trace.slice(0, commit).filter(delivered)).toEqual([])
      expect(retried.trace.slice(commit + 1).filter(delivered)).toHaveLength(2 * expectedEvents.length)
    } finally { observer.release() }
  }, 75_000)
})
