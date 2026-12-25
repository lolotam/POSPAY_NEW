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
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { NextRequest } from 'next/server'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { GET as listBoardRoute } from '../kitchen-orders/route'
import { GET as readTicketRoute } from '../kitchen-orders/[id]/route'
import { PUT as updateKitchenItemRoute } from '../kitchen-orders/[id]/items/[itemId]/route'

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

interface RecoveryResponse {
  data: BoardTicket[]
  cursor: { id: string; updatedAt: string } | null
  hasMore: boolean
  serverTime?: string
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

function getTicket(id: string, params?: Record<string, string>) {
  const query = params ? `?${new URLSearchParams(params).toString()}` : ''
  return readTicketRoute(
    new NextRequest(`http://localhost/api/kitchen-orders/${id}${query}`),
    { params: Promise.resolve({ id }) },
  )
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

function kitchenRequest(path: string, method: string, data?: unknown, key: string = crypto.randomUUID()) {
  const headers: Record<string, string> = { 'Idempotency-Key': key }
  if (data !== undefined) headers['content-type'] = 'application/json'
  return new NextRequest('http://localhost/api/kitchen-orders' + path, {
    method,
    headers,
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  })
}

function putItem(id: string, itemId: string, data: unknown, key?: string) {
  return updateKitchenItemRoute(
    kitchenRequest(`/${id}/items/${itemId}`, 'PUT', data, key),
    { params: Promise.resolve({ id, itemId }) },
  )
}

describe('kitchen station reconciliation reads (T044 / US4)', () => {
  it('reconciles station-scoped departures, hides live siblings, and emits branch-scoped updates (AC-107)', async () => {
    const branch = await f.a.branch('DRA', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'DRA-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Recon Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Recon Juice',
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
    const grillPortion = mustFind(saved.portions, p => p.station_id === local.grill, 'recon grill portion')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === local.drinks, 'recon drinks portion')
    const grillAllocation = mustFind(
      saved.allocations,
      a => a.station_portion_id === grillPortion.id,
      'recon grill allocation',
    )
    const drinksAllocation = mustFind(
      saved.allocations,
      a => a.station_portion_id === drinksPortion.id,
      'recon drinks allocation',
    )

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    mockPublication.mockClear()
    for (const [expectedStatus, status] of [
      ['pending', 'preparing'],
      ['preparing', 'ready'],
      ['ready', 'served'],
    ] as const) {
      const res = await putItem(batch.id, grillAllocation.id, {
        expectedStatus,
        expectedRemainingQuantity: 1,
        status,
        stationId: local.grill,
      })
      expect(res.status).toBe(200)
    }

    const rows = await kitchenRows(bill.id)
    const grillRow = mustFind(rows.portions, p => p.id === grillPortion.id, 'recon grill row')
    const drinksRow = mustFind(rows.portions, p => p.id === drinksPortion.id, 'recon drinks row')
    expect(grillRow.left_screen_at).not.toBeNull()
    expect(grillRow.departure_reason).toBe('served')
    expect(drinksRow.left_screen_at).toBeNull()
    expect(rows.batches[0].left_screen_at).toBeNull()

    const updatedEvents = mockPublication.mock.calls.filter(
      (call: unknown[]) => call[1] === 'kitchen-order' && call[2] === 'updated' && call[3] === batch.id,
    )
    expect(updatedEvents.length).toBeGreaterThan(0)
    for (const event of updatedEvents) {
      expect(event[4]).toEqual({ branchIds: [branch.branchId] })
      expect(event[5]).toEqual({ restaurantOrderId: bill.id })
    }

    const departedSince = new Date().toISOString()
    const grillDepartedRes = await getBoard({
      departedSince,
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(grillDepartedRes.status).toBe(200)
    const grillDeparted = (await grillDepartedRes.json()) as RecoveryResponse
    expect(grillDeparted.data).toHaveLength(1)
    expect(grillDeparted.data[0]).toMatchObject({
      id: batch.id,
      branchId: branch.branchId,
      active: false,
    })
    expect(grillDeparted.data[0].leftScreenAt).not.toBeNull()
    expect(grillDeparted.data[0].items).toHaveLength(1)
    expect(grillDeparted.data[0].items[0]).toMatchObject({
      id: grillAllocation.id,
      stationPortionId: grillPortion.id,
      itemName: 'Recon Burger',
      status: 'served',
    })
    expect(grillDeparted.data[0].portions).toHaveLength(1)
    expect(grillDeparted.data[0].portions[0]).toMatchObject({
      id: grillPortion.id,
      stationId: local.grill,
      departureReason: 'served',
    })
    expect(grillDeparted.cursor).toMatchObject({ id: batch.id })
    expect(grillDeparted.hasMore).toBe(false)
    assertBoardPrivacy(grillDeparted, [
      local.drinks,
      drinksPortion.id,
      drinksAllocation.id,
      'Recon Juice',
      'no ice',
      '1.250',
      '2.500',
      '3.750',
    ])

    const drinksDepartedRes = await getBoard({
      departedSince,
      branchId: branch.branchId,
      stationId: local.drinks,
    })
    expect(drinksDepartedRes.status).toBe(200)
    expect(await drinksDepartedRes.json()).toMatchObject({ data: [], cursor: null, hasMore: false })

    const allDepartedRes = await getBoard({ departedSince, branchId: branch.branchId })
    expect(allDepartedRes.status).toBe(200)
    expect(await allDepartedRes.json()).toMatchObject({ data: [], cursor: null, hasMore: false })

    const updatedSince = new Date(Date.now() - 60000).toISOString()
    const updatedRes = await getBoard({
      updatedSince,
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(updatedRes.status).toBe(200)
    const updated = (await updatedRes.json()) as RecoveryResponse
    expect(updated.data).toHaveLength(1)
    expect(updated.data[0]).toMatchObject({ id: batch.id, active: false })
    expect(updated.data[0].items.map(item => item.id)).toEqual([grillAllocation.id])
    expect(updated.cursor).toMatchObject({ id: batch.id })

    const activeGrillRes = await getBoard({
      activeOnly: 'true',
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(activeGrillRes.status).toBe(200)
    expect(await activeGrillRes.json()).toEqual([])

    const activeDrinksRes = await getBoard({
      activeOnly: 'true',
      branchId: branch.branchId,
      stationId: local.drinks,
    })
    expect(activeDrinksRes.status).toBe(200)
    const activeDrinks = (await activeDrinksRes.json()) as BoardTicket[]
    expect(activeDrinks).toHaveLength(1)
    expect(activeDrinks[0]).toMatchObject({ id: batch.id, active: true, totalItems: 1 })
    expect(activeDrinks[0].items.map(item => item.id)).toEqual([drinksAllocation.id])
    assertBoardPrivacy(activeDrinks, [
      local.grill,
      grillPortion.id,
      grillAllocation.id,
      'Recon Burger',
      'no onion',
      '2.500',
      '1.250',
      '3.750',
    ])

    for (const [expectedStatus, status] of [
      ['pending', 'preparing'],
      ['preparing', 'ready'],
      ['ready', 'served'],
    ] as const) {
      const res = await putItem(batch.id, drinksAllocation.id, {
        expectedStatus,
        expectedRemainingQuantity: 1,
        status,
        stationId: local.drinks,
      })
      expect(res.status).toBe(200)
    }

    const allDepartedNowRes = await getBoard({
      departedSince: new Date().toISOString(),
      branchId: branch.branchId,
    })
    expect(allDepartedNowRes.status).toBe(200)
    const allDepartedNow = (await allDepartedNowRes.json()) as RecoveryResponse
    expect(allDepartedNow.data).toHaveLength(1)
    expect(allDepartedNow.data[0]).toMatchObject({ id: batch.id, active: false })
    expect(allDepartedNow.data[0].portions).toHaveLength(2)
    expect(allDepartedNow.data[0].leftScreenAt).not.toBeNull()
    assertBoardPrivacy(allDepartedNow, ['2.500', '1.250', '3.750', 'cashier@kitchen-a.test'])
    const activeAllRes = await getBoard({ activeOnly: 'true', branchId: branch.branchId })
    expect(activeAllRes.status).toBe(200)
    expect(await activeAllRes.json()).toEqual([])
  })

  it('pages station changes deterministically, rejects incomplete cursor tuples, and applies the 30s overlap bound (AC-107)', async () => {
    const branch = await f.a.branch('DRB', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'DRB-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Cursor Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Cursor Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })
    const entries: Array<{ batchId: string; portionId: string }> = []
    for (let index = 0; index < 3; index++) {
      const created = await createAndSend({
        orderType: 'takeaway',
        posOpeningEntryId: shift.id,
        items: [
          { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
          { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
        ],
      })
      const portion = mustFind(created.saved.portions, p => p.station_id === local.grill, 'cursor grill portion')
      entries.push({ batchId: created.batch.id, portionId: portion.id })
    }

    const base = Date.now() - 300000
    const stamps = [new Date(base), new Date(base + 1000), new Date(base + 2000)]
    for (const [index, entry] of entries.entries()) {
      const stamp = stamps[index].toISOString()
      await pg.query(`update kitchen_orders set updated_at = $2 where tenant_id = $1 and id = $3`, [
        f.a.tenantId,
        stamp,
        entry.batchId,
      ])
      await pg.query(`update kitchen_station_portions set updated_at = $2 where tenant_id = $1 and id = $3`, [
        f.a.tenantId,
        stamp,
        entry.portionId,
      ])
    }

    await setActor(f.cashier, { role: 'chef', mode: 'company', isOwner: false, loadPermissions: true })
    const updatedSince = new Date(base - 60000).toISOString()
    const params = {
      updatedSince,
      branchId: branch.branchId,
      stationId: local.grill,
      pageSize: '1',
    }
    const p1Res = await getBoard(params)
    expect(p1Res.status).toBe(200)
    const p1 = (await p1Res.json()) as RecoveryResponse
    expect(p1.data).toHaveLength(1)
    expect(p1.hasMore).toBe(true)
    const cursor1 = p1.cursor
    if (!cursor1) throw new Error('Expected page 1 cursor')
    expect(cursor1.id).toBe(entries[0].batchId)
    const p1AgainRes = await getBoard(params)
    expect(p1AgainRes.status).toBe(200)
    const p1Again = (await p1AgainRes.json()) as RecoveryResponse
    expect(p1Again.data).toEqual(p1.data)
    expect(p1Again.cursor).toEqual(p1.cursor)
    expect(p1Again.hasMore).toBe(p1.hasMore)

    const p2Params = { ...params, afterUpdatedAt: cursor1.updatedAt, afterId: cursor1.id }
    const p2Res = await getBoard(p2Params)
    expect(p2Res.status).toBe(200)
    const p2 = (await p2Res.json()) as RecoveryResponse
    expect(p2.data).toHaveLength(1)
    expect(p2.data[0].id).toBe(entries[1].batchId)
    expect(p2.hasMore).toBe(true)
    const cursor2 = p2.cursor
    if (!cursor2) throw new Error('Expected page 2 cursor')
    expect(cursor2.id).toBe(entries[1].batchId)
    const p2AgainRes = await getBoard(p2Params)
    expect(p2AgainRes.status).toBe(200)
    const p2Again = (await p2AgainRes.json()) as RecoveryResponse
    expect(p2Again.data).toEqual(p2.data)
    expect(p2Again.cursor).toEqual(p2.cursor)
    expect(p2Again.hasMore).toBe(p2.hasMore)

    const p3Res = await getBoard({ ...params, afterUpdatedAt: cursor2.updatedAt, afterId: cursor2.id })
    expect(p3Res.status).toBe(200)
    const p3 = (await p3Res.json()) as RecoveryResponse
    expect(p3.data).toHaveLength(1)
    expect(p3.data[0].id).toBe(entries[2].batchId)
    expect(p3.hasMore).toBe(false)
    const collectedIds = [...p1.data, ...p2.data, ...p3.data].map(ticket => ticket.id)
    expect(collectedIds).toEqual([entries[0].batchId, entries[1].batchId, entries[2].batchId])
    expect(new Set(collectedIds).size).toBe(3)
    for (const ticket of [...p1.data, ...p2.data, ...p3.data]) {
      const matching = entries.find(entry => entry.batchId === ticket.id)
      expect(ticket.totalItems).toBe(1)
      expect(ticket.items.every(item => item.stationPortionId === matching?.portionId)).toBe(true)
      assertBoardPrivacy(ticket, ['Cursor Juice', '2.500', '1.250', '3.750'])
    }

    const incomplete: Array<Record<string, string>> = [
      { updatedSince, branchId: branch.branchId, stationId: local.grill, afterId: crypto.randomUUID() },
      { updatedSince, branchId: branch.branchId, stationId: local.grill, afterUpdatedAt: cursor1.updatedAt },
      { updatedSince, stationId: local.grill },
    ]
    for (const query of incomplete) {
      const res = await getBoard(query)
      expect(res.status).toBe(400)
    }

    const since = new Date(Date.now() + 120000)
    const edge = new Date(since.getTime() - 30000)
    const before = new Date(edge.getTime() - 1)
    const edgeOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    const beforeOrder = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    const edgePortion = mustFind(edgeOrder.saved.portions, p => p.station_id === local.grill, 'edge portion')
    const beforePortion = mustFind(beforeOrder.saved.portions, p => p.station_id === local.grill, 'before portion')
    const overlapStamps: Array<[string, string, string]> = [
      [edgeOrder.batch.id, edgePortion.id, edge.toISOString()],
      [beforeOrder.batch.id, beforePortion.id, before.toISOString()],
    ]
    for (const [batchId, portionId, stamp] of overlapStamps) {
      await pg.query(`update kitchen_orders set updated_at = $2 where tenant_id = $1 and id = $3`, [
        f.a.tenantId,
        stamp,
        batchId,
      ])
      await pg.query(`update kitchen_station_portions set updated_at = $2 where tenant_id = $1 and id = $3`, [
        f.a.tenantId,
        stamp,
        portionId,
      ])
    }
    const overlapRes = await getBoard({
      updatedSince: since.toISOString(),
      branchId: branch.branchId,
      stationId: local.grill,
    })
    expect(overlapRes.status).toBe(200)
    const overlap = (await overlapRes.json()) as RecoveryResponse
    expect(overlap.data.map(ticket => ticket.id)).toEqual([edgeOrder.batch.id])
    expect(overlap.hasMore).toBe(false)
    expect(overlap.data.some(ticket => ticket.id === beforeOrder.batch.id)).toBe(false)
  })

  it('returns a nine-and-a-half-minute late departure inside the 12-minute lookback without disclosing tenant B work (AC-107, AC-108)', async () => {
    const branch = await f.a.branch('DRC', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'DRC-1')
    const burger = await seedItem(f.a.tenantId, { name: 'Late Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, branch.branchId, local.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Late Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })
    const created = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })
    const grillPortion = mustFind(created.saved.portions, p => p.station_id === local.grill, 'late grill portion')
    await pg.query(
      `update kitchen_station_portions
       set left_screen_at = now() - interval '570 seconds',
           departure_reason = 'dismissed',
           updated_at = now() - interval '570 seconds'
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, grillPortion.id],
    )
    await pg.query(
      `update kitchen_orders set updated_at = now() - interval '570 seconds'
       where tenant_id = $1 and id = $2`,
      [f.a.tenantId, created.batch.id],
    )

    const bStations = await seedStationBranch(pg, f.b1)
    const bBatchId = crypto.randomUUID()
    const bPortionId = crypto.randomUUID()
    try {
      await pg.query(
        `insert into kitchen_orders
           (id, tenant_id, restaurant_order_id, batch_no, routing_version, offline_submitted_at)
         values ($1, $2, $3, 1, 1, now())`,
        [bBatchId, f.b.tenantId, f.b1.order.id],
      )
      await pg.query(
        `insert into kitchen_station_portions
           (id, tenant_id, branch_id, restaurant_order_id, kitchen_order_id, station_id,
            station_name, station_name_ar, routing_revision, left_screen_at, departure_reason, updated_at)
         values ($1, $2, $3, $4, $5, $6, 'Grill', 'مشويات', 1,
                 now() - interval '570 seconds', 'dismissed', now() - interval '570 seconds')`,
        [bPortionId, f.b.tenantId, f.b1.branchId, f.b1.order.id, bBatchId, bStations.grill],
      )

      await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true, loadPermissions: true })
      const departedSince = new Date().toISOString()
      const res = await getBoard({
        departedSince,
        branchId: branch.branchId,
        stationId: local.grill,
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as RecoveryResponse
      expect(body.data).toHaveLength(1)
      expect(body.data[0]).toMatchObject({ id: created.batch.id, active: false })
      expect(body.data[0].leftScreenAt).not.toBeNull()
      assertValidIsoTimestamp(body.data[0].leftScreenAt)
      expect(body.data[0].portions[0]).toMatchObject({
        id: grillPortion.id,
        departureReason: 'dismissed',
      })
      expect(body.data.map(ticket => ticket.id)).not.toContain(bBatchId)
      assertBoardPrivacy(body, [
        local.drinks,
        'Late Juice',
        '1.250',
        '2.500',
        '3.750',
        'cashier@kitchen-a.test',
      ])

      const allRes = await getBoard({ departedSince })
      expect(allRes.status).toBe(200)
      const allBody = (await allRes.json()) as RecoveryResponse
      expect(allBody.data.map(ticket => ticket.id)).not.toContain(bBatchId)

      await setActor(f.foreign, {
        tenantId: f.b.tenantId,
        role: 'owner',
        mode: 'company',
        isOwner: true,
      })
      const foreignRes = await getBoard({
        departedSince,
        branchId: f.b1.branchId,
        stationId: bStations.grill,
      })
      expect(foreignRes.status).toBe(200)
      const foreignBody = (await foreignRes.json()) as RecoveryResponse
      expect(foreignBody.data.map(ticket => ticket.id)).toContain(bBatchId)
    } finally {
      await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true })
      await pg.query('delete from kitchen_order_items where tenant_id = $1', [f.b.tenantId])
      await pg.query('delete from kitchen_station_portions where tenant_id = $1', [f.b.tenantId])
      await pg.query('delete from kitchen_orders where tenant_id = $1', [f.b.tenantId])
    }
    await expectTenantBKitchenEmpty()
  })

  it('changes X-Kitchen-Scope with station, branch and actor scope while matching across read filters and denying roles without either permission (AC-108)', async () => {
    const burger = await seedItem(f.a.tenantId, { name: 'Scope Recon Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, f.a1.branchId, stations.grill, { itemId: burger.id })
    const juice = await seedItem(f.a.tenantId, {
      name: 'Scope Recon Juice',
      sellingPrice: '1.250',
      categoryId: stations.category,
    })
    const created = await createAndSend({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'scope note' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'scope juice note' },
      ],
    })

    await setActor(f.cashier, { role: 'owner', mode: 'company', isOwner: true, loadPermissions: true })
    const grillFilter = { branchId: f.a1.branchId, stationId: stations.grill }
    const activeGrillRes = await getBoard({ activeOnly: 'true', ...grillFilter })
    expect(activeGrillRes.status).toBe(200)
    const scopeActiveGrill = activeGrillRes.headers.get('X-Kitchen-Scope')
    expect(scopeActiveGrill).toBeTruthy()
    const activeGrillCards = (await activeGrillRes.json()) as BoardTicket[]
    const grillCard = mustFind(activeGrillCards, ticket => ticket.id === created.batch.id, 'scope grill card')
    expect(grillCard.items.map(item => item.itemName)).toEqual(['Scope Recon Burger'])
    assertBoardPrivacy(activeGrillCards, [
      'Scope Recon Juice',
      'scope juice note',
      '1.250',
      '2.500',
      '3.750',
    ])

    const updatedRes = await getBoard({
      updatedSince: new Date(Date.now() - 60000).toISOString(),
      ...grillFilter,
    })
    expect(updatedRes.status).toBe(200)
    expect(updatedRes.headers.get('X-Kitchen-Scope')).toBe(scopeActiveGrill)

    const departedRes = await getBoard({ departedSince: new Date().toISOString(), ...grillFilter })
    expect(departedRes.status).toBe(200)
    expect(departedRes.headers.get('X-Kitchen-Scope')).toBe(scopeActiveGrill)

    const detailRes = await getTicket(created.batch.id, grillFilter)
    expect(detailRes.status).toBe(200)
    expect(detailRes.headers.get('X-Kitchen-Scope')).toBe(scopeActiveGrill)
    const detail = (await detailRes.json()) as BoardTicket & { printItems?: BoardItem[] }
    expect(detail.items.map(item => item.itemName)).toEqual(['Scope Recon Burger'])
    if (detail.printItems !== undefined) {
      expect(detail.printItems.map(item => item.itemName)).toEqual(['Scope Recon Burger'])
    }
    assertBoardPrivacy(detail, [
      'Scope Recon Juice',
      'scope juice note',
      '1.250',
      '2.500',
      '3.750',
    ])

    const drinksRes = await getBoard({
      activeOnly: 'true',
      branchId: f.a1.branchId,
      stationId: stations.drinks,
    })
    expect(drinksRes.status).toBe(200)
    const scopeDrinks = drinksRes.headers.get('X-Kitchen-Scope')
    expect(scopeDrinks).toBeTruthy()
    expect(scopeDrinks).not.toBe(scopeActiveGrill)

    const allRes = await getBoard({ activeOnly: 'true', branchId: f.a1.branchId })
    expect(allRes.status).toBe(200)
    const scopeAll = allRes.headers.get('X-Kitchen-Scope')
    expect(scopeAll).toBeTruthy()
    expect(scopeAll).not.toBe(scopeActiveGrill)
    expect(scopeAll).not.toBe(scopeDrinks)

    const otherBranch = await f.a.branch('DRD', false)
    const otherLocal = await seedStationBranch(pg, otherBranch)
    const otherRes = await getBoard({
      activeOnly: 'true',
      branchId: otherBranch.branchId,
      stationId: otherLocal.grill,
    })
    expect(otherRes.status).toBe(200)
    const scopeOther = otherRes.headers.get('X-Kitchen-Scope')
    expect(scopeOther).toBeTruthy()
    expect(scopeOther).not.toBe(scopeActiveGrill)
    const otherAllRes = await getBoard({ activeOnly: 'true', branchId: otherBranch.branchId })
    expect(otherAllRes.status).toBe(200)
    const scopeOtherAll = otherAllRes.headers.get('X-Kitchen-Scope')
    expect(scopeOtherAll).toBeTruthy()
    expect(scopeOtherAll).not.toBe(scopeAll)

    await setActor(f.colleague, { role: 'manager', mode: 'company', isOwner: false, loadPermissions: true })
    const colleagueRes = await getBoard({ activeOnly: 'true', ...grillFilter })
    expect(colleagueRes.status).toBe(200)
    const scopeColleague = colleagueRes.headers.get('X-Kitchen-Scope')
    expect(scopeColleague).toBeTruthy()
    expect(scopeColleague).not.toBe(scopeActiveGrill)

    await setActor(f.waiter, { role: 'waiter', mode: 'scoped', isOwner: false, loadPermissions: true })
    const waiterRes = await getBoard({ activeOnly: 'true', ...grillFilter })
    expect(waiterRes.status).toBe(200)
    const scopeWaiter = waiterRes.headers.get('X-Kitchen-Scope')
    expect(scopeWaiter).toBeTruthy()
    expect(scopeWaiter).not.toBe(scopeActiveGrill)
    expect(scopeWaiter).not.toBe(scopeColleague)

    await setActor(f.cashier, { role: 'report_user', mode: 'company', isOwner: false, loadPermissions: true })
    const deniedList = await getBoard({ activeOnly: 'true', ...grillFilter })
    expect(deniedList.status).toBe(403)
    expect(await deniedList.json()).toMatchObject({ error: 'Insufficient permissions' })
    const deniedDetail = await getTicket(created.batch.id, grillFilter)
    expect(deniedDetail.status).toBe(403)
    expect(await deniedDetail.json()).toMatchObject({ error: 'Insufficient permissions' })

    await expectTenantBKitchenEmpty()
  })
})
