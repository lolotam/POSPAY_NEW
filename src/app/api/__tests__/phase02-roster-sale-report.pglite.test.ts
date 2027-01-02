/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { withTenant } from '@/lib/db'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { createLegacyItem, setStock, captureTenantSnapshot, expectUnchanged } from '@/lib/uom/test-support/fixtures'
import { seedBookingCompany, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { POST as preview } from '@/app/api/service-appointments/preview/route'
import { POST as book } from '@/app/api/service-appointments/route'
import { POST as advance } from '@/app/api/service-appointments/[id]/status/route'
import { GET as draft } from '@/app/api/service-appointments/[id]/pos-draft/route'
import { POST as open } from '@/app/api/pos-opening-entries/route'
import { POST as sell } from '@/app/api/sales/route'
import { POST as close } from '@/app/api/pos-opening-entries/[id]/close/route'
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
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

const context = (id: string) => ({ params: Promise.resolve({ id }) })
const read = (path: string) => new NextRequest(`http://localhost/api/${path}`)
const write = (path: string, body: object, key: string = randomUUID()) => new NextRequest(`http://localhost/api/${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
})
async function data(request: Promise<Response | undefined>, expected = 200) {
  const response = await request
  const body = await response?.json()
  if (response?.status !== expected) throw Error(`Expected ${expected}, got ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it('S106/S012: follows one rostered visit and its companion retail receipt through partial return and branch close', async () => {
  const previous = process.env.DATABASE_APP_ROLE
  const pg = await createMigratedPglite()
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled for the isolated till'))
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const pool = pgliteAsPool(pg)
    mockPool = Object.assign(pool, { query: (await pool.connect()).query })
    const query = pg.query.bind(pg)
    const a = await seedBookingCompany(query)
    const other = await seedBookingCompany(query)
    const { tenantId, actor, staff, item, east, west, customer } = a
    mockActor = { tenantId, id: actor }
    const tables = ['sales', 'sale_items', 'payments', 'stock_movements', 'warehouse_stock', 'gl_entries', 'customers',
      'salon_commission_entries', 'service_appointments', 'service_deposit_events', 'pos_closing_entries', 'pos_closing_reconciliation']
    const foreign = await captureTenantSnapshot(pg, other.tenantId, tables)
    const { accounts } = await ledger({ pg, a }, true)
    const [warehouseId, profileId, planId] = [randomUUID(), randomUUID(), randomUUID()]
    await query("INSERT INTO warehouses (tenant_id,id,branch_id,name,code) VALUES ($1,$2,$3,'Counter','CTR')", [tenantId, warehouseId, east])
    await query("INSERT INTO pos_profiles (tenant_id,id,branch_id,warehouse_id,name) VALUES ($1,$2,$3,$4,'Counter')", [tenantId, profileId, east, warehouseId])
    await query('INSERT INTO pos_profile_users (tenant_id,pos_profile_id,user_id) VALUES ($1,$2,$3)', [tenantId, profileId, actor])
    await query("INSERT INTO pos_profile_payment_methods (tenant_id,pos_profile_id,payment_method,sort_order) VALUES ($1,$2,'cash',0)", [tenantId, profileId])
    await query("INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id) VALUES ($1,'Cash','cash','cash',$2)", [tenantId, accounts.cash])
    await query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    const terms = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
    await query("INSERT INTO commission_plans (tenant_id,id,name,plan) VALUES ($1,$2,'Visit plan',$3::jsonb)", [tenantId, planId, terms])
    await query(`INSERT INTO commission_plan_versions (tenant_id,plan_id,user_id,version,effective_from,plan)
      VALUES ($1,$2,$3,1,'2020-01-01',$4::jsonb)`, [tenantId, planId, staff, terms])
    await query("UPDATE items SET selling_price='5.000' WHERE tenant_id=$1 AND id=$2", [tenantId, item])
    const shampoo = await createLegacyItem(pg, tenantId, { name: 'Shampoo', sellingPrice: '3.500', costPrice: '1.250' })
    const cream = await createLegacyItem(pg, tenantId, { name: 'Cream', sellingPrice: '4.250', costPrice: '1.500' })
    for (const id of [shampoo, cream]) await setStock(pg, tenantId, warehouseId, id, '10.000')
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    const occurrence = await seedBookingShift(query, a, { day, start: '08:00', end: '12:00' })
    const intent = { branchId: east, staffUserId: staff, customerId: customer, serviceItemIds: [item], scheduledDate: day, scheduledTime: '09:00' }
    const { previewRevision } = await data(preview(write('service-appointments/preview', intent)))
    const visit = await data(book(write('service-appointments', { ...intent, previewRevision })), 201)
    let version = visit.version
    const base = `service-appointments/${visit.id}`
    for (const action of ['confirm', 'arrive']) {
      version = (await data(advance(write(`${base}/status`, { action, expectedVersion: version }), context(visit.id)))).version
    }
    const saleDraft = await data(draft(read(`${base}/pos-draft?branchId=${east}&expectedVersion=${version}`), context(visit.id)))
    expect(saleDraft).toMatchObject({ customerId: customer, appointment: { id: visit.id, version },
      lines: [{ itemId: item, performers: [{ userId: staff, shareBps: 10000 }] }] })
    const { id: opening } = await data(open(write('pos-opening-entries', { posProfileId: profileId,
      openingBalances: [{ paymentMethod: 'cash', amount: '20.000' }] })))
    const drawer = () => withTenant({ user: mockActor }, async db => {
      const entry = await loadShiftDrawerEntry(db, tenantId, opening)
      if (!entry) throw Error('Missing open shift')
      return (await computeShiftDrawerSummary({ db, tenantId, entry, currency: 'KWD' })).expectedCash
    })
    const common = { customerId: customer, warehouseId, posOpeningEntryId: opening, discount: 0, tax: 0 }
    // The appointment checkout accepts only the booked service lines and their performer.
    const service = await data(sell(write('sales', { ...common, appointment: saleDraft.appointment,
      cartItems: [{ ...saleDraft.lines[0], name: 'Service', quantity: 1, unitPrice: '5.000' }],
      subtotal: '5.000', total: '5.000', payments: [{ method: 'cash', amount: '5.000' }] })))
    const shampooLine = { itemId: shampoo, name: 'Shampoo', unitPrice: '3.500' }
    const retail = await data(sell(write('sales', { ...common, subtotal: '11.250', total: '11.250',
      payments: [{ method: 'cash', amount: '15.000' }], cartItems: [{ ...shampooLine, quantity: 2 },
        { itemId: cream, name: 'Cream', unitPrice: '4.250', quantity: 1 }] })))
    const stock = async () => Object.fromEntries((await pg.query<{ item_id: string; current_stock: string }>(
      'SELECT item_id,current_stock FROM warehouse_stock WHERE tenant_id=$1 AND warehouse_id=$2', [tenantId, warehouseId]
    )).rows.map(r => [r.item_id, r.current_stock]))
    expect(await stock()).toEqual({ [shampoo]: '8.000', [cream]: '9.000' })
    expect(await drawer()).toBe('36.250')
    const original = (await pg.query<{ id: string }>(
      'SELECT id FROM sale_items WHERE tenant_id=$1 AND sale_id=$2 AND item_id=$3', [tenantId, retail.id, shampoo])).rows
    expect(original).toHaveLength(1)
    const refund = { ...common, isReturn: true, returnAgainst: retail.id, refundMethod: 'cash', refundAmount: '3.500',
      subtotal: '-3.500', total: '-3.500', cartItems: [{ ...shampooLine, quantity: '-1', originalSaleItemId: original[0].id }] }
    const key = randomUUID()
    const postRefund = () => sell(write('sales', refund, key))
    const returned = await data(postRefund())
    const saved = await captureTenantSnapshot(pg, tenantId, tables)
    const replay = await postRefund()
    expect(replay?.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay?.json()).toEqual(returned)
    await expectUnchanged(pg, tenantId, saved)
    const excess = { ...refund, total: '-7.000', subtotal: '-7.000', refundAmount: '7.000',
      cartItems: [{ ...refund.cartItems[0], quantity: '-2' }] }
    expect(await data(sell(write('sales', excess)), 400)).toMatchObject({ code: 'RETURN_ITEM_OVER_QUANTITY' })
    await expectUnchanged(pg, tenantId, saved)
    expect(saved.customers.find(c => c.id === customer)).toMatchObject({ balance: '0.000' })
    expect(saved.sales.find(s => s.id === returned.id)).toMatchObject({ is_return: true, return_against: retail.id, total: '3.500' })
    expect(saved.sale_items.find(line => line.sale_id === returned.id)).toMatchObject({
      original_sale_item_id: original[0].id, item_id: shampoo, quantity: '-1.000', total: '-3.500',
    })
    expect(await stock()).toEqual({ [shampoo]: '9.000', [cream]: '9.000' })
    expect(await drawer()).toBe('32.750')
    expect(saved.sales).toHaveLength(3)
    for (const sale of saved.sales) expect(sale).toMatchObject({ customer_id: customer, branch_id: east, pos_opening_entry_id: opening })
    expect(saved.sales.find(s => s.id === retail.id)).toMatchObject({ total: '11.250', cash_tendered: '15.000', change_amount: '3.750' })
    // Payment rows store the gross tender; change belongs to the sale, not a second payment.
    const cash = await query(`SELECT sum(p.amount)::numeric(16,3)::text AS gross,
      sum(p.amount-coalesce(s.change_amount,0))::numeric(16,3)::text AS retained
      FROM payments p JOIN sales s ON s.id=p.sale_id AND s.tenant_id=p.tenant_id
      WHERE p.tenant_id=$1 AND s.pos_opening_entry_id=$2 AND p.method='cash' AND NOT s.is_return`, [tenantId, opening])
    expect(cash.rows).toEqual([{ gross: '20.000', retained: '16.250' }])
    expect(saved.payments).toHaveLength(3)
    for (const [id, amount] of [[service.id, '5.000'], [retail.id, '15.000'], [returned.id, '-3.500']]) {
      expect(saved.payments.find(p => p.sale_id === id)).toMatchObject({ branch_id: east, method: 'cash', amount })
    }
    expect(saved.stock_movements).toHaveLength(3)
    expect(saved.stock_movements).toContainEqual(expect.objectContaining({ reference_id: returned.id, item_id: shampoo, type: 'in', quantity: '1.000' }))
    expect(saved.salon_commission_entries).toMatchObject([{ event_sale_id: service.id, user_id: staff, commission_amount: '0.500' }])
    const link = await query(`SELECT a.id AS visit_id, o.id AS occurrence_id, e.operation_id AS sale_id FROM service_appointments a
      JOIN attendance_occurrences o ON o.tenant_id=a.tenant_id AND o.user_id=a.staff_user_id AND o.branch_id=a.branch_id
        AND a.starts_at>=o.starts_at AND a.blocked_until<=o.ends_at
      JOIN service_deposits d ON d.tenant_id=a.tenant_id AND d.appointment_id=a.id
      JOIN service_deposit_events e ON e.tenant_id=d.tenant_id AND e.deposit_id=d.id AND e.kind='decision' AND e.reference='checkout'
      WHERE a.tenant_id=$1 AND a.id=$2 AND a.customer_id=$3 AND a.staff_user_id=$4 AND a.branch_id=$5`, [tenantId, visit.id, customer, staff, east])
    expect(link.rows).toEqual([{ visit_id: visit.id, occurrence_id: occurrence, sale_id: service.id }])
    const closed = await data(close(write(`pos-opening-entries/${opening}/close`, { posProfileId: profileId,
      actualAmounts: [{ paymentMethod: 'cash', amount: '32.750' }] }), context(opening)))
    expect(closed).toMatchObject({ success: true, closingEntry: { openingEntryId: opening, branchId: east, status: 'submitted' },
      summary: { totalSales: 16.25, totalReturns: 3.5, totalTransactions: 3, totalVariance: 0 } })
    const date = closed.closingEntry.closingTime.slice(0, 10)
    const report = (branch: string) => data(daily(read(`pos-daily-summary?date=${date}&branchId=${branch}`)))
    expect(await report(east)).toMatchObject({ totalShifts: 1, shifts: [{ id: closed.closingEntry.id, posProfile: { id: profileId } }],
      summary: { netSales: '12.750', totalTransactions: 3, totalVariance: '0.000' },
      paymentMethodBreakdown: [{ paymentMethod: 'cash', openingAmount: '20.000', expectedAmount: '32.750', actualAmount: '32.750' }] })
    expect(await report(west)).toMatchObject({ totalShifts: 0, shifts: [], paymentMethodBreakdown: [] })
    const balances = await pg.query<{ account_id: string; net: string }>(`SELECT account_id,sum(debit-credit)::numeric(16,3)::text AS net
      FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`, [tenantId])
    expect(Object.fromEntries(balances.rows.map(r => [r.account_id, r.net]))).toEqual({ [accounts.cash]: '12.750',
      [accounts.income]: '-12.750', [accounts.receivable]: '0.000', [accounts.stock]: '-2.750', [accounts.cogs]: '2.750' })
    await expectUnchanged(pg, other.tenantId, foreign)
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
    if (previous === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = previous
    await pg.close()
  }
}, 90000)
