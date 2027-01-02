/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { seedBookingCompany } from '@/lib/appointments/booking/test-support/fixtures'
import { captureTenantSnapshot, createLegacyItem, expectUnchanged, setStock } from '@/lib/uom/test-support/fixtures'
import { POST as openShift } from '@/app/api/pos-opening-entries/route'
import { POST as reprice } from '@/app/api/items/bulk-price-update/route'
import { POST as sell } from '@/app/api/sales/route'

let mockActor: { id: string; tenantId: string; role: 'cashier' | 'manager' }
let mockPool: ReturnType<typeof pgliteAsPool>
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon' } }),
  resolveUserIdRequired: async () => mockActor.id, resolveUserId: async () => mockActor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

function post(path: string, body: object) {
  return new NextRequest(`http://localhost/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: JSON.stringify(body),
  })
}

async function json(request: Promise<Response | undefined>, expected = 200) {
  const response = await request
  const body = await response?.json()
  if (response?.status !== expected) throw Error(`Expected ${expected}, got ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it('S001/S010: checks an open cart against the new catalogue price and the current shift rate policy', async () => {
  const priorRole = process.env.DATABASE_APP_ROLE
  const pg = await createMigratedPglite()
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('External requests disabled'))
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const pool = pgliteAsPool(pg)
    mockPool = Object.assign(pool, { query: (await pool.connect()).query })
    const query = pg.query.bind(pg)
    const a = await seedBookingCompany(query)
    const b = await seedBookingCompany(query)
    const { tenantId, east, actor, staff, customer } = a
    const tables = ['sales', 'sale_items', 'payments', 'warehouse_stock', 'stock_movements', 'gl_entries',
      'salon_commission_entries', 'customer_credit_transactions', 'customers', 'items', 'pos_opening_entries']
    const foreign = await captureTenantSnapshot(pg, b.tenantId, tables)
    const snapshot = () => captureTenantSnapshot(pg, tenantId, tables)
    const { accounts } = await ledger({ pg, a }, true)
    const warehouseId = randomUUID()
    const profileId = randomUUID()
    await query("UPDATE users SET role='cashier' WHERE tenant_id=$1 AND id=$2", [tenantId, actor])
    await query("INSERT INTO warehouses (tenant_id,id,branch_id,name,code) VALUES ($1,$2,$3,'Counter','CTR')", [tenantId, warehouseId, east])
    await query(`INSERT INTO pos_profiles (tenant_id,id,branch_id,warehouse_id,name,allow_rate_change)
      VALUES ($1,$2,$3,$4,'Counter',false)`, [tenantId, profileId, east, warehouseId])
    await query('INSERT INTO pos_profile_users (tenant_id,pos_profile_id,user_id) VALUES ($1,$2,$3)', [tenantId, profileId, actor])
    await query("INSERT INTO pos_profile_payment_methods (tenant_id,pos_profile_id,payment_method,sort_order) VALUES ($1,$2,'cash',0)", [tenantId, profileId])
    await query("INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id) VALUES ($1,'Cash','cash','cash',$2)", [tenantId, accounts.cash])
    await query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    const product = await createLegacyItem(pg, tenantId, { name: 'Comb', sellingPrice: '2.250', costPrice: '1.000' })
    await setStock(pg, tenantId, warehouseId, product, '5.000')
    const cashier = { id: actor, tenantId, role: 'cashier' as const }
    mockActor = cashier
    const { id: opening } = await json(openShift(post('pos-opening-entries', {
      posProfileId: profileId, openingBalances: [{ paymentMethod: 'cash', amount: '20.000' }],
    })))
    const price = async () => (await pg.query<{ selling_price: string }>(
      'SELECT selling_price FROM items WHERE tenant_id=$1 AND id=$2', [tenantId, product])).rows[0].selling_price
    const cart = (amount: string) => ({ customerId: customer, warehouseId, posOpeningEntryId: opening, tax: 0, discount: 0,
      cartItems: [{ itemId: product, name: 'Comb', quantity: 1, unitPrice: amount, total: amount }],
      subtotal: amount, total: amount, payments: [{ method: 'cash', amount }],
    })
    const queued = cart(await price())
    expect(queued.total).toBe('2.250')
    mockActor = { tenantId, id: staff, role: 'manager' }
    expect(await json(reprice(post('items/bulk-price-update', { updates: [{ itemId: product, sellingPrice: '2.375' }] })))).toMatchObject({ updated: 1 })
    expect(await price()).toBe('2.375')
    mockActor = cashier
    const before = await snapshot()
    expect(await json(sell(post('sales', queued)), 403)).toMatchObject({ code: 'RATE_CHANGE_NOT_ALLOWED' })
    await expectUnchanged(pg, tenantId, before)

    const { id: corrected } = await json(sell(post('sales', cart(await price()))))
    const first = await snapshot()
    expect(first.sales).toMatchObject([{ id: corrected, total: '2.375', branch_id: east, pos_opening_entry_id: opening }])
    expect(first.payments).toMatchObject([{ sale_id: corrected, amount: '2.375', method: 'cash' }])
    expect(first.warehouse_stock).toMatchObject([{ item_id: product, warehouse_id: warehouseId, current_stock: '4.000' }])
    expect(first.stock_movements).toMatchObject([{ reference_id: corrected, quantity: '1.000', item_id: product }])
    expect(first.gl_entries.length).toBeGreaterThan(0)

    await query('UPDATE pos_profiles SET allow_rate_change=true WHERE tenant_id=$1 AND id=$2', [tenantId, profileId])
    const { id: override } = await json(sell(post('sales', cart('2.125'))))
    expect(override).not.toBe(corrected)
    const after = await snapshot()
    expect(after.sales).toHaveLength(2)
    expect(after.payments).toHaveLength(2)
    expect(after.sale_items).toHaveLength(2)
    expect(after.sale_items).toEqual(expect.arrayContaining([
      expect.objectContaining({ sale_id: corrected, item_id: product, unit_price: '2.375' }),
      expect.objectContaining({ sale_id: override, item_id: product, unit_price: '2.125' }),
    ]))
    expect(after.payments).toContainEqual(expect.objectContaining({ sale_id: override, amount: '2.125', method: 'cash' }))
    expect(after.warehouse_stock).toMatchObject([{ current_stock: '3.000' }])
    expect(after.stock_movements).toHaveLength(2)
    expect(await price()).toBe('2.375')
    await expectUnchanged(pg, b.tenantId, foreign)
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
    if (priorRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = priorRole
    await pg.close()
  }
}, 90000)
