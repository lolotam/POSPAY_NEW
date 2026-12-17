/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { items, itemSerialNumbers, posOpeningBalances, posOpeningEntries, posProfilePaymentMethods,
  posProfiles, posProfileUsers, warehouses, warehouseStock } from '@/lib/db/schema'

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

it('refuses terminal protection and direct cash in W2 for a serial reserved in W1', async () => {
  const { db, f, rows, singleProduct, confirm, sale, partBody, split } = await freshSplitScenario()
  const { tenantId } = f.a
  const { branchId, warehouseId: w1 } = f.a1
  const userId = f.cashier
  const [item] = await db.insert(items).values({
    tenantId, name: 'Warehouse split serial', sellingPrice: '10.000', trackStock: true, trackSerialNumbers: true,
  }).returning()
  await db.insert(warehouseStock).values({ tenantId, warehouseId: w1, itemId: item.id, currentStock: '1.000' })
  const [serial] = await db.insert(itemSerialNumbers).values({
    tenantId, warehouseId: w1, itemId: item.id, serialNumber: 'SPLIT-W1',
  }).returning()
  await singleProduct(item)
  const { saved, body } = await confirm(undefined, 2)
  const first = await sale(body)
  expect(first.status).toBe(200)
  const part = partBody(saved.split.parts[1], (await first.json()).updatedAt, body.allocationDigest)
  expect(await rows('select status,warehouse_id from item_serial_numbers where id=$1', [serial.id]))
    .toEqual([{ status: 'reserved', warehouse_id: w1 }])

  const [w2] = await db.insert(warehouses).values({ tenantId, branchId, name: 'W2', code: 'SPLIT-W2' }).returning()
  const [profile] = await db.insert(posProfiles).values({
    tenantId, branchId, warehouseId: w2.id, name: 'Split W2', status: 'active',
  }).returning()
  const register = { tenantId, posProfileId: profile.id }
  await db.insert(posProfileUsers).values({ ...register, userId })
  await db.insert(posProfilePaymentMethods).values(['cash', 'knet'].map(paymentMethod => ({ ...register, paymentMethod })))
  const [opening] = await db.insert(posOpeningEntries).values({
    ...register, branchId, warehouseId: w2.id, userId, entryNumber: 'SPLIT-W2',
  }).returning()
  await db.insert(posOpeningBalances).values({ tenantId, openingEntryId: opening.id, paymentMethod: 'cash', openingAmount: '20.000' })

  const payments = () => rows('select id from payments order by id')
  const before = await payments()
  const protectionRequest = {
    action: 'protect_payment', operation: 'pos_settlement', attemptKey: crypto.randomUUID(),
    restaurantBillPartId: part.restaurantBillPartId, expectedUpdatedAt: part.expectedUpdatedAt,
    allocationDigest: part.allocationDigest,
    allocatedTotal: part.total, currency: 'KWD', total: part.total,
    payments: [{ method: 'knet', amount: part.total, terminalId: 'TERM-W2', businessDate: '2026-12-16' }],
  }
  const code = 'SPLIT_SERIAL_WAREHOUSE'
  for (const posOpeningEntryId of [opening.id, undefined]) {
    const protection = await split({ ...protectionRequest, posOpeningEntryId })
    expect(protection.status).toBe(409)
    expect(await protection.json()).toMatchObject({ code, issue: { code } })
  }
  expect(await rows('select pending_attempt_key from restaurant_bill_parts where id=$1', [part.restaurantBillPartId]))
    .toEqual([{ pending_attempt_key: null }])
  const cash = await sale({ ...part, posOpeningEntryId: opening.id, warehouseId: w2.id })
  expect(cash.status).toBe(409)
  expect(await cash.json()).toMatchObject({ code, issue: { code } })
  expect(await payments()).toEqual(before)

  const settled = await sale(part)
  expect(settled.status).toBe(200)
  expect(await settled.json()).toMatchObject({ unsettledPartCount: 0 })
  expect(await rows('select status from item_serial_numbers where id=$1', [serial.id])).toEqual([{ status: 'sold' }])
}, 120000)

it('refuses ordinary checkout without serial IDs and preserves the split owner’s reserved unit', async () => {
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
  const payments = () => rows('select id from payments order by id')
  const before = await payments()
  const ordinaryBody = {
    restaurantOrderId: order.id, expectedUpdatedAt: order.updatedAt.toISOString(), orderType: 'dine_in',
    warehouseId: body.warehouseId, posOpeningEntryId: body.posOpeningEntryId,
    subtotal: total, total, paymentMethod: 'cash', amountPaid: total,
    cartItems: [{ restaurantOrderItemId: sources[0].id, itemId: f.serialized.id,
      name: f.serialized.name, quantity: 1, unitPrice: total, total }],
  }
  const refused = await ordinary.sale(ordinaryBody)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ code: 'INSUFFICIENT_STOCK' })
  expect(await stock()).toEqual([{ status: 'reserved', current_stock: '1.000', reserved_stock: '1.000' }])
  expect(await rows('select id from sales where restaurant_order_id=$1', [order.id])).toEqual([])
  expect(await payments()).toEqual(before)

  // One free unit passes the quantity pre-check, but the selected serial
  // belongs to the split and must fail serial validation in the transaction.
  const setStock = (quantity: number) => rows(
    'update warehouse_stock set current_stock=$1 where item_id=$2 and warehouse_id=$3',
    [quantity, f.serialized.id, body.warehouseId],
  )
  try {
    await setStock(2)
    const conflict = await ordinary.sale({
      ...ordinaryBody,
      cartItems: [{ ...ordinaryBody.cartItems[0], serialNumberIds: [f.serial.id] }],
    })
    expect(conflict.status).toBe(400)
    expect(await conflict.json()).toMatchObject({
      code: 'INSUFFICIENT_STOCK', error: 'Insufficient stock: the selected serial is reserved',
    })
    expect(await rows('select id from sales where restaurant_order_id=$1', [order.id])).toEqual([])
    expect(await stock()).toEqual([{ status: 'reserved', current_stock: '2.000', reserved_stock: '1.000' }])
    expect(await payments()).toEqual(before)
  } finally {
    await setStock(1)
  }

  const [hold] = await rows(
    `insert into held_sales (tenant_id, branch_id, warehouse_id, hold_number, cart_items)
     values ($1, $2, $3, 'GR2-OWNED', $4) returning id`,
    [f.a.tenantId, f.a1.branchId, body.warehouseId, JSON.stringify([{ itemId: f.serialized.id, quantity: 1 }])],
  )
  try {
    const protection = await split({
      action: 'protect_payment', operation: 'pos_settlement', attemptKey: crypto.randomUUID(),
      restaurantBillPartId: part.restaurantBillPartId, expectedUpdatedAt: part.expectedUpdatedAt,
      posOpeningEntryId: part.posOpeningEntryId, allocationDigest: part.allocationDigest,
      allocatedTotal: part.total, currency: 'KWD', total: part.total,
      payments: [{ method: 'knet', amount: part.total, terminalId: 'TERM-OWNED', businessDate: '2026-12-16' }],
    })
    expect(protection.status).toBe(409)
    const code = 'SPLIT_SERIAL_UNAVAILABLE'
    expect(await protection.json()).toMatchObject({ code, issue: { code } })
    const cash = await sale(part)
    expect(cash.status).toBe(409)
    expect(await cash.json()).toMatchObject({ code, issue: { code } })
    expect(await payments()).toEqual(before)
    expect(await stock()).toEqual([{ status: 'reserved', current_stock: '1.000', reserved_stock: '1.000' }])
  } finally {
    await rows('delete from held_sales where id=$1', [hold.id])
  }

  expect((await sale(part)).status).toBe(200)
  expect(await stock()).toEqual([{ status: 'sold', current_stock: '0.000', reserved_stock: '0.000' }])
}, 120000)
