/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as dispose } from '@/app/api/service-appointments/[id]/deposit/disposition/route'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { POST as changeStatus } from '@/app/api/service-appointments/[id]/status/route'
import { POST as sell } from '@/app/api/sales/route'
import { POST as close } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as daily } from '@/app/api/pos-daily-summary/route'

jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool, getTenantPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

let pg: Awaited<ReturnType<typeof createMigratedPglite>>
let mockPool: ReturnType<typeof pgliteAsPool>
const previousRole = process.env.DATABASE_APP_ROLE
const query = (sql: string, values: string[]) => pg.query<Record<string, string>>(sql, values)
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const company = (autoPost: boolean) => seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost })
type Company = Awaited<ReturnType<typeof company>>
let control: Company

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  const pool = pgliteAsPool(pg)
  mockPool = Object.assign(pool, { query: (await pool.connect()).query })
  control = await company(true)
}, 120000)

beforeEach(() => { jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled')) })
afterEach(async () => {
  expect(globalThis.fetch).not.toHaveBeenCalled()
  jest.restoreAllMocks()
  expect((await query(`SELECT id FROM sales WHERE tenant_id=$1 UNION ALL SELECT id FROM gl_entries WHERE tenant_id=$1
    UNION ALL SELECT id FROM service_deposit_events WHERE tenant_id=$1 UNION ALL SELECT id FROM pos_closing_entries WHERE tenant_id=$1`,
  [control.tenantId])).rows).toEqual([])
  expect((await drawer(control)).expectedCash).toBe('20.000')
  expect((await pg.query(`SELECT id FROM customer_credit_transactions WHERE tenant_id=$1
    UNION ALL SELECT id FROM payments WHERE tenant_id=$1 UNION ALL SELECT id FROM refunds WHERE tenant_id=$1
    UNION ALL SELECT id FROM stock_movements WHERE tenant_id=$1 UNION ALL SELECT id FROM salon_commission_entries WHERE tenant_id=$1`,
  [control.tenantId])).rows).toEqual([])
})
afterAll(async () => {
  if (previousRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousRole
  await pg?.close()
})

function request(path: string, body: object, key = randomUUID(), method = 'POST') {
  return new NextRequest(`http://localhost/api/${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
}

async function json(response: Response, status = 200) {
  const body = await response.json()
  if (response.status !== status) throw new Error(`Expected ${status}, received ${response.status}: ${JSON.stringify(body)}`)
  return body
}

async function drawer(c: Company, opening = c.register.openingId) {
  return withTenant({ user: { tenantId: c.tenantId, id: c.actor } }, async db => {
    const entry = await loadShiftDrawerEntry(db, c.tenantId, opening)
    return computeShiftDrawerSummary({ db, tenantId: c.tenantId, entry: entry!, currency: 'KWD' })
  })
}

async function fixture(price: string, autoPost = true, slot: { day: string; time?: string } = { day: '2099-01-02' }) {
  const c = await company(autoPost)
  const { tenantId, actor, item, staff, bank } = c
  const [income, ar, year, plan] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4000','Services','income','income_account','KWD'),($1,$3,'1100','AR','asset','receivable','KWD')`,
  [tenantId, income, ar])
  await query(`INSERT INTO fiscal_years (tenant_id,id,name,start_date,end_date,is_closed)
    VALUES ($1,$2,'Open',current_date-365,current_date+365,false)`, [tenantId, year])
  const variance = randomUUID()
  await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'6900','Cash Over/Short','expense','expense_account','KWD')`, [tenantId, variance])
  await query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3,
    current_fiscal_year_id=$4, default_cash_over_short_account_id=$5 WHERE tenant_id=$1`, [tenantId, income, ar, year, variance])
  await query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id)
    VALUES ($1,'Card','bank','card',$2)`, [tenantId, bank])
  await query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
    VALUES ($1,1,now(),'salon-4-5/1','Asia/Kuwait')`, [tenantId])
  const terms = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
    tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
  await query(`INSERT INTO commission_plans (tenant_id,id,name,plan) VALUES ($1,$2,'Fixture',$3::jsonb)`, [tenantId, plan, terms])
  await query(`INSERT INTO commission_plan_versions (tenant_id,id,plan_id,user_id,version,effective_from,plan)
    VALUES ($1,gen_random_uuid(),$2,$3,1,'2020-01-01',$4::jsonb)`, [tenantId, plan, staff, terms])
  await query('UPDATE items SET selling_price=$3 WHERE tenant_id=$1 AND id=$2', [tenantId, item, price])
  const id = await reserveFixture(pg.query.bind(pg), c, slot)
  await seedBookingEvidence(pg.query.bind(pg), c, id)
  jest.mocked(authWithCompany).mockResolvedValue({ user: { id: actor, tenantId, tenantSlug: tenantId, role: 'manager',
    name: 'Manager', businessType: 'salon', mode: 'company', email: 'manager@example.test', accountId: null,
    tenantName: 'Fixture', aiEnabled: false, isSuperAdmin: false, isOwner: false } })
  jest.mocked(resolveUserIdRequired).mockResolvedValue(actor)
  const [{ warehouse_id: warehouseId }] = (await query('SELECT warehouse_id FROM pos_opening_entries WHERE tenant_id=$1 AND id=$2',
    [tenantId, c.register.openingId])).rows
  const path = `service-appointments/${id}/deposit`
  const set = (amount: string) => agree(request(path, { amount, expectedAppointmentVersion: 1 }, randomUUID(), 'PUT'), ctx(id))
  const receipt = (amount: string, method: 'cash' | 'card', key = randomUUID(), register = c.register) =>
    collect(request(`${path}/collect`, { amount, method, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
      openingId: register.openingId, profileId: register.profileId, branchId: c.east }, key), ctx(id))
  const sale = (opening: string, version: number, paid: string) => ({ customerId: c.customer, warehouseId, posOpeningEntryId: opening,
    appointment: { id, version: 3, depositVersion: version }, subtotal: price, total: price, tax: 0, discount: 0,
    cartItems: [{ itemId: item, name: 'Service', quantity: 1, unitPrice: price, performers: [{ userId: staff, shareBps: 10000 }] }],
    paymentMethod: 'cash', amountPaid: paid })
  const rows = async (sql: string) => (await query(sql, [tenantId])).rows
  const ledger = async () => Object.fromEntries((await rows(`SELECT account_id, sum(debit-credit)::numeric(16,3)::text AS net
    FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`)).map(row => [row.account_id, row.net]))
  return { c, id, path, set, receipt, sale, rows, ledger, income, ar, warehouseId }
}

async function arrive(id: string) {
  const path = `service-appointments/${id}/status`
  for (const [index, action] of ['confirm', 'arrive'].entries()) {
    const result = await json(await changeStatus(request(path, { action, expectedVersion: index + 1 }), ctx(id)))
    expect(result).toMatchObject({ id, version: index + 2, status: index === 0 ? 'confirmed' : 'arrived' })
  }
}

it.each(['cash', 'card'] as const)('S013/S016/S017: closes 10.000 with a 3.000 %s deposit and only 7.000 new cash', async method => {
  const { c, set, receipt, sale, rows, ledger, income, ar, id } = await fixture('10.000')
  const { openingId, profileId } = c.register
  const key = randomUUID()
  const terms = await json(await set('3.000'), 201)
  expect(terms).toMatchObject({ quotedTotal: '10.000', agreedAmount: '3.000' })
  for (const register of [c.otherRegister, control.register]) {
    expect(await json(await receipt('3.000', method, key, register), 409)).toMatchObject({ code: 'DEPOSIT_SHIFT_REQUIRED' })
  }
  expect(await rows('SELECT id FROM service_deposit_events WHERE tenant_id=$1')).toEqual([])
  expect(await ledger()).toEqual({})
  const held = await json(await receipt('3.000', method, key))
  expect(held).toMatchObject({ id: terms.id, state: 'held', version: 2, amount: '3.000' })
  expect((await drawer(c)).expectedCash).toBe(method === 'cash' ? '23.000' : '20.000')
  expect(await ledger()).toEqual({ [method === 'cash' ? c.cash : c.bank]: '3.000', [c.advance]: '-3.000' })
  await arrive(id)
  const saleKey = randomUUID()
  const checkout = () => sell(request('sales', sale(openingId, 2, '7.000'), saleKey))
  const invoice = await json(await checkout())
  expect(invoice).toMatchObject({ appointmentAdvance: '3.000', id: expect.any(String) })
  const counted = method === 'cash' ? '30.000' : '27.000'
  const actualAmounts = [{ paymentMethod: 'cash', amount: counted }]
  if (method === 'card') actualAmounts.push({ paymentMethod: 'card', amount: '3.000' })
  const closed = await json(await close(request(`pos-opening-entries/${openingId}/close`, { posProfileId: profileId, actualAmounts }), ctx(openingId)))
  expect(closed).toMatchObject({ success: true, closingEntry: { openingEntryId: openingId, status: 'submitted' },
    summary: { netSales: 10, totalTransactions: 1, totalVariance: 0 } })
  const replay = await receipt('3.000', method, key)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await json(replay)).toEqual(held)
  expect(await json(await receipt('3.001', method, key), 422)).toMatchObject({ error: 'Idempotency-Key reused with a different request' })
  const repeated = await checkout()
  expect(repeated.headers.get('Idempotent-Replay')).toBe('true')
  expect(await json(repeated)).toEqual(invoice)
  expect(await rows('SELECT id,appointment_id,sale_id,applied,state FROM service_deposits WHERE tenant_id=$1')).toEqual([
    { id: terms.id, appointment_id: id, sale_id: invoice.id, applied: '3.000', state: 'settled' },
  ])
  expect(await rows('SELECT sale_id,method,amount FROM payments WHERE tenant_id=$1')).toEqual([
    { sale_id: invoice.id, method: 'cash', amount: '7.000' },
  ])
  expect(await rows('SELECT event_sale_id,commission_amount FROM salon_commission_entries WHERE tenant_id=$1')).toEqual([
    { event_sale_id: invoice.id, commission_amount: '1.000' },
  ])
  expect(await ledger()).toEqual({ [ar]: '0.000', [income]: '-10.000', [c.advance]: '0.000',
    ...(method === 'cash' ? { [c.cash]: '10.000' } : { [c.bank]: '3.000', [c.cash]: '7.000' }) })
  const [event] = await rows(`SELECT (occurred_at AT TIME ZONE 'UTC')::date::text AS day,
    ((occurred_at AT TIME ZONE 'UTC')::date-1)::text AS prior FROM service_deposit_events WHERE tenant_id=$1 AND kind='collect'`)
  const report = async (branch: string, date: string) => json(await daily(new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}&branchId=${branch}`)))
  expect(await report(c.east, event.day)).toMatchObject({ depositReceipts: [{ method, currency: 'KWD', amount: '3.000' }],
    depositNetTotals: [{ currency: 'KWD', amount: '3.000' }] })
  expect(await report(c.west, event.day)).toMatchObject({ totalShifts: 0, depositReceipts: [] })
  expect(await report(c.east, event.prior)).toMatchObject({ depositReceipts: [] })
  expect(await report(c.east, closed.closingEntry.closingTime.slice(0, 10))).toMatchObject({ totalShifts: 1,
    summary: { netSales: '10.000', totalTransactions: 1 }, paymentMethodBreakdown: expect.arrayContaining(actualAmounts.map(({ paymentMethod, amount }) =>
      expect.objectContaining({ paymentMethod, actualAmount: amount, expectedAmount: amount, variance: '0.000' }))) })
  expect((await drawer(c, c.otherRegister.openingId)).expectedCash).toBe('20.000')
}, 60000)

it('S013: rejects 12.001, saves zero without a receipt and closes separate 2.000 and 12.000 bookings at 34.000', async () => {
  const { c, set, receipt, rows, ledger } = await fixture('12.000')
  expect(await json(await set('12.001'), 422)).toMatchObject({ code: 'DEPOSIT_QUOTE_CAP' })
  expect(await rows('SELECT id FROM service_deposits WHERE tenant_id=$1')).toEqual([])
  await json(await set('2.000'), 201)
  await json(await receipt('2.000', 'cash'))
  expect((await drawer(c)).expectedCash).toBe('22.000')
  for (const [time, amount] of [['10:00', '0.000'], ['11:00', '12.000']]) {
    const id = await reserveFixture(pg.query.bind(pg), c, { day: '2099-01-02', time })
    await query(`INSERT INTO service_appointment_lines (tenant_id,appointment_id,item_id,position,service_name,duration_minutes,buffer_minutes)
      VALUES ($1,$2,$3,1,'Fixture service',30,10)`, [c.tenantId, id, c.item])
    await query(`INSERT INTO service_appointment_events
      (tenant_id,appointment_id,version,actor_id,branch_id,staff_user_id,status,starts_at,blocked_until,kind)
      SELECT tenant_id,id,version,created_by,branch_id,staff_user_id,status,starts_at,blocked_until,'created'
      FROM service_appointments WHERE tenant_id=$1 AND id=$2`, [c.tenantId, id])
    const path = `service-appointments/${id}/deposit`
    const terms = { amount, expectedAppointmentVersion: 1 }
    expect(await json(await agree(request(path, terms, randomUUID(), 'PUT'), ctx(id)), 201)).toMatchObject({ quotedTotal: '12.000', agreedAmount: amount })
    if (amount === '0.000') {
      expect((await drawer(c)).expectedCash).toBe('22.000')
      continue
    }
    const { openingId, profileId } = c.register
    const pay = () => collect(request(`${path}/collect`, { ...terms, method: 'cash', branchId: c.east, expectedDepositVersion: 1,
      openingId, profileId }), ctx(id))
    await json(await pay())
    expect(await json(await pay(), 409)).toMatchObject({ code: 'DEPOSIT_ALREADY_COLLECTED' })
  }
  expect(await rows(`SELECT kind,amount FROM service_deposit_events WHERE tenant_id=$1 ORDER BY amount`)).toEqual([
    { kind: 'collect', amount: '2.000' }, { kind: 'collect', amount: '12.000' },
  ])
  expect(await ledger()).toEqual({ [c.cash]: '14.000', [c.advance]: '-14.000' })
  const { openingId, profileId } = c.register
  const closed = await json(await close(request(`pos-opening-entries/${openingId}/close`, {
    posProfileId: profileId, actualAmounts: [{ paymentMethod: 'cash', amount: '34.000' }],
  }), ctx(openingId)))
  expect(closed).toMatchObject({ success: true, reconciliation: [{ openingAmount: '20.000', expectedAmount: '34.000', variance: 0 }],
    summary: { totalSales: 0, totalTransactions: 0 } })
}, 60000)

async function nextTill(c: Company, warehouseId: string, count: string, opening = '20.000') {
  const { openingId: first, profileId: firstProfile } = c.register
  const closed = await json(await close(request(`pos-opening-entries/${first}/close`, {
    posProfileId: firstProfile, actualAmounts: [{ paymentMethod: 'cash', amount: count }],
  }), ctx(first)))
  expect(closed).toMatchObject({ success: true, closingEntry: { openingEntryId: first, status: 'submitted' },
    reconciliation: [{ paymentMethod: 'cash', expectedAmount: count, actualAmount: count, variance: 0 }] })
  const openingId = randomUUID()
  const profileId = randomUUID()
  await query(`INSERT INTO pos_profiles (tenant_id,id,branch_id,warehouse_id,name) VALUES ($1,$2,$3,$4,'Second till')`,
    [c.tenantId, profileId, c.east, warehouseId])
  await query('INSERT INTO pos_profile_users (tenant_id,pos_profile_id,user_id) VALUES ($1,$2,$3)', [c.tenantId, profileId, c.actor])
  await query(`INSERT INTO pos_opening_entries (tenant_id,id,branch_id,pos_profile_id,warehouse_id,user_id,entry_number)
    VALUES ($1,$2,$3,$4,$5,$6,'east-2')`, [c.tenantId, openingId, c.east, profileId, warehouseId, c.actor])
  await query(`INSERT INTO pos_opening_balances (tenant_id,opening_entry_id,payment_method,opening_amount)
    VALUES ($1,$2,'cash',$3)`, [c.tenantId, openingId, opening])
  return { openingId, profileId }
}

it.each(['cash', 'short', 'wamd', 'bank_transfer'] as const)('S013: settles only a proven cancellation payout (%s)', async scenario => {
  const { c, id, path, set, receipt, rows, ledger, warehouseId } = await fixture('8.000')
  const method = scenario === 'short' ? 'cash' : scenario
  if (method === 'wamd') {
    await query("UPDATE tenants SET salon_wamd_mobile='+96512345678' WHERE id=$1", [c.tenantId])
    await query("UPDATE customers SET mobile_phone='+96550000001' WHERE tenant_id=$1 AND id=$2", [c.tenantId, c.customer])
  }
  await json(await set('2.000'), 201)
  const held = await json(await receipt('2.000', 'cash'))
  const till = await nextTill(c, warehouseId, '22.000', scenario === 'short' ? '1.999' : '20.000')
  const cancel = (reason: string) => changeStatus(request(`service-appointments/${id}/status`, { action: 'cancel', expectedVersion: 1, reason }), ctx(id))
  await json(await cancel(' '), 400)
  await json(await cancel('Customer request'))
  const [refund] = await rows('SELECT id,deposit_id,branch_id,state,amount FROM service_deposit_refunds WHERE tenant_id=$1')
  expect(refund).toMatchObject({ deposit_id: held.id, branch_id: c.east, state: 'due', amount: '2.000' })
  const context = { params: Promise.resolve({ id, refundId: refund.id }) }
  const base = `${path}/refunds/${refund.id}`
  const destination = method === 'wamd' ? { destination: '+96550000001' }
    : method === 'bank_transfer' ? { destination: 'GB82WEST12345698765432' } : {}
  await json(await selectRefund(request(`${base}/select`, { version: 1, amount: '2.000', method, ...destination }), context))
  const proof = { version: 2, reference: 'manual-voucher', confirmed: true, ...(method === 'cash' ? till : {}) }
  const key = randomUUID()
  const pay = (input = proof, attempt = key) => confirmRefund(request(`${base}/confirm`, input, attempt), context)
  await json(await pay({ ...proof, confirmed: false }), 400)
  await json(await pay({ ...proof, reference: ' ' }), 400)
  if (method === 'cash') {
    await json(await pay({ ...proof, openingId: c.register.openingId, profileId: c.register.profileId }), 409)
    if (scenario === 'short') expect(await json(await pay(), 422)).toMatchObject({ code: 'DEPOSIT_DRAWER_SHORT' })
  }
  expect(await rows('SELECT state FROM service_deposit_refund_instructions WHERE tenant_id=$1')).toEqual([{ state: 'selected' }])
  expect(await rows('SELECT refund_reserved,refunded FROM service_deposits WHERE tenant_id=$1')).toEqual([{ refund_reserved: '2.000', refunded: '0.000' }])
  expect(await ledger()).toEqual({ [c.cash]: '2.000', [c.advance]: '-2.000' })
  expect((await drawer(c, till.openingId)).expectedCash).toBe(scenario === 'short' ? '1.999' : '20.000')
  if (scenario !== 'short') {
    const confirmed = await json(await pay())
    expect(confirmed).toMatchObject({ id: refund.id, state: 'confirmed' })
    const replay = await pay()
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await json(replay)).toEqual(confirmed)
    await json(await pay(proof, randomUUID()), 409)
    await c.revokeActor()
    expect((await pay()).status).toBe(404)
    expect(await rows(`SELECT method,source_event_id,pos_opening_entry_id,amount FROM service_deposit_events WHERE tenant_id=$1 AND kind='refund'`)).toEqual([
      { method, source_event_id: held.eventId, pos_opening_entry_id: method === 'cash' ? till.openingId : null, amount: '2.000' },
    ])
    expect(await ledger()).toEqual({ [c.advance]: '0.000', ...(method === 'cash' ? { [c.cash]: '0.000' } : { [c.cash]: '2.000', [c.bank]: '-2.000' }) })
    expect((await drawer(c, till.openingId)).expectedCash).toBe(method === 'cash' ? '18.000' : '20.000')
  }
  expect(await rows('SELECT expected_amount,difference FROM pos_closing_reconciliation WHERE tenant_id=$1')).toEqual([
    { expected_amount: '22.000', difference: '0.000' },
  ])
}, 60000)

it.each(['arrive', 'refund', 'credit'] as const)('S013: reconciles late arrival against no-show decisions (%s)', async choice => {
  const start = new Date(Date.now() - 5 * 60_000).toISOString()
  const { c, id, path, set, receipt, sale, rows, ledger, ar, income } = await fixture('8.000', true, {
    day: start.slice(0, 10), time: start.slice(11, 16),
  })
  await json(await set('2.000'), 201)
  const held = await json(await receipt('2.000', 'cash'))
  const status = (action: string, expectedVersion: number) => changeStatus(request(`service-appointments/${id}/status`,
    { action, expectedVersion }), ctx(id))
  expect(await json(await changeStatus(request(`service-appointments/${id}/status`, {
    action: 'cancel', expectedVersion: 1, reason: 'Too late',
  }), ctx(id)), 409)).toMatchObject({ code: 'APPOINTMENT_CHANGED' })
  await json(await status('confirm', 1))
  const arrived = choice === 'arrive'
  await json(await status(arrived ? 'arrive' : 'no_show', 2))
  await json(await status(arrived ? 'no_show' : 'arrive', 2), 409)
  const decision = (method: string, key = randomUUID()) => dispose(request(`${path}/disposition`, {
    expectedAppointmentVersion: 3, expectedDepositVersion: 3, amount: '2.000', method,
  }, key), ctx(id))
  expect(await rows('SELECT id,state FROM service_deposits WHERE tenant_id=$1')).toEqual([{ id: held.id, state: arrived ? 'held' : 'decision_due' }])
  expect(await rows('SELECT id FROM customer_credit_transactions WHERE tenant_id=$1')).toEqual([])
  expect(await rows('SELECT id FROM service_deposit_refunds WHERE tenant_id=$1')).toEqual([])
  expect(await ledger()).toEqual({ [c.cash]: '2.000', [c.advance]: '-2.000' })
  const body = sale(c.register.openingId, 2, '6.000')
  if (arrived) {
    await json(await decision('credit'), 409)
    await json(await decision('refund'), 409)
    expect(await json(await sell(request('sales', body)))).toMatchObject({ appointmentAdvance: '2.000' })
  } else {
    const key = randomUUID()
    const result = await json(await decision(choice, key))
    expect(await json(await decision(choice, key))).toEqual(result)
    await json(await decision(choice === 'credit' ? 'refund' : 'credit'), 409)
    expect(await ledger()).toEqual({ [c.cash]: '2.000', [c.advance]: '-2.000' })
    expect((await drawer(c)).expectedCash).toBe('22.000')
    if (choice === 'credit') {
      expect(await rows('SELECT reference_id,amount FROM customer_credit_transactions WHERE tenant_id=$1')).toEqual([{ reference_id: held.id, amount: '2.000' }])
      const visit = { ...body, appointment: undefined, creditAmount: '2.000' }
      const paymentKey = randomUUID()
      const pay = () => sell(request('sales', visit, paymentKey))
      const paid = await json(await pay())
      expect(await json(await pay())).toEqual(paid)
      expect(await rows('SELECT balance FROM customers WHERE tenant_id=$1')).toEqual([{ balance: '0.000' }])
    }
  }
  const due = choice === 'refund'
  expect(await rows('SELECT amount,state FROM service_deposit_refunds WHERE tenant_id=$1')).toEqual(due ? [{ amount: '2.000', state: 'due' }] : [])
  expect(await rows('SELECT total,paid_amount FROM sales WHERE tenant_id=$1')).toEqual(due ? [] : [{ total: '8.000', paid_amount: '8.000' }])
  expect(await ledger()).toEqual(due ? { [c.cash]: '2.000', [c.advance]: '-2.000' }
    : { [c.cash]: '8.000', [c.advance]: '0.000', [ar]: '0.000', [income]: '-8.000' })
  expect((await drawer(c)).expectedCash).toBe(due ? '22.000' : '28.000')
}, 60000)

it.each([true, false])('S013: restores 1.000 to two sources and pays 3.000 only on the second till (posting %s)', async autoPost => {
  const { c, id, path, set, receipt, sale, rows, ledger, income, ar, warehouseId } = await fixture('8.000', autoPost)
  const terms = await json(await set('0.750'), 201)
  const first = await json(await receipt('0.750', 'cash'))
  const till = await nextTill(c, warehouseId, '20.750')
  const intent = { expectedVersion: 2, action: 'increase', amount: '1.250', reason: 'Additional deposit', method: 'card' }
  const { approvalId } = await json(await approve(request(`${path}/approval`, intent), ctx(id)), 201)
  const second = await json(await adjust(request(`${path}/adjust`, { ...intent, approvalId, ...till }), ctx(id)))
  expect(second).toMatchObject({ state: 'held', version: 3 })
  expect((await drawer(c, till.openingId)).expectedCash).toBe('20.000')
  await arrive(id)
  const invoice = await json(await sell(request('sales', sale(till.openingId, 3, '6.000'))))
  expect(invoice).toMatchObject({ appointmentAdvance: '2.000' })
  expect((await drawer(c, till.openingId)).expectedCash).toBe('26.000')
  const [{ id: line }] = await rows('SELECT id FROM sale_items WHERE tenant_id=$1')
  const refund = { customerId: c.customer, warehouseId, posOpeningEntryId: till.openingId, discount: 0, tax: 0,
    isReturn: true, returnAgainst: invoice.id, refundMethod: 'cash', refundAmount: 4, subtotal: -4, total: -4,
    cartItems: [{ itemId: c.item, name: 'Service', unitPrice: 8, quantity: '-0.5', originalSaleItemId: line }] }
  const key = randomUUID()
  const send = () => sell(request('sales', refund, key))
  if (autoPost) {
    const balances = await ledger()
    const client = await mockPool.connect()
    const execute = client.query.bind(client)
    let staged = false
    const fault = jest.spyOn(client, 'query').mockImplementation(async (statement, values) => {
      const sql = typeof statement === 'string' ? statement : statement.text
      if (!staged && /^commit\s*;?$/i.test(sql.trim())) {
        // PGlite has one session, so this observes the pending changes before COMMIT.
        const pending = await rows(`SELECT id FROM sales WHERE tenant_id=$1 AND is_return`)
        if (pending.length === 1) {
          staged = true
          throw new Error('Synthetic loss before committing the return')
        }
      }
      return execute(statement, values)
    })
    try {
      expect((await send()).status).toBe(500)
    } finally {
      fault.mockRestore()
    }
    expect(staged).toBe(true)
    expect(await ledger()).toEqual(balances)
    expect(await rows('SELECT id FROM sales WHERE tenant_id=$1')).toEqual([{ id: invoice.id }])
    expect(await rows('SELECT applied,refund_reserved FROM service_deposits WHERE tenant_id=$1')).toEqual([{ applied: '2.000', refund_reserved: '0.000' }])
    expect(await rows('SELECT id FROM service_deposit_refunds WHERE tenant_id=$1')).toEqual([])
    expect(await rows('SELECT id FROM refunds WHERE tenant_id=$1')).toEqual([])
    expect((await drawer(c, till.openingId)).expectedCash).toBe('26.000')
  }
  const returned = await json(await send())
  expect(returned).toMatchObject({ id: expect.any(String), refundAmount: 3, depositReturned: 1 })
  const replay = await send()
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await json(replay)).toEqual(returned)
  const events = await rows('SELECT * FROM service_deposit_events WHERE tenant_id=$1 ORDER BY sequence')
  const posting = autoPost ? 'posted' : 'disabled'
  expect(events).toMatchObject([
    { kind: 'collect', id: first.eventId, amount: '0.750', method: 'cash', pos_opening_entry_id: c.register.openingId, posting_state: posting },
    { kind: 'approve', id: approvalId },
    { kind: 'adjust_in', id: second.id, amount: '1.250', method: 'card', pos_opening_entry_id: till.openingId, posting_state: posting },
    { kind: 'apply', sale_id: invoice.id, amount: '0.750', source_event_id: first.eventId },
    { kind: 'apply', sale_id: invoice.id, amount: '1.250', source_event_id: second.id },
    { kind: 'unapply', operation_id: returned.id, amount: '0.750', source_event_id: events[3].id },
    { kind: 'unapply', operation_id: returned.id, amount: '0.250', source_event_id: events[4].id },
  ])
  expect(await rows('SELECT sale_id,amount,pos_opening_entry_id FROM payments WHERE tenant_id=$1 ORDER BY amount DESC')).toEqual([
    { sale_id: invoice.id, amount: '6.000', pos_opening_entry_id: till.openingId },
    { sale_id: returned.id, amount: '-3.000', pos_opening_entry_id: till.openingId },
  ])
  expect(await rows('SELECT amount,original_sale_id,sale_id FROM refunds WHERE tenant_id=$1')).toEqual([
    { amount: '3.000', original_sale_id: invoice.id, sale_id: returned.id },
  ])
  expect(await rows('SELECT deposit_id,operation_id,state,amount FROM service_deposit_refunds WHERE tenant_id=$1')).toEqual([
    { deposit_id: terms.id, operation_id: returned.id, state: 'due', amount: '1.000' },
  ])
  expect(await rows('SELECT event_sale_id,commission_amount FROM salon_commission_entries WHERE tenant_id=$1 ORDER BY kind')).toEqual([
    { event_sale_id: invoice.id, commission_amount: '0.800' }, { event_sale_id: returned.id, commission_amount: '-0.400' },
  ])
  expect(await ledger()).toEqual(autoPost ? { [c.cash]: '3.750', [c.bank]: '1.250', [c.advance]: '-1.000',
    [income]: '-4.000', [ar]: '0.000' } : {})
  expect(await rows('SELECT expected_amount,difference FROM pos_closing_reconciliation WHERE tenant_id=$1')).toEqual([
    { expected_amount: '20.750', difference: '0.000' },
  ])
  expect(await drawer(c, till.openingId)).toMatchObject({ expectedCash: '23.000', expectedByMethod: { card: '1.250' }, transactionCount: 2 })
  expect((await drawer(c, c.otherRegister.openingId)).expectedCash).toBe('20.000')
}, 60000)

it.each(['split', 'cash-return'] as const)('S016/S017/S090: joins retail cost and service commission to the submitted shift (%s)', async mode => {
  const { c, rows, ledger, income, ar, warehouseId } = await fixture('8.000')
  const { tenantId, east, item, staff, cash, bank } = c
  const { openingId, profileId } = c.register
  const [product, stock, cogs] = [randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO items (tenant_id,id,name,kind,track_stock,selling_price,cost_price)
    VALUES ($1,$2,'Shampoo','product',true,'2.000','1.250')`, [tenantId, product])
  await query(`INSERT INTO warehouse_stock (tenant_id,warehouse_id,item_id,current_stock) VALUES ($1,$2,$3,5)`, [tenantId, warehouseId, product])
  await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'1400','Inventory','asset','stock','KWD'),($1,$3,'5100','COGS','expense','cost_of_goods_sold','KWD')`, [tenantId, stock, cogs])
  await query('UPDATE accounting_settings SET default_stock_account_id=$2, default_cogs_account_id=$3 WHERE tenant_id=$1', [tenantId, stock, cogs])
  await query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id) VALUES ($1,'Cash','cash','cash',$2)`, [tenantId, cash])
  const split = mode === 'split'
  const payments = split ? [{ method: 'cash', amount: '4.000' }, { method: 'card', amount: '6.000' }] : [{ method: 'cash', amount: '10.000' }]
  const common = { customerId: c.customer, warehouseId, posOpeningEntryId: openingId, discount: 0, tax: 0 }
  const retail = { itemId: product, name: 'Shampoo', unitPrice: '2.000' }
  const service = { itemId: item, name: 'Service', unitPrice: '8.000', quantity: 1, performers: [{ userId: staff, shareBps: 10000 }] }
  const checkout = { ...common, payments, subtotal: '10.000', total: '10.000', cartItems: [service, { ...retail, quantity: 1 }] }
  const key = randomUUID()
  const pay = () => sell(request('sales', checkout, key))
  const invoice = await json(await pay())
  const replay = await pay()
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await json(replay)).toEqual(invoice)
  const lines = await rows('SELECT id,item_id,line_cogs FROM sale_items WHERE tenant_id=$1 ORDER BY total')
  expect(lines).toMatchObject([{ item_id: product, line_cogs: '1.250' }, { item_id: item }])
  const stockLevel = () => rows('SELECT item_id,warehouse_id,current_stock FROM warehouse_stock WHERE tenant_id=$1')
  expect(await stockLevel()).toEqual([{ item_id: product, warehouse_id: warehouseId, current_stock: '4.000' }])
  expect(await ledger()).toEqual({ [ar]: '0.000', [income]: '-10.000', [stock]: '-1.250', [cogs]: '1.250',
    ...(split ? { [cash]: '4.000', [bank]: '6.000' } : { [cash]: '10.000' }) })
  expect((await drawer(c)).expectedCash).toBe(split ? '24.000' : '30.000')
  const moves = [{ reference_id: invoice.id, item_id: product, type: 'out', quantity: '1.000' }]
  const tenders = payments.map(p => ({ ...p, sale_id: invoice.id, branch_id: east }))
  if (!split) {
    const refund = { ...common, isReturn: true, returnAgainst: invoice.id, refundMethod: 'cash', refundAmount: '2.000',
      subtotal: '-2.000', total: '-2.000', cartItems: [{ ...retail, quantity: '-1', originalSaleItemId: lines[0].id }] }
    const refundKey = randomUUID()
    const send = () => sell(request('sales', refund, refundKey))
    const returned = await json(await send())
    expect(await json(await send())).toEqual(returned)
    moves.push({ reference_id: returned.id, item_id: product, type: 'in', quantity: '1.000' })
    tenders.push({ sale_id: returned.id, branch_id: east, method: 'cash', amount: '-2.000' })
    expect(await stockLevel()).toEqual([{ item_id: product, warehouse_id: warehouseId, current_stock: '5.000' }])
    expect(await ledger()).toEqual({ [ar]: '0.000', [income]: '-8.000', [stock]: '0.000', [cogs]: '0.000', [cash]: '8.000' })
  }
  const actualAmounts = split ? [{ paymentMethod: 'cash', amount: '24.000' }, { paymentMethod: 'card', amount: '6.000' }]
    : [{ paymentMethod: 'cash', amount: '28.000' }]
  const closed = await json(await close(request(`pos-opening-entries/${openingId}/close`, { posProfileId: profileId, actualAmounts }), ctx(openingId)))
  expect(closed).toMatchObject({ success: true, closingEntry: { openingEntryId: openingId, branchId: east, status: 'submitted' },
    summary: { totalSales: 10, totalReturns: split ? 0 : 2, totalTransactions: split ? 1 : 2, totalVariance: 0 } })
  const date = closed.closingEntry.closingTime.slice(0, 10)
  const report = await json(await daily(new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}&branchId=${east}`)))
  expect(report).toMatchObject({ totalShifts: 1, depositReceipts: [], summary: { netSales: split ? '10.000' : '8.000', totalVariance: '0.000' },
    paymentMethodBreakdown: expect.arrayContaining(actualAmounts.map(({ paymentMethod, amount }) =>
      expect.objectContaining({ paymentMethod, actualAmount: amount, expectedAmount: amount, variance: '0.000' }))) })
  expect((await sell(request('sales', checkout))).status).toBe(409)
  const persistedMoves = await rows('SELECT reference_id,item_id,type,quantity FROM stock_movements WHERE tenant_id=$1')
  expect(persistedMoves).toHaveLength(moves.length)
  expect(persistedMoves).toEqual(expect.arrayContaining(moves))
  const persistedTenders = await rows('SELECT sale_id,branch_id,method,amount FROM payments WHERE tenant_id=$1')
  expect(persistedTenders).toHaveLength(tenders.length)
  expect(persistedTenders).toEqual(expect.arrayContaining(tenders))
  expect(await rows('SELECT event_sale_id,event_line_id,user_id,commission_amount FROM salon_commission_entries WHERE tenant_id=$1')).toEqual([
    { event_sale_id: invoice.id, event_line_id: lines[1].id, user_id: staff, commission_amount: '0.800' },
  ])
  expect((await drawer(c, c.otherRegister.openingId)).expectedCash).toBe('20.000')
}, 60000)
