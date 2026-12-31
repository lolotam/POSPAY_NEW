/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { serviceDeposits } from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { registerBroadcastProcessor, type BroadcastMessage } from '@/lib/websocket/broadcast'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { readDepositLiability } from '@/lib/appointments/deposits/liability'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as sell } from '@/app/api/sales/route'

jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool, getTenantPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

let pg: PGlite
let mockPool: ReturnType<typeof observedPool>
const previousProcessor = globalThis.__broadcastProcessor
const previousRole = process.env.DATABASE_APP_ROLE
const messages: (BroadcastMessage & { committed: boolean })[] = []
const clients = new Set<Promise<void>>()
let watch: { key: string; tenantId: string; inject: boolean; committed: boolean; staged: unknown[] } | undefined
const query = (text: string, values: string[] = []) => pg.query<Record<string, string>>(text, values)

function observedPool() {
  const pool = pgliteAsPool(pg)
  type Query = Awaited<ReturnType<typeof pool.connect>>['query']
  return {
    async query(...args: Parameters<Query>) { return (await pool.connect()).query(...args) },
    async connect() {
      const client = await pool.connect()
      let finish!: () => void
      const released = new Promise<void>(resolve => { finish = resolve })
      clients.add(released)
      return {
        release() { clients.delete(released); finish(); client.release() },
        async query(...args: Parameters<Query>) {
          const sql = typeof args[0] === 'string' ? args[0] : args[0].text
          const current = watch
          if (current && !current.committed && /^commit\s*;?$/i.test(sql.trim())) {
            // PGlite has one session: these reads see the actual uncommitted sale, not a second connection.
            const staged = await query(`SELECT k.status, k.response_status, s.id, d.applied, d.refunded,
              (SELECT count(*)::int FROM service_deposit_events WHERE deposit_id=d.id AND kind='apply') AS applications,
              (SELECT count(*)::int FROM service_deposit_refund_instructions WHERE deposit_id=d.id AND state='confirmed') AS payouts,
              (SELECT count(*)::int FROM gl_entries WHERE tenant_id=k.tenant_id) AS legs
              FROM idempotency_keys k JOIN sales s ON s.id=k.resource_id AND s.tenant_id=k.tenant_id
              JOIN service_deposits d ON d.sale_id=s.id AND d.tenant_id=s.tenant_id
              WHERE k.tenant_id=$1 AND k.key=$2`, [current.tenantId, current.key])
            if (staged.rows.length) {
              current.staged.push(...staged.rows)
              if (current.inject) throw new Error('EX2 injected before sale COMMIT')
              const result = await client.query(...args)
              current.committed = true
              return result
            }
          }
          return client.query(...args)
        },
      }
    },
  }
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  mockPool = observedPool()
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  registerBroadcastProcessor(message => messages.push({ ...message, committed: watch?.committed === true }))
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('EX2 disallows network'))
}, 240000)

afterEach(() => {
  watch = undefined
  expect(globalThis.fetch).not.toHaveBeenCalled()
})

afterAll(async () => {
  globalThis.__broadcastProcessor = previousProcessor
  if (previousRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousRole
  jest.restoreAllMocks()
  await pg?.close()
})

function request(path: string, body: object, key = randomUUID(), method = 'POST') {
  return new NextRequest(`http://localhost/api/${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
}

async function json(response: Response, status = 200) {
  const body = await response.json()
  if (response.status !== status) throw new Error(`expected ${status}; received ${response.status}: ${JSON.stringify(body)}`)
  return body
}

type Company = Awaited<ReturnType<typeof seedDepositCompany>>
async function drawers(c: Company) {
  return withTenant({ user: { tenantId: c.tenantId, id: c.actor } }, async db => {
    async function read(opening: string) {
      const entry = await loadShiftDrawerEntry(db, c.tenantId, opening)
      return (await computeShiftDrawerSummary({ db, tenantId: c.tenantId, entry: entry!, currency: 'KWD' })).expectedCash
    }
    return [await read(c.register.openingId), await read(c.otherRegister.openingId)]
  })
}

async function snapshot(c: Company) {
  const tables = ['sales', 'sale_items', 'sale_item_performers', 'payments', 'refunds', 'customers',
    'customer_credit_transactions', 'gl_entries', 'chart_of_accounts', 'items', 'warehouse_stock', 'stock_movements',
    'service_appointments', 'service_deposits', 'service_deposit_events', 'service_deposit_refunds',
    'service_deposit_refund_instructions', 'activity_logs', 'notification_logs', 'service_deposit_work',
    'gateway_transactions', 'document_counters', 'idempotency_keys', 'pos_opening_entries', 'pos_opening_balances']
  const rows: Record<string, unknown[]> = {}
  for (const table of tables) {
    rows[table] = (await query(`SELECT to_jsonb(t)::text AS row FROM ${table} t WHERE tenant_id=$1 ORDER BY 1`, [c.tenantId])).rows
  }
  return { rows, drawers: await drawers(c) }
}

async function fund() {
  const c = await seedDepositCompany(query, { country: 'KW', currency: 'KWD', autoPost: true })
  const { tenantId, actor, item, staff, east } = c
  const { profileId, openingId } = c.register
  const [income, ar, year, plan] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Services','income','income_account','KWD'),($1,$3,'1100','AR','asset','receivable','KWD')`,
  [tenantId, income, ar])
  await query(`INSERT INTO fiscal_years (tenant_id,id,name,start_date,end_date,is_closed)
    VALUES ($1,$2,'Open',current_date-365,current_date+365,false)`, [tenantId, year])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3,
    current_fiscal_year_id=$4 WHERE tenant_id=$1`, [tenantId, income, ar, year])
  // The salon invoice writer requires an activation and a plan for the performer.
  await query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
    VALUES ($1,1,now(),'salon-4-5/1','Asia/Kuwait')`, [tenantId])
  const terms = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
    tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
  await query(`INSERT INTO commission_plans (tenant_id,id,name,plan) VALUES ($1,$2,'Fixture',$3::jsonb)`, [tenantId, plan, terms])
  await query(`INSERT INTO commission_plan_versions (tenant_id,id,plan_id,user_id,version,effective_from,plan)
    VALUES ($1,gen_random_uuid(),$2,$3,1,'2020-01-01',$4::jsonb)`, [tenantId, plan, staff, terms])
  await query(`UPDATE items SET selling_price='12.000' WHERE tenant_id=$1 AND id=$2`, [tenantId, item])
  const id = await reserveFixture(query, c, { day: '2099-05-01' })
  await seedBookingEvidence(query, c, id)
  await query(`UPDATE service_appointments SET status='arrived' WHERE tenant_id=$1 AND id=$2`, [tenantId, id])
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { id: actor, tenantId, accountId: null,
    name: 'Manager', role: 'manager', email: 'manager@example.test', tenantSlug: tenantId, tenantName: 'Fixture',
    businessType: 'salon', aiEnabled: false, isSuperAdmin: false, isOwner: false, mode: 'company' } })
  ;(resolveUserIdRequired as jest.Mock).mockResolvedValue(actor)
  const ctx = { params: Promise.resolve({ id }) }
  const base = `service-appointments/${id}/deposit`
  expect(await drawers(c)).toEqual(['20.000', '20.000'])
  expect((await query('SELECT id FROM gl_entries WHERE tenant_id=$1', [tenantId])).rows).toEqual([])
  const initial = { amount: '2.125', expectedAppointmentVersion: 1 }
  await json(await agree(request(base, initial, randomUUID(), 'PUT'), ctx), 201)
  const first = await json(await collect(request(`${base}/collect`, { ...initial, expectedDepositVersion: 1,
    branchId: east, method: 'cash', profileId, openingId }), ctx))
  expect(first).toMatchObject({ version: 2, state: 'held', amount: '2.125' })
  expect(await drawers(c)).toEqual(['22.125', '20.000'])
  const change = { expectedVersion: 2, action: 'increase', amount: '7.875', reason: 'Extra cash held', method: 'cash' }
  const { approvalId } = await json(await approve(request(`${base}/approval`, change), ctx), 201)
  const second = await json(await adjust(request(`${base}/adjust`, { ...change, approvalId, profileId, openingId }), ctx))
  expect(second).toMatchObject({ version: 3, state: 'held' })
  expect(await drawers(c)).toEqual(['30.000', '20.000'])
  await query(`UPDATE items SET selling_price='6.750' WHERE tenant_id=$1 AND id=$2`, [tenantId, item])
  const [{ warehouse_id: warehouseId }] = (await query('SELECT warehouse_id FROM pos_opening_entries WHERE id=$1 AND tenant_id=$2',
    [openingId, tenantId])).rows
  const sale = { customerId: c.customer, warehouseId, posOpeningEntryId: openingId,
    appointment: { id, version: 1, depositVersion: 3, excess: { method: 'cash', amount: '3.250' } },
    cartItems: [{ itemId: item, name: 'Fixture service', quantity: 1, unitPrice: 6.75,
      performers: [{ userId: staff, shareBps: 10000 }] }],
    subtotal: 6.75, total: 6.75, discount: 0, tax: 0, paymentMethod: 'cash', amountPaid: 0 }
  return { c, id, first, second, approvalId, sale, ar, income }
}

it.each([false, true])('EX2 two cash receipts settle only the repriced service and pay source B excess once (precommit failure: %s)', async inject => {
  const { c, id, first, second, approvalId, sale, ar, income } = await fund()
  const { tenantId, east, cash, advance, actor, customer } = c
  const { openingId } = c.register
  const key = randomUUID()
  const submit = () => sell(request('sales', sale, key))
  const before = await snapshot(c)
  expect(before.rows.gl_entries).toHaveLength(4)
  expect(before.rows.sales).toEqual([])
  messages.length = 0
  watch = { key, tenantId, inject, committed: false, staged: [] }
  const pending = { status: 'done', response_status: 200, applied: '6.750', refunded: '3.250', applications: 2, payouts: 1, legs: 11 }
  if (inject) {
    const failed = await submit()
    expect(watch.staged).toEqual([{ ...pending, id: expect.any(String) }])
    expect(await json(failed, 500)).toEqual({ error: 'Failed to create sale' })
    expect(watch.committed).toBe(false)
    expect(await snapshot(c)).toEqual(before)
    expect(messages).toEqual([])
    watch.inject = false
  } else {
    const stale = { ...sale, appointment: { ...sale.appointment, excess: { method: 'cash', amount: '3.251' } } }
    expect(await json(await sell(request('sales', stale, key)), 422)).toEqual({ code: 'DEPOSIT_EXCESS_CHANGED' })
    expect(await snapshot(c)).toEqual(before)
    expect(messages).toEqual([])
  }
  const response = await submit()
  const body = await json(response)
  expect(response.headers.has('Idempotent-Replay')).toBe(false)
  expect(body).toMatchObject({ appointmentAdvance: '6.750', depositRefundDue: false, depositRefundAmount: '0.000' })
  const saleId = body.id
  expect(watch.committed).toBe(true)
  expect(watch.staged.at(-1)).toEqual({ ...pending, id: saleId })
  expect(watch.staged).toHaveLength(inject ? 2 : 1)
  expect(messages.every(m => m.committed && m.tenantId === tenantId)).toBe(true)
  expect(messages.filter(m => m.entityType === 'sale')).toEqual([expect.objectContaining({ action: 'created', id: saleId, branchIds: [east] })])
  expect(messages.filter(m => m.entityType === 'service-appointment').map(m => m.id)).toEqual([id, id, id])
  // The local broadcast processor also schedules a fire-and-forget warehouse activity write.
  await new Promise<void>(resolve => setImmediate(resolve))
  await Promise.all(clients)
  const final = await snapshot(c)
  expect(final.drawers).toEqual(['26.750', '20.000'])
  for (const name of ['payments', 'refunds', 'stock_movements', 'warehouse_stock', 'customer_credit_transactions',
    'notification_logs', 'service_deposit_work', 'gateway_transactions']) expect(final.rows[name]).toEqual([])
  expect((await query(`SELECT id, customer_id, branch_id, pos_opening_entry_id, total, paid_amount, status
    FROM sales WHERE tenant_id=$1`, [tenantId])).rows).toEqual([{ id: saleId, customer_id: customer, branch_id: east,
    pos_opening_entry_id: openingId, total: '6.750', paid_amount: '6.750', status: 'completed' }])
  expect((await query(`SELECT resource_id, status FROM idempotency_keys WHERE tenant_id=$1 AND key=$2`, [tenantId, key])).rows)
    .toEqual([{ resource_id: saleId, status: 'done' }])
  const events = (await query('SELECT * FROM service_deposit_events WHERE tenant_id=$1 ORDER BY sequence', [tenantId])).rows
  const counter = { method: 'cash', pos_opening_entry_id: openingId, tender_account_id: cash, advance_account_id: advance, posting_state: 'posted' }
  const application = { kind: 'apply', sale_id: saleId, operation_id: saleId, advance_account_id: advance, posting_state: 'not_applicable' }
  expect(events).toMatchObject([
    { ...counter, id: first.eventId, kind: 'collect', amount: '2.125' },
    { id: approvalId, kind: 'approve', approver_id: actor, amount: '0.000' },
    { ...counter, id: second.id, kind: 'adjust_in', source_event_id: approvalId, approver_id: actor, amount: '7.875' },
    { ...application, source_event_id: first.eventId, amount: '2.125' },
    { ...application, source_event_id: second.id, amount: '4.625' },
    { ...counter, kind: 'refund', amount: '3.250', operation_id: saleId, reference: saleId, source_event_id: second.id },
  ])
  for (const event of events) expect(event).toMatchObject({ deposit_id: first.id, currency: 'KWD', branch_id: east, actor_id: actor })
  const payout = events[5]
  expect(final.rows.service_deposit_refunds).toHaveLength(1)
  expect(final.rows.service_deposit_refund_instructions).toHaveLength(1)
  expect((await query(`SELECT r.id,r.deposit_id,r.operation_id,r.amount,r.purpose,i.method,i.evidence,i.state,i.branch_id
    FROM service_deposit_refunds r JOIN service_deposit_refund_instructions i ON i.refund_id=r.id AND i.tenant_id=r.tenant_id
    WHERE r.tenant_id=$1`, [tenantId])).rows).toEqual([{ id: payout.refund_id, deposit_id: first.id, operation_id: saleId,
    amount: '3.250', purpose: 'excess', method: 'cash', evidence: saleId, state: 'confirmed', branch_id: east }])
  const liability = await withTenant({ user: { id: actor, tenantId } }, async tx => {
    const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, first.id)))
    expect(deposit).toMatchObject({ appointmentId: id, customerId: customer, collectingBranchId: east, saleId,
      quotedTotal: '12.000', agreedAmount: '2.125', state: 'settled', collected: '10.000', applied: '6.750', refunded: '3.250', credited: '0.000' })
    return readDepositLiability(tx, deposit)
  })
  expect(liability).toMatchObject({ free: BigInt(0), reserved: BigInt(0), remaining: BigInt(0), sources: [
    { event: { id: first.eventId }, collected: BigInt(2125), used: BigInt(2125), spendable: BigInt(0) },
    { event: { id: second.id }, collected: BigInt(7875), used: BigInt(7875), spendable: BigInt(0) },
  ] })
  const gl = (await query(`SELECT voucher_type,voucher_id,account_id,debit,credit FROM gl_entries WHERE tenant_id=$1`, [tenantId])).rows
  const leg = (voucher_id: string, account_id: string, debit: string, credit: string) =>
    ({ voucher_type: voucher_id === saleId ? 'sale' : 'service_deposit', voucher_id, account_id, debit, credit })
  const zero = '0.000'
  expect(gl).toHaveLength(11)
  expect(gl).toEqual(expect.arrayContaining([
    leg(first.eventId, cash, '2.125', zero), leg(first.eventId, advance, zero, '2.125'),
    leg(second.id, cash, '7.875', zero), leg(second.id, advance, zero, '7.875'),
    leg(saleId, ar, '6.750', zero), leg(saleId, income, zero, '6.750'), leg(saleId, ar, zero, '6.750'),
    leg(saleId, advance, '2.125', zero), leg(saleId, advance, '4.625', zero),
    leg(payout.id, advance, '3.250', zero), leg(payout.id, cash, zero, '3.250'),
  ]))
  const delivered = messages.slice()
  const replay = await submit()
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await json(replay)).toEqual(body)
  expect(await snapshot(c)).toEqual(final)
  expect(messages).toEqual(delivered)
  console.info('EX2 committed', JSON.stringify({ tenantId, east, openingId, id, key, staged: watch.staged,
    events: events.map(e => [e.id, e.kind, e.amount, e.source_event_id]), gl, drawers: final.drawers }))
}, 90000)
