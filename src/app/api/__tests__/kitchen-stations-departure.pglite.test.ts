/** @jest-environment node */
import {
  assignStation,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenRows,
  mockPublication,
  pg,
  seedItem,
  sendOrder,
  setActor,
} from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as listBoardRoute } from '../kitchen-orders/route'
import { GET as readTicketRoute, PUT as updateKitchenOrderRoute } from '../kitchen-orders/[id]/route'

type OrderType = 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'

interface CreatedOrder {
  id: string
  branchId: string
  orderNo: string
  orderType: OrderType
  total: string
  updatedAt: string
  items: Array<{ id: string; itemId: string | null; notes: string | null }>
}

interface SendResult {
  order: CreatedOrder
  batch: { id: string; batchNo: number | null; routingVersion: number } | null
  sentQuantity: number
}

interface BoardModifier {
  id: string
  name: string
  [key: string]: unknown
}

interface BoardItem {
  id: string
  kitchenOrderId: string
  restaurantOrderItemId: string
  stationPortionId: string | null
  itemName: string
  quantity: number
  submittedQuantity: number | null
  remainingQuantity: number
  voidedQuantity: number
  modifiers: BoardModifier[]
  notes: string | null
  status: string
}

interface BoardPortion {
  id: string
  stationId: string
  stationName: string
  stationNameAr: string
  leftScreenAt: string | null
  departureReason: string | null
}

interface BoardTicket {
  id: string
  restaurantOrderId: string
  branchId: string
  orderNo: string
  orderType: OrderType
  batchNo: number | null
  routingVersion: number
  status: string
  active: boolean
  paid: boolean
  createdAt: string
  updatedAt: string
  leftScreenAt: string | null
  totalItems: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
  items: BoardItem[]
  portions: BoardPortion[]
}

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

function boardUrl(params: Record<string, string>) {
  const search = new URLSearchParams(params)
  return `http://localhost/api/kitchen-orders?${search.toString()}`
}

function getBoard(params: Record<string, string>) {
  return listBoardRoute(new NextRequest(boardUrl(params)))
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

function assertBoardPrivacy(payload: unknown, forbiddenValues: readonly string[] = []) {
  expect(collectForbiddenKeys(payload)).toEqual([])
  const textValues = collectStringValues(payload)
  for (const forbidden of forbiddenValues) {
    expect(textValues.some(value => value.includes(forbidden))).toBe(false)
  }
}

function assertValidIsoTimestamp(value: unknown) {
  expect(typeof value).toBe('string')
  expect(Number.isNaN(Date.parse(value as string))).toBe(false)
}

async function createAndSend(input: Parameters<typeof createOrder>[0]) {
  const createRes = await createOrder(input)
  expect(createRes.status).toBe(200)
  const bill = (await createRes.json()) as CreatedOrder
  const sendRes = await sendOrder(bill.id, bill.updatedAt)
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as SendResult
  if (!sent.batch) throw new Error('Expected a kitchen batch')
  const saved = await kitchenRows(bill.id)
  return { bill, sent, batch: sent.batch, saved }
}

async function markOrderPaid(
  tenantId: string,
  branchId: string,
  orderId: string,
  amount: string,
  customerName: string,
  saleNote: string,
) {
  const saleId = crypto.randomUUID()
  const invoiceNo = `INV-BLP-${saleId.slice(0, 8)}`
  await pg.query(
    `insert into sales (
       id, tenant_id, branch_id, invoice_no, restaurant_order_id, customer_name,
       subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
       status, is_return, notes, created_by
     ) values ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', $7, $7, 'knet', 'completed', false, $8, $9)`,
    [saleId, tenantId, branchId, invoiceNo, orderId, customerName, amount, saleNote, f.cashier],
  )
  await pg.query(
    `update restaurant_orders set sale_id = $1 where tenant_id = $2 and id = $3`,
    [saleId, tenantId, orderId],
  )
  return { saleId, invoiceNo }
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

function putTicket(id: string, data: unknown, key?: string) {
  return updateKitchenOrderRoute(kitchenRequest('/' + id, 'PUT', data, key), {
    params: Promise.resolve({ id }),
  })
}

function getTicket(id: string) {
  return readTicketRoute(new NextRequest(`http://localhost/api/kitchen-orders/${id}`), {
    params: Promise.resolve({ id }),
  })
}

async function countRows(sql: string, params: unknown[]) {
  const result = await pg.query<{ count: number }>(sql, params)
  return result.rows[0]?.count ?? -1
}

describe('kitchen station scoped paid dismissal (T043 / US4)', () => {
  it('dismisses only the scoped paid station portion while keeping items pending and sibling work live (AC-074, FR-045)', async () => {
    const branch = await f.a.branch('BLP', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'BLP-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Bump Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Bump Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })

    const { bill, batch, saved } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    expect(batch.routingVersion).toBe(1)
    const grillPortion = mustFind(saved.portions, p => p.station_id === local.grill, 'grill portion')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === local.drinks, 'drinks portion')
    const grillAllocation = mustFind(
      saved.allocations,
      a => a.station_portion_id === grillPortion.id,
      'grill allocation',
    )

    await markOrderPaid(f.a.tenantId, branch.branchId, bill.id, '3.750', 'Bump Guest', 'SALE-NOTE-DISMISS')
    expect(await countRows(
      'select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(1)

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    const res = await putTicket(batch.id, { action: 'bump', stationId: local.grill })
    expect(res.status).toBe(200)
    const body = (await res.json()) as BoardTicket
    expect(body).toMatchObject({
      id: batch.id,
      restaurantOrderId: bill.id,
      branchId: branch.branchId,
      routingVersion: 1,
      active: false,
    })
    expect(body.leftScreenAt).not.toBeNull()
    assertValidIsoTimestamp(body.leftScreenAt)
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      itemName: 'Bump Burger',
      status: 'pending',
      remainingQuantity: 1,
    })
    expect(body.portions).toHaveLength(1)
    expect(body.portions[0]).toMatchObject({
      id: grillPortion.id,
      stationId: local.grill,
      departureReason: 'dismissed',
    })
    expect(body.portions[0].leftScreenAt).not.toBeNull()
    assertBoardPrivacy(body, [
      local.drinks,
      drinksPortion.id,
      'Bump Juice',
      'no ice',
      '2.500',
      '1.250',
      '3.750',
      'SALE-NOTE-DISMISS',
      'cashier@kitchen-a.test',
      'colleague@kitchen-a.test',
    ])

    const rowsAfter = await kitchenRows(bill.id)
    expect(rowsAfter.batches).toHaveLength(1)
    expect(rowsAfter.batches[0].left_screen_at).toBeNull()
    const grillRow = mustFind(rowsAfter.portions, p => p.id === grillPortion.id, 'grill portion row')
    const drinksRow = mustFind(rowsAfter.portions, p => p.id === drinksPortion.id, 'drinks portion row')
    expect(grillRow.left_screen_at).not.toBeNull()
    expect(grillRow.departure_reason).toBe('dismissed')
    expect(drinksRow.left_screen_at).toBeNull()
    expect(drinksRow.departure_reason).toBeNull()
    expect(rowsAfter.allocations.every(a => a.status === 'pending')).toBe(true)
    expect(mustFind(rowsAfter.allocations, a => a.id === grillAllocation.id, 'grill alloc row').status)
      .toBe('pending')

    const grillBoardRes = await getBoard({
      activeOnly: 'true',
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(grillBoardRes.status).toBe(200)
    expect(await grillBoardRes.json()).toEqual([])

    const drinksBoardRes = await getBoard({
      activeOnly: 'true',
      branchId: branch.branchId,
      stationId: local.drinks,
    })
    expect(drinksBoardRes.status).toBe(200)
    const drinksBoard = (await drinksBoardRes.json()) as BoardTicket[]
    expect(drinksBoard).toHaveLength(1)
    expect(drinksBoard[0]).toMatchObject({ id: batch.id, active: true, totalItems: 1 })
    expect(drinksBoard[0].items.map(item => item.itemName)).toEqual(['Bump Juice'])
    assertBoardPrivacy(drinksBoard, [
      local.grill,
      grillPortion.id,
      grillAllocation.id,
      'Bump Burger',
      'no onion',
      '2.500',
      '1.250',
      '3.750',
      'SALE-NOTE-DISMISS',
    ])

    expect(await countRows(
      'select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(1)
    expect(await countRows(
      'select count(*)::int as count from restaurant_customer_collection_items where tenant_id = $1 and order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)
    expect(await countRows(
      'select count(*)::int as count from restaurant_customer_collections where tenant_id = $1 and order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)
    const readiness = await pg.query<{ ready_cycle: number; ready_since: Date | null }>(
      `select ready_cycle::int as ready_cycle, ready_since
       from restaurant_customer_display_readiness
       where tenant_id = $1 and branch_id = $2 and order_id = $3`,
      [f.a.tenantId, branch.branchId, bill.id],
    )
    expect(readiness.rows).toHaveLength(1)
    expect(readiness.rows[0].ready_cycle).toBe(0)
    expect(readiness.rows[0].ready_since).toBeNull()

    const drinksReadyRes = await putTicket(batch.id, { action: 'all_ready', stationId: local.drinks })
    expect(drinksReadyRes.status).toBe(200)
    const readinessAfterDrinksReady = await pg.query<{ ready_cycle: number; ready_since: Date | null }>(
      `select ready_cycle::int as ready_cycle, ready_since
       from restaurant_customer_display_readiness
       where tenant_id = $1 and branch_id = $2 and order_id = $3`,
      [f.a.tenantId, branch.branchId, bill.id],
    )
    expect(readinessAfterDrinksReady.rows).toHaveLength(1)
    expect(readinessAfterDrinksReady.rows[0].ready_cycle).toBe(1)
    expect(readinessAfterDrinksReady.rows[0].ready_since).not.toBeNull()

    const afterDrinksReady = await kitchenRows(bill.id)
    expect(mustFind(
      afterDrinksReady.allocations,
      a => a.id === grillAllocation.id,
      'dismissed grill allocation after drinks ready',
    ).status).toBe('pending')
    expect(mustFind(
      afterDrinksReady.portions,
      p => p.id === grillPortion.id,
      'dismissed grill portion after drinks ready',
    ).departure_reason).toBe('dismissed')
    expect(await countRows(
      'select count(*)::int as count from restaurant_customer_collection_items where tenant_id = $1 and order_id = $2',
      [f.a.tenantId, bill.id],
    )).toBe(0)

    const combinedRes = await getTicket(batch.id)
    expect(combinedRes.status).toBe(200)
    const combinedReady = (await combinedRes.json()) as BoardTicket
    expect(combinedReady.status).toBe('ready')
    expect(combinedReady.active).toBe(true)
    expect(combinedReady.pendingItems).toBe(0)
    expect(combinedReady.preparingItems).toBe(0)
    expect(combinedReady.readyItems).toBe(1)
    expect(combinedReady.servedItems).toBe(0)
    expect(combinedReady.items.map(item => item.id)).toContain(grillAllocation.id)
    const fresh = await kitchenRows(bill.id)
    expect(fresh.batches[0].status).toBe('ready')
    expect(fresh.batches[0].left_screen_at).toBeNull()
  })

  it('makes scoped bump idempotent and preserves served departures when all stations dismiss the rest (ksp_preserve, FR-045)', async () => {
    const branch = await f.a.branch('BLQ', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'BLQ-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Rebump Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Rebump Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })

    const first = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    await markOrderPaid(f.a.tenantId, branch.branchId, first.bill.id, '3.750', 'Rebump Guest', 'SALE-REBUMP')
    const grillPortion = mustFind(first.saved.portions, p => p.station_id === local.grill, 'rebump grill portion')
    const drinksPortion = mustFind(first.saved.portions, p => p.station_id === local.drinks, 'rebump drinks portion')

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    const firstRes = await putTicket(first.batch.id, { action: 'bump', stationId: local.grill })
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as BoardTicket
    expect(firstBody.active).toBe(false)
    expect(firstBody.leftScreenAt).not.toBeNull()
    const firstLeftAt = firstBody.leftScreenAt
    const rowsAfterFirst = await kitchenRows(first.bill.id)
    expect(rowsAfterFirst.batches[0].left_screen_at).toBeNull()
    const grillFirst = mustFind(rowsAfterFirst.portions, p => p.id === grillPortion.id, 'grill first row')
    const drinksFirst = mustFind(rowsAfterFirst.portions, p => p.id === drinksPortion.id, 'drinks first row')
    expect(grillFirst.left_screen_at).not.toBeNull()
    expect(grillFirst.departure_reason).toBe('dismissed')
    expect(drinksFirst.left_screen_at).toBeNull()

    mockPublication.mockClear()
    const rebumpRes = await putTicket(first.batch.id, { action: 'bump', stationId: local.grill })
    expect(rebumpRes.status).toBe(200)
    const rebumpBody = (await rebumpRes.json()) as BoardTicket
    expect(rebumpBody.active).toBe(false)
    expect(rebumpBody.leftScreenAt).toBe(firstLeftAt)
    expect(rebumpBody.portions).toHaveLength(1)
    expect(rebumpBody.portions[0]).toMatchObject({
      id: grillPortion.id,
      departureReason: 'dismissed',
      leftScreenAt: firstLeftAt,
    })
    expect(rebumpBody.items.every(item => item.status === 'pending')).toBe(true)
    expect(mockPublication).not.toHaveBeenCalled()
    const rowsAfterRebump = await kitchenRows(first.bill.id)
    const grillRebump = mustFind(rowsAfterRebump.portions, p => p.id === grillPortion.id, 'grill rebump row')
    expect(grillRebump.left_screen_at?.getTime()).toBe(grillFirst.left_screen_at?.getTime())
    expect(grillRebump.updated_at.getTime()).toBe(grillFirst.updated_at.getTime())
    expect(grillRebump.departure_reason).toBe('dismissed')
    expect(rowsAfterRebump.batches[0].left_screen_at).toBeNull()

    // Fresh mixed batch: Grill departs through mark_served, then allStations dismisses Drinks only.
    const secondBranch = await f.a.branch('BLR', false)
    const secondLocal = await seedStationBranch(pg, secondBranch)
    const secondShift = await secondBranch.open(f.cashier, 'BLR-1')
    const secondBurger = await seedItem(f.a.tenantId, { name: 'Serve Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, secondBranch.branchId, secondLocal.grill, { itemId: secondBurger.id })
    const secondJuice = await seedItem(f.a.tenantId, {
      name: 'Serve Juice',
      sellingPrice: '1.250',
      categoryId: secondLocal.category,
    })
    const second = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: secondShift.id,
      items: [
        { itemId: secondBurger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: secondJuice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    await markOrderPaid(
      f.a.tenantId,
      secondBranch.branchId,
      second.bill.id,
      '3.750',
      'Serve Guest',
      'SALE-SERVE',
    )
    const secondGrill = mustFind(second.saved.portions, p => p.station_id === secondLocal.grill, 'serve grill')
    const secondDrinks = mustFind(second.saved.portions, p => p.station_id === secondLocal.drinks, 'serve drinks')

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    const readyRes = await putTicket(second.batch.id, { action: 'all_ready', stationId: secondLocal.grill })
    expect(readyRes.status).toBe(200)
    const serveRes = await putTicket(second.batch.id, { action: 'mark_served', stationId: secondLocal.grill })
    expect(serveRes.status).toBe(200)
    const serveBody = (await serveRes.json()) as BoardTicket
    expect(serveBody.leftScreenAt).not.toBeNull()
    const grillLeftAt = serveBody.leftScreenAt
    assertValidIsoTimestamp(grillLeftAt)
    const afterServe = await kitchenRows(second.bill.id)
    const grillServed = mustFind(afterServe.portions, p => p.id === secondGrill.id, 'served grill row')
    expect(grillServed.departure_reason).toBe('served')
    expect(grillServed.left_screen_at).not.toBeNull()
    expect(afterServe.batches[0].left_screen_at).toBeNull()
    const servedStamp = grillServed.left_screen_at?.toISOString()

    const bumpRes = await putTicket(second.batch.id, { action: 'bump', allStations: true })
    expect(bumpRes.status).toBe(200)
    const bumped = (await bumpRes.json()) as BoardTicket
    expect(bumped.active).toBe(false)
    expect(bumped.leftScreenAt).not.toBeNull()
    assertValidIsoTimestamp(bumped.leftScreenAt)
    expect(bumped.portions).toHaveLength(2)
    const grillAfter = mustFind(bumped.portions, p => p.id === secondGrill.id, 'grill after allStations')
    const drinksAfter = mustFind(bumped.portions, p => p.id === secondDrinks.id, 'drinks after allStations')
    expect(grillAfter.departureReason).toBe('served')
    expect(grillAfter.leftScreenAt).toBe(grillLeftAt)
    expect(drinksAfter.departureReason).toBe('dismissed')
    expect(drinksAfter.leftScreenAt).not.toBeNull()
    assertBoardPrivacy(bumped, [
      '2.500',
      '1.250',
      '3.750',
      'SALE-SERVE',
      'cashier@kitchen-a.test',
      'colleague@kitchen-a.test',
    ])

    const finalRows = await kitchenRows(second.bill.id)
    const finalGrill = mustFind(finalRows.portions, p => p.id === secondGrill.id, 'final grill row')
    const finalDrinks = mustFind(finalRows.portions, p => p.id === secondDrinks.id, 'final drinks row')
    expect(finalGrill.left_screen_at?.toISOString()).toBe(servedStamp)
    expect(finalGrill.departure_reason).toBe('served')
    expect(finalDrinks.left_screen_at).not.toBeNull()
    expect(finalDrinks.departure_reason).toBe('dismissed')
    expect(finalRows.batches[0].left_screen_at).not.toBeNull()
    const batchIso = await pg.query<{ left_screen_iso: string | null }>(
      `select to_char(left_screen_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as left_screen_iso
       from kitchen_orders where tenant_id = $1 and id = $2`,
      [f.a.tenantId, second.batch.id],
    )
    expect(batchIso.rows[0]?.left_screen_iso).toBe(bumped.leftScreenAt)
  })

  it('enforces paid, permission, station scope and inactive-station guards and defers resolve_delivery (AC-036, AC-106, AC-064)', async () => {
    const branch = await f.a.branch('BLS', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'BLS-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Guard Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Guard Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })
    const { bill, batch } = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    const unpaidRes = await putTicket(batch.id, { action: 'bump', stationId: local.grill })
    expect(unpaidRes.status).toBe(409)
    expect(await unpaidRes.json()).toMatchObject({ error: 'Paid ticket required' })
    const unpaidRows = await kitchenRows(bill.id)
    expect(unpaidRows.batches[0].left_screen_at).toBeNull()
    expect(unpaidRows.portions.every(p => p.left_screen_at === null)).toBe(true)

    await setActor(f.cashier, { role: 'cashier', mode: 'company', isOwner: false, loadPermissions: true })
    const cashierRead = await getBoard({
      activeOnly: 'true',
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(cashierRead.status).toBe(200)
    const cashierWrite = await putTicket(batch.id, { action: 'bump', stationId: local.grill })
    expect(cashierWrite.status).toBe(403)
    expect(await cashierWrite.json()).toMatchObject({ error: 'Insufficient permissions' })

    await markOrderPaid(f.a.tenantId, branch.branchId, bill.id, '3.750', 'Guard Guest', 'SALE-GUARD')
    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })

    const missingScope = await putTicket(batch.id, { action: 'bump' })
    expect(missingScope.status).toBe(409)
    expect(await missingScope.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const conflicting = await putTicket(batch.id, {
      action: 'bump',
      stationId: local.grill,
      allStations: true,
    })
    expect(conflicting.status).toBe(400)
    expect(await conflicting.json()).toMatchObject({ error: 'Validation failed' })

    const unknownRes = await putTicket(batch.id, { action: 'bump', stationId: crypto.randomUUID() })
    expect(unknownRes.status).toBe(404)
    expect(await unknownRes.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })

    const foreignBranch = await f.b.branch('BLB', false)
    const foreignStations = await seedStationBranch(pg, foreignBranch)
    const foreignRes = await putTicket(batch.id, { action: 'bump', stationId: foreignStations.grill })
    expect(foreignRes.status).toBe(404)
    expect(await foreignRes.json()).toMatchObject({ code: 'KITCHEN_STATION_NOT_FOUND' })

    const inactiveBranch = await f.a.branch('BLI', false)
    const inactiveLocal = await seedStationBranch(pg, inactiveBranch)
    const inactiveShift = await inactiveBranch.open(f.cashier, 'BLI-1')
    const inactiveBurger = await seedItem(f.a.tenantId, { name: 'Inactive Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, inactiveBranch.branchId, inactiveLocal.grill, { itemId: inactiveBurger.id })
    const inactiveJuice = await seedItem(f.a.tenantId, {
      name: 'Inactive Juice',
      sellingPrice: '1.250',
      categoryId: inactiveLocal.category,
    })
    const inactiveOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: inactiveShift.id,
      items: [
        { itemId: inactiveBurger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: inactiveJuice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    await markOrderPaid(
      f.a.tenantId,
      inactiveBranch.branchId,
      inactiveOrder.bill.id,
      '3.750',
      'Inactive Guest',
      'SALE-INACTIVE',
    )
    await pg.query(`update kitchen_stations set is_active = false where tenant_id = $1 and id = $2`, [
      f.a.tenantId,
      inactiveLocal.grill,
    ])
    const inactiveRes = await putTicket(inactiveOrder.batch.id, {
      action: 'bump',
      stationId: inactiveLocal.grill,
    })
    expect(inactiveRes.status).toBe(409)
    expect(await inactiveRes.json()).toMatchObject({ code: 'KITCHEN_STATION_INACTIVE' })
    const inactiveAllRes = await putTicket(inactiveOrder.batch.id, { action: 'bump', allStations: true })
    expect(inactiveAllRes.status).toBe(409)
    expect(await inactiveAllRes.json()).toMatchObject({ code: 'KITCHEN_STATION_INACTIVE' })

    const resolveRes = await putTicket(batch.id, {
      action: 'resolve_delivery',
      revision: 1,
      reason: 'checked',
    })
    expect(resolveRes.status).toBe(409)
    expect(await resolveRes.json()).toMatchObject({ code: 'KITCHEN_STATION_MISMATCH' })

    const finalRows = await kitchenRows(bill.id)
    expect(finalRows.batches[0].left_screen_at).toBeNull()
    expect(finalRows.batches[0].offline_delivery_required).toBe(false)
    expect(finalRows.portions.every(p => p.left_screen_at === null)).toBe(true)
  })

  it('keeps legacy single-kitchen paid bump unchanged and replays or rejects idempotent bump keys (AC-065, AC-074)', async () => {
    const legacyBranch = await f.a.branch('BLL', false)
    const legacyShift = await legacyBranch.open(f.cashier, 'BLL-1')
    const legacyItem = await seedItem(f.a.tenantId, { name: 'Legacy Bump Burger', sellingPrice: '2.500' })
    const legacyOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: legacyShift.id,
      items: [{ itemId: legacyItem.id, quantity: 1, unitPrice: '2.500' }],
    })
    expect(legacyOrder.batch.routingVersion).toBe(0)
    await markOrderPaid(
      f.a.tenantId,
      legacyBranch.branchId,
      legacyOrder.bill.id,
      '2.500',
      'Legacy Guest',
      'SALE-LEGACY',
    )
    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    const legacyBump = await putTicket(legacyOrder.batch.id, { action: 'bump' })
    expect(legacyBump.status).toBe(200)
    const legacyBody = (await legacyBump.json()) as BoardTicket
    expect(legacyBody).toMatchObject({
      id: legacyOrder.batch.id,
      routingVersion: 0,
      active: false,
    })
    expect(legacyBody.leftScreenAt).not.toBeNull()
    assertValidIsoTimestamp(legacyBody.leftScreenAt)
    const legacyRows = await kitchenRows(legacyOrder.bill.id)
    expect(legacyRows.batches[0].left_screen_at).not.toBeNull()
    expect(legacyRows.portions).toEqual([])
    assertBoardPrivacy(legacyBody, ['2.500', 'SALE-LEGACY', 'cashier@kitchen-a.test'])

    const branch = await f.a.branch('BLM', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'BLM-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Idem Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Idem Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })
    const idem = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    await markOrderPaid(f.a.tenantId, branch.branchId, idem.bill.id, '3.750', 'Idem Guest', 'SALE-IDEM')
    const key = crypto.randomUUID()
    const firstRes = await putTicket(idem.batch.id, { action: 'bump', stationId: local.grill }, key)
    expect(firstRes.status).toBe(200)
    const firstBody = (await firstRes.json()) as BoardTicket
    expect(firstBody.active).toBe(false)
    const firstRows = await kitchenRows(idem.bill.id)
    const grillRow = mustFind(firstRows.portions, p => p.station_id === local.grill, 'idem grill portion')
    expect(grillRow.left_screen_at).not.toBeNull()
    expect(grillRow.departure_reason).toBe('dismissed')
    const stamp = grillRow.left_screen_at?.getTime()

    const replayRes = await putTicket(idem.batch.id, { action: 'bump', stationId: local.grill }, key)
    expect(replayRes.status).toBe(200)
    expect(replayRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replayRes.json()).toEqual(firstBody)
    const afterReplay = await kitchenRows(idem.bill.id)
    const replayRow = mustFind(afterReplay.portions, p => p.station_id === local.grill, 'idem replay portion')
    expect(replayRow.left_screen_at?.getTime()).toBe(stamp)

    const mismatchRes = await putTicket(idem.batch.id, { action: 'bump', allStations: true }, key)
    expect(mismatchRes.status).toBe(422)
    expect(await mismatchRes.json()).toMatchObject({
      error: 'Idempotency-Key reused with a different request',
    })
    const afterMismatch = await kitchenRows(idem.bill.id)
    const mismatchRow = mustFind(afterMismatch.portions, p => p.station_id === local.grill, 'idem mismatch portion')
    expect(mismatchRow.left_screen_at?.getTime()).toBe(stamp)
    expect(afterMismatch.batches[0].left_screen_at).toBeNull()

    await expectTenantBKitchenEmpty()
  })
})
