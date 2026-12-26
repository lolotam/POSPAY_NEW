/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger', () => ({ ...jest.requireActual('@/lib/ai/error-logger'), logError: jest.fn() }))
import { eq, and } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { posOfflineActions } from '@/lib/db/schema'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { call, login, origin, setup } from '@/lib/db/test-support/offline-fixture'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { disposable } from '@/lib/pos/offline/disposal'
import {
  canonical,
  disposition,
  freezeBatch,
  sealCommand,
  submitPortions,
  type Command,
  type LocalBatch,
  type LocalBill,
  type QueueContext,
} from '@/lib/pos/offline/queue'
import {
  parseOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { GET as readKitchen } from '../kitchen-orders/route'
import { PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'
import { POST as quarantineChallenge } from '../pos/offline/quarantine/challenges/route'
import { POST as quarantineUpload } from '../pos/offline/quarantine/route'
import { POST as quarantineStatus } from '../pos/offline/quarantine/status/route'
import { GET as listReviews } from '../pos/offline/reviews/route'
import { POST as approveReview } from '../pos/offline/reviews/[reviewId]/approve/route'
import { POST as rejectReview } from '../pos/offline/reviews/[reviewId]/reject/route'

type CreatedOrder = Omit<LocalBill, 'localRevision'> & {
  id: string
  orderNo: string
  updatedAt: string
}

type PortionRow = {
  id: string
  station_id: string
  handoff_state: string | null
  handoff_by: string | null
  handoff_revision: number | null
  delivery_required: boolean
  dispatched_at: Date | null
  dispatch_source: string | null
}

type ReviewRow = {
  id: string
  action_id: string
  chain_digest: string
}

type EventRow = {
  event_type: string
  details: Record<string, unknown>
}

async function setupRoutedReviewFixture() {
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

async function createTwoStationOrder(
  ctx: Awaited<ReturnType<typeof setupRoutedReviewFixture>>,
  sequence = 1,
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
  const res = await submit(parent)
  expect(res.status).toBe(200)
  return { parent, order: (await res.json()) as CreatedOrder }
}

async function prepareQuarantinePayload(
  f: Awaited<ReturnType<typeof commandsFor>>,
  items: object[],
  purpose: 'quarantine_upload' | 'quarantine_ack',
) {
  const base = { grant: f.token, deviceId: f.deviceId }
  const requestDigest = f.hash(canonical(items))
  const issued = await call(quarantineChallenge, { ...base, purpose, requestDigest })
  expect(issued.status).toBe(200)
  const { challengeId, challenge } = (await issued.json()) as { challengeId: string; challenge: string }
  return {
    ...base,
    items,
    challengeId,
    challenge,
    deviceProof: f.proof(canonical({ challenge, purpose, requestDigest })),
  }
}

async function putKitchen(id: string, body: unknown, key = crypto.randomUUID()) {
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

async function checkDisposable(tenantId: string, actionId: string): Promise<boolean> {
  const result = await withAuthTenantTransaction(async (_session, db) => {
    const [record] = await db
      .select()
      .from(posOfflineActions)
      .where(and(eq(posOfflineActions.tenantId, tenantId), eq(posOfflineActions.id, actionId)))
    if (!record) throw new Error('Expected pos_offline_actions row ' + actionId)
    return disposable(db, record)
  })
  if (result === null) throw new Error('Expected authenticated tenant transaction')
  return result
}

describe('kitchen stations offline review, quarantine & disposal (T088)', () => {
  it('handles deactivated Grill after snapshot preparation without blocking active Drinks dispatch (AC-086)', async () => {
    const ctx = await setupRoutedReviewFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const orderA = await createTwoStationOrder(ctx, 1)
      const orderB = await createTwoStationOrder(ctx, 3)
      const orderC = await createTwoStationOrder(ctx, 5)

      // Deactivate Grill AFTER snapshot download, BEFORE sync.
      await f.pg.query(
        'update kitchen_stations set is_active = false, updated_at = now() where tenant_id = $1 and id = $2',
        [f.scope.tenantId, stations.grill],
      )

      // Case 1: Grill handed + Drinks not_handed -> handed evidence survives, Drinks dispatches once.
      let batchA = submitPortions({ ...orderA.order, localRevision: 0 }, routing).batch
      batchA = disposition(batchA, 'handed', stations.grill)
      batchA = disposition(batchA, 'not_handed', stations.drinks)
      const sendA: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: batchA,
          clientOrderId: orderA.parent.clientOrderId,
          dependsOn: [orderA.parent.actionId],
        }),
        frozen: await freezeBatch(batchA, signingKey),
      }
      const resA = await submit(sendA)
      expect(resA.status).toBe(200)
      const portionsA = (
        await f.pg.query<PortionRow>(
          `select id, station_id, handoff_state, handoff_by, handoff_revision,
                  delivery_required, dispatched_at, dispatch_source
           from kitchen_station_portions
           where tenant_id = $1 and kitchen_order_id = $2`,
          [f.scope.tenantId, batchA.batchId],
        )
      ).rows
      expect(portionsA.find(p => p.station_id === stations.grill)).toMatchObject({
        station_id: stations.grill,
        handoff_state: 'handed',
        dispatched_at: null,
        delivery_required: false,
      })
      const drinksA = portionsA.find(p => p.station_id === stations.drinks)!
      expect(drinksA.dispatched_at).not.toBeNull()
      expect(drinksA.dispatch_source).toBe('recovery')

      // Cases 2 & 3: Grill not_handed and uncertain -> Drinks STILL dispatches, Grill needs review.
      for (const [entry, grillState, seq] of [
        [orderB, 'not_handed', 4],
        [orderC, 'uncertain', 6],
      ] as const) {
        let batch = submitPortions({ ...entry.order, localRevision: 0 }, routing).batch
        batch = disposition(batch, grillState, stations.grill)
        batch = disposition(batch, 'not_handed', stations.drinks)
        const send: Command = {
          ...f.make(seq, {
            operation: 'kitchen.send',
            body: batch,
            clientOrderId: entry.parent.clientOrderId,
            dependsOn: [entry.parent.actionId],
          }),
          frozen: await freezeBatch(batch, signingKey),
        }
        const res = await submit(send)
        expect(res.status).toBe(200)
        const body = (await res.json()) as {
          stations: Array<{
            stationId: string
            dispatched: boolean
            deliveryRequired: boolean
            stationActive: boolean
            reviewRequired?: boolean
            reasonCode?: string
          }>
        }
        expect(body.stations.find(s => s.stationId === stations.grill)).toMatchObject({
          stationId: stations.grill,
          dispatched: false,
          deliveryRequired: true,
          stationActive: false,
          reviewRequired: true,
          reasonCode: 'KITCHEN_ROUTING_REVIEW_REQUIRED',
        })
        expect(body.stations.find(s => s.stationId === stations.drinks)).toMatchObject({
          stationId: stations.drinks,
          dispatched: true,
          deliveryRequired: false,
          stationActive: true,
        })

        const portions = (
          await f.pg.query<PortionRow>(
            `select id, station_id, handoff_state, handoff_by, handoff_revision,
                    delivery_required, dispatched_at, dispatch_source
             from kitchen_station_portions
             where tenant_id = $1 and kitchen_order_id = $2`,
            [f.scope.tenantId, batch.batchId],
          )
        ).rows
        expect(portions.find(p => p.station_id === stations.grill)).toMatchObject({
          station_id: stations.grill,
          handoff_state: grillState,
          dispatched_at: null,
          delivery_required: true,
        })
        const drinksPortion = portions.find(p => p.station_id === stations.drinks)!
        expect(drinksPortion.dispatched_at).not.toBeNull()
        expect(drinksPortion.dispatch_source).toBe('recovery')

        const handoffEvents = (
          await f.pg.query<EventRow>(
            `select event_type, details
             from pos_offline_action_events
             where tenant_id = $1 and action_id = $2 and event_type = 'handoff'`,
            [f.scope.tenantId, send.actionId],
          )
        ).rows
        expect(
          handoffEvents.some(
            ev =>
              ev.details.stationId === stations.grill &&
              ev.details.reasonCode === 'KITCHEN_ROUTING_REVIEW_REQUIRED',
          ),
        ).toBe(true)

        const pendingRes = await readKitchen(
          new NextRequest(
            `${origin}/api/kitchen-orders?offlineDeliveryRequired=true&branchId=${f.scope.branchId}`,
            { headers: { host: new URL(origin).host } },
          ),
        )
        expect(pendingRes.status).toBe(200)
        const pendingTickets = (await pendingRes.json()) as Array<{
          id: string
          portions: Array<{
            stationId: string
            stationActive?: boolean
            reviewReason?: string | null
          }>
        }>
        const ticket = pendingTickets.find(t => t.id === batch.batchId)
        expect(ticket?.portions.find(p => p.stationId === stations.grill)).toMatchObject({
          stationId: stations.grill,
          stationActive: false,
          reviewReason: 'KITCHEN_ROUTING_REVIEW_REQUIRED',
        })
      }
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('rejects missing or tampered frozen evidence and holds altered station routing as KITCHEN_ROUTING_UNPROVEN (AC-115)', async () => {
    const ctx = await setupRoutedReviewFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const { parent, order } = await createTwoStationOrder(ctx, 1)
      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      batch = disposition(batch, 'handed', stations.grill)
      batch = disposition(batch, 'handed', stations.drinks)

      const frozen = await freezeBatch(batch, signingKey)
      const baseCmd = f.make(2, {
        operation: 'kitchen.send',
        body: batch,
        clientOrderId: parent.clientOrderId,
        dependsOn: [parent.actionId],
      })

      // Missing frozen -> 409 HANDOFF_REQUIRED.
      const missingRes = await submit(baseCmd)
      expect([missingRes.status, await missingRes.json()]).toEqual([409, { error: 'HANDOFF_REQUIRED' }])

      // Tampered historyDigest on frozen portion -> 409 HANDOFF_CHANGED.
      const badHistory = await submit({
        ...baseCmd,
        frozen: {
          ...frozen,
          portions: frozen.portions!.map((portion, idx) =>
            idx === 0 ? { ...portion, historyDigest: 'a'.repeat(64) } : portion,
          ),
        },
      })
      expect([badHistory.status, await badHistory.json()]).toEqual([409, { error: 'HANDOFF_CHANGED' }])

      // Tampered itemIds on frozen portion -> 409 HANDOFF_CHANGED.
      const badItems = await submit({
        ...baseCmd,
        frozen: {
          ...frozen,
          portions: frozen.portions!.map((portion, idx) =>
            idx === 0 ? { ...portion, itemIds: [crypto.randomUUID()] } : portion,
          ),
        },
      })
      expect([badItems.status, await badItems.json()]).toEqual([409, { error: 'HANDOFF_CHANGED' }])

      // Tampered top-level evidenceDigest -> 409 HANDOFF_CHANGED.
      const badEvidence = await submit({
        ...baseCmd,
        frozen: { ...frozen, evidenceDigest: 'b'.repeat(64) },
      })
      expect([badEvidence.status, await badEvidence.json()]).toEqual([409, { error: 'HANDOFF_CHANGED' }])

      // Swap Grill and Drinks items while keeping valid device signature -> held KITCHEN_ROUTING_UNPROVEN.
      const p0 = batch.portions![0]
      const p1 = batch.portions![1]
      const swappedBatch: LocalBatch = {
        ...batch,
        portions: [
          { ...p0, items: p1.items },
          { ...p1, items: p0.items },
        ],
      }
      const swappedFrozen = await freezeBatch(swappedBatch, signingKey)
      const swappedCmd: Command = {
        ...f.make(3, {
          operation: 'kitchen.send',
          body: swappedBatch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen: swappedFrozen,
      }
      const unprovenRes = await submit(swappedCmd)
      expect([unprovenRes.status, await unprovenRes.json()]).toEqual([
        409,
        expect.objectContaining({ outcome: 'conflict', reason: 'KITCHEN_ROUTING_UNPROVEN' }),
      ])

      const batchCount = await f.pg.query<{ id: string }>(
        'select id from kitchen_orders where tenant_id = $1',
        [f.scope.tenantId],
      )
      const portionCount = await f.pg.query<{ id: string }>(
        'select id from kitchen_station_portions where tenant_id = $1',
        [f.scope.tenantId],
      )
      expect(batchCount.rows).toEqual([])
      expect(portionCount.rows).toEqual([])
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('exposes stationReceipts on review reject and preserves cashier attribution across quarantine intake and approve (AC-090)', async () => {
    const ctx = await setupRoutedReviewFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      // Part A: Held routed kitchen.send (expired grant) -> review shows stationReceipts -> reject resolves descendant.
      const rejectedOrder = await createTwoStationOrder(ctx, 1)
      let rejectedBatch = submitPortions({ ...rejectedOrder.order, localRevision: 0 }, routing).batch
      rejectedBatch = disposition(rejectedBatch, 'handed', stations.grill)
      rejectedBatch = disposition(rejectedBatch, 'uncertain', stations.drinks)
      const heldSend: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: rejectedBatch,
          clientOrderId: rejectedOrder.parent.clientOrderId,
          dependsOn: [rejectedOrder.parent.actionId],
        }),
        frozen: await freezeBatch(rejectedBatch, signingKey),
      }
      const childHandoff = f.make(3, {
        operation: 'kitchen.handoff',
        clientOrderId: rejectedOrder.parent.clientOrderId,
        dependsOn: [heldSend.actionId],
        body: {
          batchId: rejectedBatch.batchId,
          stationId: stations.drinks,
          routingVersion: 1,
          revision: 3,
          disposition: 'handed',
          reportedAt: new Date().toISOString(),
        },
      })

      await f.pg.query(
        `update pos_offline_grants
         set issued_at = now() - interval '25 hours', expires_at = now() - interval '1 hour'
         where tenant_id = $1 and id = $2`,
        [f.scope.tenantId, f.grantId],
      )
      expect((await submit(heldSend)).status).toBe(409)
      await f.pg.query(
        `update pos_offline_grants
         set issued_at = now(), expires_at = now() + interval '24 hours'
         where tenant_id = $1 and id = $2`,
        [f.scope.tenantId, f.grantId],
      )
      const blockedChild = await submit(childHandoff)
      expect([blockedChild.status, await blockedChild.json()]).toEqual([
        409,
        expect.objectContaining({ outcome: 'blocked', reason: 'DEPENDENCY' }),
      ])

      login(f.colleague, f.scope.tenantId, 'manager')
      const reviewsRes = await listReviews(
        new NextRequest(`${origin}/api/pos/offline/reviews?branchId=${f.scope.branchId}`, {
          headers: { host: new URL(origin).host },
        }),
      )
      expect(reviewsRes.status).toBe(200)
      const reviewList = (await reviewsRes.json()).results as Array<{
        id: string
        actionId: string
        stationReceipts?: {
          batchId: string
          routingVersion: number
          portions?: Array<{ stationId: string; disposition: string }>
        }
      }>
      const heldReview = reviewList.find(item => item.actionId === heldSend.actionId)
      expect(heldReview?.stationReceipts).toMatchObject({
        batchId: rejectedBatch.batchId,
        routingVersion: 1,
      })
      expect(heldReview?.stationReceipts?.portions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ stationId: stations.grill, disposition: 'handed' }),
          expect.objectContaining({ stationId: stations.drinks, disposition: 'uncertain' }),
        ]),
      )

      const rejectBody = {
        decisionId: crypto.randomUUID(),
        expectedReviewVersion: '1',
        reason: 'Discard stale routed batch',
      }
      const rejectRes = await call(rejectReview, rejectBody, { reviewId: heldReview!.id })
      expect(rejectRes.status).toBe(200)
      expect((await call(rejectReview, rejectBody, { reviewId: heldReview!.id })).status).toBe(200)

      const childRow = await f.pg.query<{ state: string; reason_code: string }>(
        'select state, reason_code from pos_offline_actions where tenant_id = $1 and id = $2',
        [f.scope.tenantId, childHandoff.actionId],
      )
      expect(childRow.rows).toEqual([{ state: 'resolved', reason_code: 'PARENT_REJECTED' }])

      const archivedAction = await f.pg.query<{ request_body: { frozen?: { portions?: unknown[] } } }>(
        'select request_body from pos_offline_actions where tenant_id = $1 and id = $2',
        [f.scope.tenantId, heldSend.actionId],
      )
      expect(archivedAction.rows[0].request_body.frozen?.portions).toHaveLength(2)
      expect(
        (
          await f.pg.query<{ id: string }>(
            'select id from kitchen_orders where tenant_id = $1 and id = $2',
            [f.scope.tenantId, rejectedBatch.batchId],
          )
        ).rows,
      ).toEqual([])

      // Part B: Quarantine intake (upload + ack) stores routed summary and manager approve keeps handoff_by = f.cashier.
      login(f.cashier, f.scope.tenantId)
      await f.pg.query(
        `update pos_offline_grants
         set issued_at = now(), expires_at = now() + interval '24 hours'
         where tenant_id = $1 and id = $2`,
        [f.scope.tenantId, f.grantId],
      )
      const qOrder = await createTwoStationOrder(ctx, 4)
      let qBatch = submitPortions({ ...qOrder.order, localRevision: 0 }, routing).batch
      qBatch = disposition(qBatch, 'handed', stations.grill)
      qBatch = disposition(qBatch, 'handed', stations.drinks)
      const qSend: Command = {
        ...f.make(5, {
          operation: 'kitchen.send',
          body: qBatch,
          clientOrderId: qOrder.parent.clientOrderId,
          dependsOn: [qOrder.parent.actionId],
        }),
        frozen: await freezeBatch(qBatch, signingKey),
      }
      const qCtx = {
        scope: f.scope,
        grant: f.token,
        recovery: f.rsa.publicKey.export({ format: 'jwk' }),
        recoveryId: 'archive',
        signingKey,
      } as unknown as QueueContext
      const envelope = await sealCommand(qCtx, qSend)

      const uploadRes = await call(
        quarantineUpload,
        await prepareQuarantinePayload(f, [envelope], 'quarantine_upload'),
      )
      expect(uploadRes.status).toBe(202)
      const { receipts } = (await uploadRes.json()) as {
        receipts: Array<{ actionId: string; receipt: string; received: true }>
      }

      const intakeEvents = await f.pg.query<EventRow>(
        `select event_type, details
         from pos_offline_action_events
         where tenant_id = $1 and action_id = $2 and event_type = 'intake'`,
        [f.scope.tenantId, qSend.actionId],
      )
      expect(intakeEvents.rows).toHaveLength(1)
      expect(intakeEvents.rows[0].details).toMatchObject({
        routingVersion: 1,
        batchId: qBatch.batchId,
        stations: expect.arrayContaining([
          expect.objectContaining({ stationId: stations.grill, disposition: 'handed', printStatus: 'unclaimed' }),
          expect.objectContaining({ stationId: stations.drinks, disposition: 'handed', printStatus: 'unclaimed' }),
        ]),
      })

      login(f.colleague, f.scope.tenantId, 'manager')
      const pendingAck = await call(
        quarantineStatus,
        await prepareQuarantinePayload(f, receipts, 'quarantine_ack'),
      )
      expect(pendingAck.status).toBe(200)
      expect((await pendingAck.json()).results[0].state).toBe('review_pending')

      const [qReview] = (
        await f.pg.query<ReviewRow>(
          'select id, action_id, chain_digest from pos_offline_reviews where tenant_id = $1 and action_id = $2',
          [f.scope.tenantId, qSend.actionId],
        )
      ).rows
      const approveRes = await call(
        approveReview,
        {
          decisionId: crypto.randomUUID(),
          expectedReviewVersion: '1',
          chainDigest: qReview.chain_digest,
          reason: 'Verified quarantined routed batch',
        },
        { reviewId: qReview.id },
      )
      expect(approveRes.status).toBe(200)

      const qPortions = await f.pg.query<{ station_id: string; handoff_by: string }>(
        'select station_id, handoff_by from kitchen_station_portions where tenant_id = $1 and kitchen_order_id = $2',
        [f.scope.tenantId, qBatch.batchId],
      )
      expect(qPortions.rows).toHaveLength(2)
      for (const portion of qPortions.rows) {
        expect(portion.handoff_by).toBe(f.cashier)
        expect(portion.handoff_by).not.toBe(f.colleague)
      }
    } finally {
      await f.pg.close()
    }
  }, 120000)

  it('keeps disposal blocked while any routed portion needs delivery confirmation and confirms once resolved', async () => {
    const ctx = await setupRoutedReviewFixture()
    const { f, stations, routing, signingKey } = ctx
    try {
      const { parent, order } = await createTwoStationOrder(ctx, 1)
      let { batch } = submitPortions({ ...order, localRevision: 0 }, routing)
      batch = disposition(batch, 'handed', stations.grill)
      batch = disposition(batch, 'uncertain', stations.drinks)

      const send: Command = {
        ...f.make(2, {
          operation: 'kitchen.send',
          body: batch,
          clientOrderId: parent.clientOrderId,
          dependsOn: [parent.actionId],
        }),
        frozen: await freezeBatch(batch, signingKey),
      }
      const qCtx = {
        scope: f.scope,
        grant: f.token,
        recovery: f.rsa.publicKey.export({ format: 'jwk' }),
        recoveryId: 'archive',
        signingKey,
      } as unknown as QueueContext
      const envelope = await sealCommand(qCtx, send)
      const uploadRes = await call(
        quarantineUpload,
        await prepareQuarantinePayload(f, [envelope], 'quarantine_upload'),
      )
      expect(uploadRes.status).toBe(202)
      const { receipts } = (await uploadRes.json()) as {
        receipts: Array<{ actionId: string; receipt: string; received: true }>
      }

      login(f.colleague, f.scope.tenantId, 'manager')
      const [review] = (
        await f.pg.query<ReviewRow>(
          'select id, action_id, chain_digest from pos_offline_reviews where tenant_id = $1 and action_id = $2',
          [f.scope.tenantId, send.actionId],
        )
      ).rows
      const approveRes = await call(
        approveReview,
        {
          decisionId: crypto.randomUUID(),
          expectedReviewVersion: '1',
          chainDigest: review.chain_digest,
          reason: 'Replay batch with uncertain Drinks portion',
        },
        { reviewId: review.id },
      )
      expect(approveRes.status).toBe(200)

      // Confirmed batch still has Drinks uncertain -> disposable === false and ack === review_pending.
      expect(await checkDisposable(f.scope.tenantId, send.actionId)).toBe(false)
      const ackBefore = await call(
        quarantineStatus,
        await prepareQuarantinePayload(f, receipts, 'quarantine_ack'),
      )
      expect(ackBefore.status).toBe(200)
      expect((await ackBefore.json()).results[0].state).toBe('review_pending')

      // Resolve Drinks portion via PUT /api/kitchen-orders/[id].
      const resolveRes = await putKitchen(batch.batchId, {
        action: 'resolve_delivery',
        stationId: stations.drinks,
        outcome: 'received',
        revision: 2,
        reason: 'Drinks station confirmed receipt',
      })
      expect(resolveRes.status).toBe(200)

      expect(await checkDisposable(f.scope.tenantId, send.actionId)).toBe(true)
      const ackAfter = await call(
        quarantineStatus,
        await prepareQuarantinePayload(f, receipts, 'quarantine_ack'),
      )
      expect(ackAfter.status).toBe(200)
      expect((await ackAfter.json()).results[0].state).toBe('final_disposition_confirmed')
    } finally {
      await f.pg.close()
    }
  }, 120000)
})
