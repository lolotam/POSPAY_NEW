/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger', () => ({ ...jest.requireActual('@/lib/ai/error-logger'), logError: jest.fn() }))
import { login, origin, setup } from '@/lib/db/test-support/offline-fixture'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { attempt } from '@/lib/db/test-support/offline-cash'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import {
  disposition,
  freezeBatch,
  submitPortions,
  type Command,
  type LocalBill,
} from '@/lib/pos/offline/queue'
import {
  parseOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { GET as readKitchen } from '../kitchen-orders/route'
import { PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'

type CreatedOrder = Omit<LocalBill, 'localRevision'> & {
  id: string
  orderNo: string
  updatedAt: string
}

type PortionRow = {
  id: string
  station_id: string
  handoff_state: string | null
  handoff_revision: number | null
  handoff_by: string | null
  delivery_required: boolean
  dispatched_at: Date | null
  dispatch_source: string | null
  resolved_at: Date | null
  resolved_by: string | null
  resolution_reason: string | null
  resolution_outcome: string | null
}

type EventRow = {
  action_id: string
  actor_user_id: string | null
  event_type: string
  details: Record<string, unknown>
}

type ActivityRow = {
  user_id: string | null
  action: string
  entity_type: string
  entity_id: string | null
  metadata: Record<string, unknown> | null
}

async function setupRoutedResolutionFixture() {
  const f0 = await setup()
  const stations = await seedStationBranch(f0.pg, f0.a1)
  const tenantId = f0.a.tenantId
  const branchId = f0.a1.branchId

  await f0.pg.query(
    'update items set track_stock = false where tenant_id = $1 and id = $2',
    [tenantId, f0.a1.line.itemId],
  )
  const drinksRes = await f0.pg.query<{ id: string }>(
    `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
     values ($1, 'Mint Tea', $2, $3, 2.000, 0.400, false, true)
     returning id`,
    [tenantId, 'SKU-DRINKS-' + branchId.slice(0, 8), stations.category],
  )
  const drinksItemId = drinksRes.rows[0].id

  const f = await commandsFor(f0, '2.500')
  const routing = parseOfflineKitchenRouting((f.content as Record<string, unknown>).kitchenRouting)
  if (!routing || !routing.enabled) {
    throw new Error('Expected enabled offline kitchen routing snapshot')
  }
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    f.key.privateKey.export({ format: 'jwk' }),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )

  return {
    f,
    stations,
    routing: routing as OfflineKitchenRoutingSnapshot,
    signingKey,
    drinksItemId,
  }
}

async function createSentTwoStationBatch(
  ctx: Awaited<ReturnType<typeof setupRoutedResolutionFixture>>,
  grillState: 'uncertain' | 'not_handed' | 'handed',
  drinksState: 'uncertain' | 'not_handed' | 'handed',
  baseSeq = 1,
) {
  const parent = ctx.f.make(baseSeq, {
    operation: 'order.create',
    body: {
      orderType: 'takeaway',
      items: [
        { id: crypto.randomUUID(), itemId: ctx.f.a1.line.itemId, quantity: 1, unitPrice: '2.500' },
        { id: crypto.randomUUID(), itemId: ctx.drinksItemId, quantity: 1, unitPrice: '2.000' },
      ],
    },
  })
  const orderRes = await submit(parent)
  expect(orderRes.status).toBe(200)
  const order = (await orderRes.json()) as CreatedOrder

  let { batch } = submitPortions({ ...order, localRevision: 0 }, ctx.routing)
  batch = disposition(batch, grillState, ctx.stations.grill)
  batch = disposition(batch, drinksState, ctx.stations.drinks)

  const send: Command = {
    ...ctx.f.make(baseSeq + 1, {
      operation: 'kitchen.send',
      body: batch,
      clientOrderId: parent.clientOrderId,
      dependsOn: [parent.actionId],
    }),
    frozen: await freezeBatch(batch, ctx.signingKey),
  }
  const sendRes = await submit(send)
  expect(sendRes.status).toBe(200)
  return { parent, order, batch, send }
}

function putKitchen(id: string, body: unknown, key = crypto.randomUUID()) {
  const req = new NextRequest(origin + '/api/kitchen-orders/' + id, {
    method: 'PUT',
    headers: {
      host: new URL(origin).host,
      origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  })
  return updateKitchenOrder(req, { params: Promise.resolve({ id }) })
}

async function readActiveBoard(branchId: string, stationId?: string) {
  const query = stationId
    ? `activeOnly=true&branchId=${branchId}&stationId=${stationId}`
    : `activeOnly=true&branchId=${branchId}`
  const res = await readKitchen(
    new NextRequest(origin + '/api/kitchen-orders?' + query, {
      headers: { host: new URL(origin).host },
    }),
  )
  expect(res.status).toBe(200)
  return (await res.json()) as Array<{ id: string }>
}

async function loadPortions(f: Awaited<ReturnType<typeof setupRoutedResolutionFixture>>['f'], batchId: string) {
  return (
    await f.pg.query<PortionRow>(
      `select id, station_id, handoff_state, handoff_revision, handoff_by,
              delivery_required, dispatched_at, dispatch_source, resolved_at,
              resolved_by, resolution_reason, resolution_outcome
       from kitchen_station_portions
       where tenant_id = $1 and kitchen_order_id = $2
       order by station_id asc`,
      [f.scope.tenantId, batchId],
    )
  ).rows
}

describe('kitchen stations offline delivery resolution (T090)', () => {
  it('enforces auth, branch scope, schema and station-mismatch guards on resolve_delivery', async () => {
    const ctx = await setupRoutedResolutionFixture()
    const { f, stations } = ctx
    try {
      const { batch } = await createSentTwoStationBatch(ctx, 'uncertain', 'not_handed', 1)

      // Seed a legacy v0 batch on another order inside the same enabled branch.
      const v0Parent = f.make(3, { operation: 'order.create', body: { orderType: 'takeaway', items: [{ id: crypto.randomUUID(), itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.500' }] } })
      const v0Order = (await (await submit(v0Parent)).json()) as CreatedOrder
      const v0Batch = submitPortions({ ...v0Order, localRevision: 0 }).batch
      const v0Send: Command = {
        ...f.make(4, {
          operation: 'kitchen.send',
          body: v0Batch,
          clientOrderId: v0Parent.clientOrderId,
          dependsOn: [v0Parent.actionId],
        }),
        frozen: await freezeBatch(disposition(v0Batch, 'uncertain'), ctx.signingKey),
      }
      expect((await submit(v0Send)).status).toBe(200)

      const validBody = {
        action: 'resolve_delivery',
        stationId: stations.grill,
        outcome: 'received',
        revision: 2,
        reason: 'Confirmed handed',
      }

      // 401 unauthenticated.
      ;(authWithCompany as jest.Mock).mockImplementationOnce(async () => null)
      expect((await putKitchen(batch.batchId, validBody)).status).toBe(401)

      // 403 cashier without manageRestaurantOrders.
      login(f.waiter, f.scope.tenantId, 'cashier', { mode: 'scoped', branchIds: [f.a1.branchId] })
      expect((await putKitchen(batch.batchId, validBody)).status).toBe(403)

      // 404 cross-branch manager.
      login(f.otherBranch, f.scope.tenantId, 'manager', { mode: 'scoped', branchIds: [f.a2.branchId] })
      expect((await putKitchen(batch.batchId, validBody)).status).toBe(404)

      // 404 cross-tenant manager.
      login(f.foreign, f.b.tenantId, 'manager')
      expect((await putKitchen(batch.batchId, validBody)).status).toBe(404)

      // 400 schema guards: unpaired stationId/outcome, blank reason, allStations: true.
      login(f.colleague, f.scope.tenantId, 'manager')
      expect(
        (await putKitchen(batch.batchId, {
          action: 'resolve_delivery',
          stationId: stations.grill,
          revision: 2,
          reason: 'Missing outcome',
        })).status,
      ).toBe(400)
      expect(
        (await putKitchen(batch.batchId, {
          action: 'resolve_delivery',
          outcome: 'received',
          revision: 2,
          reason: 'Missing stationId',
        })).status,
      ).toBe(400)
      expect(
        (await putKitchen(batch.batchId, { ...validBody, reason: '   ' })).status,
      ).toBe(400)
      expect(
        (await putKitchen(batch.batchId, { ...validBody, allStations: true })).status,
      ).toBe(400)

      // 409 KITCHEN_STATION_MISMATCH: missing stationId on v1 batch.
      const missingStation = await putKitchen(batch.batchId, {
        action: 'resolve_delivery',
        revision: 2,
        reason: 'Omitted stationId',
      })
      expect([missingStation.status, await missingStation.json()]).toEqual([
        409,
        expect.objectContaining({ code: 'KITCHEN_STATION_MISMATCH' }),
      ])

      // 409 KITCHEN_STATION_MISMATCH: real branch station (General) not part of Grill+Drinks batch.
      const unknownMember = await putKitchen(batch.batchId, {
        ...validBody,
        stationId: stations.general,
      })
      expect([unknownMember.status, await unknownMember.json()]).toEqual([
        409,
        expect.objectContaining({ code: 'KITCHEN_STATION_MISMATCH' }),
      ])

      // 409 KITCHEN_STATION_MISMATCH: v0 batch given stationId.
      const v0WithStation = await putKitchen(v0Batch.batchId, {
        ...validBody,
        stationId: stations.general,
      })
      expect([v0WithStation.status, await v0WithStation.json()]).toEqual([
        409,
        expect.objectContaining({ code: 'KITCHEN_STATION_MISMATCH' }),
      ])
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('resolves uncertain Grill as received without dispatching or marking served, leaving Drinks untouched (AC-085)', async () => {
    const ctx = await setupRoutedResolutionFixture()
    const { f, stations } = ctx
    try {
      const { batch } = await createSentTwoStationBatch(ctx, 'uncertain', 'not_handed', 1)
      const before = await loadPortions(f, batch.batchId)
      const drinksBefore = before.find(p => p.station_id === stations.drinks)!

      login(f.colleague, f.scope.tenantId, 'manager')
      const res = await putKitchen(batch.batchId, {
        action: 'resolve_delivery',
        stationId: stations.grill,
        outcome: 'received',
        revision: 2,
        reason: 'Confirmed with Grill chef',
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({
        id: batch.batchId,
        stationId: stations.grill,
        revision: 3,
        outcome: 'received',
        dispatched: false,
        deliveryRequired: false,
        offlineDeliveryRequired: false,
        resolvedBy: f.colleague,
        resolutionReason: 'Confirmed with Grill chef',
      })

      const after = await loadPortions(f, batch.batchId)
      expect(after.find(p => p.station_id === stations.grill)).toMatchObject({
        handoff_state: 'resolved',
        resolution_outcome: 'received',
        dispatched_at: null,
        delivery_required: false,
        handoff_by: f.cashier,
        resolved_by: f.colleague,
        resolution_reason: 'Confirmed with Grill chef',
      })
      expect(after.find(p => p.station_id === stations.drinks)).toEqual(drinksBefore)

      const batchRow = await f.pg.query<{ offline_delivery_required: boolean }>(
        'select offline_delivery_required from kitchen_orders where tenant_id = $1 and id = $2',
        [f.scope.tenantId, batch.batchId],
      )
      expect(batchRow.rows).toEqual([{ offline_delivery_required: false }])

      const servedItems = await f.pg.query<{ id: string }>(
        `select id from kitchen_order_items
         where tenant_id = $1 and kitchen_order_id = $2 and status = 'served'`,
        [f.scope.tenantId, batch.batchId],
      )
      expect(servedItems.rows).toEqual([])
      expect(await readActiveBoard(f.scope.branchId, stations.grill)).toEqual([])
      expect((await readActiveBoard(f.scope.branchId, stations.drinks)).map(t => t.id)).toEqual([
        batch.batchId,
      ])
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('dispatches active uncertain Grill once on not_received, replays idempotently and audits distinct actors (AC-113)', async () => {
    const ctx = await setupRoutedResolutionFixture()
    const { f, stations } = ctx
    try {
      const { batch, send } = await createSentTwoStationBatch(ctx, 'uncertain', 'handed', 1)

      login(f.colleague, f.scope.tenantId, 'manager')
      const key = crypto.randomUUID()
      const payload = {
        action: 'resolve_delivery',
        stationId: stations.grill,
        outcome: 'not_received',
        revision: 2,
        reason: 'Grill did not receive ticket',
      }
      const firstRes = await putKitchen(batch.batchId, payload, key)
      expect(firstRes.status).toBe(200)
      const firstBody = await firstRes.json()
      expect(firstBody).toMatchObject({
        id: batch.batchId,
        stationId: stations.grill,
        revision: 3,
        outcome: 'not_received',
        dispatched: true,
        deliveryRequired: false,
        offlineDeliveryRequired: false,
      })

      const afterFirst = (await loadPortions(f, batch.batchId)).find(p => p.station_id === stations.grill)!
      expect(afterFirst.handoff_state).toBe('resolved')
      expect(afterFirst.resolution_outcome).toBe('not_received')
      expect(afterFirst.dispatched_at).not.toBeNull()
      expect(afterFirst.dispatch_source).toBe('recovery')
      expect(afterFirst.delivery_required).toBe(false)

      const itemStatuses = await f.pg.query<{ status: string }>(
        'select status from kitchen_order_items where tenant_id = $1 and kitchen_order_id = $2',
        [f.scope.tenantId, batch.batchId],
      )
      expect(itemStatuses.rows.every(row => row.status === 'pending')).toBe(true)
      expect((await readActiveBoard(f.scope.branchId, stations.grill)).map(t => t.id)).toEqual([
        batch.batchId,
      ])

      // Same Idempotency-Key + same body replays 200 without changing dispatched_at.
      const replayRes = await putKitchen(batch.batchId, payload, key)
      expect(replayRes.status).toBe(200)
      expect(await replayRes.json()).toEqual(firstBody)
      const afterReplay = (await loadPortions(f, batch.batchId)).find(p => p.station_id === stations.grill)!
      expect(afterReplay.dispatched_at!.getTime()).toBe(afterFirst.dispatched_at!.getTime())

      // New Idempotency-Key with stale revision returns 409 Delivery changed.
      const staleRes = await putKitchen(batch.batchId, payload, crypto.randomUUID())
      expect([staleRes.status, await staleRes.json()]).toEqual([
        409,
        expect.objectContaining({ error: 'Delivery changed' }),
      ])

      // Audit records distinguish originalHandoffBy (cashier) from resolvedBy (manager).
      const events = await f.pg.query<EventRow>(
        `select action_id, actor_user_id, event_type, details
         from pos_offline_action_events
         where tenant_id = $1 and action_id = $2 and event_type = 'handoff'
           and details->>'disposition' = 'resolved'`,
        [f.scope.tenantId, send.actionId],
      )
      expect(events.rows).toHaveLength(1)
      expect(events.rows[0].actor_user_id).toBe(f.colleague)
      expect(events.rows[0].details).toMatchObject({
        originalHandoffBy: f.cashier,
        resolvedBy: f.colleague,
        outcome: 'not_received',
        dispatched: true,
      })

      const activities = await f.pg.query<ActivityRow>(
        `select user_id, action, entity_type, entity_id, metadata
         from activity_logs
         where tenant_id = $1 and entity_type = 'kitchen_order' and entity_id = $2 and action = 'update'`,
        [f.scope.tenantId, batch.batchId],
      )
      expect(activities.rows).toHaveLength(1)
      expect(activities.rows[0].user_id).toBe(f.colleague)
      expect(activities.rows[0].metadata).toMatchObject({
        originalHandoffBy: f.cashier,
        resolvedBy: f.colleague,
        outcome: 'not_received',
        dispatched: true,
      })
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('refuses not_received dispatch for deactivated Grill while permitting received resolution (AC-086)', async () => {
    const ctx = await setupRoutedResolutionFixture()
    const { f, stations } = ctx
    try {
      await f.pg.query(
        'update kitchen_stations set is_active = false, updated_at = now() where tenant_id = $1 and id = $2',
        [f.scope.tenantId, stations.grill],
      )
      const { batch } = await createSentTwoStationBatch(ctx, 'not_handed', 'handed', 1)

      login(f.colleague, f.scope.tenantId, 'manager')
      const refuseDispatch = await putKitchen(batch.batchId, {
        action: 'resolve_delivery',
        stationId: stations.grill,
        outcome: 'not_received',
        revision: 2,
        reason: 'Attempt dispatch to inactive Grill',
      })
      expect([refuseDispatch.status, await refuseDispatch.json()]).toEqual([
        409,
        expect.objectContaining({ code: 'KITCHEN_ROUTING_REVIEW_REQUIRED' }),
      ])

      const stillUndispatched = (await loadPortions(f, batch.batchId)).find(
        p => p.station_id === stations.grill,
      )!
      expect(stillUndispatched).toMatchObject({
        station_id: stations.grill,
        dispatched_at: null,
        delivery_required: true,
      })

      const allowReceived = await putKitchen(batch.batchId, {
        action: 'resolve_delivery',
        stationId: stations.grill,
        outcome: 'received',
        revision: 2,
        reason: 'Confirmed handed before deactivation',
      })
      expect(allowReceived.status).toBe(200)
      const resolved = (await loadPortions(f, batch.batchId)).find(
        p => p.station_id === stations.grill,
      )!
      expect(resolved).toMatchObject({
        station_id: stations.grill,
        handoff_state: 'resolved',
        resolution_outcome: 'received',
        dispatched_at: null,
        delivery_required: false,
      })
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('attaches resolution handoff event to the original sale.create action for automatic routed batches (Plan §12.7)', async () => {
    const ctx = await setupRoutedResolutionFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const parent = f.make(1, {
        operation: 'order.create',
        body: {
          orderType: 'takeaway',
          items: [
            { id: crypto.randomUUID(), itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.500' },
            { id: crypto.randomUUID(), itemId: ctx.drinksItemId, quantity: 1, unitPrice: '2.000' },
          ],
        },
      })
      const order = (await (await submit(parent)).json()) as CreatedOrder

      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      batch = disposition(batch, 'uncertain', stations.grill)
      batch = disposition(batch, 'handed', stations.drinks)

      const [{ receipt_prefix: prefix }] = (
        await f.pg.query<{ receipt_prefix: string }>(
          'select receipt_prefix from pos_offline_devices where tenant_id = $1 and id = $2',
          [f.scope.tenantId, f.deviceId],
        )
      ).rows

      const request = {
        restaurantOrderId: order.id,
        expectedUpdatedAt: order.updatedAt,
        orderType: 'takeaway',
        warehouseId: f.scope.warehouseId,
        posOpeningEntryId: f.scope.openingId,
        cartItems: order.items.map(item => ({
          restaurantOrderItemId: item.id,
          itemId: item.itemId,
          name: item.itemName ?? item.itemId,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          total: item.unitPrice,
          modifiers: [],
          discount: '0.000',
          taxAmount: '0.000',
        })),
        total: '4.500',
        subtotal: '4.500',
        discount: '0.000',
        tax: '0.000',
        tipAmount: '0.000',
        payments: [{ method: 'cash', amount: '5.000' }],
      }

      const saleCmd: Command = {
        ...f.make(2, {
          operation: 'sale.create',
          origin: 'online',
          clientOrderId: parent.clientOrderId,
          restaurantOrderId: order.id,
          baseVersion: order.updatedAt,
          dependsOn: [parent.actionId],
          body: {
            request,
            currency: 'KWD',
            amount: '4.500',
            cashRetained: '4.500',
            cashTendered: '5.000',
            change: '0.500',
            status: 'received',
            offlineReceiptNo: `OFF-${prefix}-00000001`,
            checkoutId: crypto.randomUUID(),
            startedAt: Date.now(),
            method: 'POST',
            endpoint: '/api/sales',
            automatic: batch,
          },
        }),
        frozen: await freezeBatch(batch, signingKey),
      }

      const saleRes = await attempt(saleCmd)
      expect(saleRes.status).toBe(200)

      login(f.colleague, f.scope.tenantId, 'manager')
      const resolveRes = await putKitchen(batch.batchId, {
        action: 'resolve_delivery',
        stationId: stations.grill,
        outcome: 'received',
        revision: 2,
        reason: 'Confirmed Grill received automatic batch',
      })
      expect(resolveRes.status).toBe(200)

      const events = await f.pg.query<EventRow>(
        `select action_id, actor_user_id, event_type, details
         from pos_offline_action_events
         where tenant_id = $1 and action_id = $2 and event_type = 'handoff'
           and details->>'disposition' = 'resolved'`,
        [f.scope.tenantId, saleCmd.actionId],
      )
      expect(events.rows).toHaveLength(1)
      expect(events.rows[0].actor_user_id).toBe(f.colleague)
      expect(events.rows[0].details).toMatchObject({
        batchId: batch.batchId,
        stationId: stations.grill,
        outcome: 'received',
        originalHandoffBy: f.cashier,
        resolvedBy: f.colleague,
      })

      const foreignActions = await f.pg.query<{ id: string }>(
        'select id from pos_offline_actions where tenant_id = $1',
        [f.b.tenantId],
      )
      expect(foreignActions.rows).toEqual([])
    } finally {
      await f.pg.close()
    }
  }, 120000)
})
