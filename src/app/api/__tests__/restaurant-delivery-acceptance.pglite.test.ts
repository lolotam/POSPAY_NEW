/** @jest-environment node */
/**
 * Delivery acceptance, classification and accepted terms (spec FR-019–FR-024;
 * plan §8.5; T036, T039, T040).
 *
 * The suite drives the real routes against PGlite: creation classification,
 * manual versus governed policy modes, customer reuse with an order-specific
 * destination, branch resolution, transactional acceptance with its audit row,
 * idempotent replay, version protection, policy changes after a draft, the
 * PUT/GET projections and the cross-register resume of open orders.
 */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  DELIVERY_FIXTURE_MONEY,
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

import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import {
  GET as getRestaurantOrder,
  PUT as updateRestaurantOrder,
} from '@/app/api/restaurant-orders/[id]/route'
import { POST as confirmDelivery } from '@/app/api/restaurant-orders/[id]/confirm-delivery/route'
import { POST as resumeRestaurantOrder } from '@/app/api/restaurant-orders/[id]/resume/route'
import { GET as getDeliveryAreas } from '@/app/api/restaurant-orders/delivery-areas/route'
import { POST as quoteDelivery } from '@/app/api/restaurant-orders/delivery-quote/route'

const OPEN_NOW = new Date('2026-12-20T12:00:00.000Z') // 15:00 Asia/Kuwait
const CUTOFF_NOW = new Date('2026-12-20T19:30:00.000Z') // 22:30 Asia/Kuwait
const CLOSED_NOW = new Date('2026-12-20T20:00:00.000Z') // 23:00 Asia/Kuwait
const CLOSED_DATE_NOW = new Date('2026-12-31T12:00:00.000Z') // dated closure

const A1_ADDRESS = 'Block 2, Street 4'
const A1_PHONE = '00123456'
const A1_NOTES = 'Gate code 9876'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>
let scopedManagerA: FixtureRole

type Json = Record<string, unknown>

type RouteSession = Record<string, unknown>

function sessionFor(
  user: FixtureRole,
  tenantId: string,
  tenantSlug: string,
  options: { role?: string; businessType?: string; name?: string } = {},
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
      name: options.name ?? user.name,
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
function asCashierB() {
  return sessionFor(f.cashierB, f.b.tenantId, f.b.slug)
}
function asWaiterA() {
  return sessionFor(f.waiterA, f.a.tenantId, f.a.slug)
}
function asScopedManagerA() {
  return sessionFor(scopedManagerA, f.a.tenantId, f.a.slug)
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
    [f.a1.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.a1.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
    [f.a2.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.a2.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
    [f.b1.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.b1.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
    [f.b2.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.b2.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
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
function a2Basket() {
  return [
    { itemId: f.a2.items.hummus.id, quantity: 4 },
    { itemId: f.a2.items.fattoush.id, quantity: 1 },
  ]
}
function b2Basket() {
  return [
    { itemId: f.b2.items.hummus.id, quantity: 4 },
    { itemId: f.b2.items.fattoush.id, quantity: 1 },
  ]
}
function a1TakeawayBasket() {
  return [{ itemId: f.a1.items.hummus.id, quantity: 1 }]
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
function branchB2(): BranchHandle {
  return { user: f.cashierB, tenantId: f.b.tenantId, tenantSlug: f.b.slug, openingEntryId: f.b2.openingEntryId }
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
  customerId: string | null
  deliveryPolicyState: string | null
  deliveryFee: string | null
  deliveryDecisionRevision: number
  deliveryAcceptedAt: string | null
  deliveryPolicyRevision: number | null
  deliveryAreaId: string | null
  deliveryAreaName: string | null
  deliveryAddress: string | null
  deliveryPhone: string | null
  deliveryNotes: string | null
  deliveryTerms: Json | null
  items: Array<Record<string, unknown>>
}

function termsOf(body: Json): Json | null {
  const terms = body.deliveryTerms
  return terms && typeof terms === 'object' && !Array.isArray(terms) ? terms as Json : null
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

async function getAreas(query = ''): Promise<RouteResult> {
  const response = await getDeliveryAreas(
    new NextRequest('http://localhost/api/restaurant-orders/delivery-areas' + query),
  )
  return { status: response.status, body: await readJson(response) }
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

async function getOrder(orderId: string): Promise<RouteResult> {
  const response = await getRestaurantOrder(
    new NextRequest('http://localhost/api/restaurant-orders/' + orderId),
    { params: Promise.resolve({ id: orderId }) },
  )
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

async function resumeOrder(
  orderId: string,
  body: Json,
  key: string | null = crypto.randomUUID(),
): Promise<RouteResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key
  const response = await resumeRestaurantOrder(new NextRequest(
    'http://localhost/api/restaurant-orders/' + orderId + '/resume',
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

async function orderRow(orderId: string, tenantId = f.a.tenantId): Promise<Record<string, unknown>> {
  const result = await pg.query<Record<string, unknown>>(
    'select order_type, customer_id, delivery_policy_state, delivery_fee, delivery_decision_revision, ' +
      'delivery_area_id, delivery_area_name, delivery_policy_revision, delivery_eligible_amount, ' +
      'delivery_base_fee, delivery_minimum_order, delivery_free_from, delivery_ordinary_fee, ' +
      'delivery_decision, delivery_draft_confirmation, delivery_accepted_at, delivery_address, ' +
      'delivery_phone, delivery_notes, updated_at from restaurant_orders where tenant_id = $1 and id = $2',
    [tenantId, orderId],
  )
  const [row] = result.rows
  if (!row) throw new Error('Order row not found: ' + orderId)
  return row
}

async function orderCount(branchId: string, tenantId = f.a.tenantId): Promise<number> {
  const result = await pg.query<{ count: number }>(
    'select count(*)::int as count from restaurant_orders where tenant_id = $1 and branch_id = $2',
    [tenantId, branchId],
  )
  const [row] = result.rows
  return row ? row.count : 0
}

interface AuditRow {
  user_id: string
  action: string
  entity_name: string
  description: string
  metadata: Record<string, unknown>
  metadata_text: string
}

async function acceptanceAudits(orderId: string, tenantId = f.a.tenantId): Promise<AuditRow[]> {
  const result = await pg.query<AuditRow>(
    "select user_id, action, entity_name, description, metadata, metadata::text as metadata_text " +
      "from activity_logs where tenant_id = $1 and entity_type = 'restaurant_order' and entity_id = $2 " +
      "and description like 'delivery.accept%' order by created_at asc",
    [tenantId, orderId],
  )
  return result.rows
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  scopedManagerA = await (async () => {
    const email = 'scoped.acceptance@delivery-a.test'
    const inserted = await pg.query<{ id: string }>(
      "insert into users(tenant_id, full_name, email, password_hash, role, access_mode) values ($1, 'Scoped Acceptance Manager', $2, 'fixture', 'manager', 'scoped') returning id",
      [f.a.tenantId, email],
    )
    const id = inserted.rows[0].id
    await pg.query(
      'insert into user_scopes(tenant_id, user_id, branch_id) values ($1, $2, $3)',
      [f.a.tenantId, id, f.a1.branchId],
    )
    return { id, role: 'manager', name: 'Scoped Acceptance Manager', email }
  })()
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
    await pg.query(
      'update restaurant_delivery_policies set is_active = true, revision = 3 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    await pg.query(
      "update restaurant_delivery_areas set fee = '0.750', minimum_order = '3.000', free_delivery_from = '8.000', is_active = true where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
  }
})

describe('US2 creation classification and policy mode', () => {
  it('starts a governed delivery as a draft without a fee and refuses an explicit fee', async () => {
    const draft = await createDelivery(branchA1(), a1Basket())
    expect(draft.status).toBe(200)
    expect(draft.body).toMatchObject({
      orderType: 'delivery',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 0,
      deliveryAcceptedAt: null,
      deliveryTerms: null,
    })

    const countBefore = await orderCount(f.a1.branchId)
    const refused = await createDelivery(branchA1(), a1Basket(), { deliveryFee: '0.750' })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery fee mismatch',
      code: 'DELIVERY_FEE_MISMATCH',
    })
    expect(await orderCount(f.a1.branchId)).toBe(countBefore)
  })

  it('records an inactive policy branch as an explicit manual delivery', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    expect(created.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '1.250',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: null,
      deliveryAreaId: null,
      deliveryAreaName: null,
      deliveryEligibleAmount: null,
      deliveryDecision: null,
    })
    expect(created.body).not.toHaveProperty('deliveryDraftConfirmation')
    expect(typeof created.body.deliveryAcceptedAt).toBe('string')
    expect(termsOf(created.body)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '1.250',
      amountDue: null,
      eligibleAmount: null,
      address: A1_ADDRESS,
      phone: A1_PHONE,
      currency: 'KWD',
      policyRevision: null,
      decisionRevision: 1,
      quoteFingerprint: null,
    })
    expect(await acceptanceAudits(created.body.id as string)).toHaveLength(0)
  })

  it('defaults the manual charge to a confirmed zero when no fee is supplied', async () => {
    const created = await createDelivery(branchA2(), a2Basket())
    expect(created.status).toBe(200)
    expect(created.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '0.000',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: null,
    })
    expect(termsOf(created.body)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '0.000',
      amountDue: null,
      eligibleAmount: null,
      decisionRevision: 1,
    })
  })

  it('uses manual mode with the parent branch fallback when the branch has no policy row', async () => {
    const created = await createDelivery(branchB2(), b2Basket(), { deliveryFee: '0.500' })
    expect(created.status).toBe(200)
    expect(created.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '0.500',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: null,
    })
    expect(termsOf(created.body)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '0.500',
      decisionRevision: 1,
    })
    const policies = await pg.query<{ count: number }>(
      'select count(*)::int as count from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
      [f.b.tenantId, f.b2.branchId],
    )
    expect(policies.rows[0].count).toBe(0)
  })

  it('refuses the delivery order type to a waiter', async () => {
    const result = await createOrderAs(f.waiterA, f.a.tenantId, f.a.slug, {
      orderType: 'delivery',
      posOpeningEntryId: f.a1.openingEntryId,
      deliveryAddress: A1_ADDRESS,
      deliveryPhone: A1_PHONE,
      items: basket(a1Basket()),
    })
    expect(result.status).toBe(403)
    expect(result.body).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  })
})

describe('US2 governed acceptance', () => {
  it('accepts a governed draft with the authoritative quotation and persists the accepted terms', async () => {
    const draft = await draftA1()
    expect(draft.deliveryPolicyState).toBe('draft')
    expect(draft.deliveryFee).toBeNull()
    expect(draft.deliveryDecisionRevision).toBe(0)
    expect(termsOf(draft as unknown as Json)).toBeNull()

    signIn(asCashierA())
    const before = await getOrder(draft.id)
    expect(before.status).toBe(200)
    expect(before.body).toMatchObject({
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 0,
      deliveryTerms: null,
    })

    const destination = a1Destination()
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'governed',
      policyRevision: 3,
      eligibleAmount: '6.000',
      baseFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '6.750',
      areaId: f.areas.a1Active!.id,
      minimum: '3.000',
      currency: 'KWD',
    })
    expect(String(quoted.body.quoteFingerprint)).toMatch(/^[a-f0-9]{64}$/)

    const confirmed = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      id: draft.id,
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryAreaId: f.areas.a1Active!.id,
      deliveryAreaName: 'Salmiya',
      deliveryPolicyRevision: 3,
      deliveryAddress: destination.address,
      deliveryPhone: destination.phone,
      deliveryNotes: destination.notes,
    })
    expect(typeof confirmed.body.deliveryAcceptedAt).toBe('string')
    expect(termsOf(confirmed.body)).toMatchObject({
      state: 'accepted',
      policyMode: 'governed',
      deliveryFee: '0.750',
      amountDue: '6.750',
      eligibleAmount: '6.000',
      areaId: f.areas.a1Active!.id,
      areaNameEn: 'Salmiya',
      areaNameAr: 'السالمية',
      policyRevision: 3,
      currency: 'KWD',
      decisionRevision: 1,
      quoteFingerprint: quoted.body.quoteFingerprint,
      address: destination.address,
      phone: destination.phone,
      notes: destination.notes,
    })

    const row = await orderRow(draft.id)
    expect(row).toMatchObject({
      order_type: 'delivery',
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_area_id: f.areas.a1Active!.id,
      delivery_area_name: 'Salmiya',
      delivery_policy_revision: 3,
      delivery_eligible_amount: '6.000',
      delivery_base_fee: '0.750',
      delivery_minimum_order: '3.000',
      delivery_free_from: '8.000',
      delivery_ordinary_fee: '0.750',
      delivery_draft_confirmation: null,
      delivery_address: destination.address,
      delivery_phone: destination.phone,
      delivery_notes: destination.notes,
    })
    expect(row.delivery_accepted_at).not.toBeNull()
    expect(row.delivery_decision).toMatchObject({
      schemaVersion: 1,
      policyMode: 'governed',
      currency: 'KWD',
      timeZone: 'Asia/Kuwait',
      policyRevision: 3,
      areaId: f.areas.a1Active!.id,
      areaNameEn: 'Salmiya',
      areaNameAr: 'السالمية',
      eligibleAmount: '6.000',
      minimumOrder: '3.000',
      baseFee: '0.750',
      freeDeliveryFrom: '8.000',
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '6.750',
      decisionRevision: 1,
      quoteFingerprint: quoted.body.quoteFingerprint,
      uncoveredDestination: null,
      exceptions: [],
    })

    signIn(asCashierA())
    const read = await getOrder(draft.id)
    expect(read.status).toBe(200)
    expect(read.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryTerms: {
        state: 'accepted',
        policyMode: 'governed',
        deliveryFee: '0.750',
        amountDue: '6.750',
        eligibleAmount: '6.000',
        policyRevision: 3,
        decisionRevision: 1,
        currency: 'KWD',
        address: destination.address,
        phone: destination.phone,
        notes: destination.notes,
        areaId: f.areas.a1Active!.id,
        areaNameEn: 'Salmiya',
        areaNameAr: 'السالمية',
        quoteFingerprint: quoted.body.quoteFingerprint,
      },
    })
  })

  it('records the acceptance audit without the destination address, phone or notes', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const confirmed = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(confirmed.status).toBe(200)

    const audits = await acceptanceAudits(draft.id)
    expect(audits).toHaveLength(1)
    const audit = audits[0]
    expect(audit).toMatchObject({
      user_id: f.cashierA.id,
      action: 'update',
      entity_name: draft.orderNo,
      description: 'delivery.accept for order ' + draft.orderNo,
    })
    expect(audit.metadata).toMatchObject({
      operation: 'delivery.accept',
      branchId: f.a1.branchId,
      decisionRevision: 1,
      policyMode: 'governed',
      policyRevision: 3,
      currency: 'KWD',
      timeZone: 'Asia/Kuwait',
      areaId: f.areas.a1Active!.id,
      areaNameAr: 'السالمية',
      areaNameEn: 'Salmiya',
      uncoveredDestination: null,
      eligibleAmount: '6.000',
      minimumOrder: '3.000',
      baseFee: '0.750',
      freeDeliveryFrom: '8.000',
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '6.750',
      quoteFingerprint: quoted.body.quoteFingerprint,
      exceptionTypes: [],
    })
    expect(audit.metadata).not.toHaveProperty('address')
    expect(audit.metadata).not.toHaveProperty('phone')
    expect(audit.metadata).not.toHaveProperty('notes')
    expect(audit.metadata_text).not.toContain(A1_ADDRESS)
    expect(audit.metadata_text).not.toContain(A1_PHONE)
    expect(audit.metadata_text).not.toContain(A1_NOTES)
  })

  it('refuses a stale expected version and writes nothing', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const stale = await confirmOrder(draft.id, {
      expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
      destination,
      quotationFingerprint: quoted.body.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ error: 'Order has changed', code: 'CONFLICT' })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('requires an idempotency key', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const missing = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'), null)
    expect(missing.status).toBe(400)
    expect(missing.body).toMatchObject({ error: 'Idempotency-Key required' })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('validates the confirmation destination and the reviewed fee before accepting', async () => {
    const draft = await draftA1()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination: a1Destination() })
    expect(quoted.status).toBe(200)

    const both = await confirmOrder(
      draft.id,
      confirmation(draft, quoted.body, a1Destination({ areaName: 'Salmiya' }), '0.750'),
    )
    expect(both.status).toBe(400)

    const overPrecise = await confirmOrder(
      draft.id,
      confirmation(draft, quoted.body, a1Destination(), '0.7501'),
    )
    expect(overPrecise.status).toBe(400)

    const extra = await confirmOrder(draft.id, {
      ...confirmation(draft, quoted.body, a1Destination(), '0.750'),
      unknown: true,
    })
    expect(extra.status).toBe(400)

    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a tampered reviewed fee with the matching quotation fingerprint', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const mismatch = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.900'))
    expect(mismatch.status).toBe(409)
    expect(mismatch.body).toMatchObject({
      error: 'Delivery fee mismatch',
      code: 'DELIVERY_FEE_MISMATCH',
      deliveryFee: '0.750',
      reviewedDeliveryFee: '0.900',
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a stale quotation fingerprint and names the previous fingerprint', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const previousFingerprint = 'a'.repeat(64)
    const stale = await confirmOrder(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      destination,
      quotationFingerprint: previousFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint,
      previousDeliveryFee: '0.750',
      deliveryFee: '0.750',
      policyMode: 'governed',
      policyRevision: 3,
    })
    expect(stale.body.quotation).toMatchObject({
      outcome: 'ELIGIBLE',
      deliveryFee: '0.750',
      quoteFingerprint: quoted.body.quoteFingerprint,
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses a changed destination and accepts the original one', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)

    const changedDestination = a1Destination({ address: 'Block 9, Street 1' })
    const changed = await confirmOrder(draft.id, confirmation(draft, quoted.body, changedDestination, '0.750'))
    expect(changed.status).toBe(409)
    expect(changed.body).toMatchObject({
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      deliveryFee: '0.750',
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')

    const accepted = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)
    expect(accepted.body).toMatchObject({ deliveryPolicyState: 'accepted', deliveryFee: '0.750' })
  })

  it('refuses confirmation when the basket changed after the quote and accepts the fresh quote', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'ELIGIBLE', deliveryFee: '0.750' })

    await pg.query(
      'update restaurant_order_items set quantity = 3 where tenant_id = $1 and order_id = $2 and item_id = $3',
      [f.a.tenantId, draft.id, f.a1.items.fattoush.id],
    )

    signIn(asCashierA())
    const stale = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      deliveryFee: '0.000',
      policyMode: 'governed',
      policyRevision: 3,
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')

    const fresh = await quoteOrder(draft.id, { destination })
    expect(fresh.status).toBe(200)
    expect(fresh.body).toMatchObject({
      outcome: 'ELIGIBLE',
      deliveryFee: '0.000',
      amountDue: '8.000',
      eligibleAmount: '8.000',
      baseFee: '0.750',
      freeDeliveryFrom: '8.000',
    })
    const accepted = await confirmOrder(draft.id, confirmation(draft, fresh.body, destination, '0'))
    expect(accepted.status).toBe(200)
    expect(accepted.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.000',
      deliveryDecisionRevision: 1,
    })
    expect(termsOf(accepted.body)).toMatchObject({
      state: 'accepted',
      deliveryFee: '0.000',
      amountDue: '8.000',
      eligibleAmount: '8.000',
      quoteFingerprint: fresh.body.quoteFingerprint,
    })
    const row = await orderRow(draft.id)
    expect(row).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.000',
      delivery_eligible_amount: '8.000',
      delivery_base_fee: '0.750',
    })
  })

  it('refuses a below-minimum basket with the shortfall at quotation and confirmation', async () => {
    const result = await createDelivery(branchA1(), a1BelowMinimum())
    expect(result.status).toBe(200)
    const draft = result.body as unknown as CreatedOrder
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      deliveryFee: null,
      amountDue: null,
      policyMode: 'governed',
      policyRevision: 3,
    })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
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
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses an out-of-zone destination at confirmation', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const outOfZone = a1Destination({ areaId: null, areaName: 'Nowhere District' })
    const refused = await confirmOrder(draft.id, confirmation(draft, quoted.body, outOfZone, '0.750'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
      policyMode: 'governed',
      policyRevision: 3,
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses the cutoff and a closed branch including its dated closure', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())

    jest.setSystemTime(CUTOFF_NOW)
    const cutoffQuote = await quoteOrder(draft.id, { destination })
    expect(cutoffQuote.status).toBe(200)
    expect(cutoffQuote.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      policyMode: 'governed',
      policyRevision: 3,
    })
    const cutoffConfirm = await confirmOrder(draft.id, confirmation(draft, cutoffQuote.body, destination, '0.750'))
    expect(cutoffConfirm.status).toBe(409)
    expect(cutoffConfirm.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: null,
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')

    jest.setSystemTime(CLOSED_NOW)
    signIn(asCashierA())
    const closedQuote = await quoteOrder(draft.id, { destination })
    expect(closedQuote.status).toBe(200)
    expect(closedQuote.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED' })
    const closedConfirm = await confirmOrder(draft.id, confirmation(draft, closedQuote.body, destination, '0.750'))
    expect(closedConfirm.status).toBe(409)
    expect(closedConfirm.body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
    })

    jest.setSystemTime(CLOSED_DATE_NOW)
    signIn(asCashierA())
    const datedQuote = await quoteOrder(draft.id, { destination })
    expect(datedQuote.status).toBe(200)
    expect(datedQuote.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED' })
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('refuses confirming a non-delivery order', async () => {
    const takeaway = await createTakeawayA1()
    signIn(asCashierA())
    const quoted = await quoteOrder(takeaway.id, { destination: a1Destination() })
    expect(quoted.status).toBe(409)
    expect(quoted.body).toMatchObject({ error: 'Order is not a delivery order' })

    const refused = await confirmOrder(takeaway.id, {
      expectedUpdatedAt: takeaway.updatedAt,
      destination: a1Destination(),
      quotationFingerprint: 'a'.repeat(64),
      reviewedDeliveryFee: '0.750',
    })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'Order is not a delivery order' })
  })

  it('refuses an unauthorized exception even with a valid quotation', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const refused = await confirmOrder(
      draft.id,
      confirmation(draft, quoted.body, destination, '0.750', {
        exception: { types: ['OUT_OF_ZONE'], reason: 'Customer request', newFee: '1.000' },
      }),
    )
    expect(refused.status).toBe(403)
    expect(refused.body).toMatchObject({ code: 'DELIVERY_OVERRIDE_FORBIDDEN' })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)
  })

  it('replays an idempotent confirmation and rejects the same key with another body', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const key = crypto.randomUUID()
    const body = confirmation(draft, quoted.body, destination, '0.750')
    const first = await confirmOrder(draft.id, body, key)
    expect(first.status).toBe(200)
    const replay = await confirmOrder(draft.id, body, key)
    expect(replay.status).toBe(200)
    expect(replay.body).toEqual(first.body)
    expect((await orderRow(draft.id)).delivery_decision_revision).toBe(1)
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)

    const changed = await confirmOrder(
      draft.id,
      { ...body, destination: a1Destination({ address: 'Other Street 1' }) },
      key,
    )
    expect(changed.status).toBe(422)
    expect(changed.body).toMatchObject({
      error: 'Idempotency-Key reused with a different request',
    })
    expect((await orderRow(draft.id)).delivery_decision_revision).toBe(1)
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)
  })

  it('refuses a second confirmation of an accepted delivery as a conflict', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)
    const second = await confirmOrder(
      draft.id,
      confirmation({ updatedAt: String(accepted.body.updatedAt) }, quoted.body, destination, '0.750'),
    )
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({
      error: 'Delivery is not awaiting confirmation',
      code: 'CONFLICT',
    })
    expect(await acceptanceAudits(draft.id)).toHaveLength(1)
  })
})

describe('US2 acceptance authorization and isolation', () => {
  it('refuses an unauthenticated confirmation', async () => {
    signIn(null)
    const result = await confirmOrder(crypto.randomUUID(), {})
    expect(result.status).toBe(401)
  })

  it('refuses a session without the order-taking permission', async () => {
    signIn(sessionFor(f.cashierA, f.a.tenantId, f.a.slug, { role: 'pos_user' }))
    const result = await confirmOrder(crypto.randomUUID(), {})
    expect(result.status).toBe(403)
  })

  it('refuses the waiter order type of a delivery with the stable code', async () => {
    signIn(asWaiterA())
    const result = await confirmOrder(crypto.randomUUID(), {})
    expect(result.status).toBe(403)
    expect(result.body).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  })

  it('conceals an order of another tenant as not found', async () => {
    const created = await createDelivery(branchB2(), b2Basket(), { deliveryFee: '0.500' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    signIn(asOwnerA())
    const result = await confirmOrder(order.id, {
      expectedUpdatedAt: order.updatedAt,
      destination: manualDestination(),
      quotationFingerprint: 'a'.repeat(64),
      reviewedDeliveryFee: '0.500',
    })
    expect(result.status).toBe(404)
    expect(result.body).toMatchObject({ error: 'Restaurant order not found' })
  })

  it('conceals an order outside the scope of the person as not found', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '0.500' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    signIn(asScopedManagerA())
    const confirm = await confirmOrder(order.id, {
      expectedUpdatedAt: order.updatedAt,
      destination: manualDestination(),
      quotationFingerprint: 'a'.repeat(64),
      reviewedDeliveryFee: '0.500',
    })
    expect(confirm.status).toBe(404)
    expect(confirm.body).toMatchObject({ error: 'Restaurant order not found' })
    const read = await getOrder(order.id)
    expect(read.status).toBe(404)
  })
})

describe('US2 manual policy mode acceptance', () => {
  it('accepts a manual policy branch with the explicit charge and no governed evidence', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    expect(termsOf(order as unknown as Json)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '1.250',
      decisionRevision: 1,
    })

    const destination = manualDestination()
    signIn(asCashierA())
    const quoted = await quoteOrder(order.id, { destination, manualFee: '1.500' })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      eligibleAmount: '6.000',
      deliveryFee: '1.500',
      amountDue: '7.500',
      minimum: null,
      shortfall: null,
      baseFee: null,
      freeDeliveryFrom: null,
      ordinaryFee: null,
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
    })
    expect(String(quoted.body.quoteFingerprint)).toMatch(/^[a-f0-9]{64}$/)

    const confirmed = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '1.500'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      id: order.id,
      deliveryPolicyState: 'manual',
      deliveryFee: '1.500',
      deliveryDecisionRevision: 2,
      deliveryAreaId: null,
      deliveryAreaName: null,
      deliveryPolicyRevision: null,
      deliveryEligibleAmount: null,
      deliveryBaseFee: null,
      deliveryMinimumOrder: null,
      deliveryFreeFrom: null,
      deliveryOrdinaryFee: null,
      deliveryDecision: null,
      deliveryAddress: destination.address,
      deliveryPhone: destination.phone,
      deliveryNotes: destination.notes,
    })
    expect(confirmed.body).not.toHaveProperty('deliveryDraftConfirmation')
    expect(typeof confirmed.body.deliveryAcceptedAt).toBe('string')
    expect(termsOf(confirmed.body)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '1.500',
      amountDue: null,
      eligibleAmount: null,
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
      policyRevision: null,
      currency: 'KWD',
      decisionRevision: 2,
      quoteFingerprint: null,
      address: destination.address,
      phone: destination.phone,
      notes: destination.notes,
    })

    const row = await orderRow(order.id)
    expect(row).toMatchObject({
      delivery_policy_state: 'manual',
      delivery_fee: '1.500',
      delivery_decision_revision: 2,
      delivery_area_id: null,
      delivery_area_name: null,
      delivery_policy_revision: null,
      delivery_eligible_amount: null,
      delivery_base_fee: null,
      delivery_minimum_order: null,
      delivery_free_from: null,
      delivery_ordinary_fee: null,
      delivery_decision: null,
      delivery_draft_confirmation: null,
      delivery_address: destination.address,
      delivery_phone: destination.phone,
    })
    expect(row.delivery_accepted_at).not.toBeNull()

    const audits = await acceptanceAudits(order.id)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata).toMatchObject({
      operation: 'delivery.accept',
      branchId: f.a2.branchId,
      decisionRevision: 2,
      policyMode: 'manual',
      policyRevision: null,
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
      interval: null,
      eligibleAmount: '6.000',
      minimumOrder: null,
      shortfall: null,
      baseFee: null,
      freeDeliveryFrom: null,
      ordinaryFee: null,
      deliveryFee: '1.500',
      amountDue: '7.500',
      quoteFingerprint: quoted.body.quoteFingerprint,
      exceptionTypes: [],
    })
    expect(audits[0].metadata).not.toHaveProperty('address')
    expect(audits[0].metadata).not.toHaveProperty('phone')
    expect(audits[0].metadata).not.toHaveProperty('notes')
    expect(audits[0].metadata_text).not.toContain(String(destination.address))
    expect(audits[0].metadata_text).not.toContain(String(destination.phone))
  })

  it('accepts a manual zero charge from a reviewed zero and keeps the stored destination', async () => {
    const created = await createDelivery(branchA2(), a2Basket())
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    expect(order.deliveryFee).toBe('0.000')
    expect(order.deliveryDecisionRevision).toBe(1)

    signIn(asCashierA())
    const quoted = await quoteOrder(order.id)
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      deliveryFee: '0.000',
      amountDue: '6.000',
      eligibleAmount: '6.000',
    })
    const confirmed = await confirmOrder(order.id, confirmation(
      order,
      quoted.body,
      { address: A1_ADDRESS, phone: A1_PHONE },
      '0',
    ))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '0.000',
      deliveryDecisionRevision: 2,
      deliveryAddress: A1_ADDRESS,
      deliveryPhone: A1_PHONE,
    })
    const row = await orderRow(order.id)
    expect(row).toMatchObject({
      delivery_policy_state: 'manual',
      delivery_fee: '0.000',
      delivery_decision_revision: 2,
    })
  })

  it('keeps a manual acceptance free of any area even when a covered area is supplied', async () => {
    const created = await createDelivery(branchA2(), a2Basket())
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    const destination = { areaId: f.areas.a2Active!.id, address: null, phone: null, notes: null }
    signIn(asCashierA())
    const quoted = await quoteOrder(order.id, { destination, manualFee: '0.500' })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({ outcome: 'ELIGIBLE', policyMode: 'manual', deliveryFee: '0.500' })
    const confirmed = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '0.500'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '0.500',
      deliveryAreaId: null,
      deliveryAreaName: null,
      deliveryAddress: null,
      deliveryPhone: null,
      deliveryNotes: null,
      deliveryDecisionRevision: 2,
    })
    expect(termsOf(confirmed.body)).toMatchObject({
      state: 'manual',
      areaId: null,
      address: null,
      phone: null,
      notes: null,
    })
  })

  it('refuses a manual review whose fee differs from the reviewed quotation', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    const destination = manualDestination()
    signIn(asCashierA())
    const quoted = await quoteOrder(order.id, { destination, manualFee: '1.500' })
    expect(quoted.status).toBe(200)
    const refused = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '2.000'))
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: quoted.body.quoteFingerprint,
      deliveryFee: '2.000',
      policyMode: 'manual',
      policyRevision: null,
    })
    const row = await orderRow(order.id)
    expect(row).toMatchObject({
      delivery_policy_state: 'manual',
      delivery_fee: '1.250',
      delivery_decision_revision: 1,
    })
    expect(await acceptanceAudits(order.id)).toHaveLength(0)
  })

  it('accepts a branch with no policy row through the parent branch fallback', async () => {
    const created = await createDelivery(branchB2(), b2Basket(), {
      deliveryFee: '0.500',
      deliveryAddress: 'B Street 4',
      deliveryPhone: '44400011',
    })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    const destination = { address: 'B Street 4', phone: '44400011' }
    signIn(asCashierB())
    const quoted = await quoteOrder(order.id, { destination, manualFee: '0.600' })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '0.600',
      amountDue: '6.600',
    })
    const confirmed = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '0.600'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '0.600',
      deliveryDecisionRevision: 2,
      deliveryPolicyRevision: null,
      deliveryAreaId: null,
    })
    const row = await orderRow(order.id, f.b.tenantId)
    expect(row).toMatchObject({
      delivery_policy_state: 'manual',
      delivery_fee: '0.600',
      delivery_decision_revision: 2,
      delivery_area_id: null,
    })
    const policies = await pg.query<{ count: number }>(
      'select count(*)::int as count from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
      [f.b.tenantId, f.b2.branchId],
    )
    expect(policies.rows[0].count).toBe(0)
  })

  it('accepts a governed delivery of another tenant branch with its own tariff', async () => {
    const result = await createOrderAs(f.cashierB, f.b.tenantId, f.b.slug, {
      orderType: 'delivery',
      posOpeningEntryId: f.b1.openingEntryId,
      deliveryAddress: 'Salmiya Street 9',
      deliveryPhone: '33300011',
      items: basket([
        { itemId: f.b1.items.hummus.id, quantity: 4 },
        { itemId: f.b1.items.fattoush.id, quantity: 1 },
      ]),
    })
    expect(result.status).toBe(200)
    const order = result.body as unknown as CreatedOrder
    expect(order).toMatchObject({ deliveryPolicyState: 'draft', deliveryFee: null })
    const destination = {
      areaId: f.areas.b1Active!.id,
      address: 'Salmiya Street 9',
      phone: '33300011',
    }
    signIn(asCashierB())
    const quoted = await quoteOrder(order.id, { destination })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'governed',
      policyRevision: 2,
      eligibleAmount: '6.000',
      baseFee: '0.900',
      deliveryFee: '0.900',
      amountDue: '6.900',
      areaId: f.areas.b1Active!.id,
    })
    const confirmed = await confirmOrder(order.id, confirmation(order, quoted.body, destination, '0.900'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.900',
      deliveryDecisionRevision: 1,
      deliveryPolicyRevision: 2,
    })
    expect(termsOf(confirmed.body)).toMatchObject({
      state: 'accepted',
      deliveryFee: '0.900',
      amountDue: '6.900',
      policyRevision: 2,
      currency: 'KWD',
    })
    const row = await orderRow(order.id, f.b.tenantId)
    expect(row).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.900',
      delivery_policy_revision: 2,
    })
  })
})

describe('US2 policy changes after classification', () => {
  it('accepts a draft as manual when the policy is deactivated after the draft', async () => {
    const draft = await draftA1()
    await pg.query(
      'update restaurant_delivery_policies set is_active = false where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )
    const destination = manualDestination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination, manualFee: '0.900' })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '0.900',
      amountDue: '6.900',
      eligibleAmount: '6.000',
      minimum: null,
      shortfall: null,
      baseFee: null,
      areaId: null,
    })
    const confirmed = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.900'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '0.900',
      deliveryDecisionRevision: 1,
      deliveryAreaId: null,
      deliveryAreaName: null,
      deliveryPolicyRevision: null,
      deliveryEligibleAmount: null,
      deliveryBaseFee: null,
      deliveryMinimumOrder: null,
      deliveryFreeFrom: null,
      deliveryOrdinaryFee: null,
      deliveryDecision: null,
      deliveryAddress: destination.address,
      deliveryPhone: destination.phone,
    })
    expect(confirmed.body).not.toHaveProperty('deliveryDraftConfirmation')
    expect(termsOf(confirmed.body)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '0.900',
      amountDue: null,
      eligibleAmount: null,
      policyRevision: null,
      quoteFingerprint: null,
      decisionRevision: 1,
      currency: 'KWD',
    })
    const row = await orderRow(draft.id)
    expect(row).toMatchObject({
      delivery_policy_state: 'manual',
      delivery_fee: '0.900',
      delivery_decision_revision: 1,
      delivery_area_id: null,
      delivery_area_name: null,
      delivery_policy_revision: null,
      delivery_eligible_amount: null,
      delivery_decision: null,
      delivery_draft_confirmation: null,
    })
    expect(row.delivery_accepted_at).not.toBeNull()
    const audits = await acceptanceAudits(draft.id)
    expect(audits).toHaveLength(1)
    expect(audits[0].metadata).toMatchObject({
      operation: 'delivery.accept',
      policyMode: 'manual',
      policyRevision: null,
      areaId: null,
      eligibleAmount: '6.000',
      minimumOrder: null,
      baseFee: null,
      deliveryFee: '0.900',
      amountDue: '6.900',
      quoteFingerprint: quoted.body.quoteFingerprint,
    })
  })

  it('re-evaluates the authoritative policy and refuses a quote from the previous tariff', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const before = await quoteOrder(draft.id, { destination })
    expect(before.status).toBe(200)
    expect(before.body).toMatchObject({
      outcome: 'ELIGIBLE',
      deliveryFee: '0.750',
      policyRevision: 3,
    })

    await pg.query(
      "update restaurant_delivery_areas set fee = '1.000' where tenant_id = $1 and branch_id = $2 and id = $3",
      [f.a.tenantId, f.a1.branchId, f.areas.a1Active!.id],
    )
    await pg.query(
      'update restaurant_delivery_policies set revision = 4 where tenant_id = $1 and branch_id = $2',
      [f.a.tenantId, f.a1.branchId],
    )

    const stale = await confirmOrder(draft.id, confirmation(draft, before.body, destination, '0.750'))
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({
      error: 'Delivery quotation has changed',
      code: 'DELIVERY_QUOTE_CHANGED',
      previousFingerprint: before.body.quoteFingerprint,
      deliveryFee: '1.000',
      policyMode: 'governed',
      policyRevision: 4,
    })
    expect((await orderRow(draft.id)).delivery_policy_state).toBe('draft')
    expect(await acceptanceAudits(draft.id)).toHaveLength(0)

    signIn(asCashierA())
    const after = await quoteOrder(draft.id, { destination })
    expect(after.status).toBe(200)
    expect(after.body).toMatchObject({
      outcome: 'ELIGIBLE',
      deliveryFee: '1.000',
      amountDue: '7.000',
      policyRevision: 4,
    })
    const confirmed = await confirmOrder(draft.id, confirmation(draft, after.body, destination, '1.000'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '1.000',
      deliveryPolicyRevision: 4,
      deliveryDecisionRevision: 1,
    })
    expect(termsOf(confirmed.body)).toMatchObject({
      state: 'accepted',
      deliveryFee: '1.000',
      amountDue: '7.000',
      policyRevision: 4,
    })
  })
})

describe('US2 branch resolution and order-specific destination', () => {
  it('resolves the branch from the order for the quotation', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    signIn(asOwnerA())
    const quoted = await quoteOrder(order.id, {
      manualFee: '1.500',
      destination: manualDestination(),
    })
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '1.500',
      amountDue: '7.500',
      eligibleAmount: '6.000',
    })
  })

  it('resolves proposed-basket quotations from the named branch, the opening shift and the default', async () => {
    signIn(asOwnerA())
    const byBranch = await postQuote({
      branchId: f.a1.branchId,
      destination: a1Destination(),
      items: a1Basket(),
    })
    expect(byBranch.status).toBe(200)
    expect(byBranch.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: '0.750',
      amountDue: '6.750',
    })

    const manualBranch = await postQuote({
      branchId: f.a2.branchId,
      items: a2Basket(),
      manualFee: '1.250',
    })
    expect(manualBranch.status).toBe(200)
    expect(manualBranch.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '1.250',
      amountDue: '7.250',
    })

    const defaultBranch = await postQuote({
      destination: a1Destination(),
      items: a1Basket(),
    })
    expect(defaultBranch.status).toBe(200)
    expect(defaultBranch.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'governed',
      policyRevision: 3,
      deliveryFee: '0.750',
    })

    signIn(asCashierA())
    const byShift = await postQuote({
      posOpeningEntryId: f.a2.openingEntryId,
      items: a2Basket(),
      manualFee: '0.750',
    })
    expect(byShift.status).toBe(200)
    expect(byShift.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '0.750',
    })
  })

  it('resolves the ordering areas from the named shift and from a saved order', async () => {
    signIn(asCashierA())
    const shiftAreas = await getAreas('?posOpeningEntryId=' + f.a1.openingEntryId)
    expect(shiftAreas.status).toBe(200)
    expect(shiftAreas.body).toMatchObject({
      branchId: f.a1.branchId,
      policyMode: 'governed',
      policyRevision: 3,
    })
    expect(Array.isArray(shiftAreas.body.areas)).toBe(true)

    const created = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '0.500' })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    signIn(asOwnerA())
    const orderAreas = await getAreas('?orderId=' + order.id)
    expect(orderAreas.status).toBe(200)
    expect(orderAreas.body).toMatchObject({
      branchId: f.a2.branchId,
      policyMode: 'manual',
      policyRevision: null,
      areas: [],
    })
  })

  it('quotes a manual order from its stored order-specific destination and charge', async () => {
    const created = await createDelivery(branchA2(), a2Basket(), {
      deliveryFee: '1.250',
      deliveryAddress: 'Stored Street 7',
      deliveryPhone: '66600011',
    })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    signIn(asCashierA())
    const quoted = await quoteOrder(order.id)
    expect(quoted.status).toBe(200)
    expect(quoted.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      deliveryFee: '1.250',
      amountDue: '7.250',
      eligibleAmount: '6.000',
    })
    const confirmed = await confirmOrder(
      order.id,
      confirmation(order, quoted.body, { address: 'Stored Street 7', phone: '66600011' }, '1.250'),
    )
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryFee: '1.250',
      deliveryAddress: 'Stored Street 7',
      deliveryPhone: '66600011',
      deliveryDecisionRevision: 2,
    })
  })

  it('reuses one customer across deliveries while each order keeps its own destination', async () => {
    const inserted = await pg.query<{ id: string }>(
      "insert into customers(tenant_id, name, phone, address) values ($1, 'Delivery Customer', '77777777', 'Customer Address 1') returning id",
      [f.a.tenantId],
    )
    const customerId = inserted.rows[0].id

    const firstOrder = await draftA1({
      customerId,
      deliveryAddress: 'Customer Address 1',
      deliveryPhone: '77777777',
    })
    expect(firstOrder.customerId).toBe(customerId)
    const firstDest = a1Destination({ address: 'Order A Address', phone: '11110000', notes: 'Door A' })
    signIn(asCashierA())
    const firstQuote = await quoteOrder(firstOrder.id, { destination: firstDest })
    expect(firstQuote.status).toBe(200)
    const firstConfirm = await confirmOrder(firstOrder.id, confirmation(firstOrder, firstQuote.body, firstDest, '0.750'))
    expect(firstConfirm.status).toBe(200)

    const secondOrder = await draftA1({
      customerId,
      deliveryAddress: 'Customer Address 1',
      deliveryPhone: '77777777',
    })
    const secondDest = a1Destination({ address: 'Order B Address', phone: '22220000', notes: 'Door B' })
    signIn(asCashierA())
    const secondQuote = await quoteOrder(secondOrder.id, { destination: secondDest })
    expect(secondQuote.status).toBe(200)
    const secondConfirm = await confirmOrder(secondOrder.id, confirmation(secondOrder, secondQuote.body, secondDest, '0.750'))
    expect(secondConfirm.status).toBe(200)

    const firstRow = await orderRow(firstOrder.id)
    const secondRow = await orderRow(secondOrder.id)
    expect(firstRow).toMatchObject({
      customer_id: customerId,
      delivery_address: 'Order A Address',
      delivery_phone: '11110000',
      delivery_notes: 'Door A',
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
    })
    expect(secondRow).toMatchObject({
      customer_id: customerId,
      delivery_address: 'Order B Address',
      delivery_phone: '22220000',
      delivery_notes: 'Door B',
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
    })
    expect(termsOf(firstConfirm.body)).toMatchObject({
      address: 'Order A Address',
      phone: '11110000',
      notes: 'Door A',
    })
    expect(termsOf(secondConfirm.body)).toMatchObject({
      address: 'Order B Address',
      phone: '22220000',
      notes: 'Door B',
    })

    const customer = await pg.query<{ phone: string; address: string; balance: string }>(
      'select phone, address, balance from customers where tenant_id = $1 and id = $2',
      [f.a.tenantId, customerId],
    )
    expect(customer.rows[0]).toEqual({
      phone: '77777777',
      address: 'Customer Address 1',
      balance: '0.000',
    })

    signIn(asCashierA())
    const read = await getOrder(firstOrder.id)
    expect(read.status).toBe(200)
    expect(read.body).toMatchObject({
      customer: { id: customerId },
      deliveryAddress: 'Order A Address',
      deliveryPhone: '11110000',
      deliveryTerms: { address: 'Order A Address', phone: '11110000' },
    })
  })

  it('keeps the manual order destination separate from the customer record', async () => {
    const inserted = await pg.query<{ id: string }>(
      "insert into customers(tenant_id, name, phone, address) values ($1, 'Manual Customer', '88880000', 'Manual Customer Address') returning id",
      [f.a.tenantId],
    )
    const customerId = inserted.rows[0].id
    const created = await createDelivery(branchA2(), a2Basket(), {
      deliveryFee: '1.250',
      customerId,
      deliveryAddress: 'Manual Customer Address',
      deliveryPhone: '88880000',
    })
    expect(created.status).toBe(200)
    const order = created.body as unknown as CreatedOrder
    signIn(asCashierA())
    const dest = manualDestination()
    const quoted = await quoteOrder(order.id, { destination: dest, manualFee: '1.500' })
    expect(quoted.status).toBe(200)
    const confirmed = await confirmOrder(order.id, confirmation(order, quoted.body, dest, '1.500'))
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      customerId,
      deliveryPolicyState: 'manual',
      deliveryAddress: dest.address,
      deliveryPhone: dest.phone,
    })
    const customer = await pg.query<{ phone: string; address: string }>(
      'select phone, address from customers where tenant_id = $1 and id = $2',
      [f.a.tenantId, customerId],
    )
    expect(customer.rows[0]).toEqual({
      phone: '88880000',
      address: 'Manual Customer Address',
    })
  })
})

describe('US2 cross-register resume', () => {
  it('resumes an open delivery draft from another register and confirms it afterwards', async () => {
    const draft = await draftA1()
    signIn(asOwnerA())
    const resumed = await resumeOrder(draft.id, {
      branchId: f.a1.branchId,
      expectedUpdatedAt: draft.updatedAt,
    })
    expect(resumed.status).toBe(200)
    expect(resumed.body).toMatchObject({ id: draft.id, deliveryTerms: null })
    expect(resumed.body.updatedAt).not.toBe(draft.updatedAt)

    const row = await orderRow(draft.id)
    expect(row.delivery_policy_state).toBe('draft')
    expect(row.delivery_fee).toBeNull()

    const read = await getOrder(draft.id)
    expect(read.status).toBe(200)
    expect(read.body).toMatchObject({
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryTerms: null,
    })
    expect(read.body.updatedAt).toBe(resumed.body.updatedAt)

    const destination = a1Destination()
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const confirmed = await confirmOrder(draft.id, {
      expectedUpdatedAt: String(resumed.body.updatedAt),
      destination,
      quotationFingerprint: quoted.body.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
    expect(confirmed.status).toBe(200)
    expect(confirmed.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
    })
  })

  it('returns the accepted terms when an accepted delivery is resumed', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)

    signIn(asOwnerA())
    const resumed = await resumeOrder(draft.id, {
      branchId: f.a1.branchId,
      expectedUpdatedAt: String(accepted.body.updatedAt),
    })
    expect(resumed.status).toBe(200)
    expect(resumed.body).toMatchObject({
      id: draft.id,
      deliveryTerms: {
        state: 'accepted',
        policyMode: 'governed',
        deliveryFee: '0.750',
        amountDue: '6.750',
        eligibleAmount: '6.000',
        currency: 'KWD',
        decisionRevision: 1,
        quoteFingerprint: quoted.body.quoteFingerprint,
      },
    })
    const row = await orderRow(draft.id)
    expect(row).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
    })
  })

  it('returns no terms when a takeaway is resumed', async () => {
    const takeaway = await createTakeawayA1()
    signIn(asOwnerA())
    const resumed = await resumeOrder(takeaway.id, {
      branchId: f.a1.branchId,
      expectedUpdatedAt: takeaway.updatedAt,
    })
    expect(resumed.status).toBe(200)
    expect(resumed.body).toMatchObject({ id: takeaway.id, deliveryTerms: null })
  })

  it('refuses resuming a delivery under another branch', async () => {
    const draft = await draftA1()
    signIn(asOwnerA())
    const refused = await resumeOrder(draft.id, {
      branchId: f.a2.branchId,
      expectedUpdatedAt: draft.updatedAt,
    })
    expect(refused.status).toBe(404)
    expect(refused.body).toMatchObject({ error: 'Restaurant order not found' })
  })

  it('requires an idempotency key to resume', async () => {
    const draft = await draftA1()
    signIn(asOwnerA())
    const refused = await resumeOrder(
      draft.id,
      { branchId: f.a1.branchId, expectedUpdatedAt: draft.updatedAt },
      null,
    )
    expect(refused.status).toBe(400)
    expect(refused.body).toMatchObject({ error: 'Idempotency-Key required' })
  })
})

describe('US2 accepted terms through the header write', () => {
  it('refuses a delivery fee on a draft and keeps an accepted charge immutable through the header', async () => {
    const draft = await draftA1()
    signIn(asCashierA())
    const refusedDraft = await updateOrder(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      deliveryFee: '0.750',
    })
    expect(refusedDraft.status).toBe(409)
    expect(refusedDraft.body).toMatchObject({ code: 'DELIVERY_FEE_MISMATCH' })
    expect((await orderRow(draft.id)).delivery_fee).toBeNull()

    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)

    signIn(asCashierA())
    const mismatch = await updateOrder(draft.id, {
      expectedUpdatedAt: String(accepted.body.updatedAt),
      deliveryFee: '0.900',
    })
    expect(mismatch.status).toBe(409)
    expect(mismatch.body).toMatchObject({ code: 'DELIVERY_FEE_MISMATCH' })
    expect((await orderRow(draft.id)).delivery_fee).toBe('0.750')

    const matching = await updateOrder(draft.id, {
      expectedUpdatedAt: String(accepted.body.updatedAt),
      deliveryFee: '0.750',
    })
    expect(matching.status).toBe(200)
    expect(matching.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
    })
    expect(termsOf(matching.body)).toMatchObject({
      state: 'accepted',
      deliveryFee: '0.750',
      amountDue: '6.750',
    })
  })

  it('updates the destination of an accepted delivery without changing its charge or decision', async () => {
    const draft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)

    signIn(asCashierA())
    const updated = await updateOrder(draft.id, {
      expectedUpdatedAt: String(accepted.body.updatedAt),
      deliveryAddress: 'Block 8, Street 9',
      deliveryNotes: 'Leave at reception',
    })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryDecisionRevision: 1,
      deliveryAddress: 'Block 8, Street 9',
      deliveryNotes: 'Leave at reception',
    })
    expect(termsOf(updated.body)).toMatchObject({
      state: 'accepted',
      deliveryFee: '0.750',
      amountDue: '6.750',
      address: 'Block 8, Street 9',
      phone: A1_PHONE,
      notes: 'Leave at reception',
    })
    expect(await orderRow(draft.id)).toMatchObject({
      delivery_policy_state: 'accepted',
      delivery_fee: '0.750',
      delivery_decision_revision: 1,
      delivery_address: 'Block 8, Street 9',
      delivery_notes: 'Leave at reception',
    })
  })

  it('updates the destination of a draft delivery without classifying it', async () => {
    const draft = await draftA1()
    signIn(asCashierA())
    const updated = await updateOrder(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      deliveryAddress: 'Block 3, Street 1',
    })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 0,
      deliveryAddress: 'Block 3, Street 1',
      deliveryTerms: null,
    })
  })

  it('classifies a takeaway changed to delivery by the policy of its branch', async () => {
    const governedTakeaway = await createTakeawayA1()
    signIn(asCashierA())
    const refused = await updateOrder(governedTakeaway.id, {
      expectedUpdatedAt: governedTakeaway.updatedAt,
      orderType: 'delivery',
      deliveryFee: '0.750',
    })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: 'DELIVERY_FEE_MISMATCH' })

    const becameDraft = await updateOrder(governedTakeaway.id, {
      expectedUpdatedAt: governedTakeaway.updatedAt,
      orderType: 'delivery',
    })
    expect(becameDraft.status).toBe(200)
    expect(becameDraft.body).toMatchObject({
      orderType: 'delivery',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 0,
      deliveryAcceptedAt: null,
      deliveryTerms: null,
    })

    const manualTakeaway = await createOrderAs(f.cashierA, f.a.tenantId, f.a.slug, {
      orderType: 'takeaway',
      posOpeningEntryId: f.a2.openingEntryId,
      items: basket([{ itemId: f.a2.items.hummus.id, quantity: 1 }]),
    })
    expect(manualTakeaway.status).toBe(200)
    signIn(asCashierA())
    const withFee = await updateOrder(manualTakeaway.body.id as string, {
      expectedUpdatedAt: String(manualTakeaway.body.updatedAt),
      orderType: 'delivery',
      deliveryFee: '1.100',
    })
    expect(withFee.status).toBe(200)
    expect(withFee.body).toMatchObject({
      orderType: 'delivery',
      deliveryPolicyState: 'manual',
      deliveryFee: '1.100',
      deliveryDecisionRevision: 1,
    })
    expect(typeof withFee.body.deliveryAcceptedAt).toBe('string')
    expect(termsOf(withFee.body)).toMatchObject({
      state: 'manual',
      policyMode: 'manual',
      deliveryFee: '1.100',
      amountDue: null,
      eligibleAmount: null,
      currency: 'KWD',
      decisionRevision: 1,
    })

    const manualTakeawayTwo = await createOrderAs(f.cashierA, f.a.tenantId, f.a.slug, {
      orderType: 'takeaway',
      posOpeningEntryId: f.a2.openingEntryId,
      items: basket([{ itemId: f.a2.items.hummus.id, quantity: 1 }]),
    })
    expect(manualTakeawayTwo.status).toBe(200)
    signIn(asCashierA())
    const zeroFee = await updateOrder(manualTakeawayTwo.body.id as string, {
      expectedUpdatedAt: String(manualTakeawayTwo.body.updatedAt),
      orderType: 'delivery',
    })
    expect(zeroFee.status).toBe(200)
    expect(zeroFee.body).toMatchObject({
      orderType: 'delivery',
      deliveryPolicyState: 'manual',
      deliveryFee: '0.000',
      deliveryDecisionRevision: 1,
    })
    expect(termsOf(zeroFee.body)).toMatchObject({ state: 'manual', deliveryFee: '0.000' })
  })

  it('reclassifies a delivery that leaves the delivery type', async () => {
    const draft = await draftA1()
    signIn(asCashierA())
    const unclassified = await updateOrder(draft.id, {
      expectedUpdatedAt: draft.updatedAt,
      orderType: 'takeaway',
    })
    expect(unclassified.status).toBe(200)
    expect(unclassified.body).toMatchObject({
      orderType: 'takeaway',
      deliveryPolicyState: 'unclassified',
      deliveryFee: '0.000',
      deliveryDecisionRevision: 0,
      deliveryAcceptedAt: null,
      deliveryTerms: null,
    })

    const acceptedDraft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(acceptedDraft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(acceptedDraft.id, confirmation(acceptedDraft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)
    signIn(asCashierA())
    const left = await updateOrder(acceptedDraft.id, {
      expectedUpdatedAt: String(accepted.body.updatedAt),
      orderType: 'takeaway',
    })
    expect(left.status).toBe(200)
    expect(left.body).toMatchObject({
      orderType: 'takeaway',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 1,
      deliveryAcceptedAt: null,
      deliveryTerms: null,
    })
    const back = await updateOrder(acceptedDraft.id, {
      expectedUpdatedAt: String(left.body.updatedAt),
      orderType: 'delivery',
    })
    expect(back.status).toBe(200)
    expect(back.body).toMatchObject({
      orderType: 'delivery',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 1,
      deliveryTerms: null,
    })

    const manual = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(manual.status).toBe(200)
    signIn(asCashierA())
    const leftManual = await updateOrder(manual.body.id as string, {
      expectedUpdatedAt: String(manual.body.updatedAt),
      orderType: 'takeaway',
    })
    expect(leftManual.status).toBe(200)
    expect(leftManual.body).toMatchObject({
      orderType: 'takeaway',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 1,
      deliveryAcceptedAt: null,
      deliveryTerms: null,
    })
  })

  it('keeps the reclassified delivery draft fee null through a later header edit', async () => {
    const editedFields = {
      tipAmount: '1.500',
      discountType: 'fixed',
      discountValue: '0.500',
      discountReason: 'Adjustment',
    }
    const expectedConverted = {
      orderType: 'takeaway',
      deliveryPolicyState: 'draft',
      deliveryFee: null,
      deliveryDecisionRevision: 1,
    }
    const expectedEdited = { ...expectedConverted, ...editedFields }

    const acceptedDraft = await draftA1()
    const destination = a1Destination()
    signIn(asCashierA())
    const quoted = await quoteOrder(acceptedDraft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(
      acceptedDraft.id,
      confirmation(acceptedDraft, quoted.body, destination, '0.750'),
    )
    expect(accepted.status).toBe(200)
    signIn(asCashierA())
    const acceptedLeft = await updateOrder(acceptedDraft.id, {
      expectedUpdatedAt: String(accepted.body.updatedAt),
      orderType: 'takeaway',
    })
    expect(acceptedLeft.status).toBe(200)
    expect(acceptedLeft.body).toMatchObject(expectedConverted)
    const acceptedEdited = await updateOrder(acceptedDraft.id, {
      expectedUpdatedAt: String(acceptedLeft.body.updatedAt),
      ...editedFields,
    })
    expect(acceptedEdited.status).toBe(200)
    expect(acceptedEdited.body).toMatchObject(expectedEdited)
    const acceptedRead = await getOrder(acceptedDraft.id)
    expect(acceptedRead.status).toBe(200)
    expect(acceptedRead.body).toMatchObject(expectedEdited)

    const manual = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(manual.status).toBe(200)
    const manualId = String(manual.body.id)
    signIn(asCashierA())
    const manualLeft = await updateOrder(manualId, {
      expectedUpdatedAt: String(manual.body.updatedAt),
      orderType: 'takeaway',
    })
    expect(manualLeft.status).toBe(200)
    expect(manualLeft.body).toMatchObject(expectedConverted)
    const manualEdited = await updateOrder(manualId, {
      expectedUpdatedAt: String(manualLeft.body.updatedAt),
      ...editedFields,
    })
    expect(manualEdited.status).toBe(200)
    expect(manualEdited.body).toMatchObject(expectedEdited)
    const manualRead = await getOrder(manualId)
    expect(manualRead.status).toBe(200)
    expect(manualRead.body).toMatchObject(expectedEdited)

    for (const orderId of [acceptedDraft.id, manualId]) {
      const stored = await pg.query<{
        delivery_fee: string | null
        tip_amount: string
        discount_type: string | null
        discount_value: string | null
        discount_reason: string | null
      }>(
        'select delivery_fee, tip_amount, discount_type, discount_value, discount_reason ' +
          'from restaurant_orders where tenant_id = $1 and id = $2',
        [f.a.tenantId, orderId],
      )
      expect(stored.rows).toEqual([{
        delivery_fee: null,
        tip_amount: '1.500',
        discount_type: 'fixed',
        discount_value: '0.500',
        discount_reason: 'Adjustment',
      }])
    }
  })

  it('projects the accepted and manual terms on the order read and nothing for drafts', async () => {
    const draft = await draftA1()
    signIn(asCashierA())
    const draftRead = await getOrder(draft.id)
    expect(draftRead.status).toBe(200)
    expect(draftRead.body).toMatchObject({
      deliveryPolicyState: 'draft',
      deliveryTerms: null,
    })

    const destination = a1Destination()
    const quoted = await quoteOrder(draft.id, { destination })
    expect(quoted.status).toBe(200)
    const accepted = await confirmOrder(draft.id, confirmation(draft, quoted.body, destination, '0.750'))
    expect(accepted.status).toBe(200)
    const acceptedRead = await getOrder(draft.id)
    expect(acceptedRead.status).toBe(200)
    expect(acceptedRead.body).toMatchObject({
      deliveryPolicyState: 'accepted',
      deliveryFee: '0.750',
      deliveryTerms: {
        state: 'accepted',
        policyMode: 'governed',
        deliveryFee: '0.750',
        amountDue: '6.750',
        eligibleAmount: '6.000',
        address: destination.address,
        phone: destination.phone,
        notes: destination.notes,
        currency: 'KWD',
        decisionRevision: 1,
        quoteFingerprint: quoted.body.quoteFingerprint,
      },
    })

    const manualCreated = await createDelivery(branchA2(), a2Basket(), { deliveryFee: '1.250' })
    expect(manualCreated.status).toBe(200)
    signIn(asCashierA())
    const manualRead = await getOrder(manualCreated.body.id as string)
    expect(manualRead.status).toBe(200)
    expect(manualRead.body).toMatchObject({
      deliveryPolicyState: 'manual',
      deliveryTerms: {
        state: 'manual',
        policyMode: 'manual',
        deliveryFee: '1.250',
        amountDue: null,
        eligibleAmount: null,
        currency: 'KWD',
        decisionRevision: 1,
        quoteFingerprint: null,
      },
    })
  })
})
