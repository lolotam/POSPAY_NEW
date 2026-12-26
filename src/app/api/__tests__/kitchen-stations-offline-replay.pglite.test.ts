/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger', () => ({ ...jest.requireActual('@/lib/ai/error-logger'), logError: jest.fn() }))
import { NextRequest } from 'next/server'
import { commands, commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { call, login, origin, prove, setup } from '@/lib/db/test-support/offline-fixture'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import {
  canonical,
  disposition,
  freezeBatch,
  submitPortions,
  type Command,
  type LocalBatch,
  type LocalBill,
} from '@/lib/pos/offline/queue'
import {
  parseOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { boundary } from '@/lib/pos/offline/sync'
import { GET as readKitchen } from '../kitchen-orders/route'
import { POST as sync } from '../pos/offline/sync/route'

type KitchenOrderRow = {
  id: string
  routing_version: number
  batch_no: number
  offline_submitted_at: Date | null
  offline_delivery_required: boolean
  printed_at: Date | null
  printed_by: string | null
  offline_handoff: string | null
  offline_handoff_revision: number | null
  offline_handoff_digest: string | null
  offline_handoff_at: Date | null
  offline_handoff_by: string | null
}

type PortionRow = {
  id: string
  kitchen_order_id: string
  station_id: string
  handoff_state: string | null
  handoff_revision: number | null
  handoff_by: string | null
  handoff_digest: string | null
  delivery_required: boolean
  dispatched_at: Date | null
  dispatch_source: string | null
  printed_at: Date | null
  printed_by: string | null
  print_origin: string | null
}

type TicketResponse = {
  id: string
  routingVersion: number
  offlineDeliveryRequired: boolean
  portions: Array<{
    id: string
    stationId: string
    handoffState: string | null
    handoffRevision: number | null
    deliveryRequired: boolean
    dispatchedAt: string | null
    dispatchSource: string | null
    printedAt: string | null
    printOrigin: string | null
    stationActive?: boolean
    reviewReason?: string | null
  }>
}

type CreatedOrder = Omit<LocalBill, 'localRevision'> & {
  id: string
  orderNo: string
  updatedAt: string
}

const FORBIDDEN_INTERNAL_KEYS = new Set(['printedBy', 'handoffBy', 'resolvedBy', 'handoffDigest'])

function collectForbiddenKeys(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) collectForbiddenKeys(entry, found)
    return found
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_INTERNAL_KEYS.has(key)) found.push(key)
      collectForbiddenKeys(nested, found)
    }
  }
  return found
}

async function importSigningKey(f: Awaited<ReturnType<typeof commandsFor>>) {
  return crypto.subtle.importKey(
    'jwk',
    f.key.privateKey.export({ format: 'jwk' }),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
}

async function setupRoutedOrderFixture() {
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

  const fallbackCatRes = await f0.pg.query<{ id: string }>(
    `insert into categories(tenant_id, name, is_active)
     values ($1, $2, true)
     returning id`,
    [tenantId, 'Sides ' + branchId],
  )
  const generalRes = await f0.pg.query<{ id: string }>(
    `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
     values ($1, 'Water', $2, $3, 1.750, 0.200, false, true)
     returning id`,
    [tenantId, 'SKU-WATER-' + branchId.slice(0, 8), fallbackCatRes.rows[0].id],
  )
  const generalItemId = generalRes.rows[0].id

  const f = await commandsFor(f0, '2.500')
  const routing = parseOfflineKitchenRouting((f.content as Record<string, unknown>).kitchenRouting)
  if (!routing || !routing.enabled) {
    throw new Error('Expected enabled offline kitchen routing snapshot')
  }
  const signingKey = await importSigningKey(f)

  const orderItems = [
    { id: crypto.randomUUID(), itemId: f.a1.line.itemId, quantity: 1, unitPrice: '2.500' },
    { id: crypto.randomUUID(), itemId: drinksItemId, quantity: 1, unitPrice: '2.000' },
    { id: crypto.randomUUID(), itemId: generalItemId, quantity: 1, unitPrice: '1.750' },
  ]

  return {
    f,
    stations,
    routing: routing as OfflineKitchenRoutingSnapshot,
    signingKey,
    orderItems,
    drinksItemId,
    generalItemId,
  }
}

async function createThreeItemOrder(
  ctx: Awaited<ReturnType<typeof setupRoutedOrderFixture>>,
  sequence = 1,
) {
  const parent = ctx.f.make(sequence, {
    operation: 'order.create',
    body: {
      orderType: 'takeaway',
      items: ctx.orderItems.map(item => ({ ...item, id: crypto.randomUUID() })),
    },
  })
  const res = await submit(parent)
  expect(res.status).toBe(200)
  const order = (await res.json()) as CreatedOrder
  expect(order.items).toHaveLength(3)
  return { parent, order }
}

async function readBoard(query: string): Promise<TicketResponse[]> {
  const res = await readKitchen(
    new NextRequest(origin + '/api/kitchen-orders?' + query, {
      headers: { host: new URL(origin).host },
    }),
  )
  expect(res.status).toBe(200)
  return (await res.json()) as TicketResponse[]
}

async function syncCommands(f: Awaited<ReturnType<typeof commandsFor>>, actions: Command[]) {
  const chains = [...new Set(actions.map(action => action.clientOrderId))].map(clientOrderId => {
    const header = boundary(actions.filter(action => action.clientOrderId === clientOrderId))
    const hash = f.hash(canonical(header))
    return { ...header, digest: hash, signature: f.proof(hash) }
  })
  return call(sync, {
    formatVersion: 1,
    chains,
    actions,
    deviceId: f.deviceId,
    currentGrantId: f.grantId,
    ...await prove(f.key, { deviceId: f.deviceId, purpose: 'sync' }),
  })
}

async function loadBatchAndPortions(f: Awaited<ReturnType<typeof commandsFor>>, batchId: string) {
  const batchRes = await f.pg.query<KitchenOrderRow>(
    `select id, routing_version, batch_no, offline_submitted_at, offline_delivery_required,
            printed_at, printed_by, offline_handoff, offline_handoff_revision,
            offline_handoff_digest, offline_handoff_at, offline_handoff_by
     from kitchen_orders
     where tenant_id = $1 and id = $2`,
    [f.scope.tenantId, batchId],
  )
  const portionRes = await f.pg.query<PortionRow>(
    `select id, kitchen_order_id, station_id, handoff_state, handoff_revision,
            handoff_by, handoff_digest, delivery_required, dispatched_at,
            dispatch_source, printed_at, printed_by, print_origin
     from kitchen_station_portions
     where tenant_id = $1 and kitchen_order_id = $2
     order by station_id asc`,
    [f.scope.tenantId, batchId],
  )
  return { batches: batchRes.rows, portions: portionRes.rows }
}

function requirePortion(portions: PortionRow[], stationId: string): PortionRow {
  const found = portions.find(portion => portion.station_id === stationId)
  if (!found) throw new Error('Expected station portion for ' + stationId)
  return found
}

describe('kitchen stations offline replay (T087)', () => {
  it('suppresses dispatch across retries when all 3 stations are handed with NULL legacy header columns (AC-082)', async () => {
    const ctx = await setupRoutedOrderFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const { parent, order } = await createThreeItemOrder(ctx)
      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      expect(batch.routingVersion).toBe(1)
      expect(batch.portions).toHaveLength(3)

      for (const stationId of [stations.grill, stations.drinks, stations.general]) {
        batch = disposition(batch, 'handed', stationId)
      }

      const frozen = await freezeBatch(batch, signingKey)
      const send: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: batch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen,
      }

      const firstRes = await submit(send)
      expect(firstRes.status).toBe(200)
      const firstBody = await firstRes.json()
      expect(firstBody).toMatchObject({
        batchId: batch.batchId,
        batchNo: 1,
        routingVersion: 1,
        disposition: 'handed',
        deliveryRequired: false,
      })

      // Clear idempotency keys to simulate a lost response retry.
      await f.pg.query('delete from idempotency_keys where tenant_id = $1', [f.scope.tenantId])
      const retryRes = await submit(send)
      expect(retryRes.status).toBe(200)
      expect(await retryRes.json()).toEqual(firstBody)

      const { batches, portions } = await loadBatchAndPortions(f, batch.batchId)
      expect(batches).toHaveLength(1)
      expect(batches[0]).toMatchObject({
        id: batch.batchId,
        routing_version: 1,
        offline_submitted_at: new Date(batch.submittedAt),
        offline_delivery_required: false,
        printed_at: null,
        printed_by: null,
        offline_handoff: null,
        offline_handoff_revision: null,
        offline_handoff_digest: null,
        offline_handoff_at: null,
        offline_handoff_by: null,
      })

      expect(portions).toHaveLength(3)
      for (const stationId of [stations.grill, stations.drinks, stations.general]) {
        const portion = requirePortion(portions, stationId)
        expect(portion.handoff_state).toBe('handed')
        expect(portion.dispatched_at).toBeNull()
        expect(portion.delivery_required).toBe(false)
        expect(portion.handoff_by).toBe(f.cashier)
      }

      expect(await readBoard(`activeOnly=true&branchId=${f.scope.branchId}`)).toEqual([])
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('dispatches all 3 active stations once with recovery source when not_handed (AC-083)', async () => {
    const ctx = await setupRoutedOrderFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const { parent, order } = await createThreeItemOrder(ctx)
      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      for (const stationId of [stations.grill, stations.drinks, stations.general]) {
        batch = disposition(batch, 'not_handed', stationId)
      }

      const send: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: batch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen: await freezeBatch(batch, signingKey),
      }

      const firstRes = await submit(send)
      expect(firstRes.status).toBe(200)
      const beforeRetry = await loadBatchAndPortions(f, batch.batchId)
      expect(beforeRetry.batches).toHaveLength(1)
      expect(beforeRetry.batches[0].offline_delivery_required).toBe(false)

      const firstDispatchedAt = new Map<string, number>()
      for (const stationId of [stations.grill, stations.drinks, stations.general]) {
        const portion = requirePortion(beforeRetry.portions, stationId)
        expect(portion.dispatched_at).not.toBeNull()
        expect(portion.dispatch_source).toBe('recovery')
        expect(portion.delivery_required).toBe(false)
        firstDispatchedAt.set(stationId, portion.dispatched_at!.getTime())

        const stationBoard = await readBoard(
          `activeOnly=true&branchId=${f.scope.branchId}&stationId=${stationId}`,
        )
        expect(stationBoard.map(ticket => ticket.id)).toEqual([batch.batchId])
      }

      await f.pg.query('delete from idempotency_keys where tenant_id = $1', [f.scope.tenantId])
      const retryRes = await submit(send)
      expect(retryRes.status).toBe(200)

      const afterRetry = await loadBatchAndPortions(f, batch.batchId)
      expect(afterRetry.batches).toHaveLength(1)
      expect(afterRetry.portions).toHaveLength(3)
      for (const stationId of [stations.grill, stations.drinks, stations.general]) {
        const portion = requirePortion(afterRetry.portions, stationId)
        expect(portion.dispatched_at!.getTime()).toBe(firstDispatchedAt.get(stationId))
        expect(portion.dispatch_source).toBe('recovery')
      }
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('replays mixed station dispositions via sync and enforces forward-only handoff revisions (AC-084, AC-085, AC-112)', async () => {
    const ctx = await setupRoutedOrderFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const { parent, order } = await createThreeItemOrder(ctx)
      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      batch = disposition(batch, 'handed', stations.grill)
      batch = disposition(batch, 'not_handed', stations.drinks)
      // General remains unspecified (revision 1).

      const frozen = await freezeBatch(batch, signingKey)
      const send: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: batch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen,
      }

      const syncRes = await syncCommands(f, [send])
      expect(syncRes.status).toBe(200)
      const syncBody = (await syncRes.json()) as { results: Array<{ outcome: string; actionId: string }> }
      expect(syncBody.results).toEqual([
        expect.objectContaining({ actionId: send.actionId, outcome: 'confirmed' }),
      ])

      // Retry through sync produces replayed without duplicating portions or dispatch.
      const syncRetry = await syncCommands(f, [send])
      expect(syncRetry.status).toBe(200)
      expect((await syncRetry.json()).results[0].outcome).toBe('replayed')

      const initial = await loadBatchAndPortions(f, batch.batchId)
      expect(initial.batches[0].offline_delivery_required).toBe(true)

      const grill = requirePortion(initial.portions, stations.grill)
      const drinks = requirePortion(initial.portions, stations.drinks)
      const general = requirePortion(initial.portions, stations.general)

      expect(grill).toMatchObject({ handoff_state: 'handed', dispatched_at: null, delivery_required: false })
      expect(drinks.handoff_state).toBe('not_handed')
      expect(drinks.dispatched_at).not.toBeNull()
      expect(drinks.dispatch_source).toBe('recovery')
      expect(drinks.delivery_required).toBe(false)
      expect(general).toMatchObject({ handoff_state: 'unspecified', dispatched_at: null, delivery_required: true })

      expect(
        (await readBoard(`activeOnly=true&branchId=${f.scope.branchId}&stationId=${stations.drinks}`))
          .map(t => t.id),
      ).toEqual([batch.batchId])
      expect(
        await readBoard(`activeOnly=true&branchId=${f.scope.branchId}&stationId=${stations.grill}`),
      ).toEqual([])
      expect(
        (await readBoard(`offlineDeliveryRequired=true&branchId=${f.scope.branchId}&stationId=${stations.general}`))
          .map(t => t.id),
      ).toEqual([batch.batchId])

      const handoffCmd = (
        seq: number,
        stationId: string,
        revision: number,
        nextDisposition: 'handed' | 'not_handed' | 'uncertain',
        reportedAt = new Date().toISOString(),
      ) =>
        f.make(seq, {
          operation: 'kitchen.handoff',
          clientOrderId: parent.clientOrderId,
          dependsOn: [send.actionId],
          body: {
            batchId: batch.batchId,
            stationId,
            routingVersion: 1,
            revision,
            disposition: nextDisposition,
            reportedAt,
          },
        })

      // Advance General rev 2 -> handed clears deliveryRequired on portion and batch.
      const advanceGeneral = handoffCmd(3, stations.general, 2, 'handed')
      const advanceRes = await submit(advanceGeneral)
      expect(advanceRes.status).toBe(200)
      expect(await advanceRes.json()).toMatchObject({
        batchId: batch.batchId,
        stationId: stations.general,
        revision: 2,
        disposition: 'handed',
        deliveryRequired: false,
      })

      const afterAdvance = await loadBatchAndPortions(f, batch.batchId)
      expect(afterAdvance.batches[0].offline_delivery_required).toBe(false)
      expect(requirePortion(afterAdvance.portions, stations.general)).toMatchObject({
        handoff_state: 'handed',
        handoff_revision: 2,
        delivery_required: false,
      })

      // Regressing Grill (handed -> not_handed) fails 409 Manager verification required.
      const regressGrill = await submit(handoffCmd(4, stations.grill, 3, 'not_handed'))
      expect([regressGrill.status, await regressGrill.json()]).toEqual([
        409,
        expect.objectContaining({ outcome: 'conflict', reason: 'Manager verification required' }),
      ])

      // Regressing already-dispatched Drinks fails 409 Manager verification required.
      const regressDrinks = await submit(handoffCmd(5, stations.drinks, 3, 'handed'))
      expect([regressDrinks.status, await regressDrinks.json()]).toEqual([
        409,
        expect.objectContaining({ outcome: 'conflict', reason: 'Manager verification required' }),
      ])

      // Idempotent replay of already-recorded Grill rev 2 entry succeeds.
      const grillRev2 = batch.portions!.find(portion => portion.stationId === stations.grill)!.history[1]
      const replaySame = await submit(
        handoffCmd(6, stations.grill, grillRev2.revision, grillRev2.disposition as 'handed', grillRev2.reportedAt),
      )
      expect(replaySame.status).toBe(200)

      // Altered timestamp at same recorded revision fails 409 Revision changed.
      const alteredAt = new Date(Date.parse(grillRev2.reportedAt) + 1000).toISOString()
      const replayAltered = await submit(
        handoffCmd(7, stations.grill, grillRev2.revision, grillRev2.disposition as 'handed', alteredAt),
      )
      expect([replayAltered.status, await replayAltered.json()]).toEqual([
        409,
        expect.objectContaining({ outcome: 'conflict', reason: 'Revision changed' }),
      ])
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('persists offline print claim on Grill without exposing internal actor or digest fields on board reads (AC-117)', async () => {
    const ctx = await setupRoutedOrderFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const { parent, order } = await createThreeItemOrder(ctx)
      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      batch = disposition(batch, 'handed', stations.grill)
      batch = disposition(batch, 'not_handed', stations.drinks)
      batch = disposition(batch, 'handed', stations.general)

      const claimedAt = new Date().toISOString()
      const claimedBatch: LocalBatch = {
        ...batch,
        portions: batch.portions!.map(portion =>
          portion.stationId === stations.grill
            ? { ...portion, print: { status: 'claimed', updatedAt: claimedAt } }
            : portion,
        ),
      }

      const send: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: claimedBatch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen: await freezeBatch(claimedBatch, signingKey),
      }

      const res = await submit(send)
      expect(res.status).toBe(200)

      const { portions } = await loadBatchAndPortions(f, claimedBatch.batchId)
      const grill = requirePortion(portions, stations.grill)
      const drinks = requirePortion(portions, stations.drinks)

      expect(grill.printed_at).not.toBeNull()
      expect(grill.printed_by).toBe(f.cashier)
      expect(grill.print_origin).toBe('offline')

      expect(drinks.printed_at).toBeNull()
      expect(drinks.print_origin).toBeNull()
      expect(drinks.dispatched_at).not.toBeNull()

      const board = await readBoard(`activeOnly=false&branchId=${f.scope.branchId}`)
      expect(board.map(ticket => ticket.id)).toContain(claimedBatch.batchId)
      expect(collectForbiddenKeys(board)).toEqual([])
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('keeps legacy disabled branch v0 replay working and isolates Tenant B (AC-087, AC-120)', async () => {
    const f = await commands()
    try {
      const parent = f.make(1)
      const orderRes = await submit(parent)
      expect(orderRes.status).toBe(200)
      const order = (await orderRes.json()) as CreatedOrder

      const { batch } = submitPortions({ ...order, localRevision: 0 })
      expect(batch.routingVersion).toBeUndefined()

      const signingKey = await importSigningKey(f)
      const uncertain = disposition(batch, 'uncertain')
      const send: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: batch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen: await freezeBatch(uncertain, signingKey),
      }

      const sendRes = await submit(send)
      expect(sendRes.status).toBe(200)
      expect((await loadBatchAndPortions(f, batch.batchId)).batches[0]).toMatchObject({
        routing_version: 0,
        offline_handoff: 'uncertain',
        offline_delivery_required: true,
      })

      const handoff = f.make(3, {
        operation: 'kitchen.handoff',
        clientOrderId: parent.clientOrderId,
        dependsOn: [send.actionId],
        body: {
          batchId: batch.batchId,
          revision: 3,
          disposition: 'handed',
          reportedAt: new Date().toISOString(),
        },
      })
      const handoffRes = await submit(handoff)
      expect(handoffRes.status).toBe(200)
      expect((await loadBatchAndPortions(f, batch.batchId)).batches[0]).toMatchObject({
        routing_version: 0,
        offline_handoff: 'handed',
        offline_delivery_required: false,
      })

      // Tenant B cannot submit Tenant A commands or read Tenant A kitchen orders.
      login(f.foreign, f.b.tenantId)
      expect((await submit(send)).status).toBe(403)
      expect(await readBoard('activeOnly=false')).toEqual([])
    } finally {
      await f.pg.close()
    }
  }, 120000)
})
