/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { POST as openShift } from '@/app/api/pos-opening-entries/route'
import { POST as createOrder } from '@/app/api/purchase-orders/route'
import { PUT as changeOrder } from '@/app/api/purchase-orders/[id]/route'
import { POST as receiveOrder } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as postSale } from '@/app/api/sales/route'
import { GET as listSerials } from '@/app/api/serial-numbers/route'
import { GET as listMovements } from '@/app/api/stock-movements/route'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { createLegacyItem, createUomTenant, setStock } from '@/lib/uom/test-support/fixtures'

let actor: { id: string; tenantId: string; role: 'owner' | 'manager' }
let pg: Awaited<ReturnType<typeof createMigratedPglite>>

jest.mock('@/lib/db/pool', () => {
  const getPool = () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      async query(...args: Parameters<Awaited<ReturnType<typeof pool.connect>>['query']>) {
        const client = await pool.connect()
        try {
          return await client.query(...args)
        } finally {
          client.release()
        }
      },
    }
  }
  return { getTenantPool: getPool, getSharedPool: getPool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: {
    ...actor, mode: 'company', businessType: 'salon', isOwner: actor.role === 'owner',
  } }),
  resolveUserIdRequired: async () => actor.id,
  resolveUserId: async () => actor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(), checkPurchaseAnomalies: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn(), auditPurchaseIntegrity: jest.fn() }))

const base = 'http://localhost/api/'
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const get = (path: string, search: Record<string, string>) => new NextRequest(`${base}${path}?${new URLSearchParams(search)}`)
function write(path: string, payload: object, method: 'PUT' | 'POST' = 'POST') {
  return new NextRequest(base + path, {
    method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: JSON.stringify(payload),
  })
}
async function data(response: Promise<Response | undefined>, status = 200) {
  const result = await response
  const body = await result?.json()
  if (result?.status !== status) {
    throw new Error(`Expected HTTP ${status}, received ${result?.status}: ${body?.code ?? body?.reason ?? body?.error ?? ''}`)
  }
  return body
}

it('S003/S006/S007 traces 10 serialized units from receipt through a shift-bound sale and a one-unit return', async () => {
  const originalRole = process.env.DATABASE_APP_ROLE
  pg = await createMigratedPglite()
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const a = await createUomTenant(pg, 'phase05-lineage')
    const b = await createUomTenant(pg, 'phase05-lineage-control')
    const { tenantId, warehouseId, branchId, supplierId, customerId, userId } = a
    actor = { id: userId, tenantId, role: 'owner' }
    await pg.query("update tenants set business_type='salon' where id=$1", [tenantId])
    await pg.query("update activities set business_type='salon' where tenant_id=$1 and id=$2", [tenantId, a.activityId])
    await pg.query(`insert into salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      values ($1,1,'2026-01-01T00:00:00Z','salon-4-5/1','UTC')`, [tenantId])
    const otherBranch = randomUUID()
    const otherWarehouse = randomUUID()
    const otherManager = randomUUID()
    await pg.query(`insert into branches (id,tenant_id,activity_id,code,name) values ($1,$2,$3,'B2','Other branch')`,
      [otherBranch, tenantId, a.activityId])
    await pg.query(`insert into warehouses (id,tenant_id,branch_id,code,name) values ($1,$2,$3,'W2','Other warehouse')`,
      [otherWarehouse, tenantId, otherBranch])
    await pg.query(`insert into users (id,tenant_id,full_name,email,password_hash,role,access_mode)
      values ($1,$2,'Control manager','phase05-branch@example.test','fixture','manager','scoped')`, [otherManager, tenantId])
    await pg.query('insert into user_scopes (tenant_id,user_id,branch_id) values ($1,$2,$3)', [tenantId, otherManager, otherBranch])
    const name = 'Phase 05 serialized goods'
    const itemId = await createLegacyItem(pg, tenantId, { name, sellingPrice: '6.000', costPrice: '2.000', trackSerialNumbers: true })
    const [{ id: itemUnitId, version: unitVersion }] = (await pg.query<{ id: string; version: number }>(
      'select id,version from item_units where tenant_id=$1 and item_id=$2 and is_base and is_active', [tenantId, itemId],
    )).rows
    await setStock(pg, tenantId, warehouseId, itemId, '0.000')
    await setStock(pg, tenantId, otherWarehouse, itemId, '0.000')
    const unit = { itemId, itemUnitId, unitVersion }
    const stock = async (location = warehouseId) => (await pg.query<{ current_stock: string }>(
      'select current_stock from warehouse_stock where tenant_id=$1 and warehouse_id=$2 and item_id=$3', [tenantId, location, itemId],
    )).rows[0].current_stock
    const movementRows = () => pg.query(`select reference_type,reference_id,purchase_receipt_item_id,sale_item_id,warehouse_id,branch_id,quantity,type
      from stock_movements where tenant_id=$1 and item_id=$2 order by reference_type`, [tenantId, itemId]).then(r => r.rows)
    const { id: orderId } = await data(createOrder(write('purchase-orders', {
      uomContractVersion: 1, supplierId, warehouseId, items: [{ ...unit, itemName: name, quantity: '10', unitPrice: '2.000' }],
    })))
    for (const status of ['submitted', 'confirmed']) {
      await data(changeOrder(write(`purchase-orders/${orderId}`, { status }, 'PUT'), ctx(orderId)))
    }
    const [{ id: orderItemId }] = (await pg.query<{ id: string }>(
      'select id from purchase_order_items where tenant_id=$1 and purchase_order_id=$2', [tenantId, orderId],
    )).rows
    const serialNumbers = Array.from({ length: 10 }, (_, n) => `P05-SYN-${String(n + 1).padStart(2, '0')}`)
    expect(await stock()).toBe('0.000')
    expect(await movementRows()).toEqual([])
    const receipt = await data(receiveOrder(write(`purchase-orders/${orderId}/receive`, {
      uomContractVersion: 1, updateStock: true, items: [{ itemId: orderItemId, itemUnitId, unitVersion, receivedQuantity: '10', serialNumbers }],
    }), ctx(orderId)))
    expect(receipt.status).toBe('fully_received')
    expect(await stock()).toBe('10.000')
    const readSerials = () => data(listSerials(get('serial-numbers', { itemId, warehouseId })))
    const received = await readSerials()
    expect(received.pagination.total).toBe(10)
    expect(received.data.map((row: { serialNumber: string }) => row.serialNumber).sort()).toEqual(serialNumbers)
    expect(received.data.every((row: { status: string; warehouseId: string; itemId: string }) =>
      row.status === 'available' && row.warehouseId === warehouseId && row.itemId === itemId)).toBe(true)
    const selected = serialNumbers.slice(0, 3).map(serialNumber =>
      received.data.find((row: { serialNumber: string }) => row.serialNumber === serialNumber).id as string)
    const receiptLineId = receipt.receivedItems[0].id
    expect((await pg.query(`select r.id from purchase_receipts r join purchase_receipt_items l
      on l.tenant_id=r.tenant_id and l.receipt_id=r.id where r.tenant_id=$1 and l.id=$2`, [tenantId, receiptLineId])).rows)
      .toEqual([{ id: receipt.receiptId }])

    const profileId = randomUUID()
    await pg.query(`insert into pos_profiles (id,tenant_id,branch_id,warehouse_id,name,status)
      values ($1,$2,$3,$4,'Phase 05 synthetic register','active')`, [profileId, tenantId, branchId, warehouseId])
    await pg.query(`insert into pos_profile_users (tenant_id,pos_profile_id,user_id,is_default) values ($1,$2,$3,true)`,
      [tenantId, profileId, userId])
    const shift = await data(openShift(write('pos-opening-entries', { posProfileId: profileId, openingBalances: [{ paymentMethod: 'cash', amount: '0.000' }] })))
    expect(shift).toMatchObject({ branchId, warehouseId, userId, status: 'open' })
    const pos = { uomContractVersion: 1, warehouseId, posOpeningEntryId: shift.id, customerId, discount: '0', tax: '0' }
    const sale = (ids: string[], location = warehouseId) => {
      const total = ids.length === 3 ? '18.000' : '6.000'
      return postSale(write('sales', {
        ...pos, warehouseId: location, subtotal: total, total, payments: [{ method: 'cash', amount: total }],
        cartItems: [{ ...unit, name, quantity: String(ids.length), unitPrice: '6.000', total, serialNumberIds: ids }],
      }))
    }
    const afterReceipt = await movementRows()
    expect(await data(sale(selected, otherWarehouse), 409)).toMatchObject({ reason: 'WAREHOUSE_MISMATCH' })
    expect(await stock()).toBe('10.000')
    expect(await stock(otherWarehouse)).toBe('0.000')
    expect(await movementRows()).toEqual(afterReceipt)

    const sold = await data(sale(selected))
    expect(await stock()).toBe('7.000')
    const afterSale = await movementRows()
    const [{ id: saleItemId }] = (await pg.query<{ id: string }>(
      'select id from sale_items where tenant_id=$1 and sale_id=$2 and item_id=$3', [tenantId, sold.id, itemId],
    )).rows
    expect((await pg.query('select pos_opening_entry_id,branch_id,warehouse_id from sales where tenant_id=$1 and id=$2', [tenantId, sold.id])).rows)
      .toEqual([{ pos_opening_entry_id: shift.id, branch_id: branchId, warehouse_id: warehouseId }])
    const soldRows = (await readSerials()).data.filter((row: { status: string }) => row.status === 'sold')
    expect(soldRows.map((row: { id: string }) => row.id).sort()).toEqual([...selected].sort())
    expect(await data(sale([selected[0]]), 400)).toMatchObject({ code: 'UOM_SERIAL_INVALID' })
    expect(await stock()).toBe('7.000')
    expect(await movementRows()).toEqual(afterSale)

    const returned = await data(postSale(write('sales', {
      ...pos, isReturn: true, returnAgainst: sold.id, refundMethod: 'cash', subtotal: '6.000', total: '6.000',
      cartItems: [{ ...unit, name, originalSaleItemId: saleItemId, quantity: '-1', unitPrice: '6.000', total: '-6.000', serialNumberIds: [selected[2]] }],
    })))
    expect(await stock()).toBe('8.000')
    expect(await stock(otherWarehouse)).toBe('0.000')
    const source = { warehouse_id: warehouseId, branch_id: branchId }
    const ledger = await movementRows()
    expect(ledger).toEqual([
      { ...source, type: 'in', quantity: '10.000', reference_type: 'purchase_order_receive', reference_id: orderId, purchase_receipt_item_id: receiptLineId, sale_item_id: null },
      expect.objectContaining({ ...source, type: 'in', quantity: '1.000', reference_type: 'return', reference_id: returned.id }),
      { ...source, type: 'out', quantity: '3.000', reference_type: 'sale', reference_id: sold.id, purchase_receipt_item_id: null, sale_item_id: saleItemId },
    ])
    const history = (id: string) => pg.query(`select reference_type, reference_id, from_status, to_status, from_warehouse_id, to_warehouse_id, purchase_receipt_item_id
      from serial_number_movements where tenant_id=$1 and serial_number_id=$2 order by reference_type`, [tenantId, id]).then(r => r.rows)
    const inbound = expect.objectContaining({ reference_type: 'purchase_order_receive', reference_id: orderId,
      from_status: null, to_status: 'available', to_warehouse_id: warehouseId, purchase_receipt_item_id: receiptLineId })
    const outbound = expect.objectContaining({ reference_type: 'sale', reference_id: sold.id,
      from_status: 'available', to_status: 'sold', from_warehouse_id: warehouseId })
    expect(await history(selected[0])).toEqual([inbound, outbound])
    expect(await history(selected[2])).toEqual([inbound,
      expect.objectContaining({ reference_type: 'return', reference_id: returned.id, from_status: 'sold', to_status: 'returned' }),
      outbound,
    ])
    expect((await readSerials()).data).toContainEqual(expect.objectContaining({ id: selected[2], status: 'returned', warehouseId }))

    const visibleMovements = () => data(listMovements(get('stock-movements', { warehouseId, search: name })))
    const shown = await visibleMovements()
    expect(shown.pagination.total).toBe(3)
    expect(shown.data.map((row: { referenceId: string }) => row.referenceId).sort())
      .toEqual([orderId, sold.id, returned.id].sort())
    for (const control of [{ id: otherManager, tenantId, role: 'manager' as const }, { id: b.userId, tenantId: b.tenantId, role: 'owner' as const }]) {
      actor = control
      expect(await visibleMovements()).toMatchObject({ data: [], pagination: { total: 0 } })
      expect(await readSerials()).toMatchObject({ data: [], pagination: { total: 0 } })
    }
  } finally {
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
    await pg.close()
  }
}, 240_000)
