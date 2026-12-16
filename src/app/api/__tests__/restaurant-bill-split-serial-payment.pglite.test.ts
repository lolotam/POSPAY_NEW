/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'

it('refuses protect_payment before the first reservation when a held sale holds the last serial unit', async () => {
  const { f, rows, singleProduct, confirm, split } = await freshSplitScenario()
  await singleProduct(f.serialized)
  const { body } = await confirm(undefined, 2)
  const [hold] = await rows(
    `insert into held_sales (tenant_id, branch_id, warehouse_id, hold_number, cart_items)
     values ($1, $2, $3, 'GR3-001', $4) returning id`,
    [f.a.tenantId, f.a1.branchId, body.warehouseId, JSON.stringify([{ itemId: f.serialized.id, quantity: 1 }])])
  try {
    const payments = () => rows('select id from payments order by id')
    const before = await payments()
    const protection = await split({
      action: 'protect_payment', operation: 'pos_settlement', attemptKey: crypto.randomUUID(),
      restaurantBillPartId: body.restaurantBillPartId, expectedUpdatedAt: body.expectedUpdatedAt,
      posOpeningEntryId: body.posOpeningEntryId, allocationDigest: body.allocationDigest,
      allocatedTotal: body.total, currency: 'KWD', total: body.total,
      payments: [{ method: 'knet', amount: body.total, terminalId: 'TERM-1', businessDate: '2026-12-16' }],
    })
    expect(protection.status).toBe(409)
    const code = 'SPLIT_SERIAL_UNAVAILABLE'
    expect(await protection.json()).toMatchObject({ code, issue: { code } })
    expect(await payments()).toEqual(before)
  } finally {
    await rows('delete from held_sales where id=$1', [hold.id])
  }
}, 120000)

it('refuses terminal protection and cash after an ordinary sale consumes reserved stock without serial IDs', async () => {
  const { f, rows, singleProduct, confirm, sale, partBody, split } = await freshSplitScenario()
  await singleProduct(f.serialized)
  const { saved, body } = await confirm(undefined, 2)
  const first = await sale(body)
  expect(first.status).toBe(200)
  const part = partBody(saved.split.parts[1], (await first.json()).updatedAt, body.allocationDigest)
  const stock = () => rows(
    `select s.status, w.current_stock, w.reserved_stock from item_serial_numbers s
     join warehouse_stock w on w.item_id=s.item_id and w.warehouse_id=s.warehouse_id
     where s.id=$1`, [f.serial.id])
  expect(await stock()).toEqual([{ status: 'reserved', current_stock: '1.000', reserved_stock: '1.000' }])

  const ordinary = await freshSplitScenario()
  await ordinary.singleProduct(f.serialized)
  const { order, sources } = ordinary.t7
  const total = f.serialized.sellingPrice
  const consumed = await ordinary.sale({
    restaurantOrderId: order.id, expectedUpdatedAt: order.updatedAt.toISOString(), orderType: 'dine_in',
    warehouseId: body.warehouseId, posOpeningEntryId: body.posOpeningEntryId,
    subtotal: total, total, paymentMethod: 'cash', amountPaid: total,
    cartItems: [{ restaurantOrderItemId: sources[0].id, itemId: f.serialized.id,
      name: f.serialized.name, quantity: 1, unitPrice: total, total }],
  })
  expect(consumed.status).toBe(200)
  expect(await stock()).toEqual([{ status: 'reserved', current_stock: '0.000', reserved_stock: '1.000' }])

  const payments = () => rows('select id from payments order by id')
  const before = await payments()
  const protection = await split({
    action: 'protect_payment', operation: 'pos_settlement', attemptKey: crypto.randomUUID(),
    restaurantBillPartId: part.restaurantBillPartId, expectedUpdatedAt: part.expectedUpdatedAt,
    posOpeningEntryId: part.posOpeningEntryId, allocationDigest: part.allocationDigest,
    allocatedTotal: part.total, currency: 'KWD', total: part.total,
    payments: [{ method: 'knet', amount: part.total, terminalId: 'TERM-1', businessDate: '2026-12-16' }],
  })
  expect(protection.status).toBe(409)
  const code = 'SPLIT_SERIAL_UNAVAILABLE'
  expect(await protection.json()).toMatchObject({ code, issue: { code } })
  expect(await rows('select pending_attempt_key from restaurant_bill_parts where id=$1', [part.restaurantBillPartId]))
    .toEqual([{ pending_attempt_key: null }])
  const cash = await sale(part)
  expect(cash.status).toBe(400)
  expect(await cash.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })
  expect(await rows('select id from sales where restaurant_bill_part_id=$1', [part.restaurantBillPartId])).toEqual([])
  expect(await payments()).toEqual(before)
}, 120000)
