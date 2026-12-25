/** @jest-environment node */
import { f, pay, pg, PUT, request } from '@/lib/db/test-support/kitchen-settlement'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as addOrderItem } from '../restaurant-orders/[id]/items/route'
import { POST as sendOrder } from '../restaurant-orders/[id]/send/route'
import { GET as getOrder } from '../restaurant-orders/[id]/route'
import { GET as listKitchenOrders } from '../kitchen-orders/route'
import { PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'
import { PUT as updateKitchenItem } from '../kitchen-orders/[id]/items/[itemId]/route'

interface OrderLineResponse {
  id: string
  itemId: string | null
  itemName: string
  quantity: number
  unitPrice: string
}

interface OrderResponse {
  id: string
  branchId: string
  orderType: 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'
  status: string
  subtotal: string
  total: string
  updatedAt: string
  items: OrderLineResponse[]
}

interface KitchenBatchRow {
  id: string
  batch_no: number | null
  routing_version: number
  status: string
  left_screen_at: Date | null
  updated_at: Date
}

interface KitchenPortionRow {
  id: string
  kitchen_order_id: string
  station_id: string
  station_name: string
  left_screen_at: Date | null
  departure_reason: string | null
  updated_at: Date
}

interface KitchenAllocationRow {
  id: string
  kitchen_order_id: string
  restaurant_order_item_id: string
  station_portion_id: string | null
  submitted_quantity: number | null
  status: string
}

interface BoardTicket {
  id: string
  restaurantOrderId: string
  batchNo: number | null
  routingVersion: number
  active: boolean
  paid: boolean
  leftScreenAt: string | null
  portions: Array<{ id: string; stationId: string; leftScreenAt: string | null; departureReason: string | null }>
}

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const row = rows.find(predicate)
  if (!row) throw new Error(`Missing expected row: ${label}`)
  return row
}

async function seedItem(
  tenantId: string,
  input: { name: string; sku: string; sellingPrice: string; categoryId?: string | null },
) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
     values ($1, $2, $3, $4, $5, $6, '0.400', false)`,
    [id, tenantId, input.name, input.sku, input.categoryId ?? null, input.sellingPrice],
  )
  return { id, name: input.name, sku: input.sku, sellingPrice: input.sellingPrice }
}

async function assignStation(tenantId: string, branchId: string, stationId: string, itemId: string) {
  await pg.query(
    `insert into kitchen_station_assignments (id, tenant_id, branch_id, station_id, item_id)
     values ($1, $2, $3, $4, $5)`,
    [crypto.randomUUID(), tenantId, branchId, stationId, itemId],
  )
}

async function seedTable(tenantId: string, name: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_tables (id, tenant_id, name) values ($1, $2, $3)`,
    [id, tenantId, name],
  )
  return id
}

async function kitchenSnapshot(orderId: string) {
  const batches = await pg.query<KitchenBatchRow>(
    `select id, batch_no, routing_version, status, left_screen_at, updated_at
     from kitchen_orders where restaurant_order_id = $1 order by batch_no nulls last, id`,
    [orderId],
  )
  const portions = await pg.query<KitchenPortionRow>(
    `select id, kitchen_order_id, station_id, station_name, left_screen_at, departure_reason, updated_at
     from kitchen_station_portions where restaurant_order_id = $1 order by kitchen_order_id, station_name, id`,
    [orderId],
  )
  const allocations = await pg.query<KitchenAllocationRow>(
    `select koi.id, koi.kitchen_order_id, koi.restaurant_order_item_id,
       koi.station_portion_id, koi.submitted_quantity, koi.status
     from kitchen_order_items koi
     join kitchen_orders ko on ko.tenant_id = koi.tenant_id and ko.id = koi.kitchen_order_id
     where ko.restaurant_order_id = $1
     order by ko.batch_no nulls last, koi.id`,
    [orderId],
  )
  return {
    batches: batches.rows,
    portions: portions.rows,
    allocations: allocations.rows,
  }
}

async function sendToKitchen(orderId: string, expectedUpdatedAt: string) {
  const res = await sendOrder(
    request(`restaurant-orders/${orderId}/send`, 'POST', { expectedUpdatedAt }),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(res.status).toBe(200)
  return (await res.json()) as {
    order: OrderResponse
    batch: { id: string; batchNo: number | null; routingVersion: number } | null
    sentQuantity: number
  }
}

async function addLine(
  orderId: string,
  expectedUpdatedAt: string,
  item: { id: string; name: string; sellingPrice: string },
  quantity = 1,
) {
  const res = await addOrderItem(
    request(`restaurant-orders/${orderId}/items`, 'POST', {
      expectedUpdatedAt,
      itemId: item.id,
      itemName: item.name,
      quantity,
      unitPrice: item.sellingPrice,
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(res.status).toBe(200)
  return (await res.json()) as OrderResponse
}

async function closeOrder(orderId: string, expectedUpdatedAt: string) {
  const res = await PUT(
    request(`restaurant-orders/${orderId}`, 'PUT', {
      status: 'closed',
      expectedUpdatedAt,
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(res.status).toBe(200)
  const getRes = await getOrder(
    new NextRequest(`http://localhost/api/restaurant-orders/${orderId}`),
    { params: Promise.resolve({ id: orderId }) },
  )
  expect(getRes.status).toBe(200)
  return (await getRes.json()) as OrderResponse
}

async function transitionItem(
  batchId: string,
  itemId: string,
  stationId: string,
  expectedStatus: string,
  status: string,
  expectedRemainingQuantity = 1,
) {
  const res = await updateKitchenItem(
    request(`kitchen-orders/${batchId}/items/${itemId}`, 'PUT', {
      expectedStatus,
      expectedRemainingQuantity,
      status,
      stationId,
    }),
    { params: Promise.resolve({ id: batchId, itemId }) },
  )
  expect(res.status).toBe(200)
  return res.json()
}

function buildSalePayload(
  order: OrderResponse,
  warehouseId: string,
  posOpeningEntryId: string,
  total: string,
) {
  return {
    restaurantOrderId: order.id,
    orderType: order.orderType,
    expectedUpdatedAt: order.updatedAt,
    warehouseId,
    posOpeningEntryId,
    cartItems: order.items.map(line => ({
      restaurantOrderItemId: line.id,
      itemId: line.itemId,
      name: line.itemName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      total: (Number(line.unitPrice) * line.quantity).toFixed(3),
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.000',
    })),
    subtotal: order.subtotal,
    discount: '0.000',
    tax: '0.000',
    tipAmount: '0.000',
    total,
    payments: [{ method: 'cash', amount: total }],
  }
}

describe('kitchen stations settlement compatibility (T076 / US7)', () => {
  it('AC-072 & AC-074: settles dine-in preserving served Batch 1, departing unserved Drinks, keeping Batch 2 live, and scoping paid dismissal', async () => {
    const tag = crypto.randomUUID().slice(0, 6)
    const branchCode = `SD${tag}`
    const branch = await f.a.branch(branchCode, false)
    const stations = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, `${branchCode}-1`)
    const grillItem1 = await seedItem(f.a.tenantId, { name: 'Kebab 1', sku: `${branchCode}-G1`, sellingPrice: '3.000' })
    const grillItem2 = await seedItem(f.a.tenantId, { name: 'Kebab 2', sku: `${branchCode}-G2`, sellingPrice: '2.000' })
    const drinkItem1 = await seedItem(f.a.tenantId, {
      name: 'Lemon',
      sku: `${branchCode}-D1`,
      sellingPrice: '1.000',
      categoryId: stations.category,
    })
    const drinkItem2 = await seedItem(f.a.tenantId, {
      name: 'Mint',
      sku: `${branchCode}-D2`,
      sellingPrice: '1.000',
      categoryId: stations.category,
    })
    const drinkItem3 = await seedItem(f.a.tenantId, {
      name: 'Tea',
      sku: `${branchCode}-D3`,
      sellingPrice: '0.500',
      categoryId: stations.category,
    })
    await assignStation(f.a.tenantId, branch.branchId, stations.grill, grillItem1.id)
    await assignStation(f.a.tenantId, branch.branchId, stations.grill, grillItem2.id)
    const tableId = await seedTable(f.a.tenantId, `T-${branchCode}`)

    const createRes = await createOrder(
      request('restaurant-orders', 'POST', {
        tableId,
        orderType: 'dine_in',
        posOpeningEntryId: shift.id,
        items: [
          { itemId: grillItem1.id, itemName: grillItem1.name, quantity: 1, unitPrice: '3.000' },
          { itemId: drinkItem1.id, itemName: drinkItem1.name, quantity: 1, unitPrice: '1.000' },
          { itemId: drinkItem2.id, itemName: drinkItem2.name, quantity: 1, unitPrice: '1.000' },
        ],
      }),
    )
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as OrderResponse

    const sent1 = await sendToKitchen(created.id, created.updatedAt)
    expect(sent1.batch?.batchNo).toBe(1)
    expect(sent1.batch?.routingVersion).toBe(1)
    const batch1Id = sent1.batch!.id

    const beforePrep = await kitchenSnapshot(created.id)
    const b1GrillPortion = mustFind(beforePrep.portions, p => p.station_id === stations.grill, 'b1 grill')
    const b1DrinksPortion = mustFind(beforePrep.portions, p => p.station_id === stations.drinks, 'b1 drinks')
    const b1GrillLine = mustFind(beforePrep.allocations, a => a.station_portion_id === b1GrillPortion.id, 'b1 grill line')
    const b1Drink1Source = mustFind(created.items, i => i.itemId === drinkItem1.id, 'drink1 source')
    const b1Drink2Source = mustFind(created.items, i => i.itemId === drinkItem2.id, 'drink2 source')
    const b1Drink1Line = mustFind(
      beforePrep.allocations,
      a => a.restaurant_order_item_id === b1Drink1Source.id,
      'b1 drink1 line',
    )
    const b1Drink2Line = mustFind(
      beforePrep.allocations,
      a => a.restaurant_order_item_id === b1Drink2Source.id,
      'b1 drink2 line',
    )

    // Serve Grill on Batch 1; move Drink 1 to preparing and leave Drink 2 pending.
    await transitionItem(batch1Id, b1GrillLine.id, stations.grill, 'pending', 'preparing')
    await transitionItem(batch1Id, b1GrillLine.id, stations.grill, 'preparing', 'ready')
    await transitionItem(batch1Id, b1GrillLine.id, stations.grill, 'ready', 'served')
    await transitionItem(batch1Id, b1Drink1Line.id, stations.drinks, 'pending', 'preparing')

    const afterServeGrill = await kitchenSnapshot(created.id)
    const grillServedBefore = mustFind(afterServeGrill.portions, p => p.id === b1GrillPortion.id, 'served grill')
    expect(grillServedBefore.departure_reason).toBe('served')
    expect(grillServedBefore.left_screen_at).not.toBeNull()
    const grillLeftAtMs = grillServedBefore.left_screen_at!.getTime()

    // Add new unsent Grill + Drinks items, close order, settle via POS.
    const withNewGrill = await addLine(created.id, sent1.order.updatedAt, grillItem2, 1)
    const withNewItems = await addLine(created.id, withNewGrill.updatedAt, drinkItem3, 1)
    const closed = await closeOrder(created.id, withNewItems.updatedAt)
    expect(closed.total).toBe('7.500')

    const newGrillSource = mustFind(closed.items, i => i.itemId === grillItem2.id, 'new grill source')
    const newDrinkSource = mustFind(closed.items, i => i.itemId === drinkItem3.id, 'new drink source')

    const settleRes = await pay(buildSalePayload(closed, branch.warehouseId, shift.id, '7.500'))
    expect(settleRes.status).toBe(200)

    const settled = await kitchenSnapshot(created.id)
    expect(settled.batches).toHaveLength(2)
    const batch1After = mustFind(settled.batches, b => b.batch_no === 1, 'batch 1')
    const batch2After = mustFind(settled.batches, b => b.batch_no === 2, 'batch 2')
    expect(batch1After.routing_version).toBe(1)
    expect(batch1After.left_screen_at).not.toBeNull()

    // Batch 1 Grill departure is immutable; Drinks departed as 'settled' with pending -> cancelled.
    const b1GrillAfter = mustFind(settled.portions, p => p.id === b1GrillPortion.id, 'b1 grill after')
    const b1DrinksAfter = mustFind(settled.portions, p => p.id === b1DrinksPortion.id, 'b1 drinks after')
    expect(b1GrillAfter.departure_reason).toBe('served')
    expect(b1GrillAfter.left_screen_at?.getTime()).toBe(grillLeftAtMs)
    expect(b1DrinksAfter.departure_reason).toBe('settled')
    expect(b1DrinksAfter.left_screen_at).not.toBeNull()
    expect(mustFind(settled.allocations, a => a.id === b1Drink1Line.id, 'drink1 after').status).toBe('preparing')
    expect(mustFind(settled.allocations, a => a.id === b1Drink2Line.id, 'drink2 after').status).toBe('cancelled')

    // Batch 2 contains ONLY the newly added unsent items and remains live at both stations.
    expect(batch2After.routing_version).toBe(1)
    expect(batch2After.left_screen_at).toBeNull()
    const b2Portions = settled.portions.filter(p => p.kitchen_order_id === batch2After.id)
    expect(b2Portions.map(p => p.station_name)).toEqual(['Drinks', 'Grill'])
    expect(b2Portions.every(p => p.left_screen_at === null && p.departure_reason === null)).toBe(true)
    const b2Allocs = settled.allocations.filter(a => a.kitchen_order_id === batch2After.id)
    expect(b2Allocs.map(a => a.restaurant_order_item_id).sort()).toEqual(
      [newGrillSource.id, newDrinkSource.id].sort(),
    )
    expect(b2Allocs.every(a => a.status === 'pending' && a.submitted_quantity === 1)).toBe(true)

    // AC-074: Dismiss ONLY Grill on paid automatic dine-in Batch 2 using the real API action ('bump').
    const dismissRes = await updateKitchenOrder(
      request(`kitchen-orders/${batch2After.id}`, 'PUT', {
        action: 'bump',
        stationId: stations.grill,
      }),
      { params: Promise.resolve({ id: batch2After.id }) },
    )
    expect(dismissRes.status).toBe(200)

    const afterDismiss = await kitchenSnapshot(created.id)
    const b2AfterDismiss = mustFind(afterDismiss.batches, b => b.id === batch2After.id, 'batch 2 after dismiss')
    const b2GrillAfterDismiss = mustFind(
      afterDismiss.portions,
      p => p.kitchen_order_id === batch2After.id && p.station_id === stations.grill,
      'b2 grill dismissed',
    )
    const b2DrinksAfterDismiss = mustFind(
      afterDismiss.portions,
      p => p.kitchen_order_id === batch2After.id && p.station_id === stations.drinks,
      'b2 drinks live',
    )
    expect(b2AfterDismiss.left_screen_at).toBeNull()
    expect(b2GrillAfterDismiss.departure_reason).toBe('dismissed')
    expect(b2GrillAfterDismiss.left_screen_at).not.toBeNull()
    expect(b2DrinksAfterDismiss.left_screen_at).toBeNull()
    expect(b2DrinksAfterDismiss.departure_reason).toBeNull()
    expect(afterDismiss.allocations.filter(a => a.kitchen_order_id === batch2After.id).every(a => a.status === 'pending'))
      .toBe(true)
    expect((await pg.query(
      'select id from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, created.id],
    )).rows).toHaveLength(1)
  })

  it.each(['takeaway', 'delivery', 'drive_through'] as const)(
    'AC-073: keeps earlier and automatic %s portions active with paid: true and advances updated_at',
    async orderType => {
      const tag = crypto.randomUUID().slice(0, 6)
      const branchCode = `NP${tag}`
      const branch = await f.a.branch(branchCode, false)
      const stations = await seedStationBranch(pg, branch)
      const shift = await branch.open(f.cashier, `${branchCode}-1`)
      const grill1 = await seedItem(f.a.tenantId, { name: 'Grill One', sku: `${branchCode}-G1`, sellingPrice: '4.000' })
      const grill2 = await seedItem(f.a.tenantId, { name: 'Grill Two', sku: `${branchCode}-G2`, sellingPrice: '2.000' })
      const drink1 = await seedItem(f.a.tenantId, {
        name: 'Drink One',
        sku: `${branchCode}-D1`,
        sellingPrice: '1.250',
        categoryId: stations.category,
      })
      await assignStation(f.a.tenantId, branch.branchId, stations.grill, grill1.id)
      await assignStation(f.a.tenantId, branch.branchId, stations.grill, grill2.id)

      const createRes = await createOrder(
        request('restaurant-orders', 'POST', {
          orderType,
          posOpeningEntryId: shift.id,
          ...(orderType === 'delivery' ? { deliveryFee: '0.750', deliveryAddress: 'Block 9' } : {}),
          items: [
            { itemId: grill1.id, itemName: grill1.name, quantity: 1, unitPrice: '4.000' },
            { itemId: drink1.id, itemName: drink1.name, quantity: 1, unitPrice: '1.250' },
          ],
        }),
      )
      expect(createRes.status).toBe(200)
      const created = (await createRes.json()) as OrderResponse

      const sent1 = await sendToKitchen(created.id, created.updatedAt)
      const before = await kitchenSnapshot(created.id)
      const b1PortionTimes = new Map(before.portions.map(p => [p.id, p.updated_at.getTime()]))

      const withUnsent = await addLine(created.id, sent1.order.updatedAt, grill2, 1)
      const payableTotal = orderType === 'delivery' ? '8.000' : '7.250'
      const saleRes = await pay(buildSalePayload(withUnsent, branch.warehouseId, shift.id, payableTotal))
      expect(saleRes.status).toBe(200)

      const after = await kitchenSnapshot(created.id)
      expect(after.batches).toHaveLength(2)
      expect(after.batches.every(b => b.routing_version === 1 && b.left_screen_at === null)).toBe(true)

      const b1After = mustFind(after.batches, b => b.batch_no === 1, 'non-dine-in batch 1')
      const b1PortionsAfter = after.portions.filter(p => p.kitchen_order_id === b1After.id)
      expect(b1PortionsAfter).toHaveLength(2)
      for (const portion of b1PortionsAfter) {
        expect(portion.left_screen_at).toBeNull()
        expect(portion.departure_reason).toBeNull()
        expect(portion.updated_at.getTime()).toBeGreaterThan(b1PortionTimes.get(portion.id)!)
      }

      const b2After = mustFind(after.batches, b => b.batch_no === 2, 'non-dine-in batch 2')
      const b2PortionsAfter = after.portions.filter(p => p.kitchen_order_id === b2After.id)
      expect(b2PortionsAfter).toHaveLength(1)
      expect(b2PortionsAfter[0].station_id).toBe(stations.grill)
      expect(b2PortionsAfter[0].left_screen_at).toBeNull()

      const grillBoardRes = await listKitchenOrders(
        new NextRequest(
          `http://localhost/api/kitchen-orders?branchId=${branch.branchId}&stationId=${stations.grill}&activeOnly=true`,
        ),
      )
      expect(grillBoardRes.status).toBe(200)
      const grillBoard = (await grillBoardRes.json()) as BoardTicket[]
      const orderGrillTickets = grillBoard.filter(t => t.restaurantOrderId === created.id)
      expect(orderGrillTickets).toHaveLength(2)
      expect(orderGrillTickets.every(t => t.paid === true && t.active === true)).toBe(true)

      const drinksBoardRes = await listKitchenOrders(
        new NextRequest(
          `http://localhost/api/kitchen-orders?branchId=${branch.branchId}&stationId=${stations.drinks}&activeOnly=true`,
        ),
      )
      expect(drinksBoardRes.status).toBe(200)
      const drinksBoard = (await drinksBoardRes.json()) as BoardTicket[]
      const orderDrinkTickets = drinksBoard.filter(t => t.restaurantOrderId === created.id)
      expect(orderDrinkTickets).toHaveLength(1)
      expect(orderDrinkTickets[0].paid).toBe(true)
      expect(orderDrinkTickets[0].active).toBe(true)
    },
  )

  it('AC-111: handles Orders completion, linked completion without mismatch/duplication, and closed-shift refusal', async () => {
    const tag = crypto.randomUUID().slice(0, 6)
    const branchCode = `OC${tag}`
    const branch = await f.a.branch(branchCode, false)
    const stations = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, `${branchCode}-1`)
    const grillItem = await seedItem(f.a.tenantId, { name: 'Orders Grill', sku: `${branchCode}-G`, sellingPrice: '3.000' })
    const drinkItem = await seedItem(f.a.tenantId, {
      name: 'Orders Drink',
      sku: `${branchCode}-D`,
      sellingPrice: '1.500',
      categoryId: stations.category,
    })
    await assignStation(f.a.tenantId, branch.branchId, stations.grill, grillItem.id)

    // 1. Ordinary Orders completion on a closed routed dine-in order.
    const table1 = await seedTable(f.a.tenantId, `T1-${branchCode}`)
    const ord1Res = await createOrder(
      request('restaurant-orders', 'POST', {
        tableId: table1,
        orderType: 'dine_in',
        posOpeningEntryId: shift.id,
        items: [{ itemId: grillItem.id, itemName: grillItem.name, quantity: 1, unitPrice: '3.000' }],
      }),
    )
    expect(ord1Res.status).toBe(200)
    const ord1 = (await ord1Res.json()) as OrderResponse
    const sent1 = await sendToKitchen(ord1.id, ord1.updatedAt)
    const ord1WithDrink = await addLine(ord1.id, sent1.order.updatedAt, drinkItem, 1)
    const ord1Closed = await closeOrder(ord1.id, ord1WithDrink.updatedAt)

    const completedRes = await PUT(
      request(`restaurant-orders/${ord1.id}`, 'PUT', {
        status: 'completed',
        expectedUpdatedAt: ord1Closed.updatedAt,
        payments: [{ method: 'cash', amount: '4.500' }],
      }),
      { params: Promise.resolve({ id: ord1.id }) },
    )
    expect(completedRes.status).toBe(200)

    const ord1Kitchen = await kitchenSnapshot(ord1.id)
    expect(ord1Kitchen.batches).toHaveLength(2)
    const ord1B1 = mustFind(ord1Kitchen.batches, b => b.batch_no === 1, 'ord1 batch 1')
    const ord1B2 = mustFind(ord1Kitchen.batches, b => b.batch_no === 2, 'ord1 batch 2')
    expect(ord1B1.routing_version).toBe(1)
    expect(ord1B1.left_screen_at).not.toBeNull()
    expect(ord1Kitchen.portions.filter(p => p.kitchen_order_id === ord1B1.id)[0].departure_reason).toBe('settled')
    expect(ord1B2.routing_version).toBe(1)
    expect(ord1B2.left_screen_at).toBeNull()
    expect(ord1Kitchen.portions.filter(p => p.kitchen_order_id === ord1B2.id).map(p => p.station_id))
      .toEqual([stations.drinks])
    expect((await pg.query('select current_order_id from restaurant_tables where id = $1', [table1])).rows)
      .toEqual([{ current_order_id: null }])

    // 2. Linked completion reuses existing routed batch with zero duplicate batch or KITCHEN_STATION_MISMATCH.
    const table2 = await seedTable(f.a.tenantId, `T2-${branchCode}`)
    const ord2Res = await createOrder(
      request('restaurant-orders', 'POST', {
        tableId: table2,
        orderType: 'dine_in',
        posOpeningEntryId: shift.id,
        items: [{ itemId: grillItem.id, itemName: grillItem.name, quantity: 1, unitPrice: '3.000' }],
      }),
    )
    expect(ord2Res.status).toBe(200)
    const ord2 = (await ord2Res.json()) as OrderResponse
    const sent2 = await sendToKitchen(ord2.id, ord2.updatedAt)
    const ord2SaleRes = await pay(buildSalePayload(sent2.order, branch.warehouseId, shift.id, '3.000'))
    expect(ord2SaleRes.status).toBe(200)
    const ord2Sale = (await ord2SaleRes.json()) as { id: string; restaurantOrderUpdatedAt: string }

    const linkedRes = await PUT(
      request(`restaurant-orders/${ord2.id}`, 'PUT', {
        status: 'completed',
        skipSaleCreation: true,
        saleId: ord2Sale.id,
        expectedUpdatedAt: ord2Sale.restaurantOrderUpdatedAt,
      }),
      { params: Promise.resolve({ id: ord2.id }) },
    )
    expect(linkedRes.status).toBe(200)
    const ord2Kitchen = await kitchenSnapshot(ord2.id)
    expect(ord2Kitchen.batches).toHaveLength(1)
    expect(ord2Kitchen.batches[0].routing_version).toBe(1)
    expect((await pg.query('select current_order_id from restaurant_tables where id = $1', [table2])).rows)
      .toEqual([{ current_order_id: null }])

    // 3. Closed-shift cash settlement refuses with 409 and writes zero kitchen batches.
    const closedBranchCode = `CS${tag}`
    const closedBranch = await f.a.branch(closedBranchCode, false)
    const closedStations = await seedStationBranch(pg, closedBranch)
    const actorId = await f.a.actor(`closed-shift-${tag}`)
    const closedShift = await closedBranch.open(actorId, `${closedBranchCode}-1`)
    const closedItem = await seedItem(f.a.tenantId, {
      name: 'Closed Shift Grill',
      sku: `${closedBranchCode}-G`,
      sellingPrice: '3.000',
    })
    await assignStation(f.a.tenantId, closedBranch.branchId, closedStations.grill, closedItem.id)
    const table3 = await seedTable(f.a.tenantId, `T3-${closedBranchCode}`)

    const previous = {
      user: {
        id: f.cashier,
        tenantId: f.a.tenantId,
        tenantSlug: 'kitchen-a',
        role: 'owner',
        mode: 'company',
        isOwner: true,
        businessType: 'restaurant',
      },
    }
    let ord3: OrderResponse
    jest.mocked(authWithCompany).mockResolvedValue({
      user: { ...previous.user, id: actorId },
    } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    try {
      const ord3Res = await createOrder(
        request('restaurant-orders', 'POST', {
          tableId: table3,
          orderType: 'dine_in',
          posOpeningEntryId: closedShift.id,
          items: [{ itemId: closedItem.id, itemName: closedItem.name, quantity: 1, unitPrice: '3.000' }],
        }),
      )
      expect(ord3Res.status).toBe(200)
      ord3 = (await ord3Res.json()) as OrderResponse

      await pg.query(
        `update pos_opening_entries set status = 'closed' where tenant_id = $1 and id = $2`,
        [f.a.tenantId, closedShift.id],
      )

      const refused = await pay(buildSalePayload(ord3, closedBranch.warehouseId, closedShift.id, '3.000'))
      expect(refused.status).toBe(409)
      expect(await refused.json()).toMatchObject({ reason: 'SHIFT_NOT_OPEN' })
    } finally {
      jest.mocked(authWithCompany).mockResolvedValue(previous as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    }

    const ord3Kitchen = await kitchenSnapshot(ord3.id)
    expect(ord3Kitchen.batches).toEqual([])
    expect(ord3Kitchen.portions).toEqual([])
    expect((await pg.query(
      'select id from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, ord3.id],
    )).rows).toEqual([])
  })
})
