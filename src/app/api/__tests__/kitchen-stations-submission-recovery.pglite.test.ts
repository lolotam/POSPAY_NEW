/** @jest-environment node */
import {
  assignStation,
  branchRoutingState,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  kitchenCreatedEvents,
  kitchenRows,
  mockPublication,
  pg,
  readOrder,
  seedItem,
  sendOrder,
  stations,
} from '@/lib/db/test-support/kitchen-submission'
import * as effects from '@/lib/effects/scope'

interface ProjectedOrderItem {
  id: string
  itemId: string | null
  quantity: number
  unitPrice: string
  notes: string | null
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

interface SendResult {
  order: ProjectedOrder
  batch: ProjectedBatch | null
  sentQuantity: number
}

interface OrderDbRow {
  updated_at: Date
  status: string
  sale_id: string | null
  subtotal: string
  discount_amount: string
  tax_amount: string
  total: string
  xmin: string
}

interface OrderItemDbRow {
  id: string
  quantity: number
  unit_price: string
  notes: string | null
}

interface IdempotencyDbRow {
  tenant_id: string
  scope: string
  key: string
  user_id: string
  branch_id: string | null
  request_hash: string
  status: string
  response_status: number | null
  response_body: unknown
  resource_id: string | null
  xmin: string
}

interface XminRow {
  id: string
  xmin: string
}

interface CounterDbRow {
  series: string
  last_value: string
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const DROP_FAILURE_TRIGGER_SQL = `
  DROP TRIGGER IF EXISTS z_ks_sub_rec_fail_second_portion ON kitchen_station_portions;
  DROP FUNCTION IF EXISTS ks_sub_rec_fail_second_portion();
  DROP SEQUENCE IF EXISTS ks_sub_rec_attempt_seq;
  DROP SEQUENCE IF EXISTS ks_sub_rec_passed_seq;
`

function assertUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new Error(`Expected UUID literal for fixture trigger, got: ${value}`)
  }
  return value
}

function mustFind<T>(rows: readonly T[], predicate: (row: T) => boolean, label: string): T {
  const found = rows.find(predicate)
  if (found === undefined) throw new Error(`Missing expected row: ${label}`)
  return found
}

async function installLateSecondPortionFailure(tenantId: string, branchId: string, orderId: string) {
  const safeTenant = assertUuid(tenantId)
  const safeBranch = assertUuid(branchId)
  const safeOrder = assertUuid(orderId)
  // Fixture-only trigger inside isolated in-memory PGlite: lets the first
  // destination portion (and its summary trigger) pass, then fails the second.
  await pg.exec(`
    CREATE SEQUENCE ks_sub_rec_attempt_seq;
    CREATE SEQUENCE ks_sub_rec_passed_seq;
    GRANT USAGE, SELECT ON SEQUENCE ks_sub_rec_attempt_seq, ks_sub_rec_passed_seq TO app_user;
    CREATE FUNCTION ks_sub_rec_fail_second_portion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.tenant_id = '${safeTenant}'::uuid
        AND NEW.branch_id = '${safeBranch}'::uuid
        AND NEW.restaurant_order_id = '${safeOrder}'::uuid
      THEN
        IF nextval('ks_sub_rec_attempt_seq') >= 2 THEN
          RAISE EXCEPTION 'injected late second destination write failure';
        END IF;
        PERFORM nextval('ks_sub_rec_passed_seq');
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER z_ks_sub_rec_fail_second_portion
      AFTER INSERT ON kitchen_station_portions
      FOR EACH ROW EXECUTE FUNCTION ks_sub_rec_fail_second_portion();
  `)
}

async function readFailureProbe() {
  const attempts = await pg.query<{ last_value: string; is_called: boolean }>(
    'SELECT last_value::text AS last_value, is_called FROM ks_sub_rec_attempt_seq',
  )
  const passed = await pg.query<{ last_value: string; is_called: boolean }>(
    'SELECT last_value::text AS last_value, is_called FROM ks_sub_rec_passed_seq',
  )
  return {
    attempts: attempts.rows[0]?.is_called ? Number(attempts.rows[0].last_value) : 0,
    passed: passed.rows[0]?.is_called ? Number(passed.rows[0].last_value) : 0,
  }
}

async function snapshotOrder(orderId: string) {
  const order = await pg.query<OrderDbRow>(
    `SELECT updated_at AT TIME ZONE 'UTC' AS updated_at,
            status, sale_id, subtotal, discount_amount, tax_amount, total, xmin::text AS xmin
     FROM restaurant_orders
     WHERE tenant_id = $1 AND id = $2`,
    [f.a.tenantId, orderId],
  )
  const items = await pg.query<OrderItemDbRow>(
    `SELECT id, quantity, unit_price, notes
     FROM restaurant_order_items
     WHERE tenant_id = $1 AND order_id = $2
     ORDER BY id`,
    [f.a.tenantId, orderId],
  )
  return { order: order.rows[0] ?? null, items: items.rows }
}

async function snapshotTenantCounts(tenantId: string) {
  const result = await pg.query<{
    batches: number
    portions: number
    allocations: number
    send_keys: number
  }>(
    `SELECT
       (SELECT count(*)::int FROM kitchen_orders WHERE tenant_id = $1) AS batches,
       (SELECT count(*)::int FROM kitchen_station_portions WHERE tenant_id = $1) AS portions,
       (SELECT count(*)::int FROM kitchen_order_items WHERE tenant_id = $1) AS allocations,
       (SELECT count(*)::int FROM idempotency_keys WHERE tenant_id = $1 AND scope = 'restaurant.send') AS send_keys`,
    [tenantId],
  )
  return result.rows[0]
}

async function snapshotCounters(tenantId: string) {
  const result = await pg.query<CounterDbRow>(
    `SELECT series, last_value::text AS last_value
     FROM document_counters
     WHERE tenant_id = $1
     ORDER BY series`,
    [tenantId],
  )
  return result.rows
}

async function snapshotIdempotencyRows(tenantId: string, key: string) {
  const result = await pg.query<IdempotencyDbRow>(
    `SELECT tenant_id, scope, key, user_id, branch_id, request_hash, status,
            response_status, response_body, resource_id, xmin::text AS xmin
     FROM idempotency_keys
     WHERE tenant_id = $1 AND scope = 'restaurant.send' AND key = $2`,
    [tenantId, key],
  )
  return result.rows
}

async function snapshotWriteEvidence(orderId: string, tenantId: string, key: string) {
  const [order, kitchen, batchXmins, portionXmins, allocationXmins, idempotency, tenantCounts, counters, routingState] =
    await Promise.all([
      snapshotOrder(orderId),
      kitchenRows(orderId),
      pg.query<XminRow>(
        `SELECT id, xmin::text AS xmin
         FROM kitchen_orders
         WHERE tenant_id = $1 AND restaurant_order_id = $2
         ORDER BY id`,
        [tenantId, orderId],
      ),
      pg.query<XminRow>(
        `SELECT id, xmin::text AS xmin
         FROM kitchen_station_portions
         WHERE tenant_id = $1 AND restaurant_order_id = $2
         ORDER BY id`,
        [tenantId, orderId],
      ),
      pg.query<XminRow>(
        `SELECT koi.id, koi.xmin::text AS xmin
         FROM kitchen_order_items koi
         JOIN kitchen_orders ko
           ON ko.tenant_id = koi.tenant_id AND ko.id = koi.kitchen_order_id
         WHERE koi.tenant_id = $1 AND ko.restaurant_order_id = $2
         ORDER BY koi.id`,
        [tenantId, orderId],
      ),
      snapshotIdempotencyRows(tenantId, key),
      snapshotTenantCounts(tenantId),
      snapshotCounters(tenantId),
      branchRoutingState(tenantId, f.a1.branchId),
    ])

  return {
    order,
    kitchen,
    batchXmins: batchXmins.rows,
    portionXmins: portionXmins.rows,
    allocationXmins: allocationXmins.rows,
    idempotency,
    tenantCounts,
    counters,
    routingState,
  }
}

function assertCleanOnlinePortions(
  portions: Awaited<ReturnType<typeof kitchenRows>>['portions'],
  expected: {
    tenantId: string
    branchId: string
    orderId: string
    batchId: string
    grillStationId: string
    drinksStationId: string
  },
) {
  expect(portions).toHaveLength(2)
  const grill = mustFind(portions, p => p.station_id === expected.grillStationId, 'grill portion')
  const drinks = mustFind(portions, p => p.station_id === expected.drinksStationId, 'drinks portion')

  for (const portion of [grill, drinks]) {
    expect(portion).toMatchObject({
      tenant_id: expected.tenantId,
      branch_id: expected.branchId,
      restaurant_order_id: expected.orderId,
      kitchen_order_id: expected.batchId,
      routing_revision: 1,
      routing_source_version: 1,
      left_screen_at: null,
      departure_reason: null,
      handoff_state: null,
      handoff_revision: null,
      handoff_at: null,
      handoff_by: null,
      handoff_digest: null,
      delivery_required: false,
      dispatch_source: 'online',
      resolved_at: null,
      resolved_by: null,
      resolution_reason: null,
      resolution_outcome: null,
      printed_at: null,
      printed_by: null,
      print_origin: null,
    })
    expect(portion.dispatched_at).not.toBeNull()
  }

  return { grill, drinks }
}

describe('kitchen station submission recovery (T033 / US2)', () => {
  let burger: Awaited<ReturnType<typeof seedItem>>
  let juice: Awaited<ReturnType<typeof seedItem>>

  beforeAll(async () => {
    burger = await seedItem(f.a.tenantId, { name: 'Recovery Burger', sellingPrice: '2.500' })
    await assignStation(f.a.tenantId, f.a1.branchId, stations.grill, { itemId: burger.id })
    juice = await seedItem(f.a.tenantId, {
      name: 'Recovery Juice',
      sellingPrice: '1.250',
      categoryId: stations.category,
    })
  })

  async function createMixedOrder() {
    const createRes = await createOrder({
      orderType: 'takeaway',
      posOpeningEntryId: f.openings[0].id,
      items: [
        { itemId: burger.id, quantity: 2, unitPrice: '2.500', notes: 'medium' },
        { itemId: juice.id, quantity: 1, unitPrice: '1.250', notes: 'no ice' },
      ],
    })
    expect(createRes.status).toBe(200)
    const bill = (await createRes.json()) as ProjectedOrder
    expect(bill.branchId).toBe(f.a1.branchId)
    expect(bill.total).toBe('6.250')
    expect(bill.unsentQuantity).toBe(3)
    expect(await kitchenRows(bill.id)).toEqual({ batches: [], portions: [], allocations: [] })
    return bill
  }

  it('rolls back order version, allocations, portions, batch, idempotency and broadcasts on late second-portion failure, then recovers once (AC-023)', async () => {
    const bill = await createMixedOrder()
    const burgerLine = mustFind(bill.items, item => item.itemId === burger.id, 'burger line')
    const juiceLine = mustFind(bill.items, item => item.itemId === juice.id, 'juice line')

    const key = crypto.randomUUID()
    const orderBefore = await snapshotOrder(bill.id)
    const countsBefore = await snapshotTenantCounts(f.a.tenantId)
    const countersBefore = await snapshotCounters(f.a.tenantId)
    const routingBefore = await branchRoutingState(f.a.tenantId, f.a1.branchId)

    // Assert the fixture order's legitimate creation event and no kitchen event,
    // then clear only call history so the failed-send assertion below starts clean.
    expect(mockPublication.mock.calls).toEqual([
      [f.a.tenantId, 'restaurant-order', 'created', bill.id, { branchIds: [f.a1.branchId] }],
    ])
    expect(kitchenCreatedEvents()).toEqual([])
    mockPublication.mockClear()

    try {
      await installLateSecondPortionFailure(f.a.tenantId, f.a1.branchId, bill.id)
      const failedRes = await sendOrder(bill.id, bill.updatedAt, key)
      expect(failedRes.status).toBe(500)
      expect(await readFailureProbe()).toEqual({ attempts: 2, passed: 1 })
    } finally {
      await pg.exec(DROP_FAILURE_TRIGGER_SQL)
    }

    expect(await snapshotOrder(bill.id)).toEqual(orderBefore)
    expect(await kitchenRows(bill.id)).toEqual({ batches: [], portions: [], allocations: [] })
    expect(await snapshotIdempotencyRows(f.a.tenantId, key)).toEqual([])
    expect(await snapshotTenantCounts(f.a.tenantId)).toEqual(countsBefore)
    expect(await snapshotCounters(f.a.tenantId)).toEqual(countersBefore)
    expect(await branchRoutingState(f.a.tenantId, f.a1.branchId)).toEqual(routingBefore)
    expect(mockPublication).not.toHaveBeenCalled()
    expect(kitchenCreatedEvents()).toEqual([])

    const afterFailure = (await (await readOrder(bill.id)).json()) as ProjectedOrder
    expect(afterFailure).toMatchObject({
      id: bill.id,
      branchId: f.a1.branchId,
      updatedAt: bill.updatedAt,
      total: '6.250',
      hasSent: false,
      unsentQuantity: 3,
      kitchenOrders: [],
    })
    expect(afterFailure.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: burgerLine.id, sentQuantity: 0, unsentQuantity: 2, voidedQuantity: 0 }),
      expect.objectContaining({ id: juiceLine.id, sentQuantity: 0, unsentQuantity: 1, voidedQuantity: 0 }),
    ]))

    const recoveredRes = await sendOrder(bill.id, bill.updatedAt, key)
    expect(recoveredRes.status).toBe(200)
    expect(recoveredRes.headers.get('Idempotent-Replay')).toBeNull()
    const recovered = (await recoveredRes.json()) as SendResult
    expect(recovered.sentQuantity).toBe(3)
    expect(recovered.order).toMatchObject({
      id: bill.id,
      branchId: f.a1.branchId,
      total: '6.250',
      hasSent: true,
      unsentQuantity: 0,
    })
    expect(recovered.order.updatedAt).not.toBe(bill.updatedAt)
    expect(recovered.batch).toMatchObject({
      restaurantOrderId: bill.id,
      batchNo: 1,
      routingVersion: 1,
      status: 'pending',
      leftScreenAt: null,
    })

    const saved = await kitchenRows(bill.id)
    expect(saved.batches).toHaveLength(1)
    const header = saved.batches[0]
    expect(header.id).toBe(recovered.batch?.id)
    expect(header).toMatchObject({
      tenant_id: f.a.tenantId,
      restaurant_order_id: bill.id,
      batch_no: 1,
      routing_version: 1,
      status: 'pending',
      left_screen_at: null,
      printed_at: null,
      printed_by: null,
      offline_submitted_at: null,
      offline_handoff: null,
      offline_delivery_required: false,
    })

    const { grill, drinks } = assertCleanOnlinePortions(saved.portions, {
      tenantId: f.a.tenantId,
      branchId: f.a1.branchId,
      orderId: bill.id,
      batchId: header.id,
      grillStationId: stations.grill,
      drinksStationId: stations.drinks,
    })

    expect(saved.allocations).toHaveLength(2)
    expect(mustFind(saved.allocations, a => a.restaurant_order_item_id === burgerLine.id, 'burger allocation'))
      .toMatchObject({
        tenant_id: f.a.tenantId,
        kitchen_order_id: header.id,
        station_portion_id: grill.id,
        submitted_quantity: 2,
        legacy_baseline_quantity: null,
        status: 'pending',
      })
    expect(mustFind(saved.allocations, a => a.restaurant_order_item_id === juiceLine.id, 'juice allocation'))
      .toMatchObject({
        tenant_id: f.a.tenantId,
        kitchen_order_id: header.id,
        station_portion_id: drinks.id,
        submitted_quantity: 1,
        legacy_baseline_quantity: null,
        status: 'pending',
      })

    const keyRows = await snapshotIdempotencyRows(f.a.tenantId, key)
    expect(keyRows).toHaveLength(1)
    expect(keyRows[0]).toMatchObject({
      tenant_id: f.a.tenantId,
      scope: 'restaurant.send',
      key,
      user_id: f.cashier,
      branch_id: f.a1.branchId,
      status: 'done',
      response_status: 200,
      resource_id: null,
      response_body: recovered,
    })

    expect(await snapshotCounters(f.a.tenantId)).toEqual(countersBefore)
    expect(await branchRoutingState(f.a.tenantId, f.a1.branchId)).toEqual(routingBefore)
    expect(kitchenCreatedEvents()).toEqual([
      [f.a.tenantId, 'kitchen-order', 'created', header.id, { branchIds: [f.a1.branchId] }, { restaurantOrderId: bill.id }],
    ])
    await expectTenantBKitchenEmpty()
  })

  it('recovers a lost response on exact same-key retry with one postcommit creation broadcast and no duplicate rows, counters, or commits (AC-024)', async () => {
    const bill = await createMixedOrder()
    const key = crypto.randomUUID()
    const countersBefore = await snapshotCounters(f.a.tenantId)
    const routingBefore = await branchRoutingState(f.a.tenantId, f.a1.branchId)

    const timeline: string[] = []
    const queuedEffectCounts: number[] = []
    const originalWithDeferred = effects.withDeferredEffects
    const withDeferredSpy = jest.spyOn(effects, 'withDeferredEffects').mockImplementation(async fn => {
      const outcome = await originalWithDeferred(fn)
      queuedEffectCounts.push(outcome.effects.length)
      if (queuedEffectCounts.length === 1) {
        const committed = await kitchenRows(bill.id)
        expect(committed.batches).toHaveLength(1)
        expect(committed.portions).toHaveLength(2)
        expect(committed.allocations).toHaveLength(2)
        const committedKeys = await snapshotIdempotencyRows(f.a.tenantId, key)
        expect(committedKeys).toHaveLength(1)
        expect(committedKeys[0]).toMatchObject({
          status: 'done',
          response_status: 200,
          branch_id: f.a1.branchId,
        })
        expect(kitchenCreatedEvents()).toHaveLength(0)
        timeline.push('committed')
      }
      return outcome
    })
    mockPublication.mockImplementation((_tenantId: unknown, entityType: unknown, action: unknown) => {
      if (entityType === 'kitchen-order' && action === 'created') timeline.push('broadcast')
    })

    try {
      // First send commits; client loses the HTTP response before processing it.
      const lostRes = await sendOrder(bill.id, bill.updatedAt, key)
      expect(lostRes.status).toBe(200)
      const originalBody = (await lostRes.json()) as SendResult
      const headerId = originalBody.batch?.id
      expect(headerId).toBeDefined()
      expect(originalBody.batch).toMatchObject({ batchNo: 1, routingVersion: 1 })
      expect(timeline).toEqual(['committed', 'broadcast'])
      expect(queuedEffectCounts).toHaveLength(1)
      expect(queuedEffectCounts[0]).toBeGreaterThanOrEqual(1)

      const afterCommit = await snapshotWriteEvidence(bill.id, f.a.tenantId, key)
      expect(afterCommit.kitchen.batches).toHaveLength(1)
      assertCleanOnlinePortions(afterCommit.kitchen.portions, {
        tenantId: f.a.tenantId,
        branchId: f.a1.branchId,
        orderId: bill.id,
        batchId: headerId!,
        grillStationId: stations.grill,
        drinksStationId: stations.drinks,
      })
      expect(afterCommit.kitchen.allocations).toHaveLength(2)
      expect(afterCommit.idempotency).toHaveLength(1)
      expect(afterCommit.counters).toEqual(countersBefore)
      expect(afterCommit.routingState).toEqual(routingBefore)

      const expectedBroadcast = [
        [f.a.tenantId, 'kitchen-order', 'created', headerId, { branchIds: [f.a1.branchId] }, { restaurantOrderId: bill.id }],
      ]
      expect(kitchenCreatedEvents()).toEqual(expectedBroadcast)

      // Exact same-key retry recovers the original payload without another commit, counter bump, or event.
      const retryRes = await sendOrder(bill.id, bill.updatedAt, key)
      expect(retryRes.status).toBe(200)
      expect(retryRes.headers.get('Idempotent-Replay')).toBe('true')
      expect(await retryRes.json()).toEqual(originalBody)
      expect(queuedEffectCounts).toHaveLength(2)
      expect(queuedEffectCounts[1]).toBe(0)
      expect(timeline).toEqual(['committed', 'broadcast'])
      expect(await snapshotWriteEvidence(bill.id, f.a.tenantId, key)).toEqual(afterCommit)
      expect(kitchenCreatedEvents()).toEqual(expectedBroadcast)

      // A competing request with a different key and the stale order version is refused without side effects.
      const staleKey = crypto.randomUUID()
      const staleRes = await sendOrder(bill.id, bill.updatedAt, staleKey)
      expect(staleRes.status).toBe(409)
      expect(await staleRes.json()).toMatchObject({ code: 'CONFLICT' })
      expect(await snapshotIdempotencyRows(f.a.tenantId, staleKey)).toEqual([])
      expect(await snapshotWriteEvidence(bill.id, f.a.tenantId, key)).toEqual(afterCommit)
      expect(kitchenCreatedEvents()).toEqual(expectedBroadcast)
      await expectTenantBKitchenEmpty()
    } finally {
      withDeferredSpy.mockRestore()
      mockPublication.mockReset()
      mockPublication.mockImplementation(() => undefined)
    }
  })

  it('emits at most one creation broadcast and preserves the committed batch when publication is interrupted before a same-key retry (AC-024)', async () => {
    const bill = await createMixedOrder()
    const key = crypto.randomUUID()
    const countersBefore = await snapshotCounters(f.a.tenantId)
    let droppedQueueLength = 0
    const flushSpy = jest.spyOn(effects, 'flushEffects').mockImplementationOnce(queue => {
      droppedQueueLength = queue.length
    })

    try {
      const firstRes = await sendOrder(bill.id, bill.updatedAt, key)
      expect(firstRes.status).toBe(200)
      const firstBody = (await firstRes.json()) as SendResult
      expect(firstBody.sentQuantity).toBe(3)
      expect(firstBody.batch).toMatchObject({ batchNo: 1, routingVersion: 1 })
      expect(droppedQueueLength).toBeGreaterThanOrEqual(1)
      expect(kitchenCreatedEvents()).toEqual([])

      const afterFirst = await snapshotWriteEvidence(bill.id, f.a.tenantId, key)
      expect(afterFirst.kitchen.batches).toHaveLength(1)
      assertCleanOnlinePortions(afterFirst.kitchen.portions, {
        tenantId: f.a.tenantId,
        branchId: f.a1.branchId,
        orderId: bill.id,
        batchId: firstBody.batch!.id,
        grillStationId: stations.grill,
        drinksStationId: stations.drinks,
      })
      expect(afterFirst.kitchen.allocations).toHaveLength(2)
      expect(afterFirst.idempotency).toHaveLength(1)
      expect(afterFirst.idempotency[0]).toMatchObject({
        status: 'done',
        response_status: 200,
        branch_id: f.a1.branchId,
      })

      const retryRes = await sendOrder(bill.id, bill.updatedAt, key)
      expect(retryRes.status).toBe(200)
      expect(retryRes.headers.get('Idempotent-Replay')).toBe('true')
      expect(await retryRes.json()).toEqual(firstBody)
      expect(await snapshotWriteEvidence(bill.id, f.a.tenantId, key)).toEqual(afterFirst)
      expect(await snapshotCounters(f.a.tenantId)).toEqual(countersBefore)
      expect(kitchenCreatedEvents()).toEqual([])
      await expectTenantBKitchenEmpty()
    } finally {
      flushSpy.mockRestore()
    }
  })

  it('refuses with 409 KITCHEN_ROUTING_FAILED when a legacy line references an item outside the current tenant scope (FR-012, AC-023)', async () => {
    const bill = await createMixedOrder()
    const burgerLine = mustFind(bill.items, item => item.itemId === burger.id, 'burger line')
    const juiceLine = mustFind(bill.items, item => item.itemId === juice.id, 'juice line')

    expect(mockPublication.mock.calls).toEqual([
      [f.a.tenantId, 'restaurant-order', 'created', bill.id, { branchIds: [f.a1.branchId] }],
    ])
    expect(kitchenCreatedEvents()).toEqual([])
    mockPublication.mockClear()

    // Seed a real catalogue item under tenant B; tenant A cannot see it under app_user + RLS.
    const foreignItem = await seedItem(f.b.tenantId, {
      name: 'Tenant B Secret Dish',
      sellingPrice: '1.500',
    })
    const persistedForeign = await pg.query<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM items WHERE id = $1',
      [foreignItem.id],
    )
    expect(persistedForeign.rows).toEqual([{ id: foreignItem.id, tenant_id: f.b.tenantId }])

    const visibleToTenantA = await pg.transaction(async tx => {
      await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [f.a.tenantId])
      await tx.query(`SELECT set_config('app.branch_ids', '*', true)`)
      await tx.exec('SET LOCAL ROLE app_user')
      return (await tx.query<{ id: string }>('SELECT id FROM items WHERE id = $1', [foreignItem.id])).rows
    })
    expect(visibleToTenantA).toEqual([])

    // Historical shape permitted without disabling any constraint: global single-column
    // items(id) FK from 0000 plus nullable UOM snapshot columns (0183 MATCH SIMPLE / checks).
    const legacyLineId = crypto.randomUUID()
    await pg.query(
      `INSERT INTO restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [legacyLineId, f.a.tenantId, bill.id, foreignItem.id, 'Legacy External Ref', 1, '1.500'],
    )
    await pg.query(
      `UPDATE restaurant_orders
       SET subtotal = '7.750', total = '7.750'
       WHERE tenant_id = $1 AND id = $2`,
      [f.a.tenantId, bill.id],
    )
    const legacyLineRow = await pg.query<{ item_id: string | null; item_unit_id: string | null }>(
      'SELECT item_id, item_unit_id FROM restaurant_order_items WHERE tenant_id = $1 AND id = $2',
      [f.a.tenantId, legacyLineId],
    )
    expect(legacyLineRow.rows).toEqual([{ item_id: foreignItem.id, item_unit_id: null }])

    const key = crypto.randomUUID()
    const orderBefore = await snapshotOrder(bill.id)
    if (!orderBefore.order) throw new Error('Missing expected order row')
    const expectedUpdatedAt = orderBefore.order.updated_at.toISOString()
    const countsBefore = await snapshotTenantCounts(f.a.tenantId)
    const countersBefore = await snapshotCounters(f.a.tenantId)
    const routingBefore = await branchRoutingState(f.a.tenantId, f.a1.branchId)
    const flushSpy = jest.spyOn(effects, 'flushEffects')

    try {
      const failedRes = await sendOrder(bill.id, expectedUpdatedAt, key)
      expect(failedRes.status).toBe(409)
      const body = (await failedRes.json()) as Record<string, unknown>
      expect(body).toMatchObject({ code: 'KITCHEN_ROUTING_FAILED' })
      const serializedBody = JSON.stringify(body)
      expect(serializedBody).not.toContain(f.b.tenantId)
      expect(serializedBody).not.toContain(foreignItem.id)
      expect(serializedBody).not.toContain(foreignItem.name)
      expect(serializedBody).not.toContain(foreignItem.sku)
      expect(flushSpy).not.toHaveBeenCalled()
    } finally {
      flushSpy.mockRestore()
    }

    expect(await snapshotOrder(bill.id)).toEqual(orderBefore)
    expect(await kitchenRows(bill.id)).toEqual({ batches: [], portions: [], allocations: [] })
    expect(await snapshotIdempotencyRows(f.a.tenantId, key)).toEqual([])
    expect(await snapshotTenantCounts(f.a.tenantId)).toEqual(countsBefore)
    expect(await snapshotCounters(f.a.tenantId)).toEqual(countersBefore)
    expect(await branchRoutingState(f.a.tenantId, f.a1.branchId)).toEqual(routingBefore)
    expect(mockPublication).not.toHaveBeenCalled()
    expect(kitchenCreatedEvents()).toEqual([])

    const afterRefusal = (await (await readOrder(bill.id)).json()) as ProjectedOrder
    expect(afterRefusal).toMatchObject({
      id: bill.id,
      branchId: f.a1.branchId,
      updatedAt: expectedUpdatedAt,
      total: '7.750',
      hasSent: false,
      unsentQuantity: 4,
      kitchenOrders: [],
    })
    expect(afterRefusal.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: burgerLine.id, sentQuantity: 0, unsentQuantity: 2, voidedQuantity: 0 }),
      expect.objectContaining({ id: juiceLine.id, sentQuantity: 0, unsentQuantity: 1, voidedQuantity: 0 }),
      expect.objectContaining({ id: legacyLineId, sentQuantity: 0, unsentQuantity: 1, voidedQuantity: 0 }),
    ]))
    await expectTenantBKitchenEmpty()
  })
})
