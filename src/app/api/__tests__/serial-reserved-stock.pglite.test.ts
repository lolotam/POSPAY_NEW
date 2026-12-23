/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '@/app/api/sales-orders/route'
import { PUT as updateOrder } from '@/app/api/sales-orders/[id]/route'
import { POST as invoiceOrder } from '@/app/api/sales-orders/[id]/create-invoice/route'
import { POST as createTransfer } from '@/app/api/stock-transfers/route'
import { PUT as updateTransfer } from '@/app/api/stock-transfers/[id]/route'
import { GET as lookupBarcode } from '@/app/api/items/barcode-lookup/route'
import { customers, items, itemSerialNumbers, warehouseStock } from '@/lib/db/schema'


function request(path: string, method: 'POST' | 'PUT', body: object) {
  return new NextRequest(`http://localhost/api/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function scenario(trackSerialNumbers: boolean, quantity: number) {
  const { db, f, rows, sale, singleProduct, t7 } = await freshSplitScenario()
  const { tenantId } = f.a
  const { warehouseId } = f.a1
  const [item] = await db.insert(items).values({
    tenantId, name: 'Stock under reservation', trackStock: true, trackSerialNumbers, sellingPrice: '1.000',
  }).returning()
  await db.insert(warehouseStock).values({ tenantId, warehouseId, itemId: item.id, currentStock: String(quantity) })
  await singleProduct(item)
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: { id: f.cashier, tenantId, tenantSlug: 'kitchen-a', role: 'owner', mode: 'company', isOwner: true, businessType: 'retail' },
  })
  const stock = () => rows('select current_stock, reserved_stock from warehouse_stock where item_id=$1 and warehouse_id=$2', [item.id, warehouseId])
  const checkout = (serialId?: string) => sale({
    restaurantOrderId: t7.order.id, expectedUpdatedAt: t7.order.updatedAt.toISOString(), orderType: 'dine_in',
    warehouseId, posOpeningEntryId: f.openings[0].id,
    subtotal: '1.000', total: '1.000', paymentMethod: 'cash', amountPaid: '1.000',
    cartItems: [{ restaurantOrderItemId: t7.sources[0].id, itemId: item.id,
      name: item.name, quantity: 1, unitPrice: '1.000', total: '1.000',
      ...(serialId ? { serialNumberIds: [serialId] } : {}) }],
  })
  return { db, f, rows, item, warehouseId, tenantId, stock, checkout, sale, t7 }
}

it('refuses an ordinary checkout for the last reserved serial unit and lets the sales order invoice it', async () => {
  const { db, rows, tenantId, warehouseId, item, stock, checkout } = await scenario(true, 1)
  const [buyer] = await db.insert(customers).values({ tenantId, name: 'Serial Buyer' }).returning()
  const [serial] = await db.insert(itemSerialNumbers).values({
    tenantId, warehouseId, itemId: item.id, serialNumber: item.id,
  }).returning()
  const created = await createOrder(request('sales-orders', 'POST', {
    customerId: buyer.id,
    warehouseId, items: [{ itemId: item.id, itemName: item.name, quantity: 1, unitPrice: '1.000' }],
  }))
  expect(created?.status).toBe(200)
  const { id } = await created!.json()
  const path = `sales-orders/${id}`
  const params = { params: Promise.resolve({ id }) }
  const confirm = await updateOrder(request(path, 'PUT', { status: 'confirmed' }), params)
  expect(confirm?.status).toBe(200)
  expect(await stock()).toEqual([{ current_stock: '1.000', reserved_stock: '1.000' }])
  const writes = () => rows(`select
    (select count(*) from sales where tenant_id=$1) as sales,
    (select count(*) from sale_items where tenant_id=$1) as lines,
    (select count(*) from payments where tenant_id=$1) as payments,
    (select count(*) from stock_movements where item_id=$2) as movements,
    (select status from item_serial_numbers where id=$3) as serial`, [tenantId, item.id, serial.id])
  const before = await writes()
  const refused = await checkout(serial.id)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })
  expect(await writes()).toEqual(before)
  expect(await stock()).toEqual([{ current_stock: '1.000', reserved_stock: '1.000' }])

  const invoice = await invoiceOrder(request(`${path}/create-invoice`, 'POST', {}), params)
  expect(invoice?.status).toBe(200)
  expect(await invoice!.json()).toMatchObject({ sale: { salesOrderId: id } })
  expect(await rows('select status from sales_orders where id=$1', [id])).toEqual([{ status: 'fulfilled' }])
  expect(await stock()).toEqual([{ current_stock: '0.000', reserved_stock: '0.000' }])
}, 120000)

it('refuses a normal card POS sale against the last reserved serial without writing a sale or payment', async () => {
  const { db, f, rows, tenantId, warehouseId, item, sale, stock } = await scenario(true, 1)
  const [serial] = await db.insert(itemSerialNumbers).values({
    tenantId, warehouseId, itemId: item.id, serialNumber: item.id,
  }).returning()
  const created = await createOrder(request('sales-orders', 'POST', {
    warehouseId, items: [{ itemId: item.id, itemName: item.name, quantity: 1, unitPrice: '1.000' }],
  }))
  expect(created?.status).toBe(200)
  const { id } = await created!.json()
  const confirmed = await updateOrder(request(`sales-orders/${id}`, 'PUT', { status: 'confirmed' }), {
    params: Promise.resolve({ id }),
  })
  expect(confirmed?.status).toBe(200)
  expect(await stock()).toEqual([{ current_stock: '1.000', reserved_stock: '1.000' }])

  const writes = () => rows(`select
    (select count(*) from sales where tenant_id=$1) as sales,
    (select count(*) from payments where tenant_id=$1) as payments`, [tenantId])
  const before = await writes()
  const refused = await sale({
    warehouseId, posOpeningEntryId: f.openings[0].id,
    subtotal: '1.000', total: '1.000',
    payments: [{ method: 'card', amount: '1.000', reference: 'APPROVED-123' }],
    cartItems: [{ itemId: item.id, name: item.name, quantity: 1, unitPrice: '1.000',
      total: '1.000', serialNumberIds: [serial.id] }],
  })
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })
  expect(await writes()).toEqual(before)
}, 120000)

it('sells one free serial unit and leaves the transfer able to dispatch the remaining reserved unit', async () => {
  const { db, f, rows, tenantId, warehouseId, item, stock, checkout } = await scenario(true, 2)
  const destination = f.a2.warehouseId
  const [free, forTransfer] = await db.insert(itemSerialNumbers).values(['FREE', 'TRANSFER'].map(serialNumber => ({
    tenantId, warehouseId, itemId: item.id, serialNumber,
  }))).returning()
  const created = await createTransfer(request('stock-transfers', 'POST', {
    fromWarehouseId: warehouseId, toWarehouseId: destination, items: [{ itemId: item.id, quantity: 1 }],
  }))
  expect(created.status).toBe(200)
  const { id } = await created.json()
  const act = (action: string) => updateTransfer(request(`stock-transfers/${id}`, 'PUT', { action }), {
    params: Promise.resolve({ id }),
  })
  expect((await act('submit_for_approval')).status).toBe(200)
  expect((await act('approve')).status).toBe(200)
  expect(await stock()).toEqual([{ current_stock: '2.000', reserved_stock: '1.000' }])
  expect((await checkout(free.id)).status).toBe(200)
  expect(await rows('select status from item_serial_numbers where id=$1', [free.id])).toEqual([{ status: 'sold' }])
  expect(await stock()).toEqual([{ current_stock: '1.000', reserved_stock: '1.000' }])
  expect((await act('ship')).status).toBe(200)
  expect(await stock()).toEqual([{ current_stock: '0.000', reserved_stock: '0.000' }])
  expect(await rows('select warehouse_id from item_serial_numbers where id=$1', [forTransfer.id]))
    .toEqual([{ warehouse_id: destination }])
}, 120000)

it('refuses a sale whose serial count does not match the quantity with the SERIAL_MISMATCH code', async () => {
  const { db, f, rows, tenantId, warehouseId, item, sale, t7 } = await scenario(true, 1)
  const [serial] = await db.insert(itemSerialNumbers).values({
    tenantId, warehouseId, itemId: item.id, serialNumber: crypto.randomUUID(),
  }).returning()
  const writes = () => rows(`select
    (select count(*) from sales where tenant_id=$1) as sales,
    (select count(*) from sale_items where tenant_id=$1) as lines,
    (select status from item_serial_numbers where id=$2) as serial`, [tenantId, serial.id])
  const before = await writes()
  const refused = await sale({
    restaurantOrderId: t7.order.id, expectedUpdatedAt: t7.order.updatedAt.toISOString(), orderType: 'dine_in',
    warehouseId, posOpeningEntryId: f.openings[0].id,
    subtotal: '1.000', total: '1.000', paymentMethod: 'cash', amountPaid: '1.000',
    cartItems: [{
      restaurantOrderItemId: t7.sources[0].id, itemId: item.id,
      name: item.name, quantity: 1, unitPrice: '1.000', total: '1.000',
      serialNumberIds: [serial.id, crypto.randomUUID()],
    }],
  })
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({
    error: `${item.name} requires 1 serial number(s), but 2 provided`,
    code: 'SERIAL_MISMATCH',
  })
  expect(await writes()).toEqual(before)
}, 120000)

it('keeps the existing POS stock rule for a non-serial item', async () => {
  const { rows, item, warehouseId, stock, checkout } = await scenario(false, 1)
  await rows('update warehouse_stock set reserved_stock=1 where item_id=$1 and warehouse_id=$2', [item.id, warehouseId])
  expect((await checkout()).status).toBe(200)
  expect(await stock()).toEqual([{ current_stock: '0.000', reserved_stock: '1.000' }])
}, 120000)

it('checks total serial demand across two lines before attempting the sale', async () => {
  const { f, rows, tenantId, warehouseId, item, sale, t7 } = await scenario(true, 2)
  await rows('update warehouse_stock set reserved_stock=1 where item_id=$1 and warehouse_id=$2', [item.id, warehouseId])
  const secondLine = crypto.randomUUID()
  await rows(
    `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
     values ($1, $2, $3, $4, $5, 1, 1)`,
    [secondLine, tenantId, t7.order.id, item.id, item.name],
  )
  await rows('update restaurant_orders set subtotal=2, total=2 where id=$1', [t7.order.id])
  const response = await sale({
    restaurantOrderId: t7.order.id, expectedUpdatedAt: t7.order.updatedAt.toISOString(), orderType: 'dine_in',
    warehouseId, posOpeningEntryId: f.openings[0].id,
    subtotal: '2.000', total: '2.000', paymentMethod: 'cash', amountPaid: '2.000',
    cartItems: [t7.sources[0].id, secondLine].map(restaurantOrderItemId => ({
      restaurantOrderItemId, itemId: item.id, name: item.name, quantity: 1, unitPrice: '1.000', total: '1.000',
    })),
  })
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({
    code: 'INSUFFICIENT_STOCK', insufficientStockItems: [`${item.name} (need: 2, available: 1)`],
  })
}, 120000)

it('subtracts warehouse and held-sale reservations in serial barcode lookup', async () => {
  const { f, rows, tenantId, warehouseId, item } = await scenario(true, 3)
  await rows('update items set barcode=$1 where id=$2', [item.id, item.id])
  await rows('update warehouse_stock set reserved_stock=1 where item_id=$1 and warehouse_id=$2', [item.id, warehouseId])
  const [hold] = await rows(
    `insert into held_sales (tenant_id, branch_id, warehouse_id, hold_number, cart_items)
     values ($1, $2, $3, 'GR2-BARCODE', $4) returning id`,
    [tenantId, f.a1.branchId, warehouseId, JSON.stringify([{ itemId: item.id, quantity: 1 }])],
  )
  try {
    const response = await lookupBarcode(new NextRequest(
      `http://localhost/api/items/barcode-lookup?barcode=${item.id}&warehouseId=${warehouseId}`,
    ))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: item.id, reservedStock: '2', availableStock: '1' })
  } finally {
    await rows('delete from held_sales where id=$1', [hold.id])
  }
}, 120000)
