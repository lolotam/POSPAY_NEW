/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { withTenant } from '@/lib/db'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { captureTenantSnapshot, expectUnchanged } from '@/lib/uom/test-support/fixtures'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { GET as read, PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as change } from '@/app/api/service-appointments/[id]/status/route'
import { GET as queue } from '@/app/api/service-appointments/deposit-refunds/route'
import { POST as select } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirm } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { POST as close } from '@/app/api/pos-opening-entries/[id]/close/route'
import { POST as open } from '@/app/api/pos-opening-entries/route'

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
function post(path: string, body: object, key = randomUUID(), method = 'POST') {
  return new NextRequest(`http://localhost/api/${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
}
async function data(result: Promise<Response | undefined>, status = 200) {
  const response = await result
  const body = await response?.json()
  if (response?.status !== status) throw new Error(`Expected ${status}, received ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it.each(['cash', 'bank_transfer'] as const)('Manual 4: a paid 0.500 adjustment leaves exactly 1.500 for the cancellation claim (%s)', async method => {
  const query = pg.query.bind(pg)
  const setup = () => seedDepositCompany(query, { country: 'KW', currency: 'KWD', autoPost: true })
  const a = await setup()
  const b = await setup()
  const { tenantId, actor, east, west, cash, advance, register } = a
  const { openingId, profileId } = register
  mockActor = { tenantId, id: actor }
  const tables = ['service_deposits', 'service_deposit_events', 'service_deposit_refunds', 'service_deposit_refund_instructions',
    'sales', 'gl_entries', 'payments', 'customer_credit_transactions', 'pos_closing_reconciliation', 'notification_logs']
  const snapshot = () => captureTenantSnapshot(pg, tenantId, tables)
  const control = await captureTenantSnapshot(pg, b.tenantId, tables)
  const year = randomUUID()
  const variance = randomUUID()
  await query(`INSERT INTO fiscal_years (tenant_id,id,name,start_date,end_date,is_closed)
    VALUES ($1,$2,'Open',current_date-365,current_date+365,false)`, [tenantId, year])
  await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'6900','Variance','expense','expense_account','KWD')`, [tenantId, variance])
  await query('UPDATE accounting_settings SET current_fiscal_year_id=$2,default_cash_over_short_account_id=$3 WHERE tenant_id=$1', [tenantId, year, variance])
  await query('UPDATE items SET selling_price=8 WHERE tenant_id=$1 AND id=$2', [tenantId, a.item])
  const id = await reserveFixture(query, a, { day: '2099-01-02' })
  await seedBookingEvidence(query, a, id)
  const context = { params: Promise.resolve({ id }) }
  const path = `service-appointments/${id}/deposit`
  const refund = (refundId: string) => ({ params: Promise.resolve({ id, refundId }) })
  const readQueue = (branchId: string) => data(queue(get(`service-appointments/deposit-refunds?branchId=${branchId}&appointmentId=${id}`)))
  const terms = { amount: '2.000', expectedAppointmentVersion: 1 }
  await data(agree(post(path, terms, randomUUID(), 'PUT'), context), 201)
  const receipt = await data(collect(post(`${path}/collect`, { ...terms, method: 'cash', branchId: east,
    openingId, profileId, expectedDepositVersion: 1 }), context))
  const reduction = { action: 'decrease', amount: '0.500', expectedVersion: 2, reason: 'Agreed reduction' }
  const { approvalId } = await data(approve(post(`${path}/approval`, reduction), context), 201)
  const decision = { ...reduction, approvalId }
  const changeKey = randomUUID()
  const reduce = () => adjust(post(`${path}/adjust`, decision, changeKey), context)
  const applied = await data(reduce())
  expect(await data(reduce())).toEqual(applied)
  expect(applied).toMatchObject({ state: 'refund_due', version: 3 })
  const first = await readQueue(east)
  expect(first.rows).toMatchObject([{ amount: '0.500', openTotal: '0.500', purpose: 'adjustment', state: 'due' }])
  const firstId = first.rows[0].id
  await data(select(post(`${path}/refunds/${firstId}/select`, { version: 1, method: 'cash', amount: '0.500' }), refund(firstId)))
  await data(confirm(post(`${path}/refunds/${firstId}/confirm`, { version: 2, reference: 'first-voucher', confirmed: true, openingId, profileId }), refund(firstId)))
  expect((await data(read(get(path), context))).deposit).toMatchObject({ id: receipt.id, state: 'held', refunded: '0.500', free: '1.500', reserved: '0.000' })
  await data(change(post(`service-appointments/${id}/status`, { action: 'cancel', expectedVersion: 1, reason: 'Cancelled before start' }), context))
  const pending = await readQueue(east)
  expect(pending.rows).toMatchObject([{ purpose: 'cancel', appointmentId: id, amount: '1.500', openTotal: '1.500', state: 'due' }])
  expect((await readQueue(west)).rows).toEqual([])
  const secondId = pending.rows[0].id
  expect(secondId).not.toBe(firstId)
  const second = refund(secondId)
  const choose = (amount: string, choice: string) => select(post(`${path}/refunds/${secondId}/select`, {
    version: 1, amount, method: choice, ...(choice === 'bank_transfer' ? { destination: 'GB82WEST12345698765432' } : {}),
  }), second)
  const before = await snapshot()
  expect(await data(choose('1.501', method), 422)).toMatchObject({ code: 'DEPOSIT_REMAINING_CAP' })
  await expectUnchanged(pg, tenantId, before)
  await data(choose('1.500', method))
  const selected = await snapshot()
  await data(choose('1.500', method === 'cash' ? 'bank_transfer' : 'cash'), 409)
  await expectUnchanged(pg, tenantId, selected)
  const submit = (body: object, key = randomUUID()) => confirm(post(`${path}/refunds/${secondId}/confirm`, body, key), second)
  const drawer = (opening: string) => withTenant({ user: mockActor }, async db => {
    const entry = await loadShiftDrawerEntry(db, tenantId, opening)
    return (await computeShiftDrawerSummary({ db, tenantId, entry: entry!, currency: 'KWD' })).expectedCash
  })
  expect(await drawer(openingId)).toBe('21.500')
  if (method === 'bank_transfer') {
    await data(submit({ version: 2, reference: 'pending', confirmed: false }), 400)
    await data(submit({ version: 2, confirmed: true }), 422)
    await expectUnchanged(pg, tenantId, selected)
    const stillDue = await readQueue(east)
    expect(stillDue.rows).toMatchObject([{ id: secondId, state: 'selected', method, amount: '1.500', openTotal: '1.500' }])
    expect(JSON.stringify(stillDue)).not.toContain('GB82WEST12345698765432')
    expect(await drawer(openingId)).toBe('21.500')
  } else {
    const end = (opening: string, amount: string) => data(close(post(`pos-opening-entries/${opening}/close`, {
      posProfileId: profileId, actualAmounts: [{ paymentMethod: 'cash', amount }],
    }), { params: Promise.resolve({ id: opening }) }))
    const start = (amount: string) => data(open(post('pos-opening-entries', { posProfileId: profileId, openingBalances: [{ paymentMethod: 'cash', amount }] })))
    await end(openingId, '21.500')
    const short = await start('1.000')
    const proof = { version: 2, reference: 'second-voucher', confirmed: true, profileId }
    const shortage = await snapshot()
    expect(await data(submit({ ...proof, openingId: short.id }), 422)).toMatchObject({ code: 'DEPOSIT_DRAWER_SHORT' })
    await expectUnchanged(pg, tenantId, shortage)
    await end(short.id, '1.000')
    const funded = await start('20.000')
    const key = randomUUID()
    const pay = () => submit({ ...proof, openingId: funded.id }, key)
    const paid = await data(pay())
    expect(paid).toMatchObject({ id: secondId, state: 'confirmed' })
    const settled = await snapshot()
    expect(await data(pay())).toEqual(paid)
    await data(submit({ ...proof, openingId: funded.id }), 409)
    await expectUnchanged(pg, tenantId, settled)
    expect(await drawer(funded.id)).toBe('18.500')
    expect((await readQueue(east)).rows).toEqual([])
    expect(settled.pos_closing_reconciliation.map(row => row.expected_amount).sort()).toEqual(['1.000', '21.500'])
    expect(settled.service_deposit_events.filter(row => row.kind === 'refund' && row.refund_id === secondId)).toMatchObject([
      { source_event_id: receipt.eventId, amount: '1.500', pos_opening_entry_id: funded.id },
    ])
  }
  const final = await snapshot()
  expect(final.service_deposits).toMatchObject([{ id: receipt.id, collected: '2.000', applied: '0.000', credited: '0.000',
    refunded: method === 'cash' ? '2.000' : '0.500', refund_reserved: method === 'cash' ? '0.000' : '1.500' }])
  expect(final.service_deposit_refunds).toHaveLength(2)
  expect(final.service_deposit_refunds.find(row => row.id === firstId)).toMatchObject({ purpose: 'adjustment', approved_by: actor, amount: '0.500' })
  expect(final.gl_entries).toHaveLength(method === 'cash' ? 6 : 4)
  const accounts = (await pg.query<{ account_id: string; net: string }>(`SELECT account_id,sum(debit-credit)::numeric(16,3)::text AS net
    FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`, [tenantId])).rows
  expect(Object.fromEntries(accounts.map(row => [row.account_id, row.net]))).toEqual({
    [cash]: method === 'cash' ? '0.000' : '1.500', [advance]: method === 'cash' ? '0.000' : '-1.500',
  })
  for (const table of ['sales', 'payments', 'customer_credit_transactions', 'notification_logs']) expect(final[table]).toEqual([])
  await expectUnchanged(pg, b.tenantId, control)
}, 60000)
