/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger', () => ({ ...jest.requireActual('@/lib/ai/error-logger'), logError: jest.fn() }))
// The offline fixture registers the `@/lib/auth` and `@/lib/db/pool` mocks, so it
// has to load before any module that imports them: otherwise the real NextAuth
// module evaluates first and `next_auth_1.default` is not a function.
import { call, login, origin, prove, setup } from '@/lib/db/test-support/offline-fixture'
import { NextRequest } from 'next/server'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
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
import { boundary } from '@/lib/pos/offline/sync'
import {
  parseOfflineKitchenRouting,
  reserveStationPrint,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { GET as readBoardRoute } from '../kitchen-orders/route'
import { GET as readStationTicketRoute, PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'
import { POST as printKitchenTicket } from '../kitchen-orders/[id]/print/route'
import { POST as syncOfflineCommands } from '../pos/offline/sync/route'

/**
 * Station 5.5 (022-kitchen-stations) Slice 5A (US9 / T107) — the print evidence
 * of a routed ticket after an offline replay, read through the online routes.
 *
 * An Original is minted exactly once per station portion: the offline register
 * that reserved its print owns it (`print_origin = 'offline'`), the first
 * eligible online claim owns it otherwise (`print_origin = 'online'`), and every
 * later print is a copy (`copy: true`) that never rewrites the stored evidence.
 */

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
  printed_at: Date | null
  printed_by: string | null
  print_origin: string | null
}

type SentBatch = {
  batchId: string
  disposition: string
  deliveryRequired: boolean
  stations: Array<{
    stationId: string
    disposition: string
    revision: number
    dispatched: boolean
    deliveryRequired: boolean
  }>
}

type StationTicketView = {
  id: string
  active: boolean
  stationId: string
  stationPortionId: string
  printedAt: string | null
  printOrigin: string | null
  updatedAt: string
}

type SyncAnswer = { results: Array<{ actionId: string; outcome: string }> }

type KitchenOutput = 'kitchen_pc' | 'cashier'

async function setupPrintFixture(kitchenOutput: KitchenOutput) {
  const f0 = await setup()
  const stations = await seedStationBranch(f0.pg, f0.a1)
  const tenantId = f0.a.tenantId
  const branchId = f0.a1.branchId

  // The output mode of the branch decides which screen may print its tickets.
  await f0.pg.query<Record<string, unknown>>(
    'update branches set kitchen_output = $3 where tenant_id = $1 and id = $2',
    [tenantId, branchId, kitchenOutput],
  )
  await f0.pg.query<Record<string, unknown>>(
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
    branchId,
    drinksItemId,
    routing: routing as OfflineKitchenRoutingSnapshot,
    signingKey,
  }
}

type PrintFixture = Awaited<ReturnType<typeof setupPrintFixture>>

function batchPortion(batch: LocalBatch, stationId: string) {
  const portion = batch.portions?.find(candidate => candidate.stationId === stationId)
  if (!portion) throw new Error('Expected a local station portion for ' + stationId)
  return portion
}

function requirePortion(portions: PortionRow[], stationId: string): PortionRow {
  const found = portions.find(portion => portion.station_id === stationId)
  if (!found) throw new Error('Expected station portion for ' + stationId)
  return found
}

async function loadPortions(f: PrintFixture['f'], batchId: string) {
  return (
    await f.pg.query<PortionRow>(
      `select id, station_id, handoff_state, handoff_revision, handoff_by,
              delivery_required, dispatched_at, dispatch_source, resolved_at,
              resolved_by, resolution_reason, resolution_outcome,
              printed_at, printed_by, print_origin
       from kitchen_station_portions
       where tenant_id = $1 and kitchen_order_id = $2
       order by station_id asc`,
      [f.scope.tenantId, batchId],
    )
  ).rows
}

/** Builds the offline order (Hummus to Grill, Mint Tea to Drinks) and its frozen `kitchen.send`. */
async function buildOfflineSend(
  ctx: PrintFixture,
  sequence: number,
  prepare: (base: LocalBatch) => LocalBatch,
) {
  const parent = ctx.f.make(sequence, {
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
  expect(order.items).toHaveLength(2)

  const { batch: base } = submitPortions({ ...order, localRevision: 0 }, ctx.routing)
  expect(base.portions).toHaveLength(2)
  const batch = prepare(base)
  const send: Command = {
    ...ctx.f.make(sequence + 1, {
      operation: 'kitchen.send',
      body: batch,
      clientOrderId: parent.clientOrderId,
      dependsOn: [parent.actionId],
    }),
    frozen: await freezeBatch(batch, ctx.signingKey),
  }
  return { batch, send }
}

/** Replays the frozen `kitchen.send` through the direct intake. */
async function replayOfflineBatch(
  ctx: PrintFixture,
  sequence: number,
  prepare: (base: LocalBatch) => LocalBatch,
) {
  const built = await buildOfflineSend(ctx, sequence, prepare)
  const res = await submit(built.send)
  expect(res.status).toBe(200)
  return { ...built, result: (await res.json()) as SentBatch }
}

async function syncCommands(f: PrintFixture['f'], actions: Command[]) {
  const chains = [...new Set(actions.map(action => action.clientOrderId))].map(clientOrderId => {
    const header = boundary(actions.filter(action => action.clientOrderId === clientOrderId))
    const hash = f.hash(canonical(header))
    return { ...header, digest: hash, signature: f.proof(hash) }
  })
  return call(syncOfflineCommands, {
    formatVersion: 1,
    chains,
    actions,
    deviceId: f.deviceId,
    currentGrantId: f.grantId,
    ...await prove(f.key, { deviceId: f.deviceId, purpose: 'sync' }),
  })
}

async function activeBoard(branchId: string, stationId?: string): Promise<Array<{ id: string }>> {
  const query = stationId
    ? `activeOnly=true&branchId=${branchId}&stationId=${stationId}`
    : `activeOnly=true&branchId=${branchId}`
  const res = await readBoardRoute(
    new NextRequest(origin + '/api/kitchen-orders?' + query, {
      headers: { host: new URL(origin).host },
    }),
  )
  expect(res.status).toBe(200)
  return (await res.json()) as Array<{ id: string }>
}

/** `GET /api/kitchen-orders/[id]?branchId=…&stationId=…`: the fresh baseline of one station. */
async function readStationTicket(
  batchId: string,
  branchId: string,
  stationId: string,
): Promise<StationTicketView> {
  const res = await readStationTicketRoute(
    new NextRequest(
      origin + '/api/kitchen-orders/' + batchId + '?branchId=' + branchId + '&stationId=' + stationId,
      { headers: { host: new URL(origin).host } },
    ),
    { params: Promise.resolve({ id: batchId }) },
  )
  expect(res.status).toBe(200)
  return (await res.json()) as StationTicketView
}

function printTicket(batchId: string, body: object) {
  return printKitchenTicket(
    new NextRequest(origin + '/api/kitchen-orders/' + batchId + '/print', {
      method: 'POST',
      headers: { host: new URL(origin).host, origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: batchId }) },
  )
}

function putKitchen(id: string, body: object) {
  const req = new NextRequest(origin + '/api/kitchen-orders/' + id, {
    method: 'PUT',
    headers: {
      host: new URL(origin).host,
      origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  })
  return updateKitchenOrder(req, { params: Promise.resolve({ id }) })
}

describe('kitchen stations offline print evidence against online prints (T107)', () => {
  it.each([
    ['kitchen_pc', 'kds'],
    ['cashier', 'cashier'],
  ] as const)(
    'keeps the offline Grill original, lets Drinks claim the only online original and re-mints nothing on replay (AC-117, FR-088, FR-102, FR-104): kitchen_output=%s, screen=%s',
    async (kitchenOutput, screen) => {
      const ctx = await setupPrintFixture(kitchenOutput)
      const { f, stations, branchId } = ctx
      try {
        const reservedAt = new Date().toISOString()
        const { batch, send, result } = await replayOfflineBatch(ctx, 1, base =>
          disposition(reserveStationPrint(base, stations.grill, reservedAt), 'not_handed', stations.drinks))

        // Offline: the register reserved the Grill print (uncertain) and Drinks was not handed over.
        expect(batchPortion(batch, stations.grill)).toMatchObject({ print: { status: 'reserved', updatedAt: reservedAt } })
        expect(batchPortion(batch, stations.drinks)).toMatchObject({ print: { status: 'unclaimed' } })
        expect(result).toMatchObject({ batchId: batch.batchId, routingVersion: 1, disposition: 'uncertain', deliveryRequired: true })
        expect(result.stations).toEqual(expect.arrayContaining([
          expect.objectContaining({
            stationId: stations.grill, disposition: 'uncertain', revision: 2, dispatched: false, deliveryRequired: true,
          }),
          expect.objectContaining({
            stationId: stations.drinks, disposition: 'not_handed', revision: 2, dispatched: true, deliveryRequired: false,
          }),
        ]))

        // Replay stores the reservation as the Grill original evidence; Drinks is dispatched and unprinted.
        const replayed = await loadPortions(f, batch.batchId)
        expect(replayed).toHaveLength(2)
        const grillOriginal = requirePortion(replayed, stations.grill)
        expect(grillOriginal).toMatchObject({
          handoff_state: 'uncertain',
          handoff_revision: 2,
          handoff_by: f.cashier,
          dispatched_at: null,
          dispatch_source: null,
          delivery_required: true,
          print_origin: 'offline',
          printed_by: f.cashier,
        })
        expect(grillOriginal.printed_at).toEqual(new Date(reservedAt))
        expect(requirePortion(replayed, stations.drinks)).toMatchObject({
          handoff_state: 'not_handed',
          handoff_revision: 2,
          handoff_by: f.cashier,
          dispatched_at: expect.anything(),
          dispatch_source: 'recovery',
          delivery_required: false,
          printed_at: null,
          printed_by: null,
          print_origin: null,
        })

        // Online: both station views come from a fresh GET.
        login(f.colleague, f.scope.tenantId, 'manager')
        const grillView = await readStationTicket(batch.batchId, branchId, stations.grill)
        expect(grillView).toMatchObject({
          id: batch.batchId, active: false, stationId: stations.grill, printedAt: reservedAt, printOrigin: 'offline',
        })
        const drinksView = await readStationTicket(batch.batchId, branchId, stations.drinks)
        expect(drinksView).toMatchObject({
          id: batch.batchId, active: true, stationId: stations.drinks, printedAt: null, printOrigin: null,
        })

        // Drinks alone is eligible: its automatic print on the fresh baseline claims the Original.
        const drinksClaim = await printTicket(batch.batchId, {
          branchId, screen, stationId: stations.drinks, automatic: true, expectedUpdatedAt: drinksView.updatedAt,
        })
        expect([drinksClaim.status, await drinksClaim.json()]).toEqual([
          200,
          { copy: false, stationId: stations.drinks, portionId: drinksView.stationPortionId },
        ])

        // A later Grill print is a copy that keeps the offline evidence, and its automatic repeat is suppressed.
        const grillCopy = await printTicket(batch.batchId, { branchId, screen, stationId: stations.grill })
        expect([grillCopy.status, await grillCopy.json()]).toEqual([
          200,
          { copy: true, stationId: stations.grill, portionId: grillView.stationPortionId },
        ])
        const grillAutomatic = await printTicket(batch.batchId, {
          branchId, screen, stationId: stations.grill, automatic: true, expectedUpdatedAt: grillView.updatedAt,
        })
        expect([grillAutomatic.status, await grillAutomatic.json()]).toEqual([409, { error: 'Ticket changed' }])

        const printed = await loadPortions(f, batch.batchId)
        expect(requirePortion(printed, stations.grill)).toMatchObject({
          printed_at: grillOriginal.printed_at,
          printed_by: f.cashier,
          print_origin: 'offline',
        })
        const drinksOriginal = requirePortion(printed, stations.drinks)
        expect(drinksOriginal).toMatchObject({ print_origin: 'online', printed_by: f.colleague })
        expect(drinksOriginal.printed_at).not.toBeNull()

        // Reconnect from the register itself (its operator session): the accepted command is
        // replayed as-is, so neither Original is minted again nor overwritten.
        login(f.cashier, f.scope.tenantId)
        const retry = await submit(send)
        expect([retry.status, await retry.json()]).toEqual([200, result])
        expect(await loadPortions(f, batch.batchId)).toEqual(printed)
      } finally {
        await f.pg.close()
      }
    },
    120000,
  )

  it('synchronizes two handed stations once across two reconnects and never mints an online original for either (AC-082, FR-088, FR-104)', async () => {
    const ctx = await setupPrintFixture('kitchen_pc')
    const { f, stations, branchId } = ctx
    try {
      const { batch, send } = await buildOfflineSend(ctx, 1, base =>
        disposition(disposition(base, 'handed', stations.grill), 'handed', stations.drinks))

      // The register reconnects twice: the second synchronization replays the accepted command.
      const firstSync = await syncCommands(f, [send])
      expect(firstSync.status).toBe(200)
      expect((await firstSync.json()) as SyncAnswer).toMatchObject({
        results: [{ actionId: send.actionId, outcome: 'confirmed' }],
      })
      const secondSync = await syncCommands(f, [send])
      expect(secondSync.status).toBe(200)
      expect((await secondSync.json()) as SyncAnswer).toMatchObject({
        results: [{ actionId: send.actionId, outcome: 'replayed' }],
      })

      const synchronized = await loadPortions(f, batch.batchId)
      expect(synchronized).toHaveLength(2)
      for (const stationId of [stations.grill, stations.drinks]) {
        expect(requirePortion(synchronized, stationId)).toMatchObject({
          handoff_state: 'handed',
          handoff_revision: 2,
          handoff_by: f.cashier,
          dispatched_at: null,
          dispatch_source: null,
          delivery_required: false,
          printed_at: null,
          printed_by: null,
          print_origin: null,
        })
      }
      const header = await f.pg.query<{ offline_delivery_required: boolean }>(
        'select offline_delivery_required from kitchen_orders where tenant_id = $1 and id = $2',
        [f.scope.tenantId, batch.batchId],
      )
      expect(header.rows).toEqual([{ offline_delivery_required: false }])
      // Neither station receives another preparation instruction.
      expect(await activeBoard(branchId, stations.grill)).toEqual([])
      expect(await activeBoard(branchId, stations.drinks)).toEqual([])
      expect(await activeBoard(branchId)).toEqual([])

      // Delivered work gets no fresh online Original, whatever the baseline.
      login(f.colleague, f.scope.tenantId, 'manager')
      for (const stationId of [stations.grill, stations.drinks]) {
        const view = await readStationTicket(batch.batchId, branchId, stationId)
        expect(view).toMatchObject({ id: batch.batchId, active: false, stationId, printedAt: null, printOrigin: null })
        const automatic = await printTicket(batch.batchId, {
          branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: view.updatedAt,
        })
        expect([automatic.status, await automatic.json()]).toEqual([409, { error: 'Ticket changed' }])
        const manual = await printTicket(batch.batchId, { branchId, screen: 'kds', stationId })
        expect([manual.status, await manual.json()]).toEqual([
          200,
          { copy: true, stationId, portionId: view.stationPortionId },
        ])
      }
      expect(await loadPortions(f, batch.batchId)).toEqual(synchronized)
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('never issues an online original for an unprinted uncertain portion resolved as received (FR-088, FR-102)', async () => {
    const ctx = await setupPrintFixture('kitchen_pc')
    const { f, stations, branchId } = ctx
    try {
      const { batch } = await replayOfflineBatch(ctx, 1, base =>
        disposition(disposition(base, 'uncertain', stations.grill), 'handed', stations.drinks))
      const stationId = stations.grill

      login(f.colleague, f.scope.tenantId, 'manager')
      const resolved = await putKitchen(batch.batchId, {
        action: 'resolve_delivery', stationId, outcome: 'received', revision: 2, reason: 'Confirmed with Grill chef',
      })
      expect(resolved.status).toBe(200)
      expect(await resolved.json()).toMatchObject({
        id: batch.batchId, stationId, revision: 3, outcome: 'received', dispatched: false, deliveryRequired: false,
      })

      const before = await loadPortions(f, batch.batchId)
      expect(requirePortion(before, stationId)).toMatchObject({
        handoff_state: 'resolved',
        handoff_revision: 3,
        resolved_by: f.colleague,
        resolution_outcome: 'received',
        dispatched_at: null,
        delivery_required: false,
        printed_at: null,
        printed_by: null,
        print_origin: null,
      })

      // Received work is off the screen: the automatic claim fails closed and the manual print is a copy.
      const view = await readStationTicket(batch.batchId, branchId, stationId)
      expect(view).toMatchObject({ active: false, printedAt: null, printOrigin: null })
      const automatic = await printTicket(batch.batchId, {
        branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: view.updatedAt,
      })
      expect([automatic.status, await automatic.json()]).toEqual([409, { error: 'Ticket changed' }])
      const manual = await printTicket(batch.batchId, { branchId, screen: 'kds', stationId })
      expect([manual.status, await manual.json()]).toEqual([
        200,
        { copy: true, stationId, portionId: view.stationPortionId },
      ])
      expect(await loadPortions(f, batch.batchId)).toEqual(before)
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('lets only a fresh baseline claim the single online original of an unprinted uncertain portion resolved as not_received (FR-088, FR-102)', async () => {
    const ctx = await setupPrintFixture('kitchen_pc')
    const { f, stations, branchId } = ctx
    try {
      const { batch } = await replayOfflineBatch(ctx, 1, base =>
        disposition(disposition(base, 'uncertain', stations.grill), 'handed', stations.drinks))
      const stationId = stations.grill

      login(f.colleague, f.scope.tenantId, 'manager')
      const stale = await readStationTicket(batch.batchId, branchId, stationId)
      expect(stale).toMatchObject({ active: false, printedAt: null, printOrigin: null })

      const resolved = await putKitchen(batch.batchId, {
        action: 'resolve_delivery', stationId, outcome: 'not_received', revision: 2, reason: 'Grill did not receive ticket',
      })
      expect(resolved.status).toBe(200)
      expect(await resolved.json()).toMatchObject({
        id: batch.batchId, stationId, revision: 3, outcome: 'not_received', dispatched: true, deliveryRequired: false,
      })
      const dispatched = await loadPortions(f, batch.batchId)
      expect(requirePortion(dispatched, stationId)).toMatchObject({
        handoff_state: 'resolved',
        handoff_revision: 3,
        resolved_by: f.colleague,
        resolution_outcome: 'not_received',
        dispatched_at: expect.anything(),
        dispatch_source: 'recovery',
        delivery_required: false,
        printed_at: null,
        printed_by: null,
        print_origin: null,
      })

      // The dispatch moved the baseline: the stamp read before it no longer matches the ticket.
      const fresh = await readStationTicket(batch.batchId, branchId, stationId)
      expect(fresh).toMatchObject({ active: true, printedAt: null, printOrigin: null })
      expect(Date.parse(fresh.updatedAt)).toBeGreaterThan(Date.parse(stale.updatedAt))

      // Stale baseline: fail closed and stamp nothing.
      const staleClaim = await printTicket(batch.batchId, {
        branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: stale.updatedAt,
      })
      expect([staleClaim.status, await staleClaim.json()]).toEqual([409, { error: 'Ticket changed' }])
      expect(requirePortion(await loadPortions(f, batch.batchId), stationId).printed_at).toBeNull()

      // Fresh baseline: the first claim owns the online Original; the repeat is a copy.
      const claimBody = { branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: fresh.updatedAt }
      const original = await printTicket(batch.batchId, claimBody)
      expect([original.status, await original.json()]).toEqual([
        200,
        { copy: false, stationId, portionId: fresh.stationPortionId },
      ])
      const claimed = requirePortion(await loadPortions(f, batch.batchId), stationId)
      expect(claimed).toMatchObject({ print_origin: 'online', printed_by: f.colleague })
      expect(claimed.printed_at).not.toBeNull()

      const repeat = await printTicket(batch.batchId, claimBody)
      expect([repeat.status, await repeat.json()]).toEqual([
        200,
        { copy: true, stationId, portionId: fresh.stationPortionId },
      ])
      expect(requirePortion(await loadPortions(f, batch.batchId), stationId)).toEqual(claimed)
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('keeps the offline original of a reserved portion resolved as not_received: every online print is a copy (AC-117, FR-102, FR-104)', async () => {
    const ctx = await setupPrintFixture('kitchen_pc')
    const { f, stations, branchId } = ctx
    try {
      const reservedAt = new Date().toISOString()
      const { batch } = await replayOfflineBatch(ctx, 1, base =>
        disposition(reserveStationPrint(base, stations.grill, reservedAt), 'handed', stations.drinks))
      const stationId = stations.grill

      const original = requirePortion(await loadPortions(f, batch.batchId), stationId)
      expect(original).toMatchObject({
        handoff_state: 'uncertain',
        handoff_revision: 2,
        handoff_by: f.cashier,
        dispatched_at: null,
        delivery_required: true,
        print_origin: 'offline',
        printed_by: f.cashier,
      })
      expect(original.printed_at).toEqual(new Date(reservedAt))

      login(f.colleague, f.scope.tenantId, 'manager')
      const resolved = await putKitchen(batch.batchId, {
        action: 'resolve_delivery', stationId, outcome: 'not_received', revision: 2, reason: 'Grill did not receive ticket',
      })
      expect(resolved.status).toBe(200)
      expect(await resolved.json()).toMatchObject({
        id: batch.batchId, stationId, revision: 3, outcome: 'not_received', dispatched: true, deliveryRequired: false,
      })

      // The dispatch re-opens the portion for preparation and leaves the offline evidence untouched.
      const dispatched = await loadPortions(f, batch.batchId)
      expect(requirePortion(dispatched, stationId)).toMatchObject({
        handoff_state: 'resolved',
        handoff_revision: 3,
        resolved_by: f.colleague,
        resolution_outcome: 'not_received',
        dispatched_at: expect.anything(),
        dispatch_source: 'recovery',
        delivery_required: false,
      })
      expect(requirePortion(dispatched, stationId)).toMatchObject({
        printed_at: original.printed_at,
        printed_by: f.cashier,
        print_origin: 'offline',
      })

      const view = await readStationTicket(batch.batchId, branchId, stationId)
      expect(view).toMatchObject({
        id: batch.batchId, active: true, stationId, printedAt: reservedAt, printOrigin: 'offline',
      })

      // No second Original: neither the manual print nor the automatic print on a fresh baseline stamps again.
      const manual = await printTicket(batch.batchId, { branchId, screen: 'kds', stationId })
      expect([manual.status, await manual.json()]).toEqual([
        200,
        { copy: true, stationId, portionId: view.stationPortionId },
      ])
      const automatic = await printTicket(batch.batchId, {
        branchId, screen: 'kds', stationId, automatic: true, expectedUpdatedAt: view.updatedAt,
      })
      expect([automatic.status, await automatic.json()]).toEqual([
        200,
        { copy: true, stationId, portionId: view.stationPortionId },
      ])
      expect(await loadPortions(f, batch.batchId)).toEqual(dispatched)
    } finally {
      await f.pg.close()
    }
  }, 120000)
})
