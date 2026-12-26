/** @jest-environment node */
// Keep fire-and-forget logging off the fixture's single transaction connection.
jest.mock('@/lib/ai/error-logger', () => ({
  ...jest.requireActual('@/lib/ai/error-logger'),
  logError: jest.fn(),
}))

import { attempt } from '@/lib/db/test-support/offline-cash'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { call, login, prove, setup } from '@/lib/db/test-support/offline-fixture'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { closeRequest } from '@/lib/db/test-support/shift-checkout'
import {
  canonical,
  disposition,
  freezeBatch,
  submitPortions,
  type LocalBatch,
  type LocalBill,
} from '@/lib/pos/offline/queue'
import {
  parseOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { POST as closeShift } from '../pos-opening-entries/[id]/close/route'
import { PUT as issueCredit } from '../pos/offline/devices/[deviceId]/credit/route'
import { POST as reconcileLate } from '../pos/offline/reviews/[reviewId]/reconcile-late-sale/route'
import { POST as verifyPayment } from '../pos/offline/reviews/[reviewId]/verify-payment/route'
import { POST as snapshot } from '../pos/offline/snapshot/route'
import { POST as terminalReport } from '../pos/offline/terminal-reports/route'

type StationFixture = Awaited<ReturnType<typeof seedThreeStationRegister>>

type ThreeStationOrder = {
  id: string
  updatedAt: string
  clientOrderId: string
  orderType: 'takeaway'
  items: Array<{
    id: string
    itemId: string
    itemName: string
    quantity: number
    unitPrice: string
    notes?: string | null
    modifiers?: Array<{ id: string; name?: string }>
  }>
}

type HandoffEventRow = {
  actor_user_id: string
  details: {
    batchId: string
    stationId: string
    portionId?: string
    routingVersion?: number
    revision: number
    disposition: string
  }
}

type PortionRow = {
  id: string
  station_id: string
  handoff_state: string
  handoff_revision: number
  handoff_by: string | null
  delivery_required: boolean
  dispatched_at: Date | null
  dispatch_source: string | null
}

async function importSigningKey(f: Awaited<ReturnType<typeof commandsFor>>): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    f.key.privateKey.export({ format: 'jwk' }),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
}

async function seedThreeStationRegister(options: { trackStock?: boolean } = {}) {
  const f0 = await setup()
  const stations = await seedStationBranch(f0.pg, f0.a1)
  const tenantId = f0.a.tenantId
  const trackStock = options.trackStock ?? false

  // Hummus (f0.a1.line.itemId) is routed to Grill by seedStationBranch.
  await f0.pg.query(
    'update items set track_stock = $3, selling_price = $4 where tenant_id = $1 and id = $2',
    [tenantId, f0.a1.line.itemId, trackStock, '3.500'],
  )

  const drinksRes = await f0.pg.query<{ id: string }>(
    `insert into items (tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
     values ($1, 'Mint Tea', $2, $3, 1.750, 0.300, $4, true)
     returning id`,
    [tenantId, 'TEA-' + crypto.randomUUID().slice(0, 8), stations.category, trackStock],
  )
  const generalRes = await f0.pg.query<{ id: string }>(
    `insert into items (tenant_id, name, sku, category_id, selling_price, cost_price, track_stock, is_active)
     values ($1, 'Bottled Water', $2, null, 1.000, 0.100, $3, true)
     returning id`,
    [tenantId, 'WTR-' + crypto.randomUUID().slice(0, 8), trackStock],
  )

  const f = await commandsFor(f0, '3.500')
  const routing = parseOfflineKitchenRouting(
    (f.content as Record<string, unknown>).kitchenRouting,
  )
  if (!routing || !routing.enabled) {
    throw new Error('Expected enabled offline kitchen routing snapshot')
  }
  const prefixRes = await f.pg.query<{ receipt_prefix: string }>(
    'select receipt_prefix from pos_offline_devices where tenant_id = $1 and id = $2',
    [tenantId, f.deviceId],
  )
  const receiptPrefix = prefixRes.rows[0].receipt_prefix
  const signingKey = await importSigningKey(f)

  return {
    f,
    stations,
    routing,
    receiptPrefix,
    signingKey,
    items: {
      grill: { itemId: f.a1.line.itemId, name: 'Hummus', unitPrice: '3.500' },
      drinks: { itemId: drinksRes.rows[0].id, name: 'Mint Tea', unitPrice: '1.750' },
      general: { itemId: generalRes.rows[0].id, name: 'Bottled Water', unitPrice: '1.000' },
    },
  }
}

async function createThreeStationOrder(
  ctx: StationFixture,
  options: { customerId?: string } = {},
) {
  const { f, items } = ctx
  const orderItems = [
    { id: crypto.randomUUID(), itemId: items.grill.itemId, quantity: 1, unitPrice: items.grill.unitPrice, modifiers: [] },
    { id: crypto.randomUUID(), itemId: items.drinks.itemId, quantity: 1, unitPrice: items.drinks.unitPrice, modifiers: [] },
    { id: crypto.randomUUID(), itemId: items.general.itemId, quantity: 1, unitPrice: items.general.unitPrice, modifiers: [] },
  ]
  const parent = f.make(1, {
    origin: 'offline',
    operation: 'order.create',
    body: {
      orderType: 'takeaway',
      ...(options.customerId ? { customerId: options.customerId } : {}),
      items: orderItems,
    },
  })
  const res = await submit(parent)
  expect(res.status).toBe(200)
  const order = (await res.json()) as ThreeStationOrder
  return { parent, order }
}

function buildSaleRequest(
  ctx: StationFixture,
  order: ThreeStationOrder,
  options: { customerId?: string; payments: Array<{ method: string; amount: string }> },
) {
  const { f, items } = ctx
  const priceByItemId = new Map([
    [items.grill.itemId, items.grill],
    [items.drinks.itemId, items.drinks],
    [items.general.itemId, items.general],
  ])
  const cartItems = order.items.map(line => {
    const meta = priceByItemId.get(line.itemId)!
    return {
      restaurantOrderItemId: line.id,
      itemId: line.itemId,
      name: meta.name,
      quantity: line.quantity,
      unitPrice: meta.unitPrice,
      total: meta.unitPrice,
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.000',
    }
  })
  return {
    restaurantOrderId: order.id,
    expectedUpdatedAt: order.updatedAt,
    orderType: 'takeaway' as const,
    ...(options.customerId ? { customerId: options.customerId } : {}),
    warehouseId: f.scope.warehouseId,
    posOpeningEntryId: f.scope.openingId,
    cartItems,
    subtotal: '6.250',
    discount: '0.000',
    tax: '0.000',
    tipAmount: '0.000',
    total: '6.250',
    payments: options.payments,
  }
}

function buildMixedRoutedBatch(
  order: ThreeStationOrder,
  clientOrderId: string,
  routing: OfflineKitchenRoutingSnapshot,
  stations: { grill: string; drinks: string; general: string },
): { base: LocalBatch; mixed: LocalBatch } {
  const bill: LocalBill = {
    clientOrderId,
    localRevision: 0,
    orderType: 'takeaway',
    items: order.items.map(line => ({
      id: line.id,
      itemId: line.itemId,
      itemName: line.itemName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      notes: line.notes ?? null,
      modifiers: line.modifiers ?? [],
    })),
  }
  const { batch: base } = submitPortions(bill, routing)
  const mixed = disposition(
    disposition(
      disposition(base, 'handed', stations.grill),
      'not_handed',
      stations.drinks,
    ),
    'uncertain',
    stations.general,
  )
  return { base, mixed }
}

async function assertMixedBatchAndEvents(
  ctx: StationFixture,
  batchId: string,
  expectedActorId: string,
) {
  const { f, stations } = ctx
  const tenantId = f.scope.tenantId

  const batchRes = await f.pg.query<{
    routing_version: number
    offline_delivery_required: boolean
  }>(
    `select routing_version::int as routing_version, offline_delivery_required
       from kitchen_orders
      where tenant_id = $1 and id = $2`,
    [tenantId, batchId],
  )
  expect(batchRes.rows).toEqual([
    { routing_version: 1, offline_delivery_required: true },
  ])

  const portionsRes = await f.pg.query<PortionRow>(
    `select id, station_id, handoff_state, handoff_revision::int as handoff_revision,
            handoff_by, delivery_required, dispatched_at, dispatch_source
       from kitchen_station_portions
      where tenant_id = $1 and kitchen_order_id = $2`,
    [tenantId, batchId],
  )
  expect(portionsRes.rows).toHaveLength(3)

  const byStation = new Map(portionsRes.rows.map(row => [row.station_id, row]))
  expect(byStation.get(stations.grill)).toMatchObject({
    handoff_state: 'handed',
    handoff_revision: 2,
    handoff_by: expectedActorId,
    delivery_required: false,
    dispatched_at: null,
    dispatch_source: null,
  })
  expect(byStation.get(stations.drinks)).toMatchObject({
    handoff_state: 'not_handed',
    handoff_revision: 2,
    handoff_by: expectedActorId,
    delivery_required: false,
    dispatch_source: 'recovery',
  })
  expect(byStation.get(stations.drinks)?.dispatched_at).not.toBeNull()
  expect(byStation.get(stations.general)).toMatchObject({
    handoff_state: 'uncertain',
    handoff_revision: 2,
    handoff_by: expectedActorId,
    delivery_required: true,
    dispatched_at: null,
    dispatch_source: null,
  })

  const eventsRes = await f.pg.query<HandoffEventRow>(
    `select actor_user_id, details
       from pos_offline_action_events
      where tenant_id = $1 and event_type = 'handoff'
        and details->>'batchId' = $2`,
    [tenantId, batchId],
  )
  expect(eventsRes.rows).toHaveLength(6)
  for (const row of eventsRes.rows) {
    expect(row.actor_user_id).toBe(expectedActorId)
    expect(row.details.routingVersion).toBe(1)
    expect(row.details.batchId).toBe(batchId)
  }
  for (const [stationId, expectedState] of [
    [stations.grill, 'handed'],
    [stations.drinks, 'not_handed'],
    [stations.general, 'uncertain'],
  ] as const) {
    const stationEvents = eventsRes.rows
      .filter(row => row.details.stationId === stationId)
      .sort((a, b) => a.details.revision - b.details.revision)
    expect(stationEvents.map(row => ({
      revision: row.details.revision,
      disposition: row.details.disposition,
    }))).toEqual([
      { revision: 1, disposition: 'unspecified' },
      { revision: 2, disposition: expectedState },
    ])
  }
}

describe('kitchen stations offline settlement (T089 PGlite)', () => {
  it('commits cash sale.create atomically with routed 3-station automatic batch and per-station handoff events', async () => {
    const ctx = await seedThreeStationRegister()
    try {
      const { f, stations, routing, receiptPrefix, signingKey } = ctx
      const tenantId = f.scope.tenantId
      const { parent, order } = await createThreeStationOrder(ctx)
      const { base, mixed } = buildMixedRoutedBatch(order, parent.clientOrderId, routing, stations)
      const receiptNo = 'OFF-' + receiptPrefix + '-00000001'
      const request = buildSaleRequest(ctx, order, {
        payments: [{ method: 'cash', amount: '10.000' }],
      })

      const pay = f.make(2, {
        origin: 'offline',
        operation: 'sale.create',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: {
          request,
          automatic: base,
          currency: 'KWD',
          amount: '6.250',
          cashRetained: '6.250',
          cashTendered: '10.000',
          change: '3.750',
          status: 'received',
          offlineReceiptNo: receiptNo,
          checkoutId: crypto.randomUUID(),
          startedAt: Date.now(),
          method: 'POST',
          endpoint: '/api/sales',
        },
      })
      const cmd = { ...pay, frozen: await freezeBatch(mixed, signingKey) }

      const res = await attempt(cmd)
      expect(res.status).toBe(200)
      const saleJson = (await res.json()) as { id: string; offlineReceiptNo: string }
      expect(saleJson.offlineReceiptNo).toBe(receiptNo)

      const salesRes = await f.pg.query<{
        id: string
        subtotal: string
        total: string
        offline_receipt_no: string
        created_by: string
      }>(
        `select id, subtotal, total, offline_receipt_no, created_by
           from sales
          where tenant_id = $1`,
        [tenantId],
      )
      expect(salesRes.rows).toEqual([
        {
          id: saleJson.id,
          subtotal: '6.250',
          total: '6.250',
          offline_receipt_no: receiptNo,
          created_by: f.cashier,
        },
      ])

      await assertMixedBatchAndEvents(ctx, base.batchId, f.cashier)
    } finally {
      await ctx.f.pg.close()
    }
  }, 120_000)

  it('commits credit sale.create atomically with routed automatic batch and consumes allowance', async () => {
    const ctx = await seedThreeStationRegister()
    try {
      const { f, stations, routing, receiptPrefix, signingKey } = ctx
      const tenantId = f.scope.tenantId
      const customerId = crypto.randomUUID()
      await f.pg.query(
        `insert into customers (tenant_id, id, name, credit_limit)
         values ($1, $2, 'Credit Buyer', 20.000)`,
        [tenantId, customerId],
      )

      const issueRes = await call(
        issueCredit,
        {
          currency: 'KWD',
          settingsRevision: '0',
          grantId: f.grantId,
          reason: 'Dinner service',
          allocations: [{ customerId, amount: '10.000' }],
        },
        { deviceId: f.deviceId },
      )
      expect(issueRes.status).toBe(200)
      const allocation = (await issueRes.json()) as {
        generationId: string
        allocations: Array<{ allocationId: string; customerId: string }>
      }
      const allocationId = allocation.allocations[0].allocationId

      const snapRes = await call(snapshot, {
        deviceId: f.deviceId,
        grantId: f.grantId,
        grant: f.token,
        openingId: f.scope.openingId,
        ...(await prove(f.key, { deviceId: f.deviceId, purpose: 'prepare' })),
      })
      expect(snapRes.status).toBe(200)
      const fresh = (await snapRes.json()) as {
        snapshotId: string
        manifest: string
        content: { prices: string }
      }
      const evidence = { manifest: fresh.manifest, prices: fresh.content.prices }

      const { parent, order } = await createThreeStationOrder(ctx, { customerId })
      const { base, mixed } = buildMixedRoutedBatch(order, parent.clientOrderId, routing, stations)
      const receiptNo = 'OFF-' + receiptPrefix + '-00000001'
      const request = buildSaleRequest(ctx, order, {
        customerId,
        payments: [{ method: 'credit', amount: '6.250' }],
      })

      const pay = f.make(2, {
        origin: 'offline',
        operation: 'sale.create',
        snapshotId: fresh.snapshotId,
        evidence,
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: {
          request,
          automatic: base,
          generationId: allocation.generationId,
          allocationId,
          currency: 'KWD',
          amount: '6.250',
          cashRetained: '0.000',
          cashTendered: '0.000',
          change: '0.000',
          status: 'received',
          offlineReceiptNo: receiptNo,
          checkoutId: crypto.randomUUID(),
          startedAt: Date.now(),
          method: 'POST',
          endpoint: '/api/sales',
        },
      })
      const cmd = { ...pay, frozen: await freezeBatch(mixed, signingKey) }

      const res = await attempt(cmd)
      expect(res.status).toBe(200)
      const saleJson = (await res.json()) as { id: string; consumed: string }
      expect(saleJson.consumed).toBe('6.250')

      const allocRes = await f.pg.query<{ consumed_amount: string }>(
        `select consumed_amount
           from pos_offline_credit_allocations
          where tenant_id = $1 and id = $2`,
        [tenantId, allocationId],
      )
      expect(allocRes.rows).toEqual([{ consumed_amount: '6.250' }])

      const salesRes = await f.pg.query<{ total: string; paid_amount: string; customer_id: string }>(
        `select total, paid_amount, customer_id
           from sales
          where tenant_id = $1 and id = $2`,
        [tenantId, saleJson.id],
      )
      expect(salesRes.rows).toEqual([
        { total: '6.250', paid_amount: '0.000', customer_id: customerId },
      ])

      await assertMixedBatchAndEvents(ctx, base.batchId, f.cashier)
    } finally {
      await ctx.f.pg.close()
    }
  }, 120_000)

  it('holds terminal payment.verify with routed batch, then posts atomically on verify-payment keeping cashier as handoff actor', async () => {
    const ctx = await seedThreeStationRegister()
    try {
      const { f, stations, routing, signingKey } = ctx
      const tenantId = f.scope.tenantId
      const branchId = f.scope.branchId
      const { parent, order } = await createThreeStationOrder(ctx)
      const { base, mixed } = buildMixedRoutedBatch(order, parent.clientOrderId, routing, stations)
      const request = buildSaleRequest(ctx, order, { payments: [] })

      const now = Date.now()
      const terminalId = 'TERM01'
      const businessDate = new Date(now).toISOString().slice(0, 10)
      const tender = { method: 'card' as const, currency: 'KWD' as const, amount: '6.250' }

      const payment = f.make(2, {
        origin: 'offline',
        operation: 'payment.verify',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: { terminalId, businessDate, ...tender, request, automatic: base },
      })
      const capture = {
        terminalId,
        businessDate,
        ...tender,
        reference: '000042',
        approvalShown: true,
        approvalCode: '123456',
        capturedAt: new Date(now).toISOString(),
      }
      const cmd = {
        ...payment,
        frozen: await freezeBatch(mixed, signingKey),
        capture: {
          ...capture,
          signature: f.proof(f.hash(canonical({ commandDigest: payment.commandDigest, ...capture }))),
        },
      }

      const pending = await submit(cmd)
      expect([pending.status, await pending.json()]).toEqual([
        409,
        expect.objectContaining({ reason: 'PAYMENT_VERIFICATION_PENDING' }),
      ])

      for (const table of ['sales', 'kitchen_orders', 'kitchen_station_portions'] as const) {
        const empty = await f.pg.query<{ id: string }>(
          'select id from ' + table + ' where tenant_id = $1',
          [tenantId],
        )
        expect(empty.rows).toEqual([])
      }

      const reviewRes = await f.pg.query<{ id: string }>(
        `select id from pos_offline_reviews
          where tenant_id = $1 and action_id = $2`,
        [tenantId, payment.actionId],
      )
      const reviewId = reviewRes.rows[0].id

      expect(f.colleague).not.toBe(f.cashier)
      login(f.colleague, tenantId, 'manager')

      const entry = { ...tender, reference: capture.reference, outcome: 'approved' as const }
      const reportRes = await call(terminalReport, {
        decisionId: crypto.randomUUID(),
        branchId,
        terminalId,
        businessDate,
        reportReference: 'REP-1',
        coverageFrom: new Date(now - 60_000).toISOString(),
        coverageTo: new Date(now + 60_000).toISOString(),
        completeCoverageConfirmed: true,
        reviews: [{ reviewId, expectedReviewVersion: '1' }],
        entries: [entry],
        reason: 'Matched approved terminal report',
      })
      expect([reportRes.status, await reportRes.json()]).toEqual([
        200,
        expect.objectContaining({ matchedApproved: 1 }),
      ])

      const eventRes = await f.pg.query<{ terminal_report_event_id: string }>(
        `select terminal_report_event_id from pos_offline_actions
          where tenant_id = $1 and id = $2`,
        [tenantId, payment.actionId],
      )
      const reportEventId = eventRes.rows[0].terminal_report_event_id

      const verifyRes = await call(
        verifyPayment,
        {
          ...entry,
          decisionId: crypto.randomUUID(),
          expectedReviewVersion: '2',
          reportEventId,
          reason: 'Confirmed terminal approval',
        },
        { reviewId },
      )
      expect(verifyRes.status).toBe(200)
      const verified = (await verifyRes.json()) as {
        reviewId: string
        actionId: string
        outcome: string
        saleId: string
      }
      expect(verified).toMatchObject({
        reviewId,
        actionId: payment.actionId,
        outcome: 'approved',
        saleId: expect.any(String),
      })

      const salesRes = await f.pg.query<{ total: string; created_by: string }>(
        'select total, created_by from sales where tenant_id = $1 and id = $2',
        [tenantId, verified.saleId],
      )
      expect(salesRes.rows).toEqual([{ total: '6.250', created_by: f.cashier }])

      await assertMixedBatchAndEvents(ctx, base.batchId, f.cashier)
    } finally {
      await ctx.f.pg.close()
    }
  }, 120_000)

  it('settles offline cash sale.create with no automatic batch after a prior routed kitchen.send', async () => {
    const ctx = await seedThreeStationRegister()
    try {
      const { f, stations, routing, receiptPrefix, signingKey } = ctx
      const tenantId = f.scope.tenantId
      const { parent, order } = await createThreeStationOrder(ctx)
      const { base, mixed } = buildMixedRoutedBatch(order, parent.clientOrderId, routing, stations)

      const sendCmd = {
        ...f.make(2, {
          origin: 'offline',
          operation: 'kitchen.send',
          clientOrderId: parent.clientOrderId,
          restaurantOrderId: order.id,
          baseVersion: order.updatedAt,
          dependsOn: [parent.actionId],
          body: base,
        }),
        frozen: await freezeBatch(mixed, signingKey),
      }
      const sendRes = await submit(sendCmd)
      expect(sendRes.status).toBe(200)
      const sent = (await sendRes.json()) as { batchId: string; updatedAt: string }
      expect(sent.batchId).toBe(base.batchId)

      const receiptNo = 'OFF-' + receiptPrefix + '-00000001'
      const request = buildSaleRequest(ctx, { ...order, updatedAt: sent.updatedAt }, {
        payments: [{ method: 'cash', amount: '6.250' }],
      })
      const pay = f.make(3, {
        origin: 'offline',
        operation: 'sale.create',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: sent.updatedAt,
        dependsOn: [sendCmd.actionId],
        body: {
          request,
          currency: 'KWD',
          amount: '6.250',
          cashRetained: '6.250',
          cashTendered: '6.250',
          change: '0.000',
          status: 'received',
          offlineReceiptNo: receiptNo,
          checkoutId: crypto.randomUUID(),
          startedAt: Date.now(),
          method: 'POST',
          endpoint: '/api/sales',
        },
      })

      const res = await attempt(pay)
      expect(res.status).toBe(200)

      const batchesRes = await f.pg.query<{ id: string; routing_version: number }>(
        `select id, routing_version::int as routing_version
           from kitchen_orders
          where tenant_id = $1 and restaurant_order_id = $2`,
        [tenantId, order.id],
      )
      expect(batchesRes.rows).toEqual([{ id: base.batchId, routing_version: 1 }])

      const portionsRes = await f.pg.query<{ id: string }>(
        `select id from kitchen_station_portions
          where tenant_id = $1 and kitchen_order_id = $2`,
        [tenantId, base.batchId],
      )
      expect(portionsRes.rows).toHaveLength(3)
    } finally {
      await ctx.f.pg.close()
    }
  }, 120_000)

  it('rolls back sale, kitchen batch, portions and stock movements atomically on KITCHEN_ROUTING_UNPROVEN', async () => {
    const ctx = await seedThreeStationRegister({ trackStock: true })
    try {
      const { f, stations, routing, receiptPrefix, signingKey } = ctx
      const tenantId = f.scope.tenantId
      const { parent, order } = await createThreeStationOrder(ctx)
      const { base } = buildMixedRoutedBatch(order, parent.clientOrderId, routing, stations)

      // Swap Grill and Drinks items across portions while preserving valid partition structure
      // so verifyFreeze passes and buildRoutedOfflineSubmission fails closed with KITCHEN_ROUTING_UNPROVEN.
      const grillPortion = base.portions!.find(p => p.stationId === stations.grill)!
      const drinksPortion = base.portions!.find(p => p.stationId === stations.drinks)!
      const tamperedBase: LocalBatch = {
        ...base,
        portions: base.portions!.map(portion => {
          if (portion.stationId === stations.grill) {
            return { ...portion, items: drinksPortion.items }
          }
          if (portion.stationId === stations.drinks) {
            return { ...portion, items: grillPortion.items }
          }
          return portion
        }),
      }
      const tamperedFrozen = disposition(
        disposition(
          disposition(tamperedBase, 'handed', stations.grill),
          'not_handed',
          stations.drinks,
        ),
        'uncertain',
        stations.general,
      )

      const request = buildSaleRequest(ctx, order, {
        payments: [{ method: 'cash', amount: '6.250' }],
      })
      const pay = f.make(2, {
        origin: 'offline',
        operation: 'sale.create',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: {
          request,
          automatic: tamperedBase,
          currency: 'KWD',
          amount: '6.250',
          cashRetained: '6.250',
          cashTendered: '6.250',
          change: '0.000',
          status: 'received',
          offlineReceiptNo: 'OFF-' + receiptPrefix + '-00000001',
          checkoutId: crypto.randomUUID(),
          startedAt: Date.now(),
          method: 'POST',
          endpoint: '/api/sales',
        },
      })
      const cmd = { ...pay, frozen: await freezeBatch(tamperedFrozen, signingKey) }

      const res = await attempt(cmd)
      expect([res.status, await res.json()]).toEqual([
        409,
        expect.objectContaining({ outcome: 'conflict', reason: 'KITCHEN_ROUTING_UNPROVEN' }),
      ])

      for (const table of [
        'sales',
        'kitchen_orders',
        'kitchen_station_portions',
        'stock_movements',
      ] as const) {
        const rows = await f.pg.query<{ id: string }>(
          'select id from ' + table + ' where tenant_id = $1',
          [tenantId],
        )
        expect(rows.rows).toEqual([])
      }
    } finally {
      await ctx.f.pg.close()
    }
  }, 120_000)

  it('holds routed cash sale.create on closed shift and reconciles atomically via reconcile-late-sale', async () => {
    const ctx = await seedThreeStationRegister()
    try {
      const { f, stations, routing, receiptPrefix, signingKey } = ctx
      const tenantId = f.scope.tenantId
      const openingId = f.scope.openingId
      const { parent, order } = await createThreeStationOrder(ctx)
      const { base, mixed } = buildMixedRoutedBatch(order, parent.clientOrderId, routing, stations)
      const receiptNo = 'OFF-' + receiptPrefix + '-00000001'
      const request = buildSaleRequest(ctx, order, {
        payments: [{ method: 'cash', amount: '6.250' }],
      })

      const closeRes = await closeShift(closeRequest(openingId, '100.000'), {
        params: Promise.resolve({ id: openingId }),
      })
      const closed = (await closeRes.json()) as { closingEntry?: { id: string } }
      expect(closeRes.status).toBe(200)
      const closingEntryId = closed.closingEntry!.id

      const pay = f.make(2, {
        origin: 'offline',
        operation: 'sale.create',
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        baseVersion: order.updatedAt,
        dependsOn: [parent.actionId],
        body: {
          request,
          automatic: base,
          currency: 'KWD',
          amount: '6.250',
          cashRetained: '6.250',
          cashTendered: '6.250',
          change: '0.000',
          status: 'received',
          offlineReceiptNo: receiptNo,
          checkoutId: crypto.randomUUID(),
          startedAt: Date.now(),
          method: 'POST',
          endpoint: '/api/sales',
        },
      })
      const cmd = { ...pay, frozen: await freezeBatch(mixed, signingKey) }

      const held = await attempt(cmd)
      expect([held.status, await held.json()]).toEqual([
        409,
        expect.objectContaining({ reason: 'SHIFT_CLOSED' }),
      ])

      for (const table of ['sales', 'kitchen_orders', 'kitchen_station_portions'] as const) {
        const empty = await f.pg.query<{ id: string }>(
          'select id from ' + table + ' where tenant_id = $1',
          [tenantId],
        )
        expect(empty.rows).toEqual([])
      }

      const reviewRes = await f.pg.query<{ id: string; chain_digest: string }>(
        `select id, chain_digest from pos_offline_reviews
          where tenant_id = $1 and action_id = $2`,
        [tenantId, pay.actionId],
      )
      const review = reviewRes.rows[0]

      login(f.colleague, tenantId, 'manager')
      const reconcileRes = await call(
        reconcileLate,
        {
          decisionId: crypto.randomUUID(),
          expectedReviewVersion: '1',
          chainDigest: review.chain_digest,
          openingEntryId: openingId,
          closingEntryId,
          cashAlreadyCounted: '0.000',
          cashReceivedSeparately: '6.250',
          currency: 'KWD',
          evidenceReference: 'Drawer envelope 91',
          reason: 'Late routed cash sale received after closure',
        },
        { reviewId: review.id },
      )
      expect(reconcileRes.status).toBe(200)
      const reconciled = (await reconcileRes.json()) as { saleId: string }
      expect(reconciled.saleId).toEqual(expect.any(String))

      const salesRes = await f.pg.query<{ total: string; created_by: string; offline_receipt_no: string }>(
        `select total, created_by, offline_receipt_no
           from sales
          where tenant_id = $1 and id = $2`,
        [tenantId, reconciled.saleId],
      )
      expect(salesRes.rows).toEqual([
        { total: '6.250', created_by: f.cashier, offline_receipt_no: receiptNo },
      ])

      await assertMixedBatchAndEvents(ctx, base.batchId, f.cashier)
    } finally {
      await ctx.f.pg.close()
    }
  }, 120_000)
})
