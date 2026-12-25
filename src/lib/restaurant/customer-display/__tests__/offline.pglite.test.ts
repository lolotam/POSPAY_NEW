/** @jest-environment node */
/**
 * Station 021 Slice 4 Batch 4D (T076 — AC-053..056, AC-059, AC-105, AC-109)
 *
 * Exercises the real offline replay/kitchen write paths, the real
 * `PUT /api/kitchen-orders/[id]` delivery resolution route and the real guest
 * snapshot route against a migrated PGlite database:
 *   - unsynchronized queued/unconfirmed actions and provisional references stay hidden;
 *   - accepted `not_handed` offline work publishes once under Preparing and moves to Ready;
 *   - `handed` batches and `not_handed -> handed` revisions are excluded and excluded
 *     after manager `resolve_delivery` while sibling batches remain evaluated;
 *   - mixed online/offline histories with `uncertain`/`unspecified` batches withhold
 *     the whole order, while a `handed` batch never becomes active in mixed history;
 *   - unresolved preparation-affecting reviews link only through `clientOrderId`
 *     (with `restaurant_order_id IS NULL`) withhold the order;
 *   - payment-only reviews preserve reliable preparation while cashier collection
 *     still refuses with `409 PAYMENT_VERIFICATION_PENDING`;
 *   - `sale.create` with a `body.automatic` object is preparation-affecting;
 *   - repeated verified replay is idempotent: one order, one batch, one announcement.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { setup, login, origin } from '@/lib/db/test-support/offline-fixture'
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import {
  disposition,
  freezeBatch,
  submitPortions,
  type LocalBill,
} from '@/lib/pos/offline/queue'
import { withTenant } from '@/lib/db/tenant-context'
import { restaurantOrders } from '@/lib/db/schema'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { kitchenProjection, prepareTicket } from '@/lib/pos/restaurant-kitchen'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { activateDisplayPairing, registerCustomerDisplay } from '@/lib/restaurant/customer-display/pairing'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import {
  CustomerDisplayCollectionError,
  recordCashierCollection,
} from '@/lib/restaurant/customer-display/collection'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

import { GET as getDisplaySnapshot } from '@/app/api/customer-display/snapshot/route'
import { PUT as resolveDeliveryRoute } from '@/app/api/kitchen-orders/[id]/route'

jest.setTimeout(120000)

const SNAPSHOT_PATH = '/api/customer-display/snapshot'
const DISPLAY_COOKIE_NAME = 'pospay_customer_display'
const CURSOR_HEADER = 'x-customer-display-cursor'

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type PortionStatus = 'pending' | 'preparing' | 'ready' | 'cancelled' | 'served'
type SeedBatchSpec = {
  batchNo: number
  status: PortionStatus
  createdAt: string
  offline?: {
    handoff: 'unspecified' | 'not_handed' | 'handed' | 'uncertain' | 'resolved'
    revision: number
    digest?: string
  }
  items: ReadonlyArray<{
    lineIndex: number
    submittedQuantity: number
    status: PortionStatus
  }>
}
type SeedOrderOptions = {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: RestaurantOrderType
  status?: 'open' | 'closed' | 'completed' | 'cancelled'
  clientOrderId?: string | null
  lines: ReadonlyArray<{ quantity: number; unitPrice: string }>
  batches?: readonly SeedBatchSpec[]
}
type IssuedDisplay = {
  displayId: string
  deviceRevision: number
  pairing: string
  credential: string
}
type OfflineOrder = LocalBill & { id: string; orderNo: string }

let pg: PGlite
let fixture: Awaited<ReturnType<typeof setup>>
let branchSequence = 0
let orderSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const syntheticKey = () => randomBytes(32).toString('base64')

function containsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some(needle => needle.length > 0 && haystack.includes(needle))
}

// Boolean-only secret hygiene: raw credentials, keys or cookies never print in failures.
function assertNonePresent(haystack: string, forbidden: readonly string[]): void {
  expect(containsAny(haystack, forbidden)).toBe(false)
}

function nextOrderNo(prefix = 'RO-79'): string {
  orderSequence += 1
  return prefix + String(orderSequence).padStart(4, '0')
}

async function tenantMenuItem(tenantId: string): Promise<{ id: string; name: string }> {
  const cached = itemByTenant.get(tenantId)
  if (cached) return cached
  const result = await pg.query<{ id: string; name: string }>(
    `select id::text, name
       from items
      where tenant_id = $1
      order by id
      limit 1`,
    [tenantId],
  )
  expect(result.rows.length).toBe(1)
  const item = result.rows[0]
  if (!item) throw new Error(`Missing menu item for tenant ${tenantId}`)
  itemByTenant.set(tenantId, item)
  return item
}

async function createBranchWithOpening() {
  const code = 'CDT' + String(++branchSequence).padStart(4, '0')
  const branch = await fixture.a.branch(code, false)
  const opening = await branch.open(fixture.cashier, code + '-1')
  return { branch, branchId: branch.branchId, code, opening }
}

async function enableDisplayPolicy(
  tenantId: string,
  ownerId: string,
  branchId: string,
  orderTypes: readonly RestaurantOrderType[] = ['takeaway'],
): Promise<void> {
  await withTenant(asUser(tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId,
        enabled: true,
        orderTypes: [...orderTypes],
        expectedRevision: 0,
      }),
    ),
  )
}

async function issueDisplay(
  tenantId: string,
  ownerId: string,
  branchId: string,
  label: string,
): Promise<IssuedDisplay> {
  const issued = await withTenant(asUser(tenantId, ownerId), db =>
    registerCustomerDisplay(db, tenantId, ownerId, {
      branchId,
      label,
      expectedPolicyRevision: 1,
    }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  if (!activated) throw new Error('Expected display pairing activation to succeed')
  return {
    displayId: issued.display.id,
    deviceRevision: activated.display.deviceRevision,
    pairing: issued.pairing,
    credential: activated.credential,
  }
}

function snapshotRequest(options: { credential: string; cursor?: string }): NextRequest {
  const headers = new Headers()
  if (options.cursor !== undefined) headers.set(CURSOR_HEADER, options.cursor)
  headers.set('cookie', DISPLAY_COOKIE_NAME + '=' + options.credential)
  return new NextRequest('http://localhost' + SNAPSHOT_PATH, { method: 'GET', headers })
}

async function readSnapshot(credential: string, cursor?: string) {
  const response = await getDisplaySnapshot(snapshotRequest({ credential, cursor }))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.getSetCookie()).toEqual([])
  const raw = (await response.json()) as unknown
  const board = assertGuestBoard(raw)
  return { response, raw, board }
}

async function insertKitchenBatch(options: {
  tenantId: string
  orderId: string
  lineIds: readonly string[]
  spec: SeedBatchSpec
  offlineActorId: string
}): Promise<{ batchId: string; allocationIds: string[] }> {
  const { tenantId, orderId, lineIds, spec, offlineActorId } = options
  const batchId = randomUUID()
  if (spec.offline) {
    const deliveryRequired = ['unspecified', 'not_handed', 'uncertain'].includes(spec.offline.handoff)
    const digest = spec.offline.digest ?? 'd'.repeat(64)
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at,
          offline_submitted_at, offline_handoff, offline_handoff_revision, offline_handoff_digest,
          offline_handoff_at, offline_handoff_by, offline_delivery_required)
       values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz,
               $6::timestamptz, $7, $8, $9,
               $6::timestamptz, $10, $11)`,
      [
        batchId,
        tenantId,
        orderId,
        spec.batchNo,
        spec.status,
        spec.createdAt,
        spec.offline.handoff,
        spec.offline.revision,
        digest,
        offlineActorId,
        deliveryRequired,
      ],
    )
  } else {
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz)`,
      [batchId, tenantId, orderId, spec.batchNo, spec.status, spec.createdAt],
    )
  }
  const allocationIds: string[] = []
  for (const allocation of spec.items) {
    const lineId = lineIds[allocation.lineIndex]
    if (!lineId) throw new Error('Kitchen allocation line index out of range')
    const allocationId = randomUUID()
    allocationIds.push(allocationId)
    await pg.query(
      `insert into kitchen_order_items
         (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
       values ($1, $2, $3, $4, $5, $6)`,
      [allocationId, tenantId, batchId, lineId, allocation.submittedQuantity, allocation.status],
    )
  }
  return { batchId, allocationIds }
}

async function seedOrder(options: SeedOrderOptions) {
  const {
    tenantId,
    branchId,
    orderNo,
    orderType = 'takeaway',
    status = 'open',
    clientOrderId = null,
    lines,
    batches = [],
  } = options
  const orderId = randomUUID()
  const menuItem = await tenantMenuItem(tenantId)
  let tableId: string | null = null
  if (orderType === 'dine_in') {
    tableId = randomUUID()
    await pg.query(
      `insert into restaurant_tables (id, tenant_id, name, status)
       values ($1, $2, $3, 'occupied')`,
      [tableId, tenantId, 'T-' + orderNo.slice(-6) + '-' + tableId.slice(0, 4)],
    )
  }
  await pg.query(
    `insert into restaurant_orders
       (id, tenant_id, branch_id, table_id, order_no, order_type, status, client_order_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [orderId, tenantId, branchId, tableId, orderNo, orderType, status, clientOrderId],
  )
  const lineIds: string[] = []
  for (const line of lines) {
    const lineId = randomUUID()
    lineIds.push(lineId)
    await pg.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [lineId, tenantId, orderId, menuItem.id, menuItem.name, line.quantity, line.unitPrice],
    )
  }
  const batchIds: string[] = []
  for (const spec of batches) {
    const inserted = await insertKitchenBatch({
      tenantId,
      orderId,
      lineIds,
      spec,
      offlineActorId: fixture.cashier,
    })
    batchIds.push(inserted.batchId)
  }
  return { orderId, lineIds, batchIds }
}

async function orderLineIds(tenantId: string, orderId: string): Promise<string[]> {
  const result = await pg.query<{ id: string }>(
    `select id::text as id
       from restaurant_order_items
      where tenant_id = $1 and order_id = $2
      order by id`,
    [tenantId, orderId],
  )
  return result.rows.map(row => row.id)
}

async function prepareBatchReady(
  tenantId: string,
  actorId: string,
  orderId: string,
  batchId: string,
): Promise<void> {
  await withTenant(asUser(tenantId, actorId), async db => {
    const [bill] = await db
      .select()
      .from(restaurantOrders)
      .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, orderId)))
      .limit(1)
    if (!bill) throw new Error(`Missing restaurant order ${orderId}`)
    const projection = await kitchenProjection(db, bill, true, true)
    const batch = projection.kitchenOrders.find(entry => entry.id === batchId)
    if (!batch) throw new Error(`Missing kitchen batch ${batchId}`)
    const outcome = await prepareTicket(db, projection, batch, 'all_ready')
    expect(outcome.outcome).toBe('complete')
  })
}

async function readinessRow(tenantId: string, branchId: string, orderId: string) {
  const result = await pg.query<{
    preparation_revision: string
    ready_cycle: string
    ready_since: string | null
  }>(
    `select preparation_revision::text as preparation_revision,
            ready_cycle::text as ready_cycle,
            case when ready_since is null then null
                 else to_char(ready_since at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as ready_since
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  const row = result.rows[0]
  if (!row) throw new Error(`Missing readiness row for order ${orderId}`)
  return row
}

async function createOfflineScenario() {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.cashier
  const { branch, branchId, code, opening } = await createBranchWithOpening()
  await enableDisplayPolicy(tenantId, ownerId, branchId)
  const display = await issueDisplay(tenantId, ownerId, branchId, 'Offline ' + code)
  login(fixture.cashier, tenantId)
  const commands = await commandsFor({ ...fixture, a1: branch, openings: [opening] }, '3.125')
  const parent = commands.make(1)
  const parentRes = await submit(parent)
  expect(parentRes.status).toBe(200)
  const order = (await parentRes.json()) as OfflineOrder
  return { tenantId, ownerId, branchId, branchCode: code, display, commands, parent, order }
}

async function signingKeyOf(
  commands: Awaited<ReturnType<typeof commandsFor>>,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    commands.key.privateKey.export({ format: 'jwk' }),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
}

async function insertReviewAction(options: {
  tenantId: string
  templateActionId: string
  clientOrderId: string
  restaurantOrderId?: string | null
  operation: 'line.add' | 'kitchen.send' | 'sale.create' | 'payment.verify'
  requestBody: Record<string, unknown>
  state?: string
  category?: string
  reasonCode?: string
}): Promise<string> {
  const template = (
    await pg.query<{ device_id: string }>(
      `select device_id::text as device_id
         from pos_offline_actions
        where tenant_id = $1 and id = $2`,
      [options.tenantId, options.templateActionId],
    )
  ).rows[0]
  if (!template) throw new Error('Missing template offline action')
  const sequence = (
    await pg.query<{ next_sequence: string }>(
      `select (coalesce(max(device_sequence), 0) + 1)::text as next_sequence
         from pos_offline_actions
        where tenant_id = $1 and device_id = $2`,
      [options.tenantId, template.device_id],
    )
  ).rows[0]?.next_sequence
  if (!sequence) throw new Error('Missing next offline sequence')
  const actionId = randomUUID()
  const money = options.operation === 'sale.create'
    ? { amount: '2.500', currency: 'KWD', cashRetained: '2.500' }
    : options.operation === 'payment.verify'
      ? { amount: '2.500', currency: 'KWD', cashRetained: '0.000' }
      : { amount: null, currency: null, cashRetained: null }
  const terminal = options.operation === 'payment.verify'
    ? { id: 'TERM1', businessDate: '2026-12-22', method: 'card', state: 'awaiting_report' }
    : { id: null, businessDate: null, method: null, state: null }
  const reasonCode = options.reasonCode ?? 'ORDER_CONFLICT'
  await pg.query(
    `insert into pos_offline_actions
       (id, tenant_id, branch_id, device_id, grant_id, user_id, membership_id, pos_profile_id,
        pos_opening_entry_id, warehouse_id, client_order_id, restaurant_order_id, device_sequence,
        idempotency_key, operation, origin, command_digest, request_hash, request_body, depends_on,
        snapshot_id, captured_at, state, reason_code, amount, currency, cash_retained,
        terminal_id, terminal_business_date, terminal_method, terminal_match_state)
     select $1, tenant_id, branch_id, device_id, grant_id, user_id, membership_id, pos_profile_id,
        pos_opening_entry_id, warehouse_id, $2, $18, $3::bigint,
        $4, $5, origin, command_digest, request_hash, $6::jsonb, '[]'::jsonb,
        snapshot_id, now(), $7, $8, $9, $10, $11,
        $12, $13::date, $14, $15
       from pos_offline_actions
      where tenant_id = $16 and id = $17`,
    [
      actionId,
      options.clientOrderId,
      sequence,
      randomUUID(),
      options.operation,
      JSON.stringify(options.requestBody),
      options.state ?? 'confirmed',
      reasonCode,
      money.amount,
      money.currency,
      money.cashRetained,
      terminal.id,
      terminal.businessDate,
      terminal.method,
      terminal.state,
      options.tenantId,
      options.templateActionId,
      options.restaurantOrderId ?? null,
    ],
  )
  await pg.query(
    `insert into pos_offline_reviews
       (tenant_id, branch_id, action_id, category, reason_code, state, revision, chain_digest)
     select tenant_id, branch_id, id, $2, $3, 'open', 1, null
       from pos_offline_actions
      where tenant_id = $1 and id = $4`,
    [options.tenantId, options.category ?? 'conflict', reasonCode, actionId],
  )
  return actionId
}

async function collectionRefusalOf(run: () => Promise<unknown>) {
  try {
    await run()
    return null
  } catch (error) {
    if (error instanceof CustomerDisplayCollectionError) {
      return { status: error.status, code: error.code }
    }
    throw error
  }
}

beforeAll(async () => {
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  fixture = await setup()
  pg = fixture.pg
})

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

describe('customer display offline acceptance (PGlite, T076)', () => {
  it('keeps unsynchronized queued kitchen work and provisional references off the guest display (AC-053)', async () => {
    const scenario = await createOfflineScenario()
    const { tenantId, branchId, display, parent, order } = scenario

    // Provisional draft with a non-public reference must never appear either.
    const provisional = await seedOrder({
      tenantId,
      branchId,
      orderNo: 'HOLD-0042',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
    })
    const lineIds = await orderLineIds(tenantId, provisional.orderId)
    const template = (
      await pg.query<{ id: string }>(
        `select id::text as id from pos_offline_actions where tenant_id = $1 and id = $2`,
        [tenantId, parent.actionId],
      )
    ).rows[0]
    if (!template) throw new Error('Missing parent offline action')

    // A locally queued kitchen submission was never accepted into kitchen_orders.
    const queuedActionId = randomUUID()
    const deviceSequence = (
      await pg.query<{ next_sequence: string }>(
        `select (coalesce(max(device_sequence), 0) + 1)::text as next_sequence
           from pos_offline_actions
          where tenant_id = $1 and device_id = $2`,
        [tenantId, (
          await pg.query<{ device_id: string }>(
            `select device_id::text as device_id from pos_offline_actions where tenant_id = $1 and id = $2`,
            [tenantId, parent.actionId],
          )
        ).rows[0]?.device_id],
      )
    ).rows[0]?.next_sequence
    if (!deviceSequence) throw new Error('Missing queued device sequence')
    await pg.query(
      `insert into pos_offline_actions
         (id, tenant_id, branch_id, device_id, grant_id, user_id, membership_id, pos_profile_id,
          pos_opening_entry_id, warehouse_id, client_order_id, restaurant_order_id, device_sequence,
          idempotency_key, operation, origin, command_digest, request_hash, request_body, depends_on,
          snapshot_id, captured_at, state, reason_code)
       select $1, tenant_id, branch_id, device_id, grant_id, user_id, membership_id, pos_profile_id,
          pos_opening_entry_id, warehouse_id, $2, null, $3::bigint,
          $4, 'kitchen.send', origin, command_digest, request_hash, $5::jsonb, '[]'::jsonb,
          snapshot_id, now(), 'queued', null
         from pos_offline_actions
        where tenant_id = $6 and id = $7`,
      [
        queuedActionId,
        parent.clientOrderId,
        deviceSequence,
        randomUUID(),
        JSON.stringify({ operation: 'kitchen.send', body: { clientOrderId: parent.clientOrderId, provisionalRef: 'HOLD-0042' } }),
        tenantId,
        parent.actionId,
      ],
    )

    const { raw, board } = await readSnapshot(display.credential)
    expect(board.preparing).toEqual([])
    expect(board.ready).toEqual([])
    expect(board.announcements).toEqual([])
    const rawText = JSON.stringify(raw)
    assertNonePresent(rawText, [
      'HOLD-0042',
      parent.clientOrderId,
      queuedActionId,
      display.credential,
      process.env.CUSTOMER_DISPLAY_KEY ?? '',
    ])
    expect(rawText.includes(order.orderNo)).toBe(false)
    expect(rawText.includes(provisional.orderId)).toBe(false)
    expect(lineIds.length).toBe(1)

    const counts = await pg.query<{ batches: number; queued: number }>(
      `select
         (select count(*)::int from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2) as batches,
         (select count(*)::int from pos_offline_actions where tenant_id = $1 and id = $3 and state = 'queued') as queued`,
      [tenantId, order.id, queuedActionId],
    )
    expect(counts.rows[0]).toEqual({ batches: 0, queued: 1 })
  })

  it('publishes an accepted not_handed submission once under Preparing and moves it to Ready when prepared (AC-054)', async () => {
    const scenario = await createOfflineScenario()
    const { tenantId, ownerId, branchId, display, commands, parent, order } = scenario
    const { batch } = submitPortions({ ...order, localRevision: 0 })
    const signingKey = await signingKeyOf(commands)
    const kitchen = commands.make(2, {
      operation: 'kitchen.send',
      body: batch,
      clientOrderId: parent.clientOrderId,
      dependsOn: [parent.actionId],
    })
    const send = { ...kitchen, frozen: await freezeBatch(disposition(batch, 'not_handed'), signingKey) }
    const sendRes = await submit(send)
    expect(sendRes.status).toBe(200)
    const sendBody = (await sendRes.json()) as { batchId: string; disposition: string; deliveryRequired: boolean }
    expect(sendBody.batchId).toBe(batch.batchId)
    expect(sendBody.disposition).toBe('not_handed')
    expect(sendBody.deliveryRequired).toBe(true)

    const stored = await pg.query<{ offline_handoff: string; offline_delivery_required: boolean }>(
      `select offline_handoff, offline_delivery_required
         from kitchen_orders
        where tenant_id = $1 and id = $2`,
      [tenantId, batch.batchId],
    )
    expect(stored.rows[0]).toEqual({ offline_handoff: 'not_handed', offline_delivery_required: true })

    const { raw, board } = await readSnapshot(display.credential)
    expect(board.preparing.filter(value => value === order.orderNo).length).toBe(1)
    expect(board.ready).toEqual([])
    expect(board.announcements).toEqual([])
    assertNonePresent(JSON.stringify(raw), [display.credential, process.env.CUSTOMER_DISPLAY_KEY ?? ''])

    await prepareBatchReady(tenantId, ownerId, order.id, batch.batchId)
    const readiness = await readinessRow(tenantId, branchId, order.id)
    expect(readiness.ready_cycle).toBe('1')
    expect(readiness.ready_since !== null).toBe(true)

    const after = await readSnapshot(display.credential)
    expect(after.board.ready.filter(value => value === order.orderNo).length).toBe(1)
    expect(after.board.preparing.includes(order.orderNo)).toBe(false)
    expect(after.board.announcements).toEqual([])
  })

  it('excludes accepted handed batches and not_handed -> handed revisions from guest publication (AC-055)', async () => {
    // Case A: accepted kitchen.send directly with handed disposition.
    const handedScenario = await createOfflineScenario()
    {
      const { tenantId, branchId, display, commands, parent, order } = handedScenario
      const { batch } = submitPortions({ ...order, localRevision: 0 })
      const signingKey = await signingKeyOf(commands)
      const kitchen = commands.make(2, {
        operation: 'kitchen.send',
        body: batch,
        clientOrderId: parent.clientOrderId,
        dependsOn: [parent.actionId],
      })
      const send = { ...kitchen, frozen: await freezeBatch(disposition(batch, 'handed'), signingKey) }
      const sendRes = await submit(send)
      expect(sendRes.status).toBe(200)

      const stored = await pg.query<{ offline_handoff: string; offline_delivery_required: boolean }>(
        `select offline_handoff, offline_delivery_required
           from kitchen_orders
          where tenant_id = $1 and id = $2`,
        [tenantId, batch.batchId],
      )
      expect(stored.rows[0]).toEqual({ offline_handoff: 'handed', offline_delivery_required: false })
      const readiness = await readinessRow(tenantId, branchId, order.id)
      expect(readiness.ready_cycle).toBe('0')
      expect(readiness.ready_since === null).toBe(true)

      const { raw, board } = await readSnapshot(display.credential)
      expect(board.preparing).toEqual([])
      expect(board.ready).toEqual([])
      expect(board.announcements).toEqual([])
      expect(JSON.stringify(raw).includes(order.orderNo)).toBe(false)
    }

    // Case B: not_handed accepted, then revised to handed through real replay kitchenWrite.
    const revisedScenario = await createOfflineScenario()
    {
      const { tenantId, branchId, display, commands, parent, order } = revisedScenario
      const { batch } = submitPortions({ ...order, localRevision: 0 })
      const signingKey = await signingKeyOf(commands)
      const original = disposition(batch, 'not_handed')
      const kitchen = commands.make(2, {
        operation: 'kitchen.send',
        body: batch,
        clientOrderId: parent.clientOrderId,
        dependsOn: [parent.actionId],
      })
      const send = { ...kitchen, frozen: await freezeBatch(original, signingKey) }
      const sendRes = await submit(send)
      expect(sendRes.status).toBe(200)

      const before = await readSnapshot(display.credential)
      expect(before.board.preparing).toEqual([order.orderNo])
      const preparingCursor = before.board.cursor
      const beforeReadiness = await readinessRow(tenantId, branchId, order.id)
      expect(beforeReadiness.ready_cycle).toBe('0')
      expect(beforeReadiness.ready_since === null).toBe(true)

      const tailEntry = original.history[1]
      if (!tailEntry) throw new Error('Expected not_handed history entry')
      const handoff = commands.make(3, {
        operation: 'kitchen.handoff',
        clientOrderId: parent.clientOrderId,
        dependsOn: [send.actionId],
        body: { ...tailEntry, revision: 3, disposition: 'handed', batchId: batch.batchId },
      })
      const handoffRes = await submit(handoff)
      expect(handoffRes.status).toBe(200)
      const handoffBody = (await handoffRes.json()) as { batchId: string; revision: number }
      expect(handoffBody.batchId).toBe(batch.batchId)
      expect(handoffBody.revision).toBe(3)

      const stored = await pg.query<{
        offline_handoff: string
        offline_handoff_revision: number
        offline_delivery_required: boolean
      }>(
        `select offline_handoff, offline_handoff_revision, offline_delivery_required
           from kitchen_orders
          where tenant_id = $1 and id = $2`,
        [tenantId, batch.batchId],
      )
      expect(stored.rows[0]).toEqual({
        offline_handoff: 'handed',
        offline_handoff_revision: 3,
        offline_delivery_required: false,
      })
      const afterReadiness = await readinessRow(tenantId, branchId, order.id)
      expect(afterReadiness.ready_cycle).toBe('0')
      expect(afterReadiness.ready_since === null).toBe(true)

      const after = await readSnapshot(display.credential, preparingCursor)
      expect(after.board.preparing).toEqual([])
      expect(after.board.ready).toEqual([])
      expect(after.board.announcements).toEqual([])
      expect(JSON.stringify(after.raw).includes(order.orderNo)).toBe(false)
    }
  })

  it('keeps a resolved delivery batch excluded while a sibling active batch stays visible (AC-105)', async () => {
    const tenantId = fixture.a.tenantId
    const ownerId = fixture.cashier
    const { branchId, code } = await createBranchWithOpening()
    await enableDisplayPolicy(tenantId, ownerId, branchId)
    const display = await issueDisplay(tenantId, ownerId, branchId, 'Resolve ' + code)
    const orderNo = nextOrderNo('RO-705')
    const order = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [{ quantity: 2, unitPrice: '3.125' }],
      batches: [
        {
          batchNo: 1,
          status: 'preparing',
          createdAt: '2026-12-22T10:00:00.000Z',
          offline: { handoff: 'uncertain', revision: 1, digest: '1'.repeat(64) },
          items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
        },
        {
          batchNo: 2,
          status: 'ready',
          createdAt: '2026-12-22T10:01:00.000Z',
          offline: { handoff: 'not_handed', revision: 1, digest: '2'.repeat(64) },
          items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
        },
      ],
    })
    const [uncertainBatchId, activeBatchId] = order.batchIds
    if (!uncertainBatchId || !activeBatchId) throw new Error('Expected two kitchen batches')

    // Before resolution the uncertain batch withholds the whole order.
    const before = await readSnapshot(display.credential)
    expect(before.board.preparing).toEqual([])
    expect(before.board.ready).toEqual([])
    expect(JSON.stringify(before.raw).includes(orderNo)).toBe(false)

    login(fixture.cashier, tenantId)
    const resolveRequest = new NextRequest(
      origin + '/api/kitchen-orders/' + uncertainBatchId,
      {
        method: 'PUT',
        headers: {
          host: new URL(origin).host,
          origin,
          'content-type': 'application/json',
          'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify({
          action: 'resolve_delivery',
          revision: 1,
          reason: 'Manager confirmed manual delivery',
        }),
      },
    )
    const resolveRes = await resolveDeliveryRoute(resolveRequest, {
      params: Promise.resolve({ id: uncertainBatchId }),
    })
    expect(resolveRes.status).toBe(200)
    const resolved = (await resolveRes.json()) as { id: string; revision: number; offlineDeliveryRequired: boolean }
    expect(resolved.id).toBe(uncertainBatchId)
    expect(resolved.revision).toBe(2)
    expect(resolved.offlineDeliveryRequired).toBe(false)

    const stored = await pg.query<{
      offline_handoff: string
      offline_handoff_revision: number
      offline_delivery_required: boolean
    }>(
      `select offline_handoff, offline_handoff_revision, offline_delivery_required
         from kitchen_orders
        where tenant_id = $1 and id = $2`,
      [tenantId, uncertainBatchId],
    )
    expect(stored.rows[0]).toEqual({
      offline_handoff: 'resolved',
      offline_handoff_revision: 2,
      offline_delivery_required: false,
    })
    const readiness = await readinessRow(tenantId, branchId, order.orderId)
    expect(readiness.ready_cycle).toBe('1')
    expect(readiness.ready_since !== null).toBe(true)

    // The resolved batch (preparing portion) stays excluded, so the sibling
    // active ready batch publishes the order under Ready, not Preparing.
    const after = await readSnapshot(display.credential)
    expect(after.board.ready).toEqual([orderNo])
    expect(after.board.preparing).toEqual([])
    expect(after.board.announcements).toEqual([])
  })

  it.each(['uncertain', 'unspecified'] as const)(
    'withholds the entire order when a mixed history contains an accepted online batch and an offline %s batch (AC-056, AC-109)',
    async (handoff) => {
      const scenario = await createOfflineScenario()
      const { tenantId, display, order } = scenario
      const lineIds = await orderLineIds(tenantId, order.id)
      await insertKitchenBatch({
        tenantId,
        orderId: order.id,
        lineIds,
        offlineActorId: fixture.cashier,
        spec: {
          batchNo: 1,
          status: 'ready',
          createdAt: '2026-12-22T11:00:00.000Z',
          items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
        },
      })
      await insertKitchenBatch({
        tenantId,
        orderId: order.id,
        lineIds,
        offlineActorId: fixture.cashier,
        spec: {
          batchNo: 2,
          status: 'preparing',
          createdAt: '2026-12-22T11:01:00.000Z',
          offline: { handoff, revision: 1, digest: 'e'.repeat(64) },
          items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
        },
      })
      const { raw, board } = await readSnapshot(display.credential)
      expect(board.preparing).toEqual([])
      expect(board.ready).toEqual([])
      expect(board.announcements).toEqual([])
      expect(JSON.stringify(raw).includes(order.orderNo)).toBe(false)
    },
  )

  it('never treats a handed batch as active work in a mixed online Ready history (AC-109)', async () => {
    const scenario = await createOfflineScenario()
    const { tenantId, display, order } = scenario
    const lineIds = await orderLineIds(tenantId, order.id)
    await insertKitchenBatch({
      tenantId,
      orderId: order.id,
      lineIds,
      offlineActorId: fixture.cashier,
      spec: {
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T11:10:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      },
    })
    await insertKitchenBatch({
      tenantId,
      orderId: order.id,
      lineIds,
      offlineActorId: fixture.cashier,
      spec: {
        batchNo: 2,
        status: 'preparing',
        createdAt: '2026-12-22T11:11:00.000Z',
        offline: { handoff: 'handed', revision: 1, digest: 'f'.repeat(64) },
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      },
    })

    const { board } = await readSnapshot(display.credential)
    expect(board.preparing).toEqual([])
    expect(board.ready).toEqual([order.orderNo])
    expect(board.announcements).toEqual([])
  })

  it.each(['line.add', 'kitchen.send'] as const)(
    'withholds the whole order for an unresolved preparation-affecting review of a conflicted %s linked only by clientOrderId (AC-056)',
    async (operation) => {
      const scenario = await createOfflineScenario()
      const { tenantId, display, parent, order } = scenario
      const lineIds = await orderLineIds(tenantId, order.id)
      await insertKitchenBatch({
        tenantId,
        orderId: order.id,
        lineIds,
        offlineActorId: fixture.cashier,
        spec: {
          batchNo: 1,
          status: 'ready',
          createdAt: '2026-12-22T12:00:00.000Z',
          items: [{ lineIndex: 0, submittedQuantity: 2, status: 'ready' }],
        },
      })
      const control = await readSnapshot(display.credential)
      expect(control.board.ready).toEqual([order.orderNo])

      const actionId = await insertReviewAction({
        tenantId,
        templateActionId: parent.actionId,
        clientOrderId: parent.clientOrderId,
        operation,
        requestBody: { operation, body: { id: randomUUID() } },
        state: 'confirmed',
        category: 'conflict',
      })
      const storedAction = await pg.query<{ restaurant_order_id: string | null; client_order_id: string }>(
        `select restaurant_order_id::text as restaurant_order_id, client_order_id::text as client_order_id
           from pos_offline_actions
          where tenant_id = $1 and id = $2`,
        [tenantId, actionId],
      )
      expect(storedAction.rows[0]?.restaurant_order_id === null).toBe(true)
      expect(storedAction.rows[0]?.client_order_id).toBe(parent.clientOrderId)
      const openReview = await pg.query<{ resolved_at: string | null }>(
        `select resolved_at::text as resolved_at
           from pos_offline_reviews
          where tenant_id = $1 and action_id = $2`,
        [tenantId, actionId],
      )
      expect(openReview.rows.length).toBe(1)
      expect(openReview.rows[0]?.resolved_at === null).toBe(true)

      const { raw, board } = await readSnapshot(display.credential)
      expect(board.preparing).toEqual([])
      expect(board.ready).toEqual([])
      expect(board.announcements).toEqual([])
      expect(JSON.stringify(raw).includes(order.orderNo)).toBe(false)
    },
  )

  it.each(['sale.create', 'payment.verify'] as const)(
    'keeps reliable preparation for a payment-only unresolved %s review while cashier collection still refuses (AC-056, plan §11.2)',
    async (operation) => {
      const scenario = await createOfflineScenario()
      const { tenantId, ownerId, branchId, display, parent, order } = scenario
      const lineIds = await orderLineIds(tenantId, order.id)
      await insertKitchenBatch({
        tenantId,
        orderId: order.id,
        lineIds,
        offlineActorId: fixture.cashier,
        spec: {
          batchNo: 1,
          status: 'ready',
          createdAt: '2026-12-22T12:10:00.000Z',
          items: [{ lineIndex: 0, submittedQuantity: 2, status: 'ready' }],
        },
      })
      const control = await readSnapshot(display.credential)
      expect(control.board.ready).toEqual([order.orderNo])

      const actionId = await insertReviewAction({
        tenantId,
        templateActionId: parent.actionId,
        clientOrderId: parent.clientOrderId,
        restaurantOrderId: order.id,
        operation,
        requestBody: {
          operation,
          body: {
            amount: '2.500',
            currency: 'KWD',
            ...(operation === 'sale.create'
              ? { status: 'received', method: 'POST', endpoint: '/api/sales' }
              : { terminalId: 'TERM1', method: 'card', businessDate: '2026-12-22' }),
          },
        },
        state: 'confirmed',
        category: 'conflict',
      })
      await pg.query(
        `update restaurant_orders
            set pending_offline_action_id = $3
          where tenant_id = $1 and id = $2`,
        [tenantId, order.id, actionId],
      )

      // The session may still be confirmed after the payment action arrived;
      // verify the payment-only review does not erase reliable preparation.
      const after = await readSnapshot(display.credential)
      expect(after.board.preparing).toEqual([])
      expect(after.board.ready).toEqual([order.orderNo])
      expect(after.board.announcements).toEqual([])

      await withTenant(asUser(tenantId, ownerId), db =>
        syncOrderReadiness(db, tenantId, branchId, order.id),
      )
      const readiness = await readinessRow(tenantId, branchId, order.id)
      const refusal = await collectionRefusalOf(() =>
        withTenant(asUser(tenantId, ownerId), db =>
          recordCashierCollection(db, {
            tenantId,
            branchId,
            orderId: order.id,
            actorUserId: ownerId,
            expectedPreparationRevision: readiness.preparation_revision,
            paymentChecked: true,
          }),
        ),
      )
      expect(refusal !== null && refusal.status === 409 && refusal.code === 'PAYMENT_VERIFICATION_PENDING').toBe(true)
    },
  )

  it('withholds the order when a conflicted sale.create review carries a body.automatic object (AC-056)', async () => {
    const scenario = await createOfflineScenario()
    const { tenantId, display, parent, order } = scenario
    const lineIds = await orderLineIds(tenantId, order.id)
    await insertKitchenBatch({
      tenantId,
      orderId: order.id,
      lineIds,
      offlineActorId: fixture.cashier,
      spec: {
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T12:20:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 2, status: 'ready' }],
      },
    })
    const control = await readSnapshot(display.credential)
    expect(control.board.ready).toEqual([order.orderNo])

    await insertReviewAction({
      tenantId,
      templateActionId: parent.actionId,
      clientOrderId: parent.clientOrderId,
      operation: 'sale.create',
      requestBody: {
        operation: 'sale.create',
        body: {
          amount: '2.500',
          currency: 'KWD',
          automatic: { batchId: randomUUID() },
        },
      },
      state: 'confirmed',
      category: 'conflict',
    })

    const { raw, board } = await readSnapshot(display.credential)
    expect(board.preparing).toEqual([])
    expect(board.ready).toEqual([])
    expect(board.announcements).toEqual([])
    expect(JSON.stringify(raw).includes(order.orderNo)).toBe(false)
  })

  it('keeps repeated verified replay idempotent with one order, one batch and no duplicate announcements (AC-059)', async () => {
    const scenario = await createOfflineScenario()
    const { tenantId, ownerId, branchId, display, commands, parent, order } = scenario
    const { batch } = submitPortions({ ...order, localRevision: 0 })
    const signingKey = await signingKeyOf(commands)
    const kitchen = commands.make(2, {
      operation: 'kitchen.send',
      body: batch,
      clientOrderId: parent.clientOrderId,
      dependsOn: [parent.actionId],
    })
    const send = { ...kitchen, frozen: await freezeBatch(disposition(batch, 'not_handed'), signingKey) }
    const sendRes = await submit(send)
    expect(sendRes.status).toBe(200)

    const baseline = await readSnapshot(display.credential)
    expect(baseline.board.preparing).toEqual([order.orderNo])
    expect(baseline.board.announcements).toEqual([])
    const preparingCursor = baseline.board.cursor

    await prepareBatchReady(tenantId, ownerId, order.id, batch.batchId)
    const announced = await readSnapshot(display.credential, preparingCursor)
    expect(announced.board.ready).toEqual([order.orderNo])
    expect(announced.board.announcements).toEqual([order.orderNo])
    const announcedCursor = announced.board.cursor
    const readinessBeforeReplays = await readinessRow(tenantId, branchId, order.id)
    expect(readinessBeforeReplays.ready_cycle).toBe('1')
    expect(readinessBeforeReplays.ready_since !== null).toBe(true)

    for (let replay = 0; replay < 3; replay += 1) {
      const parentReplay = await submit(parent)
      expect(parentReplay.status).toBe(200)
      const parentBody = (await parentReplay.json()) as { id?: string; orderNo?: string }
      expect(parentBody.id).toBe(order.id)
      const sendReplay = await submit(send)
      expect(sendReplay.status).toBe(200)
      const sendBody = (await sendReplay.json()) as { batchId?: string }
      expect(sendBody.batchId).toBe(batch.batchId)
    }

    const counts = await pg.query<{
      orders: number
      batches: number
      allocations: number
      actions: number
      sales: number
    }>(
      `select
         (select count(*)::int from restaurant_orders
           where tenant_id = $1 and client_order_id = $2) as orders,
         (select count(*)::int from kitchen_orders
           where tenant_id = $1 and restaurant_order_id = $3) as batches,
         (select count(*)::int from kitchen_order_items
           where tenant_id = $1 and kitchen_order_id in (
             select id from kitchen_orders where tenant_id = $1 and restaurant_order_id = $3
           )) as allocations,
         (select count(*)::int from pos_offline_actions
           where tenant_id = $1 and client_order_id = $2) as actions,
         (select count(*)::int from sales
           where tenant_id = $1 and restaurant_order_id = $3) as sales`,
      [tenantId, parent.clientOrderId, order.id],
    )
    expect(counts.rows[0]).toEqual({ orders: 1, batches: 1, allocations: 1, actions: 2, sales: 0 })

    const afterReplays = await readSnapshot(display.credential, announcedCursor)
    expect(afterReplays.board.ready.filter(value => value === order.orderNo).length).toBe(1)
    expect(afterReplays.board.preparing).toEqual([])
    expect(afterReplays.board.announcements).toEqual([])
    const readinessAfterReplays = await readinessRow(tenantId, branchId, order.id)
    expect(readinessAfterReplays.ready_cycle).toBe(readinessBeforeReplays.ready_cycle)
    expect(readinessAfterReplays.ready_since === readinessBeforeReplays.ready_since).toBe(true)
  })
})
