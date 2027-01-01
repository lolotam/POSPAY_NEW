/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { captureTenantSnapshot, createLegacyItem, expectUnchanged, setStock } from '@/lib/uom/test-support/fixtures'
import { reserveFixture, seedBookingCompany, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { beginIntent, classifyResponse, getPendingAttempt, recordOutcome, resolveSubmitAttempt, submitCheckout,
  type CheckoutFetch, type CheckoutStorage } from '@/lib/pos/checkout-intent'
import { POST as open } from '@/app/api/pos-opening-entries/route'
import { POST as close } from '@/app/api/pos-opening-entries/[id]/close/route'
import { GET as daily } from '@/app/api/pos-daily-summary/route'
import { POST as sell } from '@/app/api/sales/route'
import { GET as detail } from '@/app/api/sales/[id]/route'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as status } from '@/app/api/service-appointments/[id]/status/route'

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

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const get = (path: string) => new NextRequest(`http://localhost/api/${path}`)
function write(path: string, body: object, key: string = randomUUID(), method = 'POST') {
  return new NextRequest(`http://localhost/api/${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
}
async function data(result: Promise<Response | undefined>, status = 200) {
  const response = await result
  const body = await response?.json()
  if (response?.status !== status) throw new Error(`Expected ${status}, received ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it('S016/S017: reopens an unknown checkout after commit and closes the same shift with a separate funded visit', async () => {
  const role = process.env.DATABASE_APP_ROLE
  const pg = await createMigratedPglite()
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled'))
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const pool = pgliteAsPool(pg)
    mockPool = Object.assign(pool, { query: (await pool.connect()).query })
    const query = pg.query.bind(pg)
    const a = await seedBookingCompany(query)
    const b = await seedBookingCompany(query)
    const { tenantId, actor, east, west, staff, item, customer } = a
    mockActor = { tenantId, id: actor }
    const tables = ['sales', 'sale_items', 'payments', 'gl_entries', 'stock_movements', 'warehouse_stock', 'salon_commission_entries',
      'service_deposits', 'service_deposit_events', 'pos_closing_entries', 'pos_closing_reconciliation', 'customer_credit_transactions']
    const control = await captureTenantSnapshot(pg, b.tenantId, tables)
    const snapshot = () => captureTenantSnapshot(pg, tenantId, tables)
    const { accounts } = await ledger({ pg, a }, true)
    const [warehouseId, profileId, bank, plan] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await query(`INSERT INTO warehouses (tenant_id,id,branch_id,name,code) VALUES ($1,$2,$3,'Counter','CTR')`, [tenantId, warehouseId, east])
    await query(`INSERT INTO pos_profiles (tenant_id,id,branch_id,warehouse_id,name) VALUES ($1,$2,$3,$4,'Counter')`, [tenantId, profileId, east, warehouseId])
    await query(`INSERT INTO pos_profile_users (tenant_id,pos_profile_id,user_id) VALUES ($1,$2,$3)`, [tenantId, profileId, actor])
    await query(`INSERT INTO pos_profile_payment_methods (tenant_id,pos_profile_id,payment_method,sort_order)
      VALUES ($1,$2,'cash',0),($1,$2,'card',1)`, [tenantId, profileId])
    await query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
      VALUES ($1,$2,'1210','Card','asset','bank','KWD')`, [tenantId, bank])
    await query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id)
      VALUES ($1,'Cash','cash','cash',$2),($1,'Card','bank','card',$3)`, [tenantId, accounts.cash, bank])
    await query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    const terms = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
    await query(`INSERT INTO commission_plans (tenant_id,id,name,plan) VALUES ($1,$2,'Cut',$3::jsonb)`, [tenantId, plan, terms])
    await query(`INSERT INTO commission_plan_versions (tenant_id,id,plan_id,user_id,version,effective_from,plan)
      VALUES ($1,gen_random_uuid(),$2,$3,1,'2020-01-01',$4::jsonb)`, [tenantId, plan, staff, terms])
    await query(`UPDATE items SET selling_price='9.000' WHERE tenant_id=$1 AND id=$2`, [tenantId, item])
    const product = await createLegacyItem(pg, tenantId, { name: 'Comb', sellingPrice: '2.000', costPrice: '1.000' })
    await setStock(pg, tenantId, warehouseId, product, '5.000')
    const { id: openingId } = await data(open(write('pos-opening-entries', { posProfileId: profileId,
      openingBalances: [{ paymentMethod: 'cash', amount: '20.000' }] })))
    const service = { itemId: item, name: 'Service', quantity: 1, unitPrice: '9.000', performers: [{ userId: staff, shareBps: 10000 }] }
    const common = { customerId: customer, warehouseId, posOpeningEntryId: openingId, discount: 0, tax: 0 }
    const checkout = { ...common, subtotal: '11.000', total: '11.000', payments: [{ method: 'card', amount: '11.000' }],
      cartItems: [service, { itemId: product, name: 'Comb', unitPrice: '2.000', quantity: 1 }] }
    const scope = { tenantId, userId: actor, kind: 'sale' as const }
    const persisted = new Map<string, string>()
    const reopen = (): { storage: CheckoutStorage } => ({ storage: {
      getItem: key => persisted.get(key) ?? null, setItem: (key, value) => { persisted.set(key, value) },
      removeItem: key => { persisted.delete(key) },
    } })
    const intent = beginIntent(scope, reopen())
    const input = { ...scope, body: checkout, endpoint: '/api/sales', intentKey: intent.key, checkoutId: intent.checkoutId }
    const sent = resolveSubmitAttempt(input, reopen())
    expect(sent.stored).toBe(true)
    const route: CheckoutFetch = async (url, init) => {
      const response = await sell(new NextRequest(`http://localhost${url}`, init))
      if (!response) throw new Error('Missing sale response')
      return response
    }
    let committedStatus: number | undefined
    const lost = await submitCheckout({ attempt: sent.attempt, fetchImpl: async (url, init) => {
      const response = await route(url, init)
      committedStatus = response.status
      throw new Error('Response lost after handler returned')
    } })
    expect(committedStatus).toBe(200)
    expect(lost.networkError).toBe(true)
    const committed = await snapshot()
    expect(committed.sales).toMatchObject([{ total: '11.000', status: 'completed', pos_opening_entry_id: openingId }])
    const saleId = String(committed.sales[0].id)
    expect(committed.payments).toMatchObject([{ sale_id: saleId, method: 'card', amount: '11.000' }])
    expect(committed.warehouse_stock).toMatchObject([{ current_stock: '4.000' }])
    expect(committed.stock_movements).toMatchObject([{ reference_id: saleId, item_id: product, quantity: '1.000' }])
    expect(committed.salon_commission_entries).toMatchObject([{ event_sale_id: saleId, user_id: staff, commission_amount: '0.900' }])
    expect(getPendingAttempt({ ...scope, tenantId: b.tenantId }, reopen())).toBeNull()
    const changed = { ...checkout, payments: [{ method: 'card', amount: '11.001' }] }
    const resumed = resolveSubmitAttempt({ ...input, body: changed }, reopen())
    expect(resumed).toMatchObject({ reusedKey: true, cartChanged: true, attempt: { key: intent.key, state: 'unknown', body: checkout } })
    const reply = await submitCheckout({ attempt: resumed.attempt, fetchImpl: route })
    expect(reply).toMatchObject({ status: 200, replay: true, json: { id: saleId, invoiceNo: committed.sales[0].invoice_no } })
    await data(sell(write('sales', changed, intent.key)), 422)
    await expectUnchanged(pg, tenantId, committed)
    recordOutcome(scope, classifyResponse(reply.status, { body: reply.json }), reopen())
    expect(getPendingAttempt(scope, reopen())).toBeNull()
    expect(beginIntent(scope, reopen()).key).not.toBe(intent.key)
    expect(await data(detail(get(`sales/${saleId}`), ctx(saleId)))).toMatchObject({ id: saleId, balanceDue: '0.000',
      invoiceNo: committed.sales[0].invoice_no, receipt: { payments: [{ id: committed.payments[0].id, method: 'card', amount: '11.000' }] } })

    // Appointment checkout requires exactly its booked service lines; the retail basket is a separate invoice.
    const id = await reserveFixture(query, a, { day: '2099-01-02' })
    await seedBookingEvidence(query, a, id)
    const base = `service-appointments/${id}`
    const deposit = { amount: '2.000', expectedAppointmentVersion: 1 }
    await data(agree(write(`${base}/deposit`, deposit, randomUUID(), 'PUT'), ctx(id)), 201)
    const held = await data(collect(write(`${base}/deposit/collect`, { ...deposit, method: 'cash', openingId, profileId,
      branchId: east, expectedDepositVersion: 1 }), ctx(id)))
    for (const [i, action] of ['confirm', 'arrive'].entries()) {
      await data(status(write(`${base}/status`, { action, expectedVersion: i + 1 }), ctx(id)))
    }
    const visit = await data(sell(write('sales', { ...common, appointment: { id, version: 3, depositVersion: held.version },
      cartItems: [service], subtotal: '9.000', total: '9.000', paymentMethod: 'cash', amountPaid: '7.000' })))
    expect(visit.appointmentAdvance).toBe('2.000')
    const closed = await data(close(write(`pos-opening-entries/${openingId}/close`, { posProfileId: profileId,
      actualAmounts: [{ paymentMethod: 'cash', amount: '29.000' }, { paymentMethod: 'card', amount: '11.000' }] }), ctx(openingId)))
    expect(closed).toMatchObject({ success: true, closingEntry: { openingEntryId: openingId, status: 'submitted' },
      summary: { totalTransactions: 2, totalSales: 20, totalVariance: 0 } })
    const date = closed.closingEntry.closingTime.slice(0, 10)
    const report = (branch: string) => data(daily(get(`pos-daily-summary?date=${date}&branchId=${branch}`)))
    expect(await report(east)).toMatchObject({ totalShifts: 1, summary: { netSales: '20.000', totalTransactions: 2, totalVariance: '0.000' },
      paymentMethodBreakdown: expect.arrayContaining([
        expect.objectContaining({ paymentMethod: 'cash', openingAmount: '20.000', expectedAmount: '29.000', actualAmount: '29.000' }),
        expect.objectContaining({ paymentMethod: 'card', expectedAmount: '11.000', actualAmount: '11.000' }),
      ]) })
    const [{ day }] = (await pg.query<{ day: string }>(`SELECT (occurred_at AT TIME ZONE 'UTC')::date::text AS day
      FROM service_deposit_events WHERE tenant_id=$1 AND id=$2`, [tenantId, held.eventId])).rows
    const receipts = await data(daily(get(`pos-daily-summary?date=${day}&branchId=${east}`)))
    expect(receipts.depositReceipts).toEqual([{ method: 'cash', currency: 'KWD', amount: '2.000' }])
    expect(await report(west)).toMatchObject({ totalShifts: 0, paymentMethodBreakdown: [], depositReceipts: [] })
    const final = await snapshot()
    expect(final.service_deposits).toMatchObject([{ id: held.id, appointment_id: id, sale_id: visit.id, applied: '2.000' }])
    expect(final.payments).toHaveLength(2)
    expect(final.payments.find(p => p.sale_id === visit.id)).toMatchObject({ method: 'cash', amount: '7.000', pos_opening_entry_id: openingId })
    const balances = await pg.query<{ account_id: string; net: string }>(`SELECT account_id,sum(debit-credit)::numeric(16,3)::text AS net
      FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`, [tenantId])
    expect(Object.fromEntries(balances.rows.map(row => [row.account_id, row.net]))).toEqual({ [bank]: '11.000', [accounts.cash]: '9.000',
      [accounts.income]: '-20.000', [accounts.receivable]: '0.000', [accounts.advance]: '0.000', [accounts.stock]: '-1.000', [accounts.cogs]: '1.000' })
    expect(await data(sell(write('sales', checkout)), 409)).toMatchObject({ reason: 'SHIFT_NOT_OPEN' })
    await expectUnchanged(pg, tenantId, final)
    await expectUnchanged(pg, b.tenantId, control)
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
    await pg.close()
  }
}, 90000)
