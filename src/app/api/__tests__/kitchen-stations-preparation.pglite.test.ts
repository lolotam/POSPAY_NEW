/** @jest-environment node */
import {
  assignStation,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenRows,
  pg,
  seedItem,
  seedModifier,
  sendOrder,
  setActor,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedLegacyBatch, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as listBoardRoute } from '../kitchen-orders/route'
import { GET as readTicketRoute } from '../kitchen-orders/[id]/route'
import { PUT as putKitchenOrderItem } from '../kitchen-orders/[id]/items/[itemId]/route'

interface CreatedOrder {
  id: string
  branchId: string
  orderNo: string
  total: string
  updatedAt: string
  items: Array<{ id: string; itemId: string | null; quantity: number; notes: string | null }>
}

interface SendResult {
  batch: { id: string; batchNo: number | null; routingVersion: number } | null
  sentQuantity: number
}

interface SanitizedModifier {
  id?: string
  name: string
}

interface ScopedItem {
  id: string
  tenantId: string
  kitchenOrderId: string
  restaurantOrderItemId: string
  stationPortionId: string | null
  itemName: string
  notes: string | null
  modifiers: SanitizedModifier[]
  status: string
  remainingQuantity: number
  quantity: number
  [key: string]: unknown
}

interface ScopedPortion {
  id: string
  stationId: string
  stationName: string
  stationNameAr: string
  leftScreenAt: string | null
  departureReason: string | null
}

interface ScopedTicket {
  id: string
  restaurantOrderId: string
  branchId: string
  routingVersion: number
  batchNo: number | null
  status: string
  active: boolean
  leftScreenAt: string | null
  totalItems: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
  items: ScopedItem[]
  portions: ScopedPortion[]
  [key: string]: unknown
}

interface ItemMutationResponse {
  item: ScopedItem
  ticket: ScopedTicket
  active: boolean
}

interface ReadinessSnapshot {
  preparationRevision: number
  readyCycle: number
  readySince: boolean
  digest: string
}

type KitchenSnapshot = Awaited<ReturnType<typeof kitchenRows>>

const FORBIDDEN_BOARD_KEYS = new Set([
  'price',
  'unitPrice',
  'subtotal',
  'total',
  'discount',
  'discountAmount',
  'discountType',
  'discountValue',
  'discountReason',
  'tax',
  'taxAmount',
  'taxBreakdown',
  'tip',
  'tipAmount',
  'deliveryFee',
  'deliveryFeeCharged',
  'amount',
  'paidAmount',
  'cashTendered',
  'changeAmount',
  'value',
  'allocatedCost',
  'paymentMethod',
  'payments',
  'saleId',
  'invoiceNo',
  'customerId',
  'customerName',
  'email',
  'phone',
  'mobilePhone',
  'alternatePhone',
  'deliveryAddress',
  'deliveryPhone',
  'deliveryNotes',
  'driverPhone',
  'address',
  'printedBy',
  'handoffBy',
  'resolvedBy',
  'handoffDigest',
])

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const found = rows.find(predicate)
  if (found === undefined) throw new Error(`Missing expected row: ${label}`)
  return found
}

function at<T>(rows: readonly T[], index: number): T {
  const row = rows[index]
  if (row === undefined) throw new Error(`Missing row at index ${index}`)
  return row
}

function collectForbiddenKeys(value: unknown, path = '$', found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectForbiddenKeys(entry, `${path}[${index}]`, found))
    return found
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = `${path}.${key}`
      if (FORBIDDEN_BOARD_KEYS.has(key)) found.push(nextPath)
      collectForbiddenKeys(entry, nextPath, found)
    }
  }
  return found
}

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/

function collectStringValues(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    if (!ISO_TIMESTAMP_PATTERN.test(value)) found.push(value)
    return found
  }
  if (Array.isArray(value)) {
    value.forEach(entry => collectStringValues(entry, found))
    return found
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      found.push(key)
      collectStringValues(entry, found)
    }
  }
  return found
}

function assertPrivacy(payload: unknown, forbiddenValues: readonly string[] = []) {
  expect(collectForbiddenKeys(payload)).toEqual([])
  const textValues = collectStringValues(payload)
  for (const forbidden of forbiddenValues) {
    expect(textValues.some(value => value.includes(forbidden))).toBe(false)
  }
}

async function createAndSend(input: unknown) {
  const createRes = await createOrder(input)
  expect(createRes.status).toBe(200)
  const bill = (await createRes.json()) as CreatedOrder
  const sendRes = await sendOrder(bill.id, bill.updatedAt)
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as SendResult
  if (!sent.batch) throw new Error('Expected a routed kitchen batch')
  expect(sent.batch.routingVersion).toBe(1)
  const saved = await kitchenRows(bill.id)
  return { bill, batch: sent.batch, saved }
}

function kitchenRequest(path: string, method: string, data?: unknown, key: string = crypto.randomUUID()) {
  const headers: Record<string, string> = { 'Idempotency-Key': key }
  if (data !== undefined) headers['content-type'] = 'application/json'
  return new NextRequest('http://localhost/api/kitchen-orders' + path, {
    method,
    headers,
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  })
}

function prepareItem(batchId: string, itemId: string, data: unknown, key?: string) {
  return putKitchenOrderItem(kitchenRequest(`/${batchId}/items/${itemId}`, 'PUT', data, key), {
    params: Promise.resolve({ id: batchId, itemId }),
  })
}

function getTicket(id: string, params?: Record<string, string>) {
  const query = params ? `?${new URLSearchParams(params).toString()}` : ''
  return readTicketRoute(
    new NextRequest(`http://localhost/api/kitchen-orders/${id}${query}`),
    { params: Promise.resolve({ id }) },
  )
}

function getBoard(params?: Record<string, string>) {
  const query = params ? `?${new URLSearchParams(params).toString()}` : ''
  return listBoardRoute(new NextRequest(`http://localhost/api/kitchen-orders${query}`))
}

async function openStationBranch(code: string) {
  const branch = await f.a.branch(code, false)
  const local = await seedStationBranch(pg, branch)
  const shift = await branch.open(f.cashier, code + '-1')
  return { branch, local, shift }
}

async function seedMenu(code: string) {
  const context = await openStationBranch(code)
  const burger = await seedItem(f.a.tenantId, { name: code + ' Burger', sellingPrice: '2.500' })
  await assignStation(f.a.tenantId, context.branch.branchId, context.local.grill, { itemId: burger.id })
  const juice = await seedItem(f.a.tenantId, {
    name: code + ' Juice',
    sellingPrice: '1.250',
    categoryId: context.local.category,
  })
  return { ...context, burger, juice }
}

async function sendMixedOrder(menu: Awaited<ReturnType<typeof seedMenu>>) {
  return createAndSend({
    orderType: 'takeaway',
    posOpeningEntryId: menu.shift.id,
    items: [
      { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
      { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'no cheese' },
      { itemId: menu.juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
    ],
  })
}

async function sendSimpleOrder(menu: Awaited<ReturnType<typeof seedMenu>>) {
  return createAndSend({
    orderType: 'takeaway',
    posOpeningEntryId: menu.shift.id,
    items: [
      { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
      { itemId: menu.juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
    ],
  })
}

function sliceOrder(saved: KitchenSnapshot, local: { grill: string; drinks: string }) {
  const grillPortion = mustFind(saved.portions, p => p.station_id === local.grill, 'grill portion')
  const drinksPortion = mustFind(saved.portions, p => p.station_id === local.drinks, 'drinks portion')
  const grillAllocations = saved.allocations.filter(a => a.station_portion_id === grillPortion.id)
  const drinksAllocation = mustFind(
    saved.allocations,
    a => a.station_portion_id === drinksPortion.id,
    'drinks allocation',
  )
  return { grillPortion, drinksPortion, grillAllocations, drinksAllocation }
}

async function readinessOf(branchId: string, orderId: string): Promise<ReadinessSnapshot> {
  const result = await pg.query<{
    preparation_revision: number
    ready_cycle: number
    ready_since_set: boolean
    coverage_digest: string
  }>(
    `select preparation_revision::int as preparation_revision,
            ready_cycle::int as ready_cycle,
            (ready_since is not null) as ready_since_set,
            coverage_digest
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [f.a.tenantId, branchId, orderId],
  )
  const row = result.rows[0]
  if (!row) throw new Error(`Missing readiness row for order ${orderId}`)
  return {
    preparationRevision: row.preparation_revision,
    readyCycle: row.ready_cycle,
    readySince: row.ready_since_set,
    digest: row.coverage_digest,
  }
}

async function countOf(sql: string, params: unknown[]): Promise<number> {
  const result = await pg.query<{ count: number }>(sql, params)
  return result.rows[0]?.count ?? -1
}

async function orderTotal(orderId: string): Promise<string> {
  const result = await pg.query<{ total: string }>(
    `select total::text as total from restaurant_orders where tenant_id = $1 and id = $2`,
    [f.a.tenantId, orderId],
  )
  const row = result.rows[0]
  if (!row) throw new Error(`Missing order total for ${orderId}`)
  return row.total
}

async function collectionsOf(orderId: string) {
  const result = await pg.query<{
    id: string
    source: string
    payment_checked: boolean | null
    handed_by: string
    preparation_revision: number
  }>(
    `select id, source, payment_checked, handed_by, preparation_revision::int as preparation_revision
       from restaurant_customer_collections
      where tenant_id = $1 and order_id = $2
      order by handed_at, id`,
    [f.a.tenantId, orderId],
  )
  return result.rows
}

async function collectionItemsOf(orderId: string) {
  const result = await pg.query<{
    kitchen_order_item_id: string
    covered_quantity: number
  }>(
    `select kitchen_order_item_id, covered_quantity
       from restaurant_customer_collection_items
      where tenant_id = $1 and order_id = $2
      order by kitchen_order_item_id`,
    [f.a.tenantId, orderId],
  )
  return result.rows
}

describe('kitchen station item preparation (T041)', () => {
  it('advances mixed Grill and Drinks lines independently and records final readiness and collection once (AC-029, AC-032, 021)', async () => {
    const menu = await seedMenu('PRP')
    const { bill, batch, saved } = await sendMixedOrder(menu)
    expect(bill.total).toBe('6.250')
    expect(saved.batches).toHaveLength(1)
    expect(saved.batches[0]).toMatchObject({ id: batch.id, routing_version: 1, left_screen_at: null })
    expect(saved.portions).toHaveLength(2)
    expect(saved.allocations).toHaveLength(3)

    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    expect(grillAllocations).toHaveLength(2)
    const grillFirst = at(grillAllocations, 0)
    const grillSecond = at(grillAllocations, 1)
    const burgerLines = bill.items.filter(line => line.itemId === menu.burger.id)
    const juiceLine = mustFind(bill.items, line => line.itemId === menu.juice.id, 'juice line')
    expect(burgerLines).toHaveLength(2)

    const initialReadiness = await readinessOf(menu.branch.branchId, bill.id)
    expect(initialReadiness).toMatchObject({ preparationRevision: 1, readyCycle: 0, readySince: false })
    expect(initialReadiness.digest).toMatch(/^[0-9a-f]{64}$/)

    const step = async (itemId: string, expectedStatus: string, status: string) => {
      const res = await prepareItem(batch.id, itemId, {
        status,
        expectedStatus,
        expectedRemainingQuantity: 1,
        stationId: menu.local.grill,
      })
      expect(res.status).toBe(200)
      return (await res.json()) as ItemMutationResponse
    }

    const firstPreparing = await step(grillFirst.id, 'pending', 'preparing')
    expect(firstPreparing.item).toMatchObject({
      id: grillFirst.id,
      stationPortionId: grillPortion.id,
      itemName: 'PRP Burger',
      status: 'preparing',
    })
    expect(firstPreparing.ticket.items).toHaveLength(2)
    expect(firstPreparing.active).toBe(true)

    const firstReady = await step(grillFirst.id, 'preparing', 'ready')
    expect(firstReady.item.status).toBe('ready')

    const firstServed = await step(grillFirst.id, 'ready', 'served')
    expect(firstServed.item.status).toBe('served')
    expect(firstServed.ticket.status).toBe('preparing')
    expect(firstServed.ticket.active).toBe(true)
    expect(await readinessOf(menu.branch.branchId, bill.id)).toMatchObject({
      preparationRevision: 2,
      readyCycle: 0,
      readySince: false,
    })

    const terminalWhileActive = await prepareItem(batch.id, grillFirst.id, {
      status: 'served',
      expectedStatus: 'served',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(terminalWhileActive.status).toBe(400)
    expect(await terminalWhileActive.json()).toMatchObject({ error: 'Invalid transition' })

    let fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks still pending').status)
      .toBe('pending')
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks still live').left_screen_at)
      .toBeNull()

    await step(grillSecond.id, 'pending', 'preparing')
    await step(grillSecond.id, 'preparing', 'ready')
    const secondServed = await step(grillSecond.id, 'ready', 'served')
    expect(secondServed.item.status).toBe('served')
    expect(secondServed.ticket.status).toBe('served')
    expect(secondServed.ticket.leftScreenAt).not.toBeNull()
    expect(secondServed.active).toBe(false)

    fresh = await kitchenRows(bill.id)
    const batchAfterGrill = at(fresh.batches, 0)
    const grillAfterServe = mustFind(fresh.portions, p => p.id === grillPortion.id, 'grill served portion')
    const drinksAfterGrill = mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks live portion')
    expect(grillAfterServe.left_screen_at).not.toBeNull()
    expect(grillAfterServe.departure_reason).toBe('served')
    expect(drinksAfterGrill.left_screen_at).toBeNull()
    expect(drinksAfterGrill.departure_reason).toBeNull()
    expect(batchAfterGrill.left_screen_at).toBeNull()
    expect(batchAfterGrill.status).toBe('preparing')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks alloc row').status)
      .toBe('pending')
    expect(await readinessOf(menu.branch.branchId, bill.id)).toMatchObject({
      preparationRevision: 3,
      readyCycle: 0,
      readySince: false,
    })

    const drinkPreparingRes = await prepareItem(batch.id, drinksAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: menu.local.drinks,
    })
    expect(drinkPreparingRes.status).toBe(200)
    const drinkPreparing = (await drinkPreparingRes.json()) as ItemMutationResponse
    expect(drinkPreparing.item).toMatchObject({
      id: drinksAllocation.id,
      stationPortionId: drinksPortion.id,
      itemName: 'PRP Juice',
      notes: 'no ice',
      status: 'preparing',
    })
    expect(drinkPreparing.item.modifiers).toEqual([])
    expect(drinkPreparing.ticket.items).toHaveLength(1)
    expect(at(drinkPreparing.ticket.items, 0).id).toBe(drinksAllocation.id)
    expect(drinkPreparing.ticket.status).toBe('preparing')
    expect(drinkPreparing.active).toBe(true)

    const drinkReadyRes = await prepareItem(batch.id, drinksAllocation.id, {
      status: 'ready',
      expectedStatus: 'preparing',
      expectedRemainingQuantity: 1,
      stationId: menu.local.drinks,
    })
    expect(drinkReadyRes.status).toBe(200)
    const drinkReady = (await drinkReadyRes.json()) as ItemMutationResponse
    expect(drinkReady.item.status).toBe('ready')
    expect(drinkReady.ticket.status).toBe('ready')
    expect(drinkReady.active).toBe(true)

    fresh = await kitchenRows(bill.id)
    expect(at(fresh.batches, 0).status).toBe('ready')
    expect(at(fresh.batches, 0).left_screen_at).toBeNull()
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks ready portion').left_screen_at)
      .toBeNull()

    const combinedReadyRes = await getTicket(batch.id)
    expect(combinedReadyRes.status).toBe(200)
    const combinedReady = (await combinedReadyRes.json()) as ScopedTicket
    expect(combinedReady).toMatchObject({
      id: batch.id,
      routingVersion: 1,
      status: 'ready',
      active: true,
      totalItems: 3,
      pendingItems: 0,
      preparingItems: 0,
      readyItems: 1,
      servedItems: 2,
    })
    expect(combinedReady.items).toHaveLength(3)
    expect(combinedReady.portions).toHaveLength(2)

    const readyReadiness = await readinessOf(menu.branch.branchId, bill.id)
    expect(readyReadiness).toMatchObject({ preparationRevision: 3, readyCycle: 1, readySince: true })
    expect(readyReadiness.digest).toMatch(/^[0-9a-f]{64}$/)

    const drinkServedRes = await prepareItem(batch.id, drinksAllocation.id, {
      status: 'served',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 1,
      stationId: menu.local.drinks,
    })
    expect(drinkServedRes.status).toBe(200)
    const drinkServed = (await drinkServedRes.json()) as ItemMutationResponse
    expect(drinkServed.item.status).toBe('served')
    expect(drinkServed.ticket.status).toBe('served')
    expect(drinkServed.active).toBe(false)

    fresh = await kitchenRows(bill.id)
    const finalBatch = at(fresh.batches, 0)
    expect(finalBatch.left_screen_at).not.toBeNull()
    expect(finalBatch.status).toBe('served')
    const finalDrinks = mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks served portion')
    expect(finalDrinks.left_screen_at).not.toBeNull()
    expect(finalDrinks.departure_reason).toBe('served')
    expect(fresh.allocations.every(a => a.status === 'served')).toBe(true)

    const servedReadiness = await readinessOf(menu.branch.branchId, bill.id)
    expect(servedReadiness).toMatchObject({ preparationRevision: 4, readyCycle: 1, readySince: false })
    expect(servedReadiness.digest).toMatch(/^[0-9a-f]{64}$/)
    expect(servedReadiness.digest).not.toBe(readyReadiness.digest)

    const collections = await collectionsOf(bill.id)
    expect(collections).toHaveLength(1)
    expect(at(collections, 0)).toMatchObject({
      source: 'kds',
      payment_checked: null,
      handed_by: f.cashier,
      preparation_revision: 3,
    })
    const collectionItems = await collectionItemsOf(bill.id)
    expect(collectionItems).toHaveLength(3)
    expect(collectionItems.map(row => row.kitchen_order_item_id).sort()).toEqual(
      [grillFirst.id, grillSecond.id, drinksAllocation.id].sort(),
    )
    expect(new Set(collectionItems.map(row => row.kitchen_order_item_id)).size).toBe(3)
    expect(collectionItems.every(row => row.covered_quantity === 1)).toBe(true)

    expect(await countOf(
      'select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)
    expect(await orderTotal(bill.id)).toBe('6.250')

    const combinedServedRes = await getTicket(batch.id)
    expect(combinedServedRes.status).toBe(200)
    const combinedServed = (await combinedServedRes.json()) as ScopedTicket
    expect(combinedServed).toMatchObject({
      id: batch.id,
      status: 'served',
      active: false,
      totalItems: 3,
      servedItems: 3,
      readyItems: 0,
    })
    expect(combinedServed.leftScreenAt).not.toBeNull()
    // Every served allocation is covered once by the single final collection.
    expect(collectionItems.map(row => row.kitchen_order_item_id).sort()).toEqual(
      [burgerLines[0].id, burgerLines[1].id, juiceLine.id]
        .map(lineId => mustFind(saved.allocations, a => a.restaurant_order_item_id === lineId, 'line allocation').id)
        .sort(),
    )

    await expectTenantBKitchenEmpty()
  })

  it('returns sanitized allow-listed items and station-scoped tickets on 409 conflicts and 200 success (AC-033, OD-4)', async () => {
    const branch = await f.a.branch('PRI', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'PRI-1')
    const burger = await seedItem(f.a.tenantId, { name: 'PRI Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const cheese = await seedModifier(f.a.tenantId, burger.id, {
      name: 'PRI Cheese',
      price: '0.250',
      groupName: 'PRI Toppings',
    })
    const juice = await seedItem(f.a.tenantId, {
      name: 'PRI Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })

    const { bill, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        {
          itemId: burger.id,
          quantity: 1,
          unitPrice: '2.750',
          modifiers: [{ id: cheese.id }],
          notes: 'no onion',
        },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    expect(bill.total).toBe('4.000')

    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, local)
    const grillAllocation = at(grillAllocations, 0)
    const juiceLine = mustFind(bill.items, line => line.itemId === juice.id, 'juice line')
    const forbiddenValues = [
      local.drinks,
      drinksPortion.id,
      drinksAllocation.id,
      juice.id,
      juiceLine.id,
      'PRI Juice',
      'no ice',
      'Drinks',
      '0.250',
      '1.250',
      '2.500',
      '2.750',
      '4.000',
      'cashier@kitchen-a.test',
      f.cashier,
    ]

    const staleQuantityRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 2,
      stationId: local.grill,
    })
    expect(staleQuantityRes.status).toBe(409)
    const staleQuantity = (await staleQuantityRes.json()) as {
      error: string
      ticket: ScopedTicket
      item: ScopedItem
    }
    expect(staleQuantity.error).toBe('Preparation changed')
    expect(staleQuantity.item).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      itemName: 'PRI Burger',
      notes: 'no onion',
      status: 'pending',
      remainingQuantity: 1,
    })
    expect(staleQuantity.item.modifiers).toEqual([{ id: cheese.id, name: 'PRI Cheese' }])
    expect(staleQuantity.ticket.id).toBe(batch.id)
    expect(staleQuantity.ticket.items).toHaveLength(1)
    expect(staleQuantity.ticket.portions).toHaveLength(1)
    assertPrivacy(staleQuantity, forbiddenValues)

    const staleStatusRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 1,
      stationId: local.grill,
    })
    expect(staleStatusRes.status).toBe(409)
    const staleStatus = (await staleStatusRes.json()) as {
      error: string
      ticket: ScopedTicket
      item: ScopedItem
    }
    expect(staleStatus.error).toBe('Preparation changed')
    expect(staleStatus.ticket.items).toHaveLength(1)
    assertPrivacy(staleStatus, forbiddenValues)

    let fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === grillAllocation.id, 'grill unchanged').status)
      .toBe('pending')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks unchanged').status)
      .toBe('pending')

    const okRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: local.grill,
    })
    expect(okRes.status).toBe(200)
    const ok = (await okRes.json()) as ItemMutationResponse
    expect(ok.item).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      itemName: 'PRI Burger',
      notes: 'no onion',
      status: 'preparing',
      remainingQuantity: 1,
    })
    expect(ok.item.modifiers).toEqual([{ id: cheese.id, name: 'PRI Cheese' }])
    expect(ok.ticket.id).toBe(batch.id)
    expect(ok.ticket.items).toHaveLength(1)
    expect(ok.ticket.portions).toHaveLength(1)
    expect(ok.ticket.portions[0]).toMatchObject({ id: grillPortion.id, stationId: local.grill })
    expect(ok.active).toBe(true)
    assertPrivacy(ok, forbiddenValues)

    fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks still pending').status)
      .toBe('pending')
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks still live').left_screen_at)
      .toBeNull()

    await expectTenantBKitchenEmpty()
  })

  it('scopes allStations item preparation responses to the mutated station on 200 and 409 (OD-4)', async () => {
    const menu = await seedMenu('PRS')
    const { bill, batch, saved } = await sendSimpleOrder(menu)
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    const grillAllocation = at(grillAllocations, 0)
    const forbiddenValues = [
      menu.local.drinks,
      drinksPortion.id,
      drinksAllocation.id,
      menu.juice.id,
      'PRS Juice',
      'no ice',
      'Drinks',
      f.cashier,
    ]

    const okRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      allStations: true,
    })
    expect(okRes.status).toBe(200)
    const ok = (await okRes.json()) as ItemMutationResponse
    expect(ok.item).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      status: 'preparing',
    })
    expect(ok.ticket.items.map(item => item.id)).toEqual([grillAllocation.id])
    expect(ok.ticket.items.every(item => item.stationPortionId === grillPortion.id)).toBe(true)
    expect(ok.ticket.portions.map(portion => portion.id)).toEqual([grillPortion.id])
    expect(ok.ticket.portions.map(portion => portion.stationId)).toEqual([menu.local.grill])
    assertPrivacy(ok, forbiddenValues)

    const staleRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'ready',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      allStations: true,
    })
    expect(staleRes.status).toBe(409)
    const stale = (await staleRes.json()) as { error: string; ticket: ScopedTicket; item: ScopedItem }
    expect(stale.error).toBe('Preparation changed')
    expect(stale.item).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      status: 'preparing',
    })
    expect(stale.ticket.items.map(item => item.id)).toEqual([grillAllocation.id])
    expect(stale.ticket.items.every(item => item.stationPortionId === grillPortion.id)).toBe(true)
    expect(stale.ticket.portions.map(portion => portion.id)).toEqual([grillPortion.id])
    expect(stale.ticket.portions.map(portion => portion.stationId)).toEqual([menu.local.grill])
    assertPrivacy(stale, forbiddenValues)

    const fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === grillAllocation.id, 'grill still preparing').status)
      .toBe('preparing')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks still pending').status)
      .toBe('pending')
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks still live').left_screen_at)
      .toBeNull()

    await expectTenantBKitchenEmpty()
  })

  it('refuses scope conflicts, station mismatches, missing allocations, unknown/foreign stations, inactive stations, and departed portions (AC-034, AC-064, AC-105, AC-106)', async () => {
    const menu = await seedMenu('REF')
    const { bill, batch, saved } = await sendSimpleOrder(menu)
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    const grillAllocation = at(grillAllocations, 0)

    const expectMainUnchanged = async () => {
      const rows = await kitchenRows(bill.id)
      const batchRow = at(rows.batches, 0)
      expect(batchRow.left_screen_at).toBeNull()
      expect(batchRow.status).toBe('pending')
      expect(mustFind(rows.allocations, a => a.id === grillAllocation.id, 'grill row').status).toBe('pending')
      expect(mustFind(rows.allocations, a => a.id === drinksAllocation.id, 'drinks row').status).toBe('pending')
      expect(mustFind(rows.portions, p => p.id === grillPortion.id, 'grill portion').left_screen_at).toBeNull()
      expect(mustFind(rows.portions, p => p.id === drinksPortion.id, 'drinks portion').left_screen_at).toBeNull()
    }

    const bothRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
      allStations: true,
    })
    expect(bothRes.status).toBe(400)
    await expectMainUnchanged()

    const omittedRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
    })
    expect(omittedRes.status).toBe(409)
    expect(await omittedRes.json()).toMatchObject({
      error: 'Station context required',
      code: 'KITCHEN_STATION_MISMATCH',
    })

    const wrongStationRes = await prepareItem(batch.id, drinksAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(wrongStationRes.status).toBe(409)
    expect(await wrongStationRes.json()).toMatchObject({
      error: 'Kitchen station mismatch',
      code: 'KITCHEN_STATION_MISMATCH',
    })
    await expectMainUnchanged()

    const noPortionRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: menu.local.general,
    })
    expect(noPortionRes.status).toBe(409)
    expect(await noPortionRes.json()).toMatchObject({
      error: 'Kitchen station mismatch',
      code: 'KITCHEN_STATION_MISMATCH',
    })

    const foreignBranch = await f.b.branch('RFTB', false)
    const foreignStations = await seedStationBranch(pg, foreignBranch)
    const badStations = [crypto.randomUUID(), stations.grill, foreignStations.grill]
    for (const stationId of badStations) {
      const res = await prepareItem(batch.id, grillAllocation.id, {
        status: 'preparing',
        expectedStatus: 'pending',
        expectedRemainingQuantity: 1,
        stationId,
      })
      expect(res.status).toBe(404)
      const body = (await res.json()) as Record<string, unknown>
      expect(body).toMatchObject({ error: 'Kitchen station not found', code: 'KITCHEN_STATION_NOT_FOUND' })
      expect(JSON.stringify(body)).not.toContain(foreignBranch.branchId)
      expect(JSON.stringify(body)).not.toContain(foreignStations.grill)
      expect(JSON.stringify(body)).not.toContain(stations.grill)
    }

    const absentItemId = crypto.randomUUID()
    for (const stationId of [menu.local.general, menu.local.grill]) {
      const res = await prepareItem(batch.id, absentItemId, {
        status: 'preparing',
        expectedStatus: 'pending',
        expectedRemainingQuantity: 1,
        stationId,
      })
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ error: 'Allocation not found' })
    }

    const absentOmittedRes = await prepareItem(batch.id, absentItemId, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
    })
    expect(absentOmittedRes.status).toBe(404)
    expect(await absentOmittedRes.json()).toMatchObject({ error: 'Allocation not found' })

    const inactiveMenu = await seedMenu('REFD')
    const inactiveOrder = await sendSimpleOrder(inactiveMenu)
    const inactiveSlices = sliceOrder(inactiveOrder.saved, inactiveMenu.local)
    const inactiveGrill = at(inactiveSlices.grillAllocations, 0)
    await pg.query('update kitchen_stations set is_active = false where tenant_id = $1 and id = $2', [
      f.a.tenantId,
      inactiveMenu.local.grill,
    ])
    const inactiveScopedRes = await prepareItem(inactiveOrder.batch.id, inactiveGrill.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: inactiveMenu.local.grill,
    })
    expect(inactiveScopedRes.status).toBe(409)
    expect(await inactiveScopedRes.json()).toMatchObject({
      error: 'Kitchen station inactive',
      code: 'KITCHEN_STATION_INACTIVE',
    })
    const inactiveAllRes = await prepareItem(inactiveOrder.batch.id, inactiveGrill.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      allStations: true,
    })
    expect(inactiveAllRes.status).toBe(409)
    expect(await inactiveAllRes.json()).toMatchObject({
      error: 'Kitchen station inactive',
      code: 'KITCHEN_STATION_INACTIVE',
    })
    const inactiveRows = await kitchenRows(inactiveOrder.bill.id)
    expect(inactiveRows.allocations.every(a => a.status === 'pending')).toBe(true)

    const departedMenu = await seedMenu('REFB')
    const departedOrder = await sendSimpleOrder(departedMenu)
    const departedSlices = sliceOrder(departedOrder.saved, departedMenu.local)
    const departedGrillAllocation = at(departedSlices.grillAllocations, 0)
    for (const payload of [
      { status: 'preparing', expectedStatus: 'pending' },
      { status: 'ready', expectedStatus: 'preparing' },
      { status: 'served', expectedStatus: 'ready' },
    ]) {
      const res = await prepareItem(departedOrder.batch.id, departedGrillAllocation.id, {
        ...payload,
        expectedRemainingQuantity: 1,
        stationId: departedMenu.local.grill,
      })
      expect(res.status).toBe(200)
    }
    const departedRows = await kitchenRows(departedOrder.bill.id)
    const departedGrillRow = mustFind(
      departedRows.portions,
      p => p.id === departedSlices.grillPortion.id,
      'departed grill portion',
    )
    expect(departedGrillRow.left_screen_at).not.toBeNull()
    expect(departedGrillRow.departure_reason).toBe('served')
    expect(at(departedRows.batches, 0).left_screen_at).toBeNull()
    const departedLeftAt = departedGrillRow.left_screen_at?.getTime()
    expect(departedLeftAt).toBeGreaterThan(0)

    for (const staleBody of [
      {
        status: 'served',
        expectedStatus: 'ready',
        expectedRemainingQuantity: 1,
        stationId: departedMenu.local.grill,
      },
      {
        status: 'served',
        expectedStatus: 'ready',
        expectedRemainingQuantity: 1,
        allStations: true,
      },
    ]) {
      const res = await prepareItem(departedOrder.batch.id, departedGrillAllocation.id, staleBody)
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ error: 'Preparation changed' })
    }
    for (const freshBody of [
      {
        status: 'served',
        expectedStatus: 'served',
        expectedRemainingQuantity: 1,
        stationId: departedMenu.local.grill,
      },
      {
        status: 'served',
        expectedStatus: 'served',
        expectedRemainingQuantity: 1,
        allStations: true,
      },
    ]) {
      const res = await prepareItem(departedOrder.batch.id, departedGrillAllocation.id, freshBody)
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ error: 'Ticket inactive' })
    }
    const departedAfter = await kitchenRows(departedOrder.bill.id)
    expect(mustFind(departedAfter.allocations, a => a.id === departedSlices.drinksAllocation.id, 'drinks row').status)
      .toBe('pending')
    expect(mustFind(departedAfter.portions, p => p.id === departedSlices.drinksPortion.id, 'drinks portion')
      .left_screen_at).toBeNull()
    const departedGrillAfter = mustFind(
      departedAfter.portions,
      p => p.id === departedSlices.grillPortion.id,
      'departed grill portion after attempts',
    )
    expect(departedGrillAfter.left_screen_at?.getTime()).toBe(departedLeftAt)
    expect(departedGrillAfter.departure_reason).toBe('served')
    expect(at(departedAfter.batches, 0).left_screen_at).toBeNull()

    await expectMainUnchanged()
    await expectTenantBKitchenEmpty()
  })

  it('cancels eligible Grill lines, departs the portion with cancelled reason, keeps totals, and refuses terminal transitions (AC-104)', async () => {
    const menu = await seedMenu('CNL')
    const { bill, batch, saved } = await sendMixedOrder(menu)
    expect(bill.total).toBe('6.250')
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    const grillFirst = at(grillAllocations, 0)
    const grillSecond = at(grillAllocations, 1)

    const cancelPendingRes = await prepareItem(batch.id, grillFirst.id, {
      status: 'cancelled',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(cancelPendingRes.status).toBe(200)
    const cancelPending = (await cancelPendingRes.json()) as ItemMutationResponse
    expect(cancelPending.item.status).toBe('cancelled')
    expect(cancelPending.ticket.status).toBe('pending')
    expect(cancelPending.active).toBe(true)

    let fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.portions, p => p.id === grillPortion.id, 'grill still live').left_screen_at).toBeNull()
    expect(mustFind(fresh.allocations, a => a.id === grillSecond.id, 'sibling pending').status).toBe('pending')

    const invalidTerminalRes = await prepareItem(batch.id, grillFirst.id, {
      status: 'preparing',
      expectedStatus: 'cancelled',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(invalidTerminalRes.status).toBe(400)
    expect(await invalidTerminalRes.json()).toMatchObject({ error: 'Invalid transition' })

    for (const payload of [
      { status: 'preparing', expectedStatus: 'pending' },
      { status: 'ready', expectedStatus: 'preparing' },
    ]) {
      const res = await prepareItem(batch.id, grillSecond.id, {
        ...payload,
        expectedRemainingQuantity: 1,
        stationId: menu.local.grill,
      })
      expect(res.status).toBe(200)
    }

    const cancelReadyRes = await prepareItem(batch.id, grillSecond.id, {
      status: 'cancelled',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(cancelReadyRes.status).toBe(200)
    const cancelReady = (await cancelReadyRes.json()) as ItemMutationResponse
    expect(cancelReady.item.status).toBe('cancelled')
    expect(cancelReady.ticket.status).toBe('cancelled')
    expect(cancelReady.ticket.leftScreenAt).not.toBeNull()
    expect(cancelReady.active).toBe(false)

    fresh = await kitchenRows(bill.id)
    const grillRow = mustFind(fresh.portions, p => p.id === grillPortion.id, 'cancelled grill portion')
    const drinksRow = mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks unaffected portion')
    const batchRow = at(fresh.batches, 0)
    expect(grillRow.left_screen_at).not.toBeNull()
    expect(grillRow.departure_reason).toBe('cancelled')
    expect(drinksRow.left_screen_at).toBeNull()
    expect(drinksRow.departure_reason).toBeNull()
    expect(batchRow.left_screen_at).toBeNull()
    expect(batchRow.status).toBe('pending')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks allocation').status)
      .toBe('pending')
    expect(mustFind(fresh.allocations, a => a.id === grillFirst.id, 'first cancelled row').status)
      .toBe('cancelled')
    expect(mustFind(fresh.allocations, a => a.id === grillSecond.id, 'second cancelled row').status)
      .toBe('cancelled')
    expect(await orderTotal(bill.id)).toBe('6.250')
    expect(await countOf(
      'select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)

    const staleTerminalRes = await prepareItem(batch.id, grillSecond.id, {
      status: 'cancelled',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(staleTerminalRes.status).toBe(409)
    expect(await staleTerminalRes.json()).toMatchObject({ error: 'Preparation changed' })

    for (const freshPayload of [
      {
        status: 'cancelled',
        expectedStatus: 'cancelled',
        expectedRemainingQuantity: 1,
        stationId: menu.local.grill,
      },
      {
        status: 'cancelled',
        expectedStatus: 'cancelled',
        expectedRemainingQuantity: 1,
        allStations: true,
      },
    ]) {
      const res = await prepareItem(batch.id, grillSecond.id, freshPayload)
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ error: 'Ticket inactive' })
    }
    fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks still pending').status)
      .toBe('pending')
    expect(await orderTotal(bill.id)).toBe('6.250')

    const preparingMenu = await seedMenu('CNP')
    const preparingOrder = await sendSimpleOrder(preparingMenu)
    const preparingSlices = sliceOrder(preparingOrder.saved, preparingMenu.local)
    const preparingAllocation = at(preparingSlices.grillAllocations, 0)
    const toPreparingRes = await prepareItem(preparingOrder.batch.id, preparingAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: preparingMenu.local.grill,
    })
    expect(toPreparingRes.status).toBe(200)
    const cancelPreparingRes = await prepareItem(preparingOrder.batch.id, preparingAllocation.id, {
      status: 'cancelled',
      expectedStatus: 'preparing',
      expectedRemainingQuantity: 1,
      stationId: preparingMenu.local.grill,
    })
    expect(cancelPreparingRes.status).toBe(200)
    const cancelPreparing = (await cancelPreparingRes.json()) as ItemMutationResponse
    expect(cancelPreparing.item.status).toBe('cancelled')
    expect(cancelPreparing.ticket.status).toBe('cancelled')
    const preparingRows = await kitchenRows(preparingOrder.bill.id)
    const preparingGrill = mustFind(
      preparingRows.portions,
      p => p.id === preparingSlices.grillPortion.id,
      'preparing grill portion',
    )
    expect(preparingGrill.left_screen_at).not.toBeNull()
    expect(preparingGrill.departure_reason).toBe('cancelled')
    expect(at(preparingRows.batches, 0).left_screen_at).toBeNull()
    expect(mustFind(preparingRows.allocations, a => a.id === preparingSlices.drinksAllocation.id, 'preparing drinks')
      .status).toBe('pending')

    await expectTenantBKitchenEmpty()
  })

  it('restricts cashier writes, replays identical preparation keys, and rejects changed preparation payloads with 422 (AC-036)', async () => {
    const menu = await seedMenu('IDP')
    const { bill, batch, saved } = await sendSimpleOrder(menu)
    const { local } = menu
    const { grillPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, local)
    const grillAllocation = at(grillAllocations, 0)

    await setActor(f.cashier, { role: 'cashier', mode: 'company', isOwner: false, loadPermissions: true })
    const listRes = await getBoard()
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as Array<{ id: string }>
    expect(Array.isArray(listBody)).toBe(true)
    expect(listBody.some(ticket => ticket.id === batch.id)).toBe(true)

    const deniedKey = crypto.randomUUID()
    const deniedRes = await prepareItem(batch.id, grillAllocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: local.grill,
    }, deniedKey)
    expect(deniedRes.status).toBe(403)
    expect(await deniedRes.json()).toMatchObject({ error: 'Insufficient permissions' })
    expect(await countOf(
      'select count(*)::int as count from idempotency_keys where tenant_id = $1 and key = $2',
      [f.a.tenantId, deniedKey],
    )).toBe(0)

    await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true })
    let fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === grillAllocation.id, 'grill unaffected by cashier').status)
      .toBe('pending')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks unaffected').status)
      .toBe('pending')

    const key = crypto.randomUUID()
    const payload = {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: local.grill,
    }
    const firstRes = await prepareItem(batch.id, grillAllocation.id, payload, key)
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as ItemMutationResponse
    expect(firstBody.item).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      status: 'preparing',
    })

    const replayRes = await prepareItem(batch.id, grillAllocation.id, payload, key)
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(firstBody)

    const mismatches = [
      { ...payload, stationId: local.drinks },
      { ...payload, status: 'ready' },
    ]
    for (const mismatch of mismatches) {
      const res = await prepareItem(batch.id, grillAllocation.id, mismatch, key)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'Idempotency-Key reused with a different request' })
    }

    const replayAfterConflict = await prepareItem(batch.id, grillAllocation.id, payload, key)
    expect(replayAfterConflict.status).toBe(200)
    expect(replayAfterConflict.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayAfterConflict.json()).toEqual(firstBody)

    fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === grillAllocation.id, 'grill staying preparing').status)
      .toBe('preparing')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks untouched').status)
      .toBe('pending')

    await expectTenantBKitchenEmpty()
  })

  it('prepares migrated legacy routingVersion 0 batches with omitted scope and General station while refusing non-General stations (AC-065)', async () => {
    const branch = await f.a.branch('LGC', false)
    const legacyBatchId = await seedLegacyBatch(pg, branch, f.cashier, 1)
    const local = await seedStationBranch(pg, branch)
    const rows = await kitchenRows(branch.order.id)
    expect(rows.batches).toHaveLength(1)
    expect(at(rows.batches, 0)).toMatchObject({ id: legacyBatchId, routing_version: 0 })
    expect(rows.portions).toEqual([])
    const allocation = at(rows.allocations, 0)

    const omittedRes = await prepareItem(legacyBatchId, allocation.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
    })
    expect(omittedRes.status).toBe(200)
    const omitted = (await omittedRes.json()) as ItemMutationResponse
    expect(omitted.item).toMatchObject({ id: allocation.id, status: 'preparing' })
    expect(omitted.ticket.status).toBe('preparing')
    expect(omitted.active).toBe(true)

    const generalRes = await prepareItem(legacyBatchId, allocation.id, {
      status: 'ready',
      expectedStatus: 'preparing',
      expectedRemainingQuantity: 1,
      stationId: local.general,
    })
    expect(generalRes.status).toBe(200)
    const general = (await generalRes.json()) as ItemMutationResponse
    expect(general.item).toMatchObject({ id: allocation.id, status: 'ready' })
    expect(general.ticket.status).toBe('ready')
    expect(general.active).toBe(true)

    const nonGeneralRes = await prepareItem(legacyBatchId, allocation.id, {
      status: 'served',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 1,
      stationId: local.grill,
    })
    expect(nonGeneralRes.status).toBe(409)
    expect(await nonGeneralRes.json()).toMatchObject({
      error: 'Station context required',
      code: 'KITCHEN_STATION_MISMATCH',
    })

    const absentRes = await prepareItem(legacyBatchId, crypto.randomUUID(), {
      status: 'served',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 1,
      stationId: local.grill,
    })
    expect(absentRes.status).toBe(404)
    expect(await absentRes.json()).toMatchObject({ error: 'Allocation not found' })

    const after = await kitchenRows(branch.order.id)
    expect(mustFind(after.allocations, a => a.id === allocation.id, 'legacy allocation').status).toBe('ready')
    const legacyBatch = at(after.batches, 0)
    expect(legacyBatch).toMatchObject({ id: legacyBatchId, routing_version: 0, status: 'ready' })
    expect(legacyBatch.left_screen_at).toBeNull()
    expect(after.portions).toEqual([])

    await expectTenantBKitchenEmpty()
  })
})
