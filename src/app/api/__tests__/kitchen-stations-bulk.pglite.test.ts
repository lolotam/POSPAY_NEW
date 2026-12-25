/** @jest-environment node */
import {
  assignStation,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenRows,
  pg,
  seedItem,
  sendOrder,
  setActor,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedLegacyBatch, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as listBoardRoute } from '../kitchen-orders/route'
import { GET as readTicketRoute, PUT as putKitchenOrder } from '../kitchen-orders/[id]/route'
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

interface BulkResultLine {
  itemId: string
  status: string
  quantity: number
  outcome: string
  code?: string
}

interface BulkResponse extends ScopedTicket {
  results: BulkResultLine[]
  outcome: string
}

interface ReadinessSnapshot {
  preparationRevision: number
  readyCycle: number
  readySince: boolean
  digest: string
}

interface PortionSnapshot {
  left_screen_at: Date | null
  departure_reason: string | null
  updated_at: Date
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

function updateBatch(batchId: string, data: unknown, key?: string) {
  return putKitchenOrder(kitchenRequest(`/${batchId}`, 'PUT', data, key), {
    params: Promise.resolve({ id: batchId }),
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

function getBoard(params: Record<string, string> = {}) {
  const query = new URLSearchParams(params).toString()
  return listBoardRoute(new NextRequest(`http://localhost/api/kitchen-orders${query ? `?${query}` : ''}`))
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

async function portionSnapshot(portionId: string): Promise<PortionSnapshot> {
  const result = await pg.query<PortionSnapshot>(
    `select left_screen_at, departure_reason, updated_at
       from kitchen_station_portions
      where tenant_id = $1 and id = $2`,
    [f.a.tenantId, portionId],
  )
  const row = result.rows[0]
  if (!row) throw new Error(`Missing portion ${portionId}`)
  return row
}

describe('kitchen station scoped bulk preparation (T042)', () => {
  it('advances only Grill pending and preparing lines with all_ready and leaves Drinks pending (AC-030)', async () => {
    const menu = await seedMenu('BLKA')
    const { bill, batch, saved } = await sendMixedOrder(menu)
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    expect(grillAllocations).toHaveLength(2)
    const grillOne = at(grillAllocations, 0)
    const grillTwo = at(grillAllocations, 1)

    const prepRes = await prepareItem(batch.id, grillOne.id, {
      status: 'preparing',
      expectedStatus: 'pending',
      expectedRemainingQuantity: 1,
      stationId: menu.local.grill,
    })
    expect(prepRes.status).toBe(200)

    const res = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill })
    expect(res.status).toBe(200)
    const body = (await res.json()) as BulkResponse
    expect(body.outcome).toBe('complete')
    expect(body.results).toHaveLength(2)
    expect(body.results.every(line => line.outcome === 'updated' && line.status === 'ready')).toBe(true)
    expect(body.results.map(line => line.itemId).sort()).toEqual([grillOne.id, grillTwo.id].sort())
    expect(body).toMatchObject({
      id: batch.id,
      routingVersion: 1,
      status: 'ready',
      active: true,
      totalItems: 2,
      pendingItems: 0,
      preparingItems: 0,
      readyItems: 2,
      servedItems: 0,
    })
    expect(body.items).toHaveLength(2)
    expect(body.items.every(item => item.stationPortionId === grillPortion.id)).toBe(true)
    expect(body.portions).toHaveLength(1)
    expect(at(body.portions, 0)).toMatchObject({ id: grillPortion.id, stationId: menu.local.grill })
    assertPrivacy(body, [
      menu.local.drinks,
      drinksPortion.id,
      drinksAllocation.id,
      menu.juice.id,
      'BLKA Juice',
      'no ice',
      'Drinks',
      '1.250',
      '2.500',
      '6.250',
      'cashier@kitchen-a.test',
      f.cashier,
    ])

    const fresh = await kitchenRows(bill.id)
    const batchRow = at(fresh.batches, 0)
    expect(batchRow.status).toBe('preparing')
    expect(batchRow.left_screen_at).toBeNull()
    expect(mustFind(fresh.allocations, a => a.id === grillOne.id, 'grill one row').status).toBe('ready')
    expect(mustFind(fresh.allocations, a => a.id === grillTwo.id, 'grill two row').status).toBe('ready')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks row').status).toBe('pending')
    expect(mustFind(fresh.portions, p => p.id === grillPortion.id, 'grill portion').left_screen_at).toBeNull()
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks portion').left_screen_at).toBeNull()

    const combinedRes = await getTicket(batch.id)
    expect(combinedRes.status).toBe(200)
    const combined = (await combinedRes.json()) as ScopedTicket
    expect(combined).toMatchObject({
      id: batch.id,
      status: 'preparing',
      active: true,
      totalItems: 3,
      pendingItems: 1,
      preparingItems: 0,
      readyItems: 2,
      servedItems: 0,
    })
    expect(combined.portions).toHaveLength(2)

    await expectTenantBKitchenEmpty()
  })

  it('departs Grill with scoped mark_served, makes the combined batch ready from Drinks all_ready, then completes collection once (AC-031, AC-032, 021)', async () => {
    const menu = await seedMenu('BLKB')
    const { bill, batch, saved } = await sendMixedOrder(menu)
    expect(bill.total).toBe('6.250')
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    expect(grillAllocations).toHaveLength(2)

    const grillReadyRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill })
    expect(grillReadyRes.status).toBe(200)
    expect(((await grillReadyRes.json()) as BulkResponse).outcome).toBe('complete')

    const markRes = await updateBatch(batch.id, { action: 'mark_served', stationId: menu.local.grill })
    expect(markRes.status).toBe(200)
    const markBody = (await markRes.json()) as BulkResponse
    expect(markBody.outcome).toBe('complete')
    expect(markBody.results).toHaveLength(2)
    expect(markBody.results.every(line => line.outcome === 'updated' && line.status === 'served')).toBe(true)
    expect(markBody).toMatchObject({
      id: batch.id,
      status: 'served',
      active: false,
      totalItems: 2,
      servedItems: 2,
      readyItems: 0,
    })
    expect(markBody.leftScreenAt).not.toBeNull()

    let fresh = await kitchenRows(bill.id)
    const batchAfterGrill = at(fresh.batches, 0)
    const grillRow = mustFind(fresh.portions, p => p.id === grillPortion.id, 'grill departed portion')
    const drinksRow = mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks live portion')
    expect(grillRow.left_screen_at).not.toBeNull()
    expect(grillRow.departure_reason).toBe('served')
    expect(drinksRow.left_screen_at).toBeNull()
    expect(drinksRow.departure_reason).toBeNull()
    expect(batchAfterGrill.left_screen_at).toBeNull()
    expect(batchAfterGrill.status).toBe('preparing')
    expect(fresh.allocations
      .filter(a => a.station_portion_id === grillPortion.id)
      .every(a => a.status === 'served')).toBe(true)
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks pending row').status)
      .toBe('pending')
    expect(await readinessOf(menu.branch.branchId, bill.id)).toMatchObject({
      preparationRevision: 2,
      readyCycle: 0,
      readySince: false,
    })

    const grillBoardRes = await getBoard({
      activeOnly: 'true',
      branchId: menu.branch.branchId,
      stationId: menu.local.grill,
    })
    expect(grillBoardRes.status).toBe(200)
    expect(await grillBoardRes.json()).toEqual([])

    const drinksBoardRes = await getBoard({
      activeOnly: 'true',
      branchId: menu.branch.branchId,
      stationId: menu.local.drinks,
    })
    expect(drinksBoardRes.status).toBe(200)
    const drinksBoard = (await drinksBoardRes.json()) as Array<{
      id: string
      status: string
      active: boolean
      totalItems: number
      items: Array<{ id: string; status: string }>
    }>
    expect(drinksBoard).toHaveLength(1)
    expect(at(drinksBoard, 0)).toMatchObject({
      id: batch.id,
      status: 'pending',
      active: true,
      totalItems: 1,
    })
    expect(at(drinksBoard, 0).items).toHaveLength(1)
    expect(at(drinksBoard, 0).items[0]).toMatchObject({ id: drinksAllocation.id, status: 'pending' })

    const drinksReadyRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.drinks })
    expect(drinksReadyRes.status).toBe(200)
    const drinksReady = (await drinksReadyRes.json()) as BulkResponse
    expect(drinksReady.outcome).toBe('complete')
    expect(drinksReady.results).toHaveLength(1)
    expect(at(drinksReady.results, 0)).toMatchObject({
      itemId: drinksAllocation.id,
      status: 'ready',
      outcome: 'updated',
    })
    expect(drinksReady).toMatchObject({
      id: batch.id,
      status: 'ready',
      active: true,
      totalItems: 1,
      readyItems: 1,
    })

    fresh = await kitchenRows(bill.id)
    const batchReady = at(fresh.batches, 0)
    expect(batchReady.status).toBe('ready')
    expect(batchReady.left_screen_at).toBeNull()
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks ready portion').left_screen_at)
      .toBeNull()

    const combinedReadyRes = await getTicket(batch.id)
    expect(combinedReadyRes.status).toBe(200)
    const combinedReady = (await combinedReadyRes.json()) as ScopedTicket
    expect(combinedReady).toMatchObject({
      id: batch.id,
      status: 'ready',
      active: true,
      totalItems: 3,
      pendingItems: 0,
      preparingItems: 0,
      readyItems: 1,
      servedItems: 2,
    })
    expect(combinedReady.portions).toHaveLength(2)

    const readyReadiness = await readinessOf(menu.branch.branchId, bill.id)
    expect(readyReadiness).toMatchObject({ preparationRevision: 2, readyCycle: 1, readySince: true })
    expect(readyReadiness.digest).toMatch(/^[0-9a-f]{64}$/)

    const drinksServedRes = await updateBatch(batch.id, { action: 'mark_served', stationId: menu.local.drinks })
    expect(drinksServedRes.status).toBe(200)
    const drinksServed = (await drinksServedRes.json()) as BulkResponse
    expect(drinksServed.outcome).toBe('complete')
    expect(drinksServed.results).toHaveLength(1)
    expect(at(drinksServed.results, 0)).toMatchObject({
      itemId: drinksAllocation.id,
      status: 'served',
      outcome: 'updated',
    })
    expect(drinksServed).toMatchObject({
      id: batch.id,
      status: 'served',
      active: false,
      totalItems: 1,
      servedItems: 1,
      readyItems: 0,
    })

    fresh = await kitchenRows(bill.id)
    const finalBatch = at(fresh.batches, 0)
    expect(finalBatch.left_screen_at).not.toBeNull()
    expect(finalBatch.status).toBe('served')
    const finalDrinks = mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks departed portion')
    expect(finalDrinks.left_screen_at).not.toBeNull()
    expect(finalDrinks.departure_reason).toBe('served')
    expect(fresh.allocations.every(a => a.status === 'served')).toBe(true)

    const servedReadiness = await readinessOf(menu.branch.branchId, bill.id)
    expect(servedReadiness).toMatchObject({ preparationRevision: 3, readyCycle: 1, readySince: false })
    expect(servedReadiness.digest).toMatch(/^[0-9a-f]{64}$/)
    expect(servedReadiness.digest).not.toBe(readyReadiness.digest)

    const collections = await collectionsOf(bill.id)
    expect(collections).toHaveLength(1)
    expect(at(collections, 0)).toMatchObject({
      source: 'kds',
      payment_checked: null,
      handed_by: f.cashier,
      preparation_revision: 2,
    })
    const collectionItems = await collectionItemsOf(bill.id)
    expect(collectionItems).toHaveLength(3)
    expect(collectionItems.map(row => row.kitchen_order_item_id).sort()).toEqual(
      [...grillAllocations.map(a => a.id), drinksAllocation.id].sort(),
    )
    expect(new Set(collectionItems.map(row => row.kitchen_order_item_id)).size).toBe(3)
    expect(collectionItems.every(row => row.covered_quantity === 1)).toBe(true)
    expect(await countOf(
      'select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)
    expect(await orderTotal(bill.id)).toBe('6.250')

    const combinedServed = (await (await getTicket(batch.id)).json()) as ScopedTicket
    expect(combinedServed).toMatchObject({ id: batch.id, status: 'served', active: false })
    expect(combinedServed.leftScreenAt).not.toBeNull()

    await expectTenantBKitchenEmpty()
  })

  it('records a partial bulk failure in the idempotency cache and retries only the failed line after trigger removal (AC-035)', async () => {
    const menu = await seedMenu('BLKC')
    const { bill, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: menu.shift.id,
      items: [
        { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'one' },
        { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'two' },
        { itemId: menu.burger.id, quantity: 1, unitPrice: '2.500', notes: 'three' },
      ],
    })
    expect(bill.total).toBe('7.500')
    expect(saved.portions).toHaveLength(1)
    const grillPortion = mustFind(saved.portions, p => p.station_id === menu.local.grill, 'grill portion')
    const grillAllocations = saved.allocations.filter(a => a.station_portion_id === grillPortion.id)
    expect(grillAllocations).toHaveLength(3)
    const failedAllocation = mustFind(
      grillAllocations,
      a => a.restaurant_order_item_id === at(bill.items, 2).id,
      'failed allocation',
    )
    const successfulAllocations = grillAllocations.filter(a => a.id !== failedAllocation.id)
    expect(successfulAllocations).toHaveLength(2)

    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    const functionName = `tmp_fail_ready_${suffix}`
    const triggerName = `tmp_fail_ready_trg_${suffix}`
    const key = crypto.randomUUID()
    try {
      await pg.exec(
        `create or replace function ${functionName}() returns trigger language plpgsql as $$
         begin
           if new.status = 'ready' and new.id = '${failedAllocation.id}' then
             raise exception 'retry line';
           end if;
           return new;
         end $$`,
      )
      await pg.exec(
        `create trigger ${triggerName} before update on kitchen_order_items
           for each row execute function ${functionName}()`,
      )

      const firstRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill }, key)
      expect(firstRes.status).toBe(200)
      const firstBody = (await firstRes.json()) as BulkResponse
      expect(firstBody.outcome).toBe('partial')
      expect(firstBody.results).toHaveLength(3)
      expect(firstBody.results.filter(line => line.outcome === 'updated')).toHaveLength(2)
      expect(mustFind(firstBody.results, line => line.itemId === failedAllocation.id, 'failed result'))
        .toMatchObject({
          itemId: failedAllocation.id,
          status: 'pending',
          quantity: 1,
          outcome: 'failed',
          code: 'KITCHEN_LINE_UPDATE_FAILED',
        })
      expect(firstBody).toMatchObject({
        id: batch.id,
        status: 'preparing',
        active: true,
        totalItems: 3,
        pendingItems: 1,
        readyItems: 2,
      })

      const afterFirst = await kitchenRows(bill.id)
      expect(mustFind(afterFirst.allocations, a => a.id === failedAllocation.id, 'failed row').status)
        .toBe('pending')
      for (const allocation of successfulAllocations) {
        expect(mustFind(afterFirst.allocations, a => a.id === allocation.id, 'ready row').status)
          .toBe('ready')
      }

      const replayRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill }, key)
      expect(replayRes.status).toBe(200)
      expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
      expect(await replayRes.json()).toEqual(firstBody)
      const afterReplay = await kitchenRows(bill.id)
      expect(mustFind(afterReplay.allocations, a => a.id === failedAllocation.id, 'failed replay row').status)
        .toBe('pending')
    } finally {
      await pg.exec(
        `drop trigger if exists ${triggerName} on kitchen_order_items;
         drop function if exists ${functionName}();`,
      )
    }

    const retryRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill })
    expect(retryRes.status).toBe(200)
    const retryBody = (await retryRes.json()) as BulkResponse
    expect(retryBody.outcome).toBe('complete')
    expect(retryBody.results).toHaveLength(3)
    expect(retryBody.results.filter(line => line.outcome === 'skipped')).toHaveLength(2)
    expect(mustFind(retryBody.results, line => line.itemId === failedAllocation.id, 'retry updated result'))
      .toMatchObject({
        itemId: failedAllocation.id,
        status: 'ready',
        quantity: 1,
        outcome: 'updated',
      })
    for (const allocation of successfulAllocations) {
      expect(mustFind(retryBody.results, line => line.itemId === allocation.id, 'retry skipped result'))
        .toMatchObject({
          itemId: allocation.id,
          status: 'ready',
          quantity: 1,
          outcome: 'skipped',
        })
    }
    expect(retryBody).toMatchObject({
      id: batch.id,
      status: 'ready',
      active: true,
      totalItems: 3,
      pendingItems: 0,
      preparingItems: 0,
      readyItems: 3,
    })

    const afterRetry = await kitchenRows(bill.id)
    expect(afterRetry.allocations.every(a => a.status === 'ready')).toBe(true)
    expect(await countOf(
      `select count(*)::int as count from idempotency_keys where tenant_id = $1 and scope = $2 and key = $3`,
      [f.a.tenantId, 'kitchen.all_ready', key],
    )).toBe(1)

    await expectTenantBKitchenEmpty()
  })

  it('preserves the departed Grill portion and its evidence while allStations all_ready and mark_served target live Drinks only (AC-105)', async () => {
    const menu = await seedMenu('BLKD')
    const { bill, batch, saved } = await sendMixedOrder(menu)
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    const grillAllocationIds = grillAllocations.map(a => a.id)

    const readyRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill })
    expect(readyRes.status).toBe(200)
    const serveRes = await updateBatch(batch.id, { action: 'mark_served', stationId: menu.local.grill })
    expect(serveRes.status).toBe(200)
    expect(((await serveRes.json()) as BulkResponse).status).toBe('served')

    const departedGrill = await portionSnapshot(grillPortion.id)
    expect(departedGrill.left_screen_at).not.toBeNull()
    expect(departedGrill.departure_reason).toBe('served')
    const departedGrillLeftAt = departedGrill.left_screen_at?.getTime()
    const departedGrillUpdatedAt = departedGrill.updated_at.getTime()
    expect(departedGrillLeftAt).toBeGreaterThan(0)

    const beforeAll = await kitchenRows(bill.id)
    expect(at(beforeAll.batches, 0).left_screen_at).toBeNull()
    expect(at(beforeAll.batches, 0).status).toBe('preparing')
    expect(mustFind(beforeAll.portions, p => p.id === drinksPortion.id, 'drinks live portion').left_screen_at)
      .toBeNull()
    expect(mustFind(beforeAll.allocations, a => a.id === drinksAllocation.id, 'drinks pending row').status)
      .toBe('pending')

    const omittedRes = await updateBatch(batch.id, { action: 'all_ready' })
    expect(omittedRes.status).toBe(409)
    expect(await omittedRes.json()).toMatchObject({
      error: 'Station context required',
      code: 'KITCHEN_STATION_MISMATCH',
    })

    const bothRes = await updateBatch(batch.id, {
      action: 'all_ready',
      stationId: menu.local.drinks,
      allStations: true,
    })
    expect(bothRes.status).toBe(400)

    const allReadyRes = await updateBatch(batch.id, { action: 'all_ready', allStations: true })
    expect(allReadyRes.status).toBe(200)
    const allReadyBody = (await allReadyRes.json()) as BulkResponse
    expect(allReadyBody.outcome).toBe('complete')
    expect(allReadyBody.results).toHaveLength(1)
    expect(at(allReadyBody.results, 0)).toMatchObject({
      itemId: drinksAllocation.id,
      status: 'ready',
      outcome: 'updated',
    })
    expect(allReadyBody.results.every(line => !grillAllocationIds.includes(line.itemId))).toBe(true)
    expect(allReadyBody).toMatchObject({
      id: batch.id,
      status: 'ready',
      active: true,
      totalItems: 3,
      readyItems: 1,
      servedItems: 2,
    })

    const grillAfterReady = await portionSnapshot(grillPortion.id)
    expect(grillAfterReady.left_screen_at?.getTime()).toBe(departedGrillLeftAt)
    expect(grillAfterReady.departure_reason).toBe('served')
    expect(grillAfterReady.updated_at.getTime()).toBe(departedGrillUpdatedAt)

    const allServedRes = await updateBatch(batch.id, { action: 'mark_served', allStations: true })
    expect(allServedRes.status).toBe(200)
    const allServedBody = (await allServedRes.json()) as BulkResponse
    expect(allServedBody.outcome).toBe('complete')
    expect(allServedBody.results).toHaveLength(1)
    expect(at(allServedBody.results, 0)).toMatchObject({
      itemId: drinksAllocation.id,
      status: 'served',
      outcome: 'updated',
    })
    expect(allServedBody.results.every(line => !grillAllocationIds.includes(line.itemId))).toBe(true)
    expect(allServedBody).toMatchObject({
      id: batch.id,
      status: 'served',
      active: false,
      totalItems: 3,
      readyItems: 0,
      servedItems: 3,
    })
    expect(allServedBody.leftScreenAt).not.toBeNull()

    const grillAfterServed = await portionSnapshot(grillPortion.id)
    expect(grillAfterServed.left_screen_at?.getTime()).toBe(departedGrillLeftAt)
    expect(grillAfterServed.departure_reason).toBe('served')
    expect(grillAfterServed.updated_at.getTime()).toBe(departedGrillUpdatedAt)
    const drinksSnapshot = await portionSnapshot(drinksPortion.id)
    expect(drinksSnapshot.left_screen_at).not.toBeNull()
    expect(drinksSnapshot.departure_reason).toBe('served')
    const finalRows = await kitchenRows(bill.id)
    expect(at(finalRows.batches, 0).left_screen_at).not.toBeNull()
    expect(finalRows.allocations.every(a => a.status === 'served')).toBe(true)

    await expectTenantBKitchenEmpty()
  })

  it('refuses cashier writes, deactivated or departed stations, unknown stations, and station/scope idempotency mismatches (AC-036, AC-064, AC-106)', async () => {
    const menu = await seedMenu('BLKE')
    const { bill, batch, saved } = await sendSimpleOrder(menu)
    const { grillPortion, drinksPortion, grillAllocations, drinksAllocation } = sliceOrder(saved, menu.local)
    const grillAllocation = at(grillAllocations, 0)

    await setActor(f.cashier, { role: 'cashier', mode: 'company', isOwner: false, loadPermissions: true })
    const deniedRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill })
    expect(deniedRes.status).toBe(403)
    expect(await deniedRes.json()).toMatchObject({ error: 'Insufficient permissions' })
    await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true })
    let fresh = await kitchenRows(bill.id)
    expect(mustFind(fresh.allocations, a => a.id === grillAllocation.id, 'grill unchanged').status)
      .toBe('pending')

    const inactiveMenu = await seedMenu('BLKF')
    const inactiveOrder = await sendSimpleOrder(inactiveMenu)
    const inactiveSlices = sliceOrder(inactiveOrder.saved, inactiveMenu.local)
    await pg.query('update kitchen_stations set is_active = false where tenant_id = $1 and id = $2', [
      f.a.tenantId,
      inactiveMenu.local.grill,
    ])
    for (const body of [
      { action: 'all_ready', stationId: inactiveMenu.local.grill },
      { action: 'all_ready', allStations: true },
    ]) {
      const res = await updateBatch(inactiveOrder.batch.id, body)
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({
        error: 'Kitchen station inactive',
        code: 'KITCHEN_STATION_INACTIVE',
      })
    }
    const inactiveRows = await kitchenRows(inactiveOrder.bill.id)
    expect(inactiveRows.allocations.every(a => a.status === 'pending')).toBe(true)
    expect(mustFind(inactiveRows.allocations, a => a.id === inactiveSlices.drinksAllocation.id, 'inactive drinks')
      .status).toBe('pending')

    const departedMenu = await seedMenu('BLKG')
    const departedOrder = await sendSimpleOrder(departedMenu)
    const departedSlices = sliceOrder(departedOrder.saved, departedMenu.local)
    expect((await updateBatch(departedOrder.batch.id, {
      action: 'all_ready',
      stationId: departedMenu.local.grill,
    })).status).toBe(200)
    expect((await updateBatch(departedOrder.batch.id, {
      action: 'mark_served',
      stationId: departedMenu.local.grill,
    })).status).toBe(200)
    for (const action of ['all_ready', 'mark_served'] as const) {
      const res = await updateBatch(departedOrder.batch.id, { action, stationId: departedMenu.local.grill })
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ error: 'Ticket inactive' })
    }
    const departedRows = await kitchenRows(departedOrder.bill.id)
    expect(mustFind(departedRows.allocations, a => a.id === departedSlices.drinksAllocation.id, 'departed drinks')
      .status).toBe('pending')

    const foreignBranch = await f.b.branch('BLKT', false)
    const foreignStations = await seedStationBranch(pg, foreignBranch)
    for (const stationId of [crypto.randomUUID(), stations.grill, foreignStations.grill]) {
      const res = await updateBatch(batch.id, { action: 'all_ready', stationId })
      expect(res.status).toBe(404)
      const body = (await res.json()) as Record<string, unknown>
      expect(body).toMatchObject({ error: 'Kitchen station not found', code: 'KITCHEN_STATION_NOT_FOUND' })
      expect(JSON.stringify(body)).not.toContain(foreignBranch.branchId)
      expect(JSON.stringify(body)).not.toContain(foreignStations.grill)
    }

    const key = crypto.randomUUID()
    const firstRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill }, key)
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as BulkResponse
    expect(firstBody.outcome).toBe('complete')
    expect(firstBody).toMatchObject({ id: batch.id, status: 'ready', active: true, totalItems: 1 })

    const mismatches: Array<Record<string, unknown>> = [
      { action: 'all_ready', stationId: menu.local.drinks },
      { action: 'all_ready', allStations: true },
    ]
    for (const mismatch of mismatches) {
      const res = await updateBatch(batch.id, mismatch, key)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'Idempotency-Key reused with a different request' })
    }

    const replayRes = await updateBatch(batch.id, { action: 'all_ready', stationId: menu.local.grill }, key)
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(firstBody)

    fresh = await kitchenRows(bill.id)
    const batchRow = at(fresh.batches, 0)
    expect(batchRow.status).toBe('preparing')
    expect(batchRow.left_screen_at).toBeNull()
    expect(mustFind(fresh.allocations, a => a.id === grillAllocation.id, 'grill ready row').status)
      .toBe('ready')
    expect(mustFind(fresh.allocations, a => a.id === drinksAllocation.id, 'drinks pending row').status)
      .toBe('pending')
    expect(mustFind(fresh.portions, p => p.id === grillPortion.id, 'grill live portion').left_screen_at)
      .toBeNull()
    expect(mustFind(fresh.portions, p => p.id === drinksPortion.id, 'drinks live portion').left_screen_at)
      .toBeNull()

    await expectTenantBKitchenEmpty()
  })

  it('applies legacy routingVersion 0 bulk all_ready and mark_served with omitted scope (AC-065)', async () => {
    const branch = await f.a.branch('LGB', false)
    const legacyBatchId = await seedLegacyBatch(pg, branch, f.cashier, 1)
    await seedStationBranch(pg, branch)
    const rows = await kitchenRows(branch.order.id)
    expect(rows.batches).toHaveLength(1)
    expect(at(rows.batches, 0)).toMatchObject({ id: legacyBatchId, routing_version: 0 })
    expect(rows.portions).toEqual([])
    const allocation = at(rows.allocations, 0)

    const readyRes = await updateBatch(legacyBatchId, { action: 'all_ready' })
    expect(readyRes.status).toBe(200)
    const readyBody = (await readyRes.json()) as BulkResponse
    expect(readyBody.outcome).toBe('complete')
    expect(readyBody.results).toHaveLength(1)
    expect(at(readyBody.results, 0)).toMatchObject({
      itemId: allocation.id,
      status: 'ready',
      outcome: 'updated',
    })
    expect(readyBody).toMatchObject({
      id: legacyBatchId,
      routingVersion: 0,
      status: 'ready',
      active: true,
      totalItems: 1,
      readyItems: 1,
      leftScreenAt: null,
    })
    const afterReady = await kitchenRows(branch.order.id)
    expect(mustFind(afterReady.allocations, a => a.id === allocation.id, 'legacy ready allocation').status)
      .toBe('ready')
    expect(at(afterReady.batches, 0)).toMatchObject({ status: 'ready', left_screen_at: null })

    const servedRes = await updateBatch(legacyBatchId, { action: 'mark_served' })
    expect(servedRes.status).toBe(200)
    const servedBody = (await servedRes.json()) as BulkResponse
    expect(servedBody.outcome).toBe('complete')
    expect(servedBody.results).toHaveLength(1)
    expect(at(servedBody.results, 0)).toMatchObject({
      itemId: allocation.id,
      status: 'served',
      outcome: 'updated',
    })
    expect(servedBody).toMatchObject({
      id: legacyBatchId,
      routingVersion: 0,
      status: 'served',
      active: false,
      leftScreenAt: expect.any(String),
    })
    const afterServed = await kitchenRows(branch.order.id)
    expect(mustFind(afterServed.allocations, a => a.id === allocation.id, 'legacy served allocation').status)
      .toBe('served')
    expect(at(afterServed.batches, 0).status).toBe('served')
    expect(at(afterServed.batches, 0).left_screen_at).not.toBeNull()
    expect(afterServed.portions).toEqual([])

    await expectTenantBKitchenEmpty()
  })
})
