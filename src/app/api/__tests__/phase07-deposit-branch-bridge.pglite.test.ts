/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { withTenant } from '@/lib/db'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { captureTenantSnapshot, expectUnchanged } from '@/lib/uom/test-support/fixtures'
import { reserveFixture, seedBookingEvidence, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { GET as read, PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as preview } from '@/app/api/service-appointments/preview/route'
import { POST as move } from '@/app/api/service-appointments/[id]/move/route'
import { POST as change } from '@/app/api/service-appointments/[id]/status/route'
import { GET as draft } from '@/app/api/service-appointments/[id]/pos-draft/route'
import { POST as sell } from '@/app/api/sales/route'
import { GET as daily } from '@/app/api/pos-daily-summary/route'

let mockActor: { id: string; tenantId: string }
let mockPool: ReturnType<typeof pgliteAsPool>
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon', role: 'manager' } }),
  resolveUserIdRequired: async () => mockActor.id, resolveUserId: async () => mockActor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

let pg: Awaited<ReturnType<typeof createMigratedPglite>>
const role = process.env.DATABASE_APP_ROLE
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  const pool = pgliteAsPool(pg)
  mockPool = Object.assign(pool, { query: (await pool.connect()).query })
}, 90000)
afterAll(async () => {
  if (role === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = role
  await pg?.close()
})
beforeEach(() => { jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled')) })
afterEach(() => {
  expect(globalThis.fetch).not.toHaveBeenCalled()
  jest.restoreAllMocks()
})

const get = (path: string) => new NextRequest(`http://localhost/api/${path}`)
function post(path: string, body: object, method = 'POST') {
  return new NextRequest(`http://localhost/api/${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } })
}
async function data(result: Promise<Response | undefined>, status = 200) {
  const response = await result
  const body = await response?.json()
  if (response?.status !== status) throw new Error(`Expected ${status}, received ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it.each([
  { price: '10.000', due: '7.000', commission: '1.000', westCash: '27.000' },
  { price: '3.000', due: '0.000', commission: '0.300', westCash: '20.000' },
])('FR-018: East retains the receipt while West earns the transferred visit with $due due', async ({ price, due, commission, westCash }) => {
  const query = pg.query.bind(pg)
  const setup = () => seedDepositCompany(query, { country: 'KW', currency: 'KWD', autoPost: true })
  const a = await setup()
  const b = await setup()
  const { tenantId, actor, item, east, west, otherStaff, register, otherRegister, cash, advance } = a
  const tables = ['service_appointments', 'service_deposits', 'service_deposit_events', 'service_deposit_refunds', 'sales', 'sale_items',
    'payments', 'gl_entries', 'salon_commission_entries', 'customer_credit_transactions', 'stock_movements', 'notification_logs']
  const control = await captureTenantSnapshot(pg, b.tenantId, tables)
  mockActor = { tenantId, id: actor }
  const [income, ar, year, plan] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Services','income','income_account','KWD'),($1,$3,'1100','AR','asset','receivable','KWD')`, [tenantId, income, ar])
  await query(`INSERT INTO fiscal_years (tenant_id,id,name,start_date,end_date,is_closed)
    VALUES ($1,$2,'Open',current_date-365,current_date+365,false)`, [tenantId, year])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2,default_receivable_account_id=$3,current_fiscal_year_id=$4
    WHERE tenant_id=$1`, [tenantId, income, ar, year])
  await query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
    VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
  const terms = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
    tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
  await query(`INSERT INTO commission_plans (tenant_id,id,name,plan) VALUES ($1,$2,'Branch plan',$3::jsonb)`, [tenantId, plan, terms])
  await query(`INSERT INTO commission_plan_versions (tenant_id,id,plan_id,user_id,version,effective_from,plan)
    VALUES ($1,gen_random_uuid(),$2,$3,1,'2020-01-01',$4::jsonb)`, [tenantId, plan, otherStaff, terms])
  const day = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
  await seedBookingShift(query, a, { day })
  await seedBookingShift(query, a, { day, branchId: west, staffUserId: otherStaff })
  const id = await reserveFixture(query, a, { day })
  await seedBookingEvidence(query, a, id)
  await query(`UPDATE items SET selling_price='10.000' WHERE tenant_id=$1 AND id=$2`, [tenantId, item])
  const context = { params: Promise.resolve({ id }) }
  const path = `service-appointments/${id}`
  const initial = { amount: '3.000', expectedAppointmentVersion: 1 }
  await data(agree(post(`${path}/deposit`, initial, 'PUT'), context), 201)
  const receipt = await data(collect(post(`${path}/deposit/collect`, { ...initial, expectedDepositVersion: 1, method: 'cash',
    openingId: register.openingId, profileId: register.profileId, branchId: east }), context))
  const target = { appointmentId: id, expectedVersion: 1, branchId: west, staffUserId: otherStaff, scheduledDate: day, scheduledTime: '10:00' }
  const { previewRevision } = await data(preview(post('service-appointments/preview', target)))
  await data(move(post(`${path}/move`, { ...target, previewRevision }), context))
  for (const [index, action] of ['confirm', 'arrive'].entries()) {
    await data(change(post(`${path}/status`, { action, expectedVersion: index + 2 }), context))
  }
  mockActor = { tenantId, id: otherStaff }
  const prepare = (branchId: string, expectedVersion: number) => draft(get(`${path}/pos-draft?branchId=${branchId}&expectedVersion=${expectedVersion}`), context)
  const before = await captureTenantSnapshot(pg, tenantId, tables)
  await data(prepare(east, 4), 404)
  await data(prepare(west, 3), 409)
  expect(await data(prepare(west, 4))).toMatchObject({ customerId: a.customer, deposit: { due: '7.000', available: '3.000', collectingBranchId: east } })
  await expectUnchanged(pg, tenantId, before)
  if (price !== '10.000') await query('UPDATE items SET selling_price=$3 WHERE tenant_id=$1 AND id=$2', [tenantId, item, price])
  const current = await data(prepare(west, 4))
  expect(current).toMatchObject({ appointment: { id, version: 4, depositVersion: 3 }, customerId: a.customer,
    lines: [{ itemId: item, performers: [{ userId: otherStaff, shareBps: 10000 }] }],
    deposit: { due, available: '3.000', excess: '0.000', collectingBranchId: east, sources: [{ method: 'cash', spendable: '3.000' }] } })
  const [{ warehouse_id: warehouseId }] = (await pg.query<{ warehouse_id: string }>(
    'SELECT warehouse_id FROM pos_opening_entries WHERE tenant_id=$1 AND id=$2', [tenantId, otherRegister.openingId])).rows
  const payload = { customerId: current.customerId, appointment: current.appointment, warehouseId, posOpeningEntryId: otherRegister.openingId,
    cartItems: [{ ...current.lines[0], name: 'Fixture service', unitPrice: price, quantity: 1 }],
    subtotal: price, tax: 0, discount: 0, total: price, amountPaid: due, paymentMethod: 'cash' }
  const sale = await data(sell(post('sales', payload)))
  expect(sale).toMatchObject({ id: expect.any(String), appointmentAdvance: '3.000' })
  const snapshot = await captureTenantSnapshot(pg, tenantId, tables)
  expect(snapshot.sales).toMatchObject([{ id: sale.id, branch_id: west, total: price, paid_amount: price, pos_opening_entry_id: otherRegister.openingId }])
  expect(snapshot.service_deposits).toMatchObject([{ id: receipt.id, appointment_id: id, sale_id: sale.id, quoted_total: '10.000',
    collecting_branch_id: east, earned_branch_id: west, collected: '3.000', applied: '3.000', state: 'settled' }])
  expect(snapshot.salon_commission_entries).toMatchObject([{ kind: 'earn', user_id: otherStaff, event_sale_id: sale.id,
    branch_id: west, earning_branch_id: west, base_delta: price, commission_amount: commission }])
  expect(snapshot.payments).toMatchObject(due === '0.000' ? [] : [{ sale_id: sale.id, amount: due, branch_id: west, pos_opening_entry_id: otherRegister.openingId }])
  const events = (await pg.query<{ id: string; day: string }>(`SELECT *, (occurred_at AT TIME ZONE 'UTC')::date::text AS day
    FROM service_deposit_events WHERE tenant_id=$1 ORDER BY sequence`, [tenantId])).rows
  expect(events).toMatchObject([
    { id: receipt.eventId, kind: 'collect', amount: '3.000', branch_id: east, pos_opening_entry_id: register.openingId },
    { kind: 'move', amount: '0.000', from_branch_id: east, to_branch_id: west },
    { kind: 'apply', source_event_id: receipt.eventId, sale_id: sale.id, amount: '3.000', branch_id: west },
  ])
  const report = (branch: string, date: string) => data(daily(get(`pos-daily-summary?date=${date}&branchId=${branch}`)))
  expect(await report(east, events[0].day)).toMatchObject({ depositReceipts: [{ method: 'cash', amount: '3.000', currency: 'KWD' }],
    depositMovements: [{ id: receipt.eventId, kind: 'collect', collectedBy: 'East', earnedBy: 'West' }] })
  expect(await report(west, events[2].day)).toMatchObject({ depositReceipts: [],
    depositMovements: [{ id: events[2].id, kind: 'apply', collectedBy: 'East', earnedBy: 'West' }] })
  const net = await pg.query<{ account_id: string; net: string }>(`SELECT account_id,sum(debit-credit)::numeric(16,3)::text AS net
    FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`, [tenantId])
  expect(Object.fromEntries(net.rows.map(row => [row.account_id, row.net]))).toEqual({ [cash]: price, [advance]: '0.000', [ar]: '0.000', [income]: `-${price}` })
  await withTenant({ user: mockActor }, async db => {
    for (const [opening, expectedCash] of [[register.openingId, '23.000'], [otherRegister.openingId, westCash]]) {
      const entry = await loadShiftDrawerEntry(db, tenantId, opening)
      expect((await computeShiftDrawerSummary({ db, tenantId, entry: entry!, currency: 'KWD' })).expectedCash).toBe(expectedCash)
    }
  })
  expect(await data(read(get(`${path}/deposit`), context))).toMatchObject({ deposit: { collectingBranchId: east, earnedBranchId: west, free: '0.000' } })
  expect(await data(prepare(west, 4), 409)).toMatchObject({ code: 'DEPOSIT_CHECKOUT_CHANGED' })
  await data(sell(post('sales', payload)), 409)
  await expectUnchanged(pg, tenantId, snapshot)
  await expectUnchanged(pg, b.tenantId, control)
}, 60000)
