/** @jest-environment node */
/**
 * Delivery commitment refusals across every route (spec FR-020–FR-025,
 * FR-031–FR-033; AC-018–AC-026; plan §§6.4–6.6; T044).
 *
 * One refusal contract covers explicit confirmation, kitchen submission,
 * closing, confirmed split, checkout, dispatch and terminal collection. Every
 * refusal leaves the order, its kitchen batches, its split allocation, its
 * payment attempts and its invoices exactly as they were.
 */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  seedRestaurantDeliveryFixture,
  type FixtureRole,
} from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import { PUT as updateRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as confirmDelivery } from '@/app/api/restaurant-orders/[id]/confirm-delivery/route'
import { POST as quoteDelivery } from '@/app/api/restaurant-orders/delivery-quote/route'
import { POST as sendOrder } from '@/app/api/restaurant-orders/[id]/send/route'
import { POST as addOrderItem } from '@/app/api/restaurant-orders/[id]/items/route'
import { PUT as correctOrderItem } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { POST as splitOrder } from '@/app/api/restaurant-orders/[id]/split/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as protectPayment } from '@/app/api/pos/payment-attempts/route'

const OPEN_NOW = new Date('2026-12-20T12:00:00.000Z') // 15:00 Asia/Kuwait
const CUTOFF_NOW = new Date('2026-12-20T19:30:00.000Z') // 22:30 Asia/Kuwait
const CLOSED_NOW = new Date('2026-12-20T20:00:00.000Z') // 23:00 Asia/Kuwait
const CLOSED_DATE_NOW = new Date('2026-12-31T12:00:00.000Z') // dated closure

const A1_ADDRESS = 'Block 2, Street 4'
const A1_PHONE = '00123456'
const A1_NOTES = 'Gate code 9876'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>

const addedAreaIds: string[] = []
const offlineCredentialIds: string[] = []
const offlineGrantIds: string[] = []
const offlineActionIds: string[] = []

type Json = Record<string, unknown>
type RouteSession = Record<string, unknown>

function sessionFor(
  user: FixtureRole,
  tenantId: string,
  tenantSlug: string,
  options: { role?: string; businessType?: string } = {},
): RouteSession {
  const role = options.role ?? user.role
  return {
    user: {
      id: user.id,
      role,
      customRoleId: null,
      businessType: options.businessType ?? 'restaurant',
      mode: 'company',
      isOwner: role === 'owner',
      tenantId,
      tenantSlug,
      name: user.name,
      email: user.email,
    },
  }
}

function signIn(session: RouteSession | null) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
}
function asOwnerA() {
  return sessionFor(f.ownerA, f.a.tenantId, f.a.slug)
}
function asCashierA() {
  return sessionFor(f.cashierA, f.a.tenantId, f.a.slug)
}
function asWaiterA() {
  return sessionFor(f.waiterA, f.a.tenantId, f.a.slug)
}

function fakeClock(now: Date) {
  jest.useFakeTimers({
    now: now.getTime(),
    advanceTimers: true,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  })
}

function basket(items: Array<{ itemId: string; quantity: number }>) {
  const prices = new Map<string, string>([
    [f.a1.items.hummus.id, f.money.hummusPrice],
    [f.a1.items.fattoush.id, f.money.fattoushPrice],
    [f.a2.items.hummus.id, f.money.hummusPrice],
    [f.a2.items.fattoush.id, f.money.fattoushPrice],
  ])
  return items.map((item) => ({
    ...item,
    unitPrice: prices.get(item.itemId) ?? '0.000',
    modifiers: [],
  }))
}

function a1Basket() {
  return [
    { itemId: f.a1.items.hummus.id, quantity: 4 },
    { itemId: f.a1.items.fattoush.id, quantity: 1 },
  ]
}
function a1BelowMinimum() {
  return [{ itemId: f.a1.items.hummus.id, quantity: 2 }]
}
function a1TakeawayBasket() {
  return [{ itemId: f.a1.items.hummus.id, quantity: 1 }]
}
function a2Basket() {
  return [
    { itemId: f.a2.items.hummus.id, quantity: 4 },
    { itemId: f.a2.items.fattoush.id, quantity: 1 },
  ]
}

interface BranchHandle {
  user: FixtureRole
  tenantId: string
  tenantSlug: string
  openingEntryId: string
}
function branchA1(): BranchHandle {
  return { user: f.cashierA, tenantId: f.a.tenantId, tenantSlug: f.a.slug, openingEntryId: f.a1.openingEntryId }
}
function branchA2(): BranchHandle {
  return { user: f.cashierA, tenantId: f.a.tenantId, tenantSlug: f.a.slug, openingEntryId: f.a2.openingEntryId }
}

interface RouteResult {
  status: number
  body: Json
}

async function readJson(response: Response): Promise<Json> {
  const value: unknown = await response.json().catch(() => null)
  return (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Json
}

interface CreatedOrder {
  id: string
  orderNo: string
  updatedAt: string
  orderType: string
  deliveryPolicyState: string | null
  deliveryFee: string | null
  deliveryDecisionRevision: number
}

async function createOrderAs(
  user: FixtureRole,
  tenantId: string,
  tenantSlug: string,
  payload: Json,
): Promise<RouteResult> {
  signIn(sessionFor(user, tenantId, tenantSlug))
  const response = await createRestaurantOrder(new NextRequest('http://localhost/api/restaurant-orders', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(payload),
  }))
  return { status: response.status, body: await readJson(response) }
}

async function createDelivery(
  branch: BranchHandle,
  items: Array<{ itemId: string; quantity: number }>,
  extra: Json = {},
): Promise<RouteResult> {
  return createOrderAs(branch.user, branch.tenantId, branch.tenantSlug, {
    orderType: 'delivery',
    posOpeningEntryId: branch.openingEntryId,
    deliveryAddress: A1_ADDRESS,
    deliveryPhone: A1_PHONE,
    ...extra,
    items: basket(items),
  })
}

async function draftA1(extra: Json = {}): Promise<CreatedOrder> {
  const result = await createDelivery(branchA1(), a1Basket(), extra)
  expect(result.status).toBe(200)
  return result.body as unknown as CreatedOrder
}

async function createTakeawayA1(): Promise<CreatedOrder> {
  const result = await createOrderAs(f.cashierA, f.a.tenantId, f.a.slug, {
    orderType: 'takeaway',
    posOpeningEntryId: f.a1.openingEntryId,
    items: basket(a1TakeawayBasket()),
  })
  expect(result.status).toBe(200)
  return result.body as unknown as CreatedOrder
}

async function postQuote(body: Json): Promise<RouteResult> {
  const response = await quoteDelivery(new NextRequest('http://localhost/api/restaurant-orders/delivery-quote', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  return { status: response.status, body: await readJson(response) }
}

async function quoteOrder(orderId: string, input: Json = {}): Promise<RouteResult> {
  return postQuote({ orderId, ...input })
}

async function confirmOrder(
  orderId: string,
  body: Json,
  key: string | null = crypto.randomUUID(),
): Promise<RouteResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key
  const response = await confirmDelivery(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/confirm-delivery',
    { method: 'POST', headers, body: JSON.stringify(body) },
  ), { params: Promise.resolve({ id: orderId }) })
  return { status: response.status, body: await readJson(response) }
}

async function updateOrder(
  orderId: string,
  body: Json,
  key: string | null = crypto.randomUUID(),
): Promise<RouteResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key
  const response = await updateRestaurantOrder(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId,
    { method: 'PUT', headers, body: JSON.stringify(body) },
  ), { params: Promise.resolve({ id: orderId }) })
  return { status: response.status, body: await readJson(response) }
}

async function sendNow(orderId: string, expectedUpdatedAt: string): Promise<RouteResult> {
  const response = await sendOrder(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/send',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ expectedUpdatedAt }),
    },
  ), { params: Promise.resolve({ id: orderId }) })
  return { status: response.status, body: await readJson(response) }
}

async function addLine(orderId: string, body: Json): Promise<RouteResult> {
  const response = await addOrderItem(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/items',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    },
  ), { params: Promise.resolve({ id: orderId }) })
  return { status: response.status, body: await readJson(response) }
}

async function correctLine(orderId: string, itemId: string, body: Json): Promise<RouteResult> {
  const response = await correctOrderItem(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/items/' + itemId,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    },
  ), { params: Promise.resolve({ id: orderId, itemId }) })
  return { status: response.status, body: await readJson(response) }
}

async function splitRequest(orderId: string, body: Json, key: string | null = null): Promise<RouteResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key
  const response = await splitOrder(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/split',
    { method: 'POST', headers, body: JSON.stringify(body) },
  ), { params: Promise.resolve({ id: orderId }) })
  return { status: response.status, body: await readJson(response) }
}

function a1Destination(overrides: Json = {}): Json {
  return {
    areaId: f.areas.a1Active!.id,
    areaName: null,
    address: A1_ADDRESS,
    phone: A1_PHONE,
    notes: A1_NOTES,
    ...overrides,
  }
}

function manualDestination(overrides: Json = {}): Json {
  return {
    address: 'Manual Street 3',
    phone: '55500011',
    notes: null,
    ...overrides,
  }
}

function confirmation(
  order: { updatedAt: string },
  quotation: Json,
  destination: Json,
  reviewedDeliveryFee: string,
  extra: Json = {},
): Json {
  return {
    expectedUpdatedAt: order.updatedAt,
    destination,
    quotationFingerprint: quotation.quoteFingerprint,
    reviewedDeliveryFee,
    ...extra,
  }
}

async function acceptedA1(): Promise<{ id: string; updatedAt: string; destination: Json }> {
  const draft = await draftA1()
  const destination = a1Destination()
  signIn(asCashierA())
  const quoted = await quoteOrder(draft.id, { destination })
  expect(quoted.status).toBe(200)
  expect(quoted.body).toMatchObject({ outcome: 'ELIGIBLE', deliveryFee: '0.750' })
  const confirmed = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
  expect(confirmed.status).toBe(200)
  return { id: draft.id, updatedAt: String(confirmed.body.updatedAt), destination }
}

async function orderRow(orderId: string, tenantId = f.a.tenantId): Promise<Record<string, unknown>> {
  const result = await pg.query<Record<string, unknown>>(
    'select order_type, status, delivery_status, delivery_policy_state, delivery_fee, ' +
      'delivery_decision_revision, delivery_area_id, delivery_area_name, delivery_policy_revision, ' +
      'delivery_eligible_amount, delivery_base_fee, delivery_minimum_order, delivery_free_from, ' +
      'delivery_ordinary_fee, delivery_decision, delivery_draft_confirmation, delivery_accepted_at, ' +
      'delivery_address, delivery_phone, delivery_notes, split_mode, split_currency, updated_at ' +
      'from restaurant_orders where tenant_id = $1 and id = $2',
    [tenantId, orderId],
  )
  const [row] = result.rows
  if (!row) throw new Error('Order row not found: ' + orderId)
  return row
}

interface AuditRow {
  user_id: string
  description: string
  metadata: Record<string, unknown>
}

async function acceptanceAudits(orderId: string, tenantId = f.a.tenantId): Promise<AuditRow[]> {
  const result = await pg.query<AuditRow>(
    "select user_id, description, metadata from activity_logs where tenant_id = $1 and entity_type = 'restaurant_order' and entity_id = $2 and description like 'delivery.accept%' order by created_at asc",
    [tenantId, orderId],
  )
  return result.rows
}

async function countOf(sqlText: string, values: unknown[]): Promise<number> {
  const result = await pg.query<{ count: number }>(sqlText, values)
  return result.rows[0]?.count ?? 0
}

function kitchenBatchCount(orderId: string): Promise<number> {
  return countOf(
    'select count(*)::int as count from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2',
    [f.a.tenantId, orderId],
  )
}
function saleCount(orderId: string): Promise<number> {
  return countOf(
    "select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2 and status <> 'void'",
    [f.a.tenantId, orderId],
  )
}
function splitPartCount(orderId: string): Promise<number> {
  return countOf(
    'select count(*)::int as count from restaurant_bill_parts where tenant_id = $1 and order_id = $2',
    [f.a.tenantId, orderId],
  )
}
function paymentAttemptCount(attemptKey: string): Promise<number> {
  return countOf(
    'select count(*)::int as count from pos_payment_attempts where tenant_id = $1 and attempt_key = $2',
    [f.a.tenantId, attemptKey],
  )
}

async function setOrderArea(orderId: string, areaId: string): Promise<void> {
  await pg.query(
    'update restaurant_orders set delivery_area_id = $1 where tenant_id = $2 and id = $3',
    [areaId, f.a.tenantId, orderId],
  )
}

async function setOrderSplitActive(orderId: string): Promise<void> {
  await pg.transaction(async (tx) => {
    await tx.query(
      "update restaurant_orders set split_mode = 'equal', split_currency = 'KWD', split_allocation_digest = $1 where tenant_id = $2 and id = $3",
      ['b'.repeat(64), f.a.tenantId, orderId],
    )
    await tx.query(
      "insert into restaurant_bill_parts (tenant_id, branch_id, order_id, part_no, mode, subtotal, discount_amount, tax_amount, tax_breakdown, tip_amount, delivery_fee, total, created_by) values ($1, $2, $3, 1, 'equal', '6.000', '0.000', '0.000', '[]'::jsonb, '0.000', '0.000', '6.000', $4)",
      [f.a.tenantId, f.a1.branchId, orderId, f.cashierA.id],
    )
  })
}

function millis(value: string): number {
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 1000 + Number((fraction + '000').slice(0, 3))
}
function formatMillis(value: number): string {
  return String(Math.floor(value / 1000)) + '.' + String(value % 1000).padStart(3, '0')
}
function mulAmount(value: string, quantity: number): string {
  return formatMillis(millis(value) * quantity)
}
function sumAmounts(values: string[]): string {
  return formatMillis(values.reduce((total, value) => total + millis(value), 0))
}

interface OrderLineRow {
  id: string
  item_id: string
  item_name: string
  quantity: number
  unit_price: string
}

async function orderLines(orderId: string): Promise<OrderLineRow[]> {
  const result = await pg.query<OrderLineRow>(
    'select id, item_id, item_name, quantity, unit_price::text as unit_price from restaurant_order_items where tenant_id = $1 and order_id = $2 and quantity > 0 order by id',
    [f.a.tenantId, orderId],
  )
  return result.rows
}

async function checkoutDelivery(order: { id: string; updatedAt: string }): Promise<RouteResult> {
  const lines = await orderLines(order.id)
  const items = lines.map((line) => {
    const total = mulAmount(line.unit_price, line.quantity)
    return {
      restaurantOrderItemId: line.id,
      itemId: line.item_id,
      name: line.item_name,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      total,
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.000',
    }
  })
  const subtotal = sumAmounts(items.map((item) => item.total))
  signIn(asCashierA())
  const body = {
    restaurantOrderId: order.id,
    orderType: 'delivery',
    expectedUpdatedAt: order.updatedAt,
    warehouseId: f.a1.warehouseId,
    posOpeningEntryId: f.a1.openingEntryId,
    cartItems: items,
    subtotal,
    discount: '0.000',
    tax: '0.000',
    total: subtotal,
    tipAmount: '0.000',
    payments: [{ method: 'cash', amount: subtotal }],
  }
  const response = await createSale(new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  }))
  return { status: response.status, body: await readJson(response) }
}

async function protectPosAttempt(orderId: string): Promise<RouteResult & { attemptKey: string }> {
  signIn(asCashierA())
  const attemptKey = crypto.randomUUID()
  const body = {
    action: 'protect_payment',
    operation: 'pos_sale',
    attemptKey,
    posOpeningEntryId: f.a1.openingEntryId,
    currency: 'KWD',
    total: f.money.amountDue,
    payments: [{
      method: 'knet',
      amount: f.money.amountDue,
      terminalId: 'POS-1',
      businessDate: '2026-12-20',
    }],
    sale: { restaurantOrderId: orderId },
  }
  const response = await protectPayment(new NextRequest('http://localhost/api/pos/payment-attempts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  return { status: response.status, body: await readJson(response), attemptKey }
}

async function installPendingOffline(orderId: string): Promise<void> {
  const credential = await pg.query<{ id: string }>(
    "insert into pos_offline_credentials(tenant_id, branch_id, device_id, user_id, credential_id, public_key, algorithm, user_handle, rp_id, origin) values ($1, $2, $3, $4, $5, decode('01', 'hex'), -7, 'handle', 'localhost', 'http://localhost') returning id",
    [f.a.tenantId, f.a1.branchId, f.a1.deviceId, f.cashierA.id, 'credential-' + crypto.randomUUID()],
  )
  const credentialId = credential.rows[0].id
  offlineCredentialIds.push(credentialId)
  const grantId = crypto.randomUUID()
  await pg.query(
    "insert into pos_offline_grants(id, tenant_id, branch_id, device_id, user_id, credential_id, credential_version, grant_version, signing_key_id, grant_digest, permissions, idle_minutes, issued_at, expires_at) values ($1, $2, $3, $4, $5, $6, 1, 1, 'current', $7, $8::jsonb, 5, now(), now() + interval '1 hour')",
    [grantId, f.a.tenantId, f.a1.branchId, f.a1.deviceId, f.cashierA.id, credentialId, 'c'.repeat(64), JSON.stringify(['line.add'])],
  )
  offlineGrantIds.push(grantId)
  const actionId = crypto.randomUUID()
  await pg.query(
    "insert into pos_offline_actions(id, tenant_id, branch_id, device_id, grant_id, user_id, pos_profile_id, pos_opening_entry_id, warehouse_id, client_order_id, restaurant_order_id, device_sequence, idempotency_key, operation, origin, command_digest, request_body, depends_on, snapshot_id, captured_at, state) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, 'line.add', 'online', $13, '{}'::jsonb, '[]'::jsonb, $14, now(), 'queued')",
    [actionId, f.a.tenantId, f.a1.branchId, f.a1.deviceId, grantId, f.cashierA.id, f.a1.posProfileId, f.a1.openingEntryId, f.a1.warehouseId, crypto.randomUUID(), orderId, crypto.randomUUID(), 'd'.repeat(64), crypto.randomUUID()],
  )
  offlineActionIds.push(actionId)
  await pg.query(
    'update restaurant_orders set pending_offline_action_id = $1 where tenant_id = $2 and id = $3',
    [actionId, f.a.tenantId, orderId],
  )
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(() => {
  jest.clearAllMocks()
  fakeClock(OPEN_NOW)
})

afterEach(async () => {
  jest.useRealTimers()
  jest.restoreAllMocks()
  if (f) {
    if (offlineActionIds.length) {
      await pg.query(
        'update restaurant_orders set pending_offline_action_id = null where tenant_id = $1 and pending_offline_action_id = any($2::uuid[])',
        [f.a.tenantId, offlineActionIds],
      )
      await pg.query(
        'delete from pos_offline_actions where tenant_id = $1 and id = any($2::uuid[])',
        [f.a.tenantId, offlineActionIds],
      )
      offlineActionIds.length = 0
    }
    if (offlineGrantIds.length) {
      await pg.query(
        'delete from pos_offline_grants where tenant_id = $1 and id = any($2::uuid[])',
        [f.a.tenantId, offlineGrantIds],
      )
      offlineGrantIds.length = 0
    }
    if (offlineCredentialIds.length) {
      await pg.query(
        'delete from pos_offline_credentials where tenant_id = $1 and id = any($2::uuid[])',
        [f.a.tenantId, offlineCredentialIds],
      )
      offlineCredentialIds.length = 0
    }
    if (addedAreaIds.length) {
      await pg.query(
        'delete from restaurant_delivery_areas where tenant_id = $1 and id = any($2::uuid[])',
        [f.a.tenantId, addedAreaIds],
      )
      addedAreaIds.length = 0
    }
    await pg.query(
      'update restaurant_delivery_policies set is_active = true, revision = 3 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    await pg.query(
      "update restaurant_delivery_areas set fee = '0.750', minimum_order = '3.000', free_delivery_from = '8.000', is_active = true where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    await pg.query(
      "update branches set timezone = 'Asia/Kuwait' where tenant_id = $1 and id = $2",
      [f.a.tenantId, f.a1.branchId],
    )
    await pg.query(
      "update tenants set timezone = 'Asia/Kuwait' where id = $1",
      [f.a.tenantId],
    )
  }
})

describe('explicit confirmation refusals', () => {
  it('refuses a missing delivery area before coverage, hours or the minimum', async () => {
    const draft = await draftA1()
    const destination = { areaId: null, areaName: null, address: A1_ADDRESS, phone: A1_PHONE }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_AREA_REQUIRED', deliveryFee: null })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_AREA_REQUIRED',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a missing address on a covered area destination', async () => {
    const draft = await draftA1()
    const destination = { areaId: f.areas.a1Active!.id, areaName: null, address: null, phone: A1_PHONE }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_ADDRESS_REQUIRED' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_ADDRESS_REQUIRED', deliveryFee: null })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a missing phone on a covered area destination', async () => {
    const draft = await draftA1()
    const destination = { areaId: f.areas.a1Active!.id, areaName: null, address: A1_ADDRESS, phone: null }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_PHONE_REQUIRED' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_PHONE_REQUIRED', deliveryFee: null })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses an uncovered named destination', async () => {
    const draft = await draftA1()
    const destination = { areaId: null, areaName: 'Nowhere District', address: A1_ADDRESS, phone: A1_PHONE }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE', policyMode: 'governed', policyRevision: 3 })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a disabled area addressed by id', async () => {
    const draft = await draftA1()
    const destination = { areaId: f.areas.a1Inactive!.id, areaName: null, address: A1_ADDRESS, phone: A1_PHONE }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE', deliveryFee: null })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a disabled area addressed by name', async () => {
    const draft = await draftA1()
    const destination = { areaId: null, areaName: 'Old Salmiya', address: A1_ADDRESS, phone: A1_PHONE }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE', policyMode: 'governed' })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses an ambiguous area name that matches two active areas', async () => {
    const inserted = await pg.query<{ id: string }>(
      "insert into restaurant_delivery_areas(tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee, minimum_order, free_delivery_from, is_active) values ($1, $2, 'Salmiya', 'Salmiya Second', 'salmiya', 'salmiya second', '1.000', '3.000', '8.000', true) returning id",
      [f.a.tenantId, f.a1.branchId],
    )
    addedAreaIds.push(inserted.rows[0].id)
    const draft = await draftA1()
    const destination = { areaId: null, areaName: 'Salmiya', address: A1_ADDRESS, phone: A1_PHONE }
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_ZONE_AMBIGUOUS' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_ZONE_AMBIGUOUS', deliveryFee: null })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a below-minimum basket with its eligible amount, minimum and shortfall', async () => {
    const created = await createDelivery(branchA1(), a1BelowMinimum())
    expect(created.status).toBe(200)
    const draft = created.body as unknown as CreatedOrder
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_MINIMUM_NOT_MET', eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses the preparation cutoff and reports the next opening window', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    jest.setSystemTime(CUTOFF_NOW)
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_PREP_CUTOFF', cutoffLocal: '22:30', closingLocal: '23:00' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      timeZone: 'Asia/Kuwait',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
      nextOpening: { localDate: '2026-12-21', openLocal: '10:00', openAt: '2026-12-21T07:00:00.000Z' },
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a closed branch at closing time and names the next local date', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    jest.setSystemTime(CLOSED_NOW)
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      nextOpening: { localDate: '2026-12-21', openLocal: '10:00' },
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a dated closure and skips to the next open day', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    jest.setSystemTime(CLOSED_DATE_NOW)
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
      nextOpening: { localDate: '2027-01-01', openLocal: '10:00', openAt: '2027-01-01T07:00:00.000Z' },
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses unavailable delivery hours when neither branch nor tenant carries a valid zone', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    await pg.query("update branches set timezone = 'Mars/Phobos' where tenant_id = $1 and id = $2", [f.a.tenantId, f.a1.branchId])
    await pg.query("update tenants set timezone = 'Mars/Phobos' where id = $1", [f.a.tenantId])
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      timeZone: null,
      cutoffLocal: null,
      closingLocal: null,
      nextOpening: null,
    })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      timeZone: null,
      cutoffLocal: null,
      closingLocal: null,
      nextOpening: null,
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a stale quotation after the branch policy is deactivated', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'ELIGIBLE', deliveryFee: '0.750' })
    await pg.query(
      'update restaurant_delivery_policies set is_active = false, revision = 4 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      previousDeliveryFee: '0.750',
      deliveryFee: '0.750',
      policyMode: 'manual',
      policyRevision: null,
    })
    expect(refused.body.quotation).toMatchObject({ outcome: 'ELIGIBLE', policyMode: 'manual', policyRevision: null, deliveryFee: '0.750' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a stale quotation after the area tariff changed', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    await pg.query(
      "update restaurant_delivery_areas set fee = '1.000' where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      previousDeliveryFee: '0.750',
      deliveryFee: '1.000',
      policyMode: 'governed',
      policyRevision: 3,
    })
    expect(refused.body.quotation).toMatchObject({ outcome: 'ELIGIBLE', deliveryFee: '1.000' })
    expect(refused.body.quotation).not.toHaveProperty('quoteFingerprint', quoted.body.quoteFingerprint)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a stale quotation after the basket changed on a draft edit', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const added = await addLine(draft.id, {
      itemId: f.a1.items.hummus.id,
      quantity: 1,
      unitPrice: f.money.hummusPrice,
      modifiers: [],
      expectedUpdatedAt: draft.updatedAt,
    })
    expect(added.status).toBe(200)
    const updatedAt = String(added.body.updatedAt)
    const refused = await confirmOrder(draft.id, {
      expectedUpdatedAt: updatedAt,
      destination,
      quotationFingerprint: quoted.body.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      previousDeliveryFee: '0.750',
      deliveryFee: '0.750',
      policyMode: 'governed',
      policyRevision: 3,
    })
    expect(refused.body.quotation).toMatchObject({ outcome: 'ELIGIBLE', eligibleAmount: '7.250' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses confirmation while a split allocation is active', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    await setOrderSplitActive(draft.id)
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'SPLIT_ALLOCATION_ACTIVE' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses confirmation while an offline action awaits payment verification', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    await installPendingOffline(draft.id)
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'PAYMENT_VERIFICATION_PENDING' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a manual confirmation fee that differs from the reviewed quotation', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    const destination = manualDestination()
    signIn(asCashierA())
    const quoted = await quoteOrder(order.id, { destination, manualFee: '1.500' })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'ELIGIBLE', policyMode: 'manual', deliveryFee: '1.500' })
    const refused = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '2.000'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      previousDeliveryFee: '2.000',
      deliveryFee: '2.000',
      policyMode: 'manual',
      policyRevision: null,
    })
    expect(await orderRow(order.id)).toMatchObject({ delivery_policy_state: 'manual', delivery_fee: '1.250', delivery_decision_revision: 1 })
    expect(await acceptanceAudits(order.id)).toHaveLength(0)
  })

  it('validates the reviewed manual fee precision before accepting', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    const destination = manualDestination()
    signIn(asCashierA())
    const quoted = await quoteOrder(order.id, { destination, manualFee: '1.500' })
    expect(quoted.status).toBe(200)
    const refused = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '1.5001'))
    expect(refused.status).toBe(400)
    expect(await orderRow(order.id)).toMatchObject({ delivery_policy_state: 'manual', delivery_fee: '1.250', delivery_decision_revision: 1 })
    expect(await acceptanceAudits(order.id)).toHaveLength(0)
  })

  it('refuses confirmation to a waiter on the stored delivery order type', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    signIn(asWaiterA())
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(refused.status).toBe(403)
    expect(refused.body).toMatchObject({ error: 'Order type not allowed', code: 'ORDER_TYPE_NOT_ALLOWED' })
    expect(refused.body).not.toHaveProperty('quotation')
    expect(refused.body).not.toHaveProperty('shortfall')
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })
})

describe('kitchen submission refusals', () => {
  it('refuses to send a draft whose destination has no delivery area', async () => {
    const draft = await draftA1()
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_AREA_REQUIRED',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to send a draft below the delivery minimum', async () => {
    const created = await createDelivery(branchA1(), a1BelowMinimum())
    expect(created.status).toBe(200)
    const draft = created.body as unknown as CreatedOrder
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to send a draft after the preparation cutoff', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    jest.setSystemTime(CUTOFF_NOW)
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      timeZone: 'Asia/Kuwait',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
      nextOpening: { localDate: '2026-12-21', openLocal: '10:00', openAt: '2026-12-21T07:00:00.000Z' },
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to send a draft into a disabled delivery area', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Inactive!.id)
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to send a draft after the branch policy is deactivated and asks for a manual fee', async () => {
    const draft = await draftA1()
    await pg.query(
      'update restaurant_delivery_policies set is_active = false, revision = 4 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery terms changed',
      outcome: 'FEE_CHANGED',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousDeliveryFee: null,
      deliveryFee: null,
      requiresManualFee: true,
      policyMode: 'manual',
      policyRevision: null,
      changedComponents: ['policyMode', 'deliveryFee'],
      currency: 'KWD',
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('reports the tip-bearing amount due when a deactivated policy asks for a manual fee', async () => {
    const draft = await draftA1()
    const updated = await updateOrder(draft.id, { expectedUpdatedAt: draft.updatedAt, tipAmount: '1.250' })
    expect(updated.status).toBe(200)
    const eligibleAmount = String(updated.body.subtotal)
    const total = String(updated.body.total)
    expect(eligibleAmount).toBe(f.money.eligibleAmount)
    expect(total).toBe('7.250')
    expect(Number(total)).toBeGreaterThan(Number(eligibleAmount))
    await pg.query(
      'update restaurant_delivery_policies set is_active = false, revision = 4 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const refused = await sendNow(draft.id, String(updated.body.updatedAt))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery terms changed',
      outcome: 'FEE_CHANGED',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousDeliveryFee: null,
      deliveryFee: null,
      requiresManualFee: true,
      policyMode: 'manual',
      policyRevision: null,
      changedComponents: ['policyMode', 'deliveryFee'],
      currency: 'KWD',
      quotation: {
        eligibleAmount,
        deliveryFee: '0.000',
        amountDue: total,
      },
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to send a draft while an offline action awaits payment verification', async () => {
    const draft = await draftA1()
    await installPendingOffline(draft.id)
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'PAYMENT_VERIFICATION_PENDING' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to send a draft while a split allocation is active', async () => {
    const draft = await draftA1()
    await setOrderSplitActive(draft.id)
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'SPLIT_ALLOCATION_ACTIVE' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses kitchen submission of a delivery by the waiter', async () => {
    const draft = await draftA1()
    signIn(asWaiterA())
    const refused = await sendNow(draft.id, draft.updatedAt)
    expect(refused.status).toBe(403)
    expect(refused.body).toEqual({ error: 'Order type not allowed', code: 'ORDER_TYPE_NOT_ALLOWED' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('accepts a draft and creates the first kitchen batch on submission', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const sent = await sendNow(draft.id, draft.updatedAt)
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({
      sentQuantity: 5,
      batch: { batchNo: 1 },
      order: {
        status: 'open',
        deliveryPolicyState: 'accepted',
        deliveryFee: '0.750',
        deliveryDecisionRevision: 1,
        deliveryPolicyRevision: 3,
        deliveryAreaId: f.areas.a1Active!.id,
        hasSent: true,
        unsentQuantity: 0,
      },
    })
    const sentOrder = sent.body.order as Json
    expect(typeof sentOrder.updatedAt).toBe('string')
    expect(await orderRow(draft.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_area_id: f.areas.a1Active!.id,
    })
    expect(await kitchenBatchCount(draft.id)).toBe(1)
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)

    const repeat = await sendNow(draft.id, String(sentOrder.updatedAt))
    expect(repeat.status).toBe(200)
    expect(repeat.body).toMatchObject({ batch: null, sentQuantity: 0 })
    expect(await kitchenBatchCount(draft.id)).toBe(1)
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'accepted', delivery_fee: '0.750', delivery_decision_revision: 1 })
  })

  it('keeps the accepted fee when the area tariff rises after acceptance', async () => {
    const accepted = await acceptedA1()
    await pg.query(
      "update restaurant_delivery_areas set minimum_order = '13.000', free_delivery_from = '20.000' where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    const sent = await sendNow(accepted.id, accepted.updatedAt)
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({
      sentQuantity: 5,
      order: {
        deliveryPolicyState: 'accepted',
        deliveryFee: '0.750',
        deliveryDecisionRevision: 1,
        deliveryPolicyRevision: 3,
        deliveryMinimumOrder: '3.000',
      },
    })
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_minimum_order: '3.000',
    })
    expect(await kitchenBatchCount(accepted.id)).toBe(1)
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
  })
})

describe('header, conversion, dispatch and closing refusals', () => {
  it('edits the destination of a draft without accepting it', async () => {
    const draft = await draftA1()
    const edited = await updateOrder(draft.id, { expectedUpdatedAt: draft.updatedAt, deliveryPhone: '55500022' })
    expect(edited.status).toBe(200)
    expect(edited.body).toMatchObject({
      deliveryPhone: '55500022',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 0,
      deliveryTerms: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_phone: '55500022', delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('converts a draft to takeaway and back to a governed draft', async () => {
    const draft = await draftA1()
    const toTakeaway = await updateOrder(draft.id, { expectedUpdatedAt: draft.updatedAt, orderType: 'takeaway' })
    expect(toTakeaway.status).toBe(200)
    expect(toTakeaway.body).toMatchObject({
      orderType: 'takeaway',
      deliveryPolicyState: 'unclassified',
      deliveryFee: '0.000',
      deliveryDecisionRevision: 0,
      deliveryAcceptedAt: null,
      deliveryAddress: null,
      deliveryPhone: null,
      deliveryNotes: null,
      deliveryTerms: null,
    })
    const toDelivery = await updateOrder(draft.id, { expectedUpdatedAt: String(toTakeaway.body.updatedAt), orderType: 'delivery' })
    expect(toDelivery.status).toBe(200)
    expect(toDelivery.body).toMatchObject({
      orderType: 'delivery',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 0,
      deliveryAcceptedAt: null,
      deliveryAreaId: null,
      deliveryPolicyRevision: null,
      deliveryTerms: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({
      order_type: 'delivery',
      delivery_policy_state: 'draft',
      delivery_fee: null,
      delivery_decision_revision: 0,
      delivery_area_id: null,
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses an accepted destination change after the preparation cutoff and keeps the stored terms', async () => {
    const accepted = await acceptedA1()
    jest.setSystemTime(CUTOFF_NOW)
    const refused = await updateOrder(accepted.id, { expectedUpdatedAt: accepted.updatedAt, deliveryAddress: 'Block 9, Street 1' })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      timeZone: 'Asia/Kuwait',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
      nextOpening: { localDate: '2026-12-21', openLocal: '10:00', openAt: '2026-12-21T07:00:00.000Z' },
    })
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_address: A1_ADDRESS,
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_area_id: f.areas.a1Active!.id,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
  })

  it('refuses an accepted destination change into a disabled area and keeps the stored terms', async () => {
    const accepted = await acceptedA1()
    await pg.query(
      'update restaurant_delivery_areas set is_active = false where tenant_id = $1 and branch_id = $2 and id = $3',
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    const refused = await updateOrder(accepted.id, { expectedUpdatedAt: accepted.updatedAt, deliveryAddress: 'Block 9, Street 1' })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_address: A1_ADDRESS,
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_area_id: f.areas.a1Active!.id,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
  })

  it('allows an accepted destination change while the governed policy is eligible', async () => {
    const accepted = await acceptedA1()
    const saved = await updateOrder(accepted.id, {
      expectedUpdatedAt: accepted.updatedAt,
      deliveryAddress: 'Block 9, Street 1',
      deliveryNotes: 'New gate',
    })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({
      deliveryAddress: 'Block 9, Street 1',
      deliveryNotes: 'New gate',
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: 3,
      deliveryTerms: {
        state: 'accepted',
        policyMode: 'governed',
        deliveryFee: '0.750',
        address: 'Block 9, Street 1',
        notes: 'New gate',
        decisionRevision: 1,
        policyRevision: 3,
      },
    })
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_address: 'Block 9, Street 1',
      delivery_notes: 'New gate',
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_area_id: f.areas.a1Active!.id,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
  })

  it('allows a manual destination change and keeps the manual charge', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    const saved = await updateOrder(order.id, { expectedUpdatedAt: order.updatedAt, deliveryAddress: 'Manual Street 9' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({
      deliveryAddress: 'Manual Street 9',
      deliveryPhone: A1_PHONE,
      deliveryPolicyState: 'manual',
      deliveryFee: '1.250',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: null,
      deliveryTerms: {
        state: 'manual',
        policyMode: 'manual',
        deliveryFee: '1.250',
        address: 'Manual Street 9',
        decisionRevision: 1,
        policyRevision: null,
      },
    })
    expect(await orderRow(order.id)).toMatchObject({
      delivery_address: 'Manual Street 9',
      delivery_policy_state: 'manual',
      delivery_fee: '1.250',
      delivery_decision_revision: 1,
      delivery_policy_revision: null,
    })
    expect(await acceptanceAudits(order.id)).toHaveLength(0)
  })

  it('refuses to dispatch a draft delivery before its confirmation', async () => {
    const draft = await draftA1()
    signIn(asOwnerA())
    const refused = await updateOrder(draft.id, { deliveryStatus: 'dispatched', expectedUpdatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'Delivery not confirmed', code: 'DELIVERY_NOT_CONFIRMED' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_status: 'pending', delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a header change of a delivery by the waiter', async () => {
    const draft = await draftA1()
    signIn(asWaiterA())
    const refused = await updateOrder(draft.id, { expectedUpdatedAt: draft.updatedAt, deliveryPhone: '55500099' })
    expect(refused.status).toBe(403)
    expect(refused.body).toEqual({ error: 'Order type not allowed', code: 'ORDER_TYPE_NOT_ALLOWED' })
    expect(await orderRow(draft.id)).toMatchObject({ delivery_phone: A1_PHONE, delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to close a delivery draft after the preparation cutoff', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    jest.setSystemTime(CUTOFF_NOW)
    const refused = await updateOrder(draft.id, { status: 'closed', expectedUpdatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
      nextOpening: { localDate: '2026-12-21', openLocal: '10:00' },
    })
    expect(await orderRow(draft.id)).toMatchObject({ status: 'open', delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to close a draft below the delivery minimum', async () => {
    const created = await createDelivery(branchA1(), a1BelowMinimum())
    expect(created.status).toBe(200)
    const draft = created.body as unknown as CreatedOrder
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const refused = await updateOrder(draft.id, { status: 'closed', expectedUpdatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderRow(draft.id)).toMatchObject({ status: 'open', delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to close a draft after the policy is deactivated', async () => {
    const draft = await draftA1()
    await pg.query(
      'update restaurant_delivery_policies set is_active = false, revision = 4 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const refused = await updateOrder(draft.id, { status: 'closed', expectedUpdatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery terms changed',
      outcome: 'FEE_CHANGED',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousDeliveryFee: null,
      deliveryFee: null,
      requiresManualFee: true,
      policyMode: 'manual',
      policyRevision: null,
      changedComponents: ['policyMode', 'deliveryFee'],
      currency: 'KWD',
    })
    expect(await orderRow(draft.id)).toMatchObject({ status: 'open', delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to close a draft while an offline action awaits payment verification', async () => {
    const draft = await draftA1()
    await installPendingOffline(draft.id)
    const refused = await updateOrder(draft.id, { status: 'closed', expectedUpdatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'PAYMENT_VERIFICATION_PENDING' })
    expect(await orderRow(draft.id)).toMatchObject({ status: 'open', delivery_policy_state: 'draft', delivery_fee: null })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('accepts a draft when it is closed without issuing an invoice', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const closed = await updateOrder(draft.id, { status: 'closed', expectedUpdatedAt: draft.updatedAt })
    expect(closed.status).toBe(200)
    expect(closed.body).toMatchObject({
      status: 'closed',
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: 3,
      deliveryAreaId: f.areas.a1Active!.id,
    })
    expect(await orderRow(draft.id)).toMatchObject({
      status: 'closed',
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_area_id: f.areas.a1Active!.id,
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)
    expect(await saleCount(draft.id)).toBe(0)
    expect(await kitchenBatchCount(draft.id)).toBe(0)
  })

  it('closes an accepted delivery on a dated closure without a new decision', async () => {
    const accepted = await acceptedA1()
    jest.setSystemTime(CLOSED_DATE_NOW)
    const closed = await updateOrder(accepted.id, { status: 'closed', expectedUpdatedAt: accepted.updatedAt })
    expect(closed.status).toBe(200)
    expect(closed.body).toMatchObject({
      status: 'closed',
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: 3,
    })
    expect(await orderRow(accepted.id)).toMatchObject({
      status: 'closed',
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
    expect(await saleCount(accepted.id)).toBe(0)
  })

  it('refuses an unclassified delivery without coverage at cutoff', async () => {
    const draft = await draftA1()
    await pg.query(
      "update restaurant_orders set delivery_policy_state = 'unclassified', delivery_fee = '0', delivery_decision_revision = 0 where tenant_id = $1 and id = $2",
      [f.a.tenantId, draft.id],
    )
    jest.setSystemTime(CUTOFF_NOW)
    const closed = await updateOrder(draft.id, { status: 'closed', expectedUpdatedAt: draft.updatedAt })
    expect(closed.status).toBe(409)
    expect(closed.body).toMatchObject({ code: 'DELIVERY_AREA_REQUIRED' })
    expect(await orderRow(draft.id)).toMatchObject({
      status: 'open',
      delivery_policy_state: 'unclassified',
      delivery_fee: '0.000',
      delivery_decision_revision: 0,
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
    expect(await saleCount(draft.id)).toBe(0)
  })
})

describe('item mutation refusals', () => {
  it('refuses an added line on an accepted delivery when the larger basket falls below the minimum', async () => {
    const accepted = await acceptedA1()
    await pg.query(
      "update restaurant_delivery_areas set minimum_order = '10.000', free_delivery_from = '20.000' where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    const refused = await addLine(accepted.id, {
      itemId: f.a1.items.hummus.id,
      quantity: 1,
      unitPrice: f.money.hummusPrice,
      modifiers: [],
      expectedUpdatedAt: accepted.updatedAt,
    })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '7.250',
      minimum: '10.000',
      shortfall: '2.750',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await orderLines(accepted.id)).toHaveLength(2)
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
    expect(await kitchenBatchCount(accepted.id)).toBe(0)
  })

  it('refuses an increased line quantity on an accepted delivery when the basket falls below the minimum', async () => {
    const accepted = await acceptedA1()
    await pg.query(
      "update restaurant_delivery_areas set minimum_order = '8.000', free_delivery_from = '20.000' where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    const lines = await orderLines(accepted.id)
    const hummus = lines.find((line) => line.item_id === f.a1.items.hummus.id)
    if (!hummus) throw new Error('Hummus line not found')
    const refused = await correctLine(accepted.id, hummus.id, { expectedUpdatedAt: accepted.updatedAt, quantity: 5 })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '7.250',
      minimum: '8.000',
      shortfall: '0.750',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    const after = await orderLines(accepted.id)
    expect(after.find((line) => line.id === hummus.id)?.quantity).toBe(4)
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
    expect(await kitchenBatchCount(accepted.id)).toBe(0)
  })
})

describe('split refusals', () => {
  it('refuses a confirmed split of a below-minimum draft delivery', async () => {
    const created = await createDelivery(branchA1(), a1BelowMinimum())
    expect(created.status).toBe(200)
    const draft = created.body as unknown as CreatedOrder
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const preview = await splitRequest(
      draft.id,
      { action: 'preview', mode: 'equal', partCount: 2, expectedUpdatedAt: draft.updatedAt },
      null,
    )
    expect(preview.status).toBe(200)
    expect(preview.body).toMatchObject({ preview: true, mode: 'equal', currency: 'KWD' })
    const refused = await splitRequest(draft.id, {
      action: 'confirm',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: draft.updatedAt,
      previewDigest: preview.body.previewDigest,
    }, crypto.randomUUID())
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await splitPartCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({
      delivery_policy_state: 'draft',
      delivery_fee: null,
      split_mode: null,
      delivery_decision_revision: 0,
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('accepts a draft delivery through its first confirmed split', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const preview = await splitRequest(
      draft.id,
      { action: 'preview', mode: 'equal', partCount: 2, expectedUpdatedAt: draft.updatedAt },
      null,
    )
    expect(preview.status).toBe(200)
    expect(preview.body).toMatchObject({ preview: true, mode: 'equal', currency: 'KWD' })
    const confirmed = await splitRequest(draft.id, {
      action: 'confirm',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: draft.updatedAt,
      previewDigest: preview.body.previewDigest,
    }, crypto.randomUUID())
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: 3,
      deliveryAreaId: f.areas.a1Active!.id,
      splitMode: 'equal',
      splitCurrency: 'KWD',
    })
    const split = confirmed.body.split as { parts: unknown[] }
    expect(split.parts).toHaveLength(2)
    expect(await splitPartCount(draft.id)).toBe(2)
    expect(await orderRow(draft.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
      delivery_area_id: f.areas.a1Active!.id,
      split_mode: 'equal',
      split_currency: 'KWD',
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)
    expect(await saleCount(draft.id)).toBe(0)
  })

  it('refuses to split a stored delivery order by the waiter', async () => {
    const draft = await draftA1()
    const preview = await splitRequest(
      draft.id,
      { action: 'preview', mode: 'equal', partCount: 2, expectedUpdatedAt: draft.updatedAt },
      null,
    )
    expect(preview.status).toBe(200)
    signIn(asWaiterA())
    const refused = await splitRequest(draft.id, {
      action: 'confirm',
      mode: 'equal',
      partCount: 2,
      expectedUpdatedAt: draft.updatedAt,
      previewDigest: preview.body.previewDigest,
    }, crypto.randomUUID())
    expect(refused.status).toBe(403)
    expect(refused.body).toEqual({ error: 'Order type not allowed', code: 'ORDER_TYPE_NOT_ALLOWED' })
    expect(await splitPartCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, split_mode: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses to protect a terminal payment against a draft delivery', async () => {
    const draft = await draftA1()
    const refused = await splitRequest(draft.id, {
      action: 'protect_payment',
      attemptKey: crypto.randomUUID(),
      operation: 'pos_settlement',
      expectedUpdatedAt: draft.updatedAt,
      restaurantBillPartId: crypto.randomUUID(),
      allocationDigest: 'e'.repeat(64),
      allocatedTotal: '6.750',
      total: '6.750',
      currency: 'KWD',
      payments: [{ method: 'knet', amount: '6.750', terminalId: 'POS-1', businessDate: '2026-12-20' }],
    }, crypto.randomUUID())
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'Delivery not confirmed', code: 'DELIVERY_NOT_CONFIRMED' })
    expect(await splitPartCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })
})

describe('checkout refusals', () => {
  it('refuses checkout of a draft delivery with no delivery area', async () => {
    const draft = await draftA1()
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_AREA_REQUIRED',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses checkout of a draft delivery below the minimum', async () => {
    const created = await createDelivery(branchA1(), a1BelowMinimum())
    expect(created.status).toBe(200)
    const draft = created.body as unknown as CreatedOrder
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses checkout of a draft delivery after the preparation cutoff', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Active!.id)
    jest.setSystemTime(CUTOFF_NOW)
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      timeZone: 'Asia/Kuwait',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
      nextOpening: { localDate: '2026-12-21', openLocal: '10:00', openAt: '2026-12-21T07:00:00.000Z' },
    })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses checkout of a draft delivery into a disabled area', async () => {
    const draft = await draftA1()
    await setOrderArea(draft.id, f.areas.a1Inactive!.id)
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery is not available',
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses checkout of a draft delivery after the policy is deactivated', async () => {
    const draft = await draftA1()
    await pg.query(
      'update restaurant_delivery_policies set is_active = false, revision = 4 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery terms changed',
      outcome: 'FEE_CHANGED',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousDeliveryFee: null,
      deliveryFee: null,
      requiresManualFee: true,
      policyMode: 'manual',
      policyRevision: null,
      changedComponents: ['policyMode', 'deliveryFee'],
      currency: 'KWD',
    })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses checkout while an offline action awaits payment verification', async () => {
    const draft = await draftA1()
    await installPendingOffline(draft.id)
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'PAYMENT_VERIFICATION_PENDING' })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, delivery_decision_revision: 0 })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses checkout while a split allocation is active', async () => {
    const draft = await draftA1()
    await setOrderSplitActive(draft.id)
    const refused = await checkoutDelivery({ id: draft.id, updatedAt: draft.updatedAt })
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'SPLIT_ALLOCATION_ACTIVE' })
    expect(await saleCount(draft.id)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null, split_mode: 'equal' })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })
})

describe('terminal collection refusals', () => {
  it('refuses to protect a POS payment attempt against a draft delivery', async () => {
    const draft = await draftA1()
    const refused = await protectPosAttempt(draft.id)
    expect(refused.status).toBe(409)
    expect(refused.body).toEqual({ error: 'Delivery not confirmed', code: 'DELIVERY_NOT_CONFIRMED' })
    expect(await paymentAttemptCount(refused.attemptKey)).toBe(0)
    expect(await orderRow(draft.id)).toMatchObject({
      delivery_policy_state: 'draft',
      delivery_fee: null,
      delivery_decision_revision: 0,
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('protects a POS payment attempt against an accepted delivery', async () => {
    const accepted = await acceptedA1()
    const protectedAttempt = await protectPosAttempt(accepted.id)
    expect(protectedAttempt.status).toBe(200)
    expect(protectedAttempt.body).toMatchObject({
      attemptKey: protectedAttempt.attemptKey,
      state: 'pending',
      saleId: null,
      created: true,
    })
    expect(await paymentAttemptCount(protectedAttempt.attemptKey)).toBe(1)
    expect(await orderRow(accepted.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_policy_revision: 3,
    })
    expect(await acceptanceAudits(accepted.id)).toHaveLength(1)
  })
})