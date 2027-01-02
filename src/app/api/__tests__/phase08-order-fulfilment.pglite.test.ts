/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { captureTenantSnapshot, createLegacyItem, createUomTenant, expectUnchanged, setStock } from '@/lib/uom/test-support/fixtures'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { POST as create } from '@/app/api/sales-orders/route'
import { GET as read, PUT as change } from '@/app/api/sales-orders/[id]/route'
import { POST as invoice } from '@/app/api/sales-orders/[id]/create-invoice/route'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockActor: { id: string; tenantId: string }
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon', role: 'owner', isOwner: true } }),
  resolveUserIdRequired: async () => mockActor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

function write(path: string, body: object, key = randomUUID(), method = 'POST') {
  return new NextRequest(`http://localhost/api/sales-orders${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
}
async function data(result: Promise<Response | undefined>, status = 200) {
  const response = await result
  const body = await response?.json()
  if (response?.status !== status) throw new Error(`Expected ${status}, received ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it('S018: preserves the first invoice and the outstanding unit after over-fulfilment and same-intent retry', async () => {
  const pg = await createMigratedPglite()
  const role = process.env.DATABASE_APP_ROLE
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled'))
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const pool = pgliteAsPool(pg)
    mockPool = Object.assign(pool, { query: (await pool.connect()).query })
    const a = await createUomTenant(pg, 'p08-order')
    const b = await createUomTenant(pg, 'p08-order-control')
    const { tenantId, customerId, warehouseId, userId, branchId } = a
    mockActor = { tenantId, id: userId }
    await pg.query("UPDATE tenants SET business_type='salon' WHERE id=$1", [tenantId])
    await pg.query("UPDATE activities SET business_type='salon' WHERE tenant_id=$1", [tenantId])
    await pg.query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    await ledger({ pg, a }, true)
    const itemId = await createLegacyItem(pg, tenantId, { name: 'Conditioner', costPrice: '1.250', sellingPrice: '4.000' })
    await setStock(pg, tenantId, warehouseId, itemId, '5.000')
    const tables = ['sales_orders', 'sales_order_items', 'sales', 'sale_items', 'warehouse_stock', 'stock_movements', 'gl_entries', 'payments']
    const control = await captureTenantSnapshot(pg, b.tenantId, tables)
    const { id } = await data(create(write('', { customerId, warehouseId,
      items: [{ itemId, itemName: 'Conditioner', quantity: 2, unitPrice: 4 }] })))
    const context = { params: Promise.resolve({ id }) }
    const detail = () => read(new NextRequest(`http://localhost/api/sales-orders/${id}`), context)
    await data(change(write(`/${id}`, { status: 'confirmed' }, randomUUID(), 'PUT'), context))
    const confirmed = await data(detail())
    expect(confirmed).toMatchObject({ id, status: 'confirmed', items: [{ itemId, quantity: '2.000', fulfilledQuantity: '0.000' }], linkedInvoices: [] })
    const line = confirmed.items[0].id
    const key = randomUUID()
    const take = (quantity: number, intent = key) => invoice(write(`/${id}/create-invoice`, { fulfilledQuantities: { [line]: quantity } }, intent), context)
    const { sale } = await data(take(1))
    expect(sale).toMatchObject({ id: expect.any(String), salesOrderId: id, invoiceNo: expect.any(String), total: '4.000' })
    const first = await data(detail())
    expect(first).toMatchObject({ status: 'partially_fulfilled', items: [{ id: line, quantity: '2.000', fulfilledQuantity: '1.000' }],
      linkedInvoices: [{ id: sale.id, invoiceNo: sale.invoiceNo, total: '4.000' }] })
    const state = async () => {
      const rows = await captureTenantSnapshot(pg, tenantId, tables)
      return { status: rows.sales_orders[0].status, fulfilled: rows.sales_order_items[0].fulfilled_quantity,
        stock: rows.warehouse_stock[0].current_stock, reserved: rows.warehouse_stock[0].reserved_stock,
        invoices: rows.sales.length, movements: rows.stock_movements.length, glLines: rows.gl_entries.length }
    }
    const before = await state()
    expect(before).toMatchObject({ status: 'partially_fulfilled', fulfilled: '1.000', stock: '4.000', reserved: '1.000', invoices: 1, movements: 1 })
    expect(before.glLines).toBeGreaterThan(0)
    const saved = await captureTenantSnapshot(pg, tenantId, tables)
    expect(saved.sale_items).toMatchObject([{ sale_id: sale.id, sales_order_item_id: line, quantity: '1.000', line_cogs: '1.250' }])
    expect(saved.stock_movements).toMatchObject([{ reference_id: sale.id, item_id: itemId, branch_id: branchId, quantity: '1.000', type: 'out' }])
    expect(await data(take(2, randomUUID()), 400)).toMatchObject({ code: 'UOM_FULFILMENT_OVER_QUANTITY' })
    await expectUnchanged(pg, tenantId, saved)
    mockActor = { tenantId: b.tenantId, id: b.userId }
    expect((await detail())?.status).toBe(404)
    await expectUnchanged(pg, b.tenantId, control)
    mockActor = { tenantId, id: userId }
    const retry = await take(1)
    const body = await retry?.json()
    expect({ ...await state(), returnedNewInvoice: !!body?.sale?.id && body.sale.id !== sale.id }).toEqual({ ...before, returnedNewInvoice: false })
    expect([200, 409, 422]).toContain(retry?.status)
    if (retry?.status === 200) expect(body.sale.id).toBe(sale.id)
    await expectUnchanged(pg, tenantId, saved)
    await expectUnchanged(pg, b.tenantId, control)
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
    await pg.close()
  }
}, 90000)
