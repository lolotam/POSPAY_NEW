/** @jest-environment node */

import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { POST as createTransfer } from '@/app/api/stock-transfers/route'
import { PUT as transitionTransfer } from '@/app/api/stock-transfers/[id]/route'
import { GET as movements } from '@/app/api/stock-movements/route'
import { GET as listItems } from '@/app/api/items/route'
import { GET as suggestions } from '@/app/api/reports/reorder-suggestions/route'
import { POST as adjust } from '@/app/api/stock-adjustments/bulk/route'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { createUomTenant, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'

let pool: ReturnType<typeof pgliteAsPool>
let actor: UomTenantFixture
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => pool, getTenantPool: () => pool }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: {
    id: actor.userId, tenantId: actor.tenantId, role: 'owner', mode: 'company', isOwner: true, businessType: 'salon',
  } }),
  resolveUserIdRequired: async () => actor.userId,
  resolveUserId: async () => actor.userId,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const destinationBranch = '05040000-0000-4000-8000-000000000001'
const destination = '05040000-0000-4000-8000-000000000002'
const product = '05040000-0000-4000-8000-000000000003'
const otherProduct = '05040000-0000-4000-8000-000000000004'
const missingProduct = '05040000-0000-4000-8000-000000000005'

const base = 'http://localhost/api/'
function get(path: string, search: Record<string, string>) {
  return new NextRequest(`${base}${path}?${new URLSearchParams(search)}`)
}
function write(path: string, method: 'PUT' | 'POST', payload: object) {
  return new NextRequest(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}
async function data(response: Promise<Response | undefined>) {
  const result = await response
  assert.ok(result, 'Expected the route to return a response')
  const body = await result.json()
  expect({ status: result.status, body }).toMatchObject({ status: 200 })
  return body
}

it('S004/S134/S007/S008/S009/S011 reconciles a transfer and absolute adjustment to scoped stock and reorder reads', async () => {
  const originalRole = process.env.DATABASE_APP_ROLE
  const pg = await createMigratedPglite()
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pool = pgliteAsPool(pg)
    const source = await createUomTenant(pg, 'phase05-stock-lane')
    const control = await createUomTenant(pg, 'phase05-stock-control')
    actor = source
    const { tenantId, warehouseId, activityId } = source
    await pg.query("update tenants set business_type='salon' where id=$1", [tenantId])
    await pg.query("update activities set business_type='salon' where tenant_id=$1 and id=$2", [tenantId, activityId])
    await pg.query(`insert into branches (id,tenant_id,activity_id,code,name) values ($1,$2,$3,'B2','Destination')`,
      [destinationBranch, tenantId, activityId])
    await pg.query(`insert into warehouses (id,tenant_id,branch_id,code,name) values ($1,$2,$3,'W2','Destination')`,
      [destination, tenantId, destinationBranch])
    await pg.query(`insert into items (id,tenant_id,name,kind,track_stock,cost_price) values
      ($1,$3,'Phase 05 stock','product',true,0),($2,$3,'Phase 05 second stock','product',true,0)`, [product, otherProduct, tenantId])
    await pg.query(`insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock,min_stock) values
      ($1,$2,$4,10,7),($1,$3,$4,2,4),($1,$2,$5,20,0)`, [tenantId, warehouseId, destination, product, otherProduct])

    const stocks = async () => (await pg.query(`select warehouse_id,item_id,current_stock,reserved_stock from warehouse_stock
      where tenant_id=$1 order by item_id,warehouse_id`, [tenantId])).rows
    const activity = async (target: string, referenceType: string) =>
      (await data(movements(get('stock-movements', { warehouseId: target, referenceType })))).data
    const reorder = async (target: string) =>
      (await data(suggestions(get('reports/reorder-suggestions', { warehouseId: target })))).data
    const item = async (target: string) => {
      const rows = await data(listItems(get('items', { warehouseId: target, ids: product, all: 'true' })))
      expect(rows).toHaveLength(1)
      return rows[0]
    }
    const initial = await stocks()
    const body = { fromWarehouseId: warehouseId, toWarehouseId: destination, items: [{ itemId: product, quantity: 3 }] }
    const create = (payload: object) => createTransfer(write('stock-transfers', 'POST', payload))
    expect((await create({ ...body, toWarehouseId: warehouseId })).status).toBe(400)
    expect((await create({ ...body, items: [{ itemId: product, quantity: 0 }] })).status).toBe(400)
    expect(await stocks()).toEqual(initial)
    expect((await pg.query('select id from stock_transfers where tenant_id=$1', [tenantId])).rows).toEqual([])
    expect(await reorder(destination)).toMatchObject([{ itemId: product, warehouseId: destination, currentStock: 2, minStock: 4, suggestedQty: 2 }])
    expect(await reorder(warehouseId)).toEqual([])

    const created = await data(create(body))
    expect(created).toMatchObject({ fromWarehouseId: warehouseId, toWarehouseId: destination, items: [{ itemId: product }] })
    expect(created.items).toHaveLength(1)
    expect(Number(created.items[0].quantity)).toBe(3)
    const change = (payload: object) => transitionTransfer(write(`stock-transfers/${created.id}`, 'PUT', payload),
      { params: Promise.resolve({ id: created.id }) })
    await data(change({ action: 'submit_for_approval' }))
    await data(change({ action: 'approve' }))
    expect(await item(warehouseId)).toMatchObject({ currentStock: '10', reservedStock: '3', availableStock: '7', minStock: '7' })
    expect(await reorder(warehouseId)).toEqual([])
    await data(change({ action: 'ship' }))
    const receipt = { action: 'receive', receivedItems: [{ transferItemId: created.items[0].id, receivedQuantity: 3 }] }
    expect(await data(change(receipt))).toMatchObject({ status: 'completed' })
    const transferred = await stocks()
    expect(transferred).toEqual(expect.arrayContaining([
      { warehouse_id: warehouseId, item_id: product, current_stock: '7.000', reserved_stock: '0.000' },
      { warehouse_id: destination, item_id: product, current_stock: '5.000', reserved_stock: '0.000' },
    ]))
    expect((await change(receipt)).status).toBe(400)
    expect(await stocks()).toEqual(transferred)
    for (const [location, type] of [[warehouseId, 'out'], [destination, 'in']]) {
      const posted = await activity(location, 'stock_transfer')
      expect(posted).toHaveLength(1)
      expect(posted[0]).toMatchObject({ itemId: product, warehouseId: location, type, quantity: '3.000', referenceId: created.id })
    }
    expect(await reorder(destination)).toEqual([])
    const atMinimum = await reorder(warehouseId)
    expect(atMinimum).toHaveLength(1)
    expect(atMinimum[0]).toMatchObject({ itemId: product, warehouseId, currentStock: 7, minStock: 7 })

    const batch = { warehouseId, adjustments: [
      { itemId: product, newQuantity: 8, reason: 'Opening tote count' },
      { itemId: otherProduct, newQuantity: 21, reason: 'Opening shelf count' },
      { itemId: missingProduct, newQuantity: 1, reason: 'No warehouse row' },
    ] }
    const apply = () => data(adjust(write('stock-adjustments/bulk', 'POST', batch)))
    expect(await apply()).toMatchObject({ adjusted: 2, total: 3, errors: [expect.stringContaining('no stock record')] })
    expect(await item(warehouseId)).toMatchObject({ currentStock: '8', reservedStock: '0', availableStock: '8', minStock: '7' })
    expect(await reorder(warehouseId)).toEqual([])
    const posted = await activity(warehouseId, 'bulk_adjustment')
    expect(posted).toHaveLength(2)
    expect(posted).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemId: product, warehouseId, quantity: '1.000', notes: 'Opening tote count' }),
      expect.objectContaining({ itemId: otherProduct, warehouseId, quantity: '1.000', notes: 'Opening shelf count' }),
    ]))
    expect(await apply()).toMatchObject({ adjusted: 0, total: 3, errors: [expect.stringContaining('no stock record')] })
    expect((await activity(warehouseId, 'bulk_adjustment')).map((row: { id: string }) => row.id).sort())
      .toEqual(posted.map((row: { id: string }) => row.id).sort())
    expect(await stocks()).toEqual(expect.arrayContaining([
      { warehouse_id: warehouseId, item_id: product, current_stock: '8.000', reserved_stock: '0.000' },
      { warehouse_id: warehouseId, item_id: otherProduct, current_stock: '21.000', reserved_stock: '0.000' },
      { warehouse_id: destination, item_id: product, current_stock: '5.000', reserved_stock: '0.000' },
    ]))
    actor = control
    expect(await activity(warehouseId, 'bulk_adjustment')).toEqual([])
    expect(await reorder(destination)).toEqual([])
  } finally {
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
    await pg.close()
  }
}, 240_000)
