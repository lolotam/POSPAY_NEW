/** @jest-environment node */
import {
  addOrderItem,
  assignStation,
  branchRoutingState,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenCreatedEvents,
  kitchenRows,
  listOrders,
  pg,
  readOrder,
  readOrderItems,
  resumeOrder,
  seedItem,
  seedModifier,
  sendOrder,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'

interface ProjectedOrderItem {
  id: string
  itemId: string | null
  quantity: number
  unitPrice: string
  notes: string | null
  modifiers: Array<{ id: string; name: string; price: string }>
  sentQuantity: number
  unsentQuantity: number
  voidedQuantity: number
}

interface ProjectedBatchItem {
  id: string
  kitchenOrderId: string
  restaurantOrderItemId: string
  stationPortionId: string | null
  submittedQuantity: number | null
  remainingQuantity: number
  voidedQuantity: number
  notes: string | null
  modifiers: Array<{ id: string; name: string }>
  status: string
}

interface ProjectedBatch {
  id: string
  restaurantOrderId: string
  batchNo: number | null
  routingVersion: number
  status: string
  leftScreenAt: string | null
  items: ProjectedBatchItem[]
}

interface ProjectedOrder {
  id: string
  branchId: string
  subtotal: string
  discountAmount: string
  taxAmount: string
  total: string
  updatedAt: string
  hasSent: boolean
  unsentQuantity: number
  items: ProjectedOrderItem[]
  kitchenOrders: ProjectedBatch[]
}

interface StationSummary {
  batchId: string
  stationId: string
  stationName: string
  stationNameAr: string
  stationPortionId: string
  routingRevision: number
  submittedQuantity: number
}

interface FallbackWarning {
  restaurantOrderItemId: string
  stationId: string
}

interface SendResult {
  order: ProjectedOrder
  batch: ProjectedBatch | null
  sentQuantity: number
  stationSummaries?: StationSummary[]
  fallbackWarnings?: FallbackWarning[]
}

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const found = rows.find(predicate)
  if (found === undefined) throw new Error(`Missing expected row: ${label}`)
  return found
}

function assertHeaderRoutedClean(batch: {
  routing_version: number
  batch_no: number | null
  status: string
  left_screen_at: Date | null
  printed_at: Date | null
  printed_by: string | null
  offline_submitted_at: Date | null
  offline_handoff: string | null
  offline_handoff_revision: number | null
  offline_handoff_digest: string | null
  offline_handoff_at: Date | null
  offline_handoff_by: string | null
  offline_delivery_required: boolean
}, batchNo: number) {
  expect(batch).toMatchObject({
    routing_version: 1,
    batch_no: batchNo,
    status: 'pending',
    left_screen_at: null,
    printed_at: null,
    printed_by: null,
    offline_submitted_at: null,
    offline_handoff: null,
    offline_handoff_revision: null,
    offline_handoff_digest: null,
    offline_handoff_at: null,
    offline_handoff_by: null,
    offline_delivery_required: false,
  })
}

function assertPortionCleanOnline(portion: {
  routing_source_version: number
  left_screen_at: Date | null
  departure_reason: string | null
  handoff_state: string | null
  handoff_revision: number | null
  handoff_at: Date | null
  handoff_by: string | null
  handoff_digest: string | null
  delivery_required: boolean
  dispatched_at: Date | null
  dispatch_source: string | null
  resolved_at: Date | null
  resolved_by: string | null
  resolution_reason: string | null
  resolution_outcome: string | null
  printed_at: Date | null
  printed_by: string | null
  print_origin: string | null
}) {
  expect(portion).toMatchObject({
    routing_source_version: 1,
    left_screen_at: null,
    departure_reason: null,
    handoff_state: null,
    handoff_revision: null,
    handoff_at: null,
    handoff_by: null,
    handoff_digest: null,
    delivery_required: false,
    resolved_at: null,
    resolved_by: null,
    resolution_reason: null,
    resolution_outcome: null,
    printed_at: null,
    printed_by: null,
    print_origin: null,
  })
  expect(portion.dispatched_at).not.toBeNull()
  expect(portion.dispatch_source).toBe('online')
}

describe('kitchen station submissions (T031 / US2)', () => {
  let burger: Awaited<ReturnType<typeof seedItem>>
  let juice: Awaited<ReturnType<typeof seedItem>>
  let water: Awaited<ReturnType<typeof seedItem>>
  let unmapped: Awaited<ReturnType<typeof seedItem>>
  let cheese: Awaited<ReturnType<typeof seedModifier>>

  beforeAll(async () => {
    burger = await seedItem(f.a.tenantId, { name: 'Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, f.a1.branchId, stations.grill, { itemId: burger.id })
    juice = await seedItem(f.a.tenantId, { name: 'Juice', sellingPrice: '1.250', categoryId: stations.category })
    water = await seedItem(f.a.tenantId, { name: 'Water', sellingPrice: '0.750', categoryId: stations.category })
    unmapped = await seedItem(f.a.tenantId, { name: 'House Side', sellingPrice: '0.500', categoryId: null })
    cheese = await seedModifier(f.a.tenantId, burger.id, { name: 'Extra cheese', price: '0.250', groupName: 'Toppings' })
  })

  it('partitions two burgers and one juice into one routed batch while preserving distinct instructions and KWD 6.250 total (AC-012, AC-015)', async () => {
    const createRes = await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'no onion' },
        { itemId: burger.id, quantity: 1, unitPrice: '2.500', notes: 'no cheese' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    expect(createRes.status).toBe(200)
    const bill = (await createRes.json()) as ProjectedOrder
    expect(bill.total).toBe('6.250')
    expect(await kitchenRows(bill.id)).toEqual({ batches: [], portions: [], allocations: [] })

    const noOnionLine = mustFind(bill.items, item => item.notes === 'no onion', 'no onion burger')
    const noCheeseLine = mustFind(bill.items, item => item.notes === 'no cheese', 'no cheese burger')
    const juiceLine = mustFind(bill.items, item => item.itemId === juice.id, 'juice')

    const sendRes = await sendOrder(bill.id, bill.updatedAt)
    expect(sendRes.status).toBe(200)
    const payload = (await sendRes.json()) as SendResult
    expect(payload.sentQuantity).toBe(3)
    expect(payload.order).toMatchObject({
      id: bill.id,
      branchId: f.a1.branchId,
      subtotal: '6.250',
      discountAmount: '0.000',
      taxAmount: '0.000',
      total: '6.250',
      hasSent: true,
      unsentQuantity: 0,
    })
    expect(payload.batch).not.toBeNull()
    const batch = payload.batch!
    expect(batch).toMatchObject({
      restaurantOrderId: bill.id,
      batchNo: 1,
      routingVersion: 1,
      status: 'pending',
      leftScreenAt: null,
    })

    const saved = await kitchenRows(bill.id)
    expect(saved.batches).toHaveLength(1)
    const header = saved.batches[0]
    expect(header.id).toBe(batch.id)
    expect(header.tenant_id).toBe(f.a.tenantId)
    expect(header.restaurant_order_id).toBe(bill.id)
    assertHeaderRoutedClean(header, 1)

    expect(saved.portions).toHaveLength(2)
    const grillPortion = mustFind(saved.portions, p => p.station_id === stations.grill, 'grill portion')
    const drinksPortion = mustFind(saved.portions, p => p.station_id === stations.drinks, 'drinks portion')
    for (const portion of [grillPortion, drinksPortion]) {
      expect(portion.tenant_id).toBe(f.a.tenantId)
      expect(portion.branch_id).toBe(f.a1.branchId)
      expect(portion.restaurant_order_id).toBe(bill.id)
      expect(portion.kitchen_order_id).toBe(header.id)
      expect(portion.routing_revision).toBe(1)
      assertPortionCleanOnline(portion)
    }
    expect(grillPortion).toMatchObject({ station_name: 'Grill', station_name_ar: 'مشويات' })
    expect(drinksPortion).toMatchObject({ station_name: 'Drinks', station_name_ar: 'مشروبات' })
    expect(new Date(grillPortion.created_at).getTime()).toBe(new Date(drinksPortion.created_at).getTime())
    const timeCheck = await pg.query<{ ok: boolean }>(
      `select bool_and(abs(extract(epoch from (p.created_at - (k.created_at at time zone current_setting('TimeZone'))))) < 1) as ok
       from kitchen_station_portions p
       join kitchen_orders k on k.tenant_id = p.tenant_id and k.id = p.kitchen_order_id
       where p.kitchen_order_id = $1`,
      [header.id],
    )
    expect(timeCheck.rows[0]?.ok).toBe(true)

    expect(saved.allocations).toHaveLength(3)
    expect(new Set(saved.allocations.map(row => row.restaurant_order_item_id)).size).toBe(3)
    const grillAllocs = saved.allocations.filter(row => row.station_portion_id === grillPortion.id)
    const drinksAllocs = saved.allocations.filter(row => row.station_portion_id === drinksPortion.id)
    expect(grillAllocs).toHaveLength(2)
    expect(grillAllocs.reduce((sum, row) => sum + (row.submitted_quantity ?? 0), 0)).toBe(2)
    expect(drinksAllocs).toHaveLength(1)
    expect(drinksAllocs[0]).toMatchObject({
      kitchen_order_id: header.id,
      restaurant_order_item_id: juiceLine.id,
      station_portion_id: drinksPortion.id,
      submitted_quantity: 1,
      legacy_baseline_quantity: null,
      status: 'pending',
    })

    const dtoNoOnion = mustFind(batch.items, item => item.restaurantOrderItemId === noOnionLine.id, 'dto no onion')
    const dtoNoCheese = mustFind(batch.items, item => item.restaurantOrderItemId === noCheeseLine.id, 'dto no cheese')
    const dtoJuice = mustFind(batch.items, item => item.restaurantOrderItemId === juiceLine.id, 'dto juice')
    expect(dtoNoOnion).toMatchObject({ stationPortionId: grillPortion.id, submittedQuantity: 1, remainingQuantity: 1, notes: 'no onion' })
    expect(dtoNoCheese).toMatchObject({ stationPortionId: grillPortion.id, submittedQuantity: 1, remainingQuantity: 1, notes: 'no cheese' })
    expect(dtoJuice).toMatchObject({ stationPortionId: drinksPortion.id, submittedQuantity: 1, remainingQuantity: 1, notes: 'no ice' })
    expect(payload.stationSummaries).toHaveLength(2)
    expect(payload.stationSummaries).toEqual(expect.arrayContaining([
      {
        batchId: header.id,
        stationId: stations.grill,
        stationName: 'Grill',
        stationNameAr: 'مشويات',
        stationPortionId: grillPortion.id,
        routingRevision: 1,
        submittedQuantity: 2,
      },
      {
        batchId: header.id,
        stationId: stations.drinks,
        stationName: 'Drinks',
        stationNameAr: 'مشروبات',
        stationPortionId: drinksPortion.id,
        routingRevision: 1,
        submittedQuantity: 1,
      },
    ]))
    expect(payload.fallbackWarnings).toEqual([])
    expect(kitchenCreatedEvents()).toEqual([
      [f.a.tenantId, 'kitchen-order', 'created', header.id, { branchIds: [f.a1.branchId] }, { restaurantOrderId: bill.id }],
    ])
    expect(await branchRoutingState(f.a.tenantId, f.a1.branchId)).toEqual({
      kitchen_stations_enabled: true,
      kitchen_station_revision: 1,
    })
    await expectTenantBKitchenEmpty()
  })

  it('replays a retried send without duplicates and treats an unchanged repeat send as empty (AC-013)', async () => {
    const bill = (await (await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: burger.id, quantity: 2, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })).json()) as ProjectedOrder

    const key = crypto.randomUUID()
    const firstRes = await sendOrder(bill.id, bill.updatedAt, key)
    expect(firstRes.status).toBe(200)
    const first = (await firstRes.json()) as SendResult
    expect(first.sentQuantity).toBe(3)
    expect(first.batch?.routingVersion).toBe(1)
    expect(first.stationSummaries).toHaveLength(2)
    expect(first.fallbackWarnings).toEqual([])

    const retryRes = await sendOrder(bill.id, bill.updatedAt, key)
    expect(retryRes.status).toBe(200)
    expect(retryRes.headers.get('Idempotent-Replay')).toBe('true')
    expect(await retryRes.json()).toEqual(first)

    const emptyRes = await sendOrder(bill.id, first.order.updatedAt)
    expect(emptyRes.status).toBe(200)
    const emptyPayload = (await emptyRes.json()) as SendResult
    expect(emptyPayload).toMatchObject({
      batch: null,
      sentQuantity: 0,
      order: { id: bill.id, total: '6.250', hasSent: true, unsentQuantity: 0 },
    })
    expect(emptyPayload.stationSummaries ?? []).toEqual([])
    expect(emptyPayload.fallbackWarnings ?? []).toEqual([])

    const saved = await kitchenRows(bill.id)
    expect(saved.batches).toHaveLength(1)
    expect(saved.portions).toHaveLength(2)
    saved.portions.forEach(assertPortionCleanOnline)
    expect(saved.allocations).toHaveLength(2)
    expect(saved.batches[0].printed_at).toBeNull()
    expect(saved.portions.every(p => p.printed_at === null)).toBe(true)
    expect(kitchenCreatedEvents()).toHaveLength(1)
    await expectTenantBKitchenEmpty()
  })

  it('sends only newly held water to Drinks in batch 2 without altering batch 1 (AC-014)', async () => {
    const bill = (await (await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: burger.id, quantity: 2, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })).json()) as ProjectedOrder

    const first = (await (await sendOrder(bill.id, bill.updatedAt)).json()) as SendResult
    const batch1Id = first.batch!.id
    await pg.query(
      `update kitchen_order_items koi set status = 'preparing'
       from kitchen_station_portions ksp
       where koi.tenant_id = $1 and koi.kitchen_order_id = $2
         and ksp.tenant_id = koi.tenant_id and ksp.id = koi.station_portion_id
         and ksp.station_id = $3`,
      [f.a.tenantId, batch1Id, stations.grill],
    )
    const beforeBatch1 = await kitchenRows(bill.id)
    expect(beforeBatch1.batches).toHaveLength(1)
    expect(beforeBatch1.portions).toHaveLength(2)
    beforeBatch1.portions.forEach(assertPortionCleanOnline)
    expect(beforeBatch1.allocations).toHaveLength(2)

    const addRes = await addOrderItem(bill.id, {
      itemId: water.id,
      quantity: 1,
      unitPrice: '0.750',
      expectedUpdatedAt: first.order.updatedAt,
    })
    expect(addRes.status).toBe(200)
    const withWater = (await addRes.json()) as ProjectedOrder
    expect(withWater.total).toBe('7.000')
    expect(withWater.unsentQuantity).toBe(1)
    expect(await kitchenRows(bill.id)).toEqual(beforeBatch1)

    const waterLine = mustFind(withWater.items, item => item.itemId === water.id, 'water line')
    const secondRes = await sendOrder(bill.id, withWater.updatedAt)
    expect(secondRes.status).toBe(200)
    const second = (await secondRes.json()) as SendResult
    expect(second.sentQuantity).toBe(1)
    expect(second.order.total).toBe('7.000')
    expect(second.order.unsentQuantity).toBe(0)
    expect(second.batch).toMatchObject({ restaurantOrderId: bill.id, batchNo: 2, routingVersion: 1 })

    const after = await kitchenRows(bill.id)
    expect(after.batches).toHaveLength(2)
    expect(after.batches[0]).toEqual(beforeBatch1.batches[0])
    expect(after.portions.filter(p => p.kitchen_order_id === batch1Id)).toEqual(beforeBatch1.portions)
    expect(after.allocations.filter(a => a.kitchen_order_id === batch1Id)).toEqual(beforeBatch1.allocations)

    const batch2Portions = after.portions.filter(p => p.kitchen_order_id === second.batch!.id)
    expect(batch2Portions).toHaveLength(1)
    expect(batch2Portions[0]).toMatchObject({
      station_id: stations.drinks,
      station_name: 'Drinks',
      station_name_ar: 'مشروبات',
      routing_revision: 1,
    })
    assertPortionCleanOnline(batch2Portions[0])

    const batch2Allocs = after.allocations.filter(a => a.kitchen_order_id === second.batch!.id)
    expect(batch2Allocs).toHaveLength(1)
    expect(batch2Allocs[0]).toMatchObject({
      restaurant_order_item_id: waterLine.id,
      station_portion_id: batch2Portions[0].id,
      submitted_quantity: 1,
      status: 'pending',
    })
    expect(second.stationSummaries).toEqual([{
      batchId: second.batch!.id,
      stationId: stations.drinks,
      stationName: 'Drinks',
      stationNameAr: 'مشروبات',
      stationPortionId: batch2Portions[0].id,
      routingRevision: 1,
      submittedQuantity: 1,
    }])
    expect(second.fallbackWarnings).toEqual([])
    expect(kitchenCreatedEvents()).toHaveLength(2)
    await expectTenantBKitchenEmpty()
  })

  it('keeps a KWD 0.250 cheese modifier on the single Grill burger allocation for KWD 2.750 total (AC-016)', async () => {
    const createRes = await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [{
        itemId: burger.id,
        quantity: 1,
        unitPrice: '2.750',
        modifiers: [{ id: cheese.id }],
        notes: 'well done',
      }],
    })
    expect(createRes.status).toBe(200)
    const bill = (await createRes.json()) as ProjectedOrder
    expect(bill.total).toBe('2.750')

    const sendRes = await sendOrder(bill.id, bill.updatedAt)
    expect(sendRes.status).toBe(200)
    const sent = (await sendRes.json()) as SendResult
    expect(sent.sentQuantity).toBe(1)
    expect(sent.order.total).toBe('2.750')
    expect(sent.batch?.routingVersion).toBe(1)
    expect(sent.batch?.items).toHaveLength(1)
    expect(sent.order.items[0].modifiers).toEqual([{ id: cheese.id, name: 'Extra cheese', price: '0.250' }])
    expect(sent.batch?.items[0]).toMatchObject({
      restaurantOrderItemId: bill.items[0].id,
      submittedQuantity: 1,
      notes: 'well done',
    })
    expect(sent.batch?.items[0].modifiers).toEqual([{ id: cheese.id, name: 'Extra cheese' }])

    const saved = await kitchenRows(bill.id)
    expect(saved.batches).toHaveLength(1)
    expect(saved.portions).toHaveLength(1)
    expect(saved.portions[0].station_id).toBe(stations.grill)
    assertPortionCleanOnline(saved.portions[0])
    expect(saved.allocations).toHaveLength(1)
    expect(saved.allocations[0].station_portion_id).toBe(saved.portions[0].id)
    expect(sent.batch?.items[0].stationPortionId).toBe(saved.portions[0].id)
    expect(sent.stationSummaries).toEqual([{
      batchId: sent.batch!.id,
      stationId: stations.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
      stationPortionId: saved.portions[0].id,
      routingRevision: 1,
      submittedQuantity: 1,
    }])
    expect(sent.fallbackWarnings).toEqual([])
  })

  it('routes an unmapped KWD 0.500 item and an explicit General item to one General portion at the branch revision (AC-017)', async () => {
    const branch = await f.a.branch('REV', false)
    const localStations = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'REV-1')
    const explicitGeneralItem = await seedItem(f.a.tenantId, { name: 'Bread Basket', sellingPrice: '0.750' })
    await assignStation(f.a.tenantId, branch.branchId, localStations.general, { itemId: explicitGeneralItem.id })
    await pg.query(
      'update branches set kitchen_station_revision = 3 where tenant_id = $1 and id = $2',
      [f.a.tenantId, branch.branchId],
    )

    const bill = (await (await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [
        { itemId: unmapped.id, quantity: 1, unitPrice: '0.500' },
        { itemId: explicitGeneralItem.id, quantity: 1, unitPrice: '0.750' },
      ],
    })).json()) as ProjectedOrder
    expect(bill.total).toBe('1.250')

    const sendRes = await sendOrder(bill.id, bill.updatedAt)
    expect(sendRes.status).toBe(200)
    const sent = (await sendRes.json()) as SendResult
    expect(sent.sentQuantity).toBe(2)
    expect(sent.order.total).toBe('1.250')
    expect(sent.batch?.routingVersion).toBe(1)

    const saved = await kitchenRows(bill.id)
    expect(saved.batches).toHaveLength(1)
    expect(saved.portions).toHaveLength(1)
    expect(saved.portions[0]).toMatchObject({
      branch_id: branch.branchId,
      station_id: localStations.general,
      station_name: 'General',
      station_name_ar: 'عام',
      routing_revision: 3,
    })
    assertPortionCleanOnline(saved.portions[0])
    expect(saved.allocations).toHaveLength(2)
    expect(saved.allocations.every(row => row.station_portion_id === saved.portions[0].id)).toBe(true)

    const unmappedLine = mustFind(bill.items, item => item.itemId === unmapped.id, 'unmapped line')
    expect(sent.stationSummaries).toEqual([{
      batchId: sent.batch!.id,
      stationId: localStations.general,
      stationName: 'General',
      stationNameAr: 'عام',
      stationPortionId: saved.portions[0].id,
      routingRevision: 3,
      submittedQuantity: 2,
    }])
    expect(sent.fallbackWarnings).toEqual([{
      restaurantOrderItemId: unmappedLine.id,
      stationId: localStations.general,
    }])
    const detail = (await (await readOrder(bill.id)).json()) as Record<string, unknown>
    expect(detail).not.toHaveProperty('fallbackWarnings')
  })

  it('submits a fully discounted KWD 0.000 payable line to its assigned station (AC-018)', async () => {
    const createRes = await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      discountType: 'percentage',
      discountValue: '100',
      discountReason: 'Complimentary',
      items: [{ itemId: burger.id, quantity: 1, unitPrice: '2.500' }],
    })
    expect(createRes.status).toBe(200)
    const bill = (await createRes.json()) as ProjectedOrder
    expect(bill).toMatchObject({ subtotal: '2.500', discountAmount: '2.500', total: '0.000' })

    const sendRes = await sendOrder(bill.id, bill.updatedAt)
    expect(sendRes.status).toBe(200)
    const sent = (await sendRes.json()) as SendResult
    expect(sent.sentQuantity).toBe(1)
    expect(sent.order.total).toBe('0.000')
    expect(sent.batch?.routingVersion).toBe(1)

    const saved = await kitchenRows(bill.id)
    expect(saved.batches).toHaveLength(1)
    expect(saved.portions).toHaveLength(1)
    expect(saved.portions[0].station_id).toBe(stations.grill)
    assertPortionCleanOnline(saved.portions[0])
    expect(saved.allocations).toHaveLength(1)
    expect(saved.allocations[0]).toMatchObject({
      restaurant_order_item_id: bill.items[0].id,
      station_portion_id: saved.portions[0].id,
      submitted_quantity: 1,
      status: 'pending',
    })
    expect(sent.stationSummaries).toEqual([{
      batchId: sent.batch!.id,
      stationId: stations.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
      stationPortionId: saved.portions[0].id,
      routingRevision: 1,
      submittedQuantity: 1,
    }])
    expect(sent.fallbackWarnings).toEqual([])
  })

  it('preserves sent assignments, progress and unsent water across read and resume (AC-019)', async () => {
    const bill = (await (await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: burger.id, quantity: 2, unitPrice: '2.500' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250' },
      ],
    })).json()) as ProjectedOrder
    const first = (await (await sendOrder(bill.id, bill.updatedAt)).json()) as SendResult
    const batch1Id = first.batch!.id
    await pg.query(
      `update kitchen_order_items koi set status = 'preparing'
       from kitchen_station_portions ksp
       where koi.tenant_id = $1 and koi.kitchen_order_id = $2
         and ksp.tenant_id = koi.tenant_id and ksp.id = koi.station_portion_id
         and ksp.station_id = $3`,
      [f.a.tenantId, batch1Id, stations.grill],
    )
    const added = (await (await addOrderItem(bill.id, {
      itemId: water.id,
      quantity: 1,
      unitPrice: '0.750',
      expectedUpdatedAt: first.order.updatedAt,
    })).json()) as ProjectedOrder

    const beforeResume = await kitchenRows(bill.id)
    const eventsBeforeResume = kitchenCreatedEvents().length

    const resumeRes = await resumeOrder(bill.id, f.a1.branchId, added.updatedAt)
    expect(resumeRes.status).toBe(200)
    const resumed = (await resumeRes.json()) as { id: string; updatedAt: string }
    expect(resumed.id).toBe(bill.id)
    expect(resumed.updatedAt).not.toBe(added.updatedAt)
    expect(await kitchenRows(bill.id)).toEqual(beforeResume)
    expect(kitchenCreatedEvents()).toHaveLength(eventsBeforeResume)

    const burgerLine = mustFind(added.items, item => item.itemId === burger.id, 'burger line')
    const juiceLine = mustFind(added.items, item => item.itemId === juice.id, 'juice line')
    const waterLine = mustFind(added.items, item => item.itemId === water.id, 'water line')
    const grillPortion = mustFind(beforeResume.portions, p => p.station_id === stations.grill, 'grill portion')
    const drinksPortion = mustFind(beforeResume.portions, p => p.station_id === stations.drinks, 'drinks portion')

    const expectedOrder = expect.objectContaining({
      id: bill.id,
      total: '7.000',
      hasSent: true,
      unsentQuantity: 1,
      items: expect.arrayContaining([
        expect.objectContaining({ id: burgerLine.id, sentQuantity: 2, unsentQuantity: 0, voidedQuantity: 0 }),
        expect.objectContaining({ id: juiceLine.id, sentQuantity: 1, unsentQuantity: 0, voidedQuantity: 0 }),
        expect.objectContaining({ id: waterLine.id, sentQuantity: 0, unsentQuantity: 1, voidedQuantity: 0 }),
      ]),
      kitchenOrders: [expect.objectContaining({
        id: batch1Id,
        batchNo: 1,
        routingVersion: 1,
        items: expect.arrayContaining([
          expect.objectContaining({
            restaurantOrderItemId: burgerLine.id,
            stationPortionId: grillPortion.id,
            status: 'preparing',
            remainingQuantity: 2,
          }),
          expect.objectContaining({
            restaurantOrderItemId: juiceLine.id,
            stationPortionId: drinksPortion.id,
            status: 'pending',
            remainingQuantity: 1,
          }),
        ]),
      })],
    })

    const detail = (await (await readOrder(bill.id)).json()) as ProjectedOrder
    const list = (await (await listOrders('?all=true')).json()) as ProjectedOrder[]
    const itemsList = (await (await readOrderItems(bill.id)).json()) as ProjectedOrderItem[]
    expect(detail).toEqual(expectedOrder)
    expect(detail).not.toHaveProperty('fallbackWarnings')
    expect(list).toContainEqual(expectedOrder)
    expect(itemsList).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: burgerLine.id, sentQuantity: 2, unsentQuantity: 0, voidedQuantity: 0 }),
      expect.objectContaining({ id: juiceLine.id, sentQuantity: 1, unsentQuantity: 0, voidedQuantity: 0 }),
      expect.objectContaining({ id: waterLine.id, sentQuantity: 0, unsentQuantity: 1, voidedQuantity: 0 }),
    ]))

    const sendRes = await sendOrder(bill.id, resumed.updatedAt)
    expect(sendRes.status).toBe(200)
    const afterResumeSend = (await sendRes.json()) as SendResult
    expect(afterResumeSend.sentQuantity).toBe(1)
    expect(afterResumeSend.batch?.batchNo).toBe(2)
    const finalRows = await kitchenRows(bill.id)
    expect(finalRows.batches).toHaveLength(2)
    const batch2Portions = finalRows.portions.filter(p => p.kitchen_order_id === afterResumeSend.batch!.id)
    expect(batch2Portions).toHaveLength(1)
    expect(batch2Portions[0].station_id).toBe(stations.drinks)
    assertPortionCleanOnline(batch2Portions[0])
    const batch2Allocs = finalRows.allocations.filter(a => a.kitchen_order_id === afterResumeSend.batch!.id)
    expect(batch2Allocs).toHaveLength(1)
    expect(batch2Allocs[0].restaurant_order_item_id).toBe(waterLine.id)
    expect(afterResumeSend.stationSummaries).toEqual([{
      batchId: afterResumeSend.batch!.id,
      stationId: stations.drinks,
      stationName: 'Drinks',
      stationNameAr: 'مشروبات',
      stationPortionId: batch2Portions[0].id,
      routingRevision: 1,
      submittedQuantity: 1,
    }])
    expect(afterResumeSend.fallbackWarnings).toEqual([])
  })

  it('keeps single-kitchen branch A2 unrouted at KWD 2.500 while branch A1 routes the same item (AC-006)', async () => {
    const sandwich = await seedItem(f.a.tenantId, { name: 'Sandwich', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, f.a1.branchId, stations.grill, { itemId: sandwich.id })

    const routedBill = (await (await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [{ itemId: sandwich.id, quantity: 1, unitPrice: '2.500' }],
    })).json()) as ProjectedOrder
    const legacyBill = (await (await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[2].id,
      items: [{ itemId: sandwich.id, quantity: 1, unitPrice: '2.500' }],
    })).json()) as ProjectedOrder

    const routedSent = (await (await sendOrder(routedBill.id, routedBill.updatedAt)).json()) as SendResult
    const legacySent = (await (await sendOrder(legacyBill.id, legacyBill.updatedAt)).json()) as SendResult

    expect(routedSent.order.total).toBe('2.500')
    expect(legacySent.order.total).toBe('2.500')
    expect(routedSent.batch?.routingVersion).toBe(1)
    expect(legacySent.batch?.routingVersion).toBe(0)

    const routedRows = await kitchenRows(routedBill.id)
    expect(routedRows.portions).toHaveLength(1)
    expect(routedRows.portions[0].station_id).toBe(stations.grill)
    assertPortionCleanOnline(routedRows.portions[0])
    expect(routedRows.allocations[0].station_portion_id).toBe(routedRows.portions[0].id)
    expect(routedSent.stationSummaries).toEqual([{
      batchId: routedSent.batch!.id,
      stationId: stations.grill,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
      stationPortionId: routedRows.portions[0].id,
      routingRevision: 1,
      submittedQuantity: 1,
    }])
    expect(routedSent.fallbackWarnings).toEqual([])

    const legacyRows = await kitchenRows(legacyBill.id)
    expect(legacyRows.batches).toHaveLength(1)
    expect(legacyRows.batches[0].routing_version).toBe(0)
    expect(legacyRows.portions).toEqual([])
    expect(legacyRows.allocations[0].station_portion_id).toBeNull()
    expect(legacySent.stationSummaries ?? []).toEqual([])
    expect(legacySent.fallbackWarnings ?? []).toEqual([])

    expect(await branchRoutingState(f.a.tenantId, f.a2.branchId)).toEqual({
      kitchen_stations_enabled: false,
      kitchen_station_revision: 0,
    })
    expect((await pg.query<{ selling_price: string }>('select selling_price from items where id = $1', [sandwich.id])).rows)
      .toEqual([{ selling_price: '2.500' }])
    await expectTenantBKitchenEmpty()
  })

  it('routes an item in a deactivated category to General with a matching fallback warning', async () => {
    const branch = await f.a.branch('CAT', false)
    const local = await seedStationBranch(pg, branch)
    const shift = await branch.open(f.cashier, 'CAT-1')
    const inactiveItem = await seedItem(f.a.tenantId, {
      name: 'Inactive Category Juice',
      sellingPrice: '1.250',
      categoryId: local.category,
    })
    const createRes = await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: shift.id,
      items: [{ itemId: inactiveItem.id, quantity: 1, unitPrice: '1.250' }],
    })
    expect(createRes.status).toBe(200)
    const bill = (await createRes.json()) as ProjectedOrder
    const line = mustFind(bill.items, item => item.itemId === inactiveItem.id, 'inactive category line')
    await pg.query('update categories set is_active = false where tenant_id = $1 and id = $2',
      [f.a.tenantId, local.category])
    try {
      const sendRes = await sendOrder(bill.id, bill.updatedAt)
      expect(sendRes.status).toBe(200)
      const sent = (await sendRes.json()) as SendResult
      expect(sent.sentQuantity).toBe(1)
      expect(sent.batch?.routingVersion).toBe(1)
      expect(sent.stationSummaries).toEqual([{
        batchId: sent.batch!.id,
        stationId: local.general,
        stationName: 'General',
        stationNameAr: 'عام',
        stationPortionId: expect.any(String),
        routingRevision: 1,
        submittedQuantity: 1,
      }])
      expect(sent.fallbackWarnings).toEqual([{
        restaurantOrderItemId: line.id,
        stationId: local.general,
      }])
      const saved = await kitchenRows(bill.id)
      expect(saved.portions).toHaveLength(1)
      expect(saved.portions[0]).toMatchObject({
        station_id: local.general,
        station_name: 'General',
        station_name_ar: 'عام',
      })
      expect(saved.allocations).toHaveLength(1)
      expect(saved.allocations[0].station_portion_id).toBe(saved.portions[0].id)
    } finally {
      await pg.query('update categories set is_active = true where tenant_id = $1 and id = $2',
        [f.a.tenantId, local.category])
    }
  })
})
