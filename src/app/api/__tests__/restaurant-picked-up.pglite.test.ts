/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withTenant } from '@/lib/db/tenant-context'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import type { Bill } from '@/lib/pos/restaurant-bill'
import {
  allowedOrderTypesFor,
  type RestaurantOrderType,
} from '@/lib/pos/restaurant-order-type-policy'
import {
  canRoleRecordRestaurantPickup,
} from '@/lib/pos/restaurant-order-type-access'
import { kitchenProjection, prepareTicket, submitHeld } from '@/lib/pos/restaurant-kitchen'
import { restaurantOrders } from '@/lib/db/schema'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { staffRefusal } from '@/lib/restaurant/customer-display/contracts'
import { POST as pickedUpRoute } from '@/app/api/restaurant-orders/[id]/picked-up/route'
import { GET as getOrderRoute } from '@/app/api/restaurant-orders/[id]/route'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const base = pgliteAsPool(pg)
    return {
      connect: async () => {
        const client = await base.connect()
        return {
          ...client,
          query: async (
            queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            values?: unknown[],
          ) => client.query(queryOrText, values),
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => (await base.connect()).query(queryOrText, values),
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
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
}))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))
jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))
jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(),
}))

jest.setTimeout(120000)

const previousAppRole = process.env.DATABASE_APP_ROLE

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type JsonBody = {
  status?: number
  code?: string
  error?: string
  pickedUp?: boolean
  handedAt?: string | null
  orderNo?: string
  outstanding?: string | null
  paid?: boolean
  saleId?: string | null
  paymentVerificationPending?: boolean
  collection?: {
    available: boolean
    preparationRevision: string | null
    collected: boolean
    handedAt: string | null
  } | null
}
type RouteResponse = {
  status: number
  headers: Headers
  json(): Promise<unknown>
}
type ActorRef = {
  id: string
  role: string
  customRoleId?: string | null
  accountId?: string | null
}
type CustomCashierOptions = {
  tenantId?: string
  branchId?: string | null
  accessMode?: 'company' | 'scoped'
  baseRole?: string
  role?: string
  permissions?: ReadonlyArray<readonly [string, boolean]>
  accountId?: string | null
  isActive?: boolean
}

let fixture: Fixture
let orderSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-41' + String(orderSequence).padStart(4, '0')
}

function defaultActors(): Record<'owner' | 'manager' | 'cashier' | 'chef' | 'waiter', ActorRef> {
  return {
    owner: { id: fixture.roles[0].owner, role: 'owner' },
    manager: { id: fixture.roles[0].manager, role: 'manager' },
    cashier: { id: fixture.roles[0].cashier, role: 'cashier' },
    chef: { id: fixture.roles[0].chef, role: 'chef' },
    waiter: { id: fixture.roles[0].waiter, role: 'waiter' },
  }
}

function signInAs(actor: ActorRef, tenantId = fixture.a.tenantId) {
  const session = {
    user: {
      id: actor.id,
      accountId: actor.accountId ?? null,
      customRoleId: actor.customRoleId ?? null,
      email: `actor-${actor.id.slice(0, 8)}@picked-up.test`,
      name: actor.role,
      role: actor.role,
      tenantId,
      tenantSlug: 'kitchen-a',
      tenantName: 'Kitchen A',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: actor.role === 'owner',
      mode: 'company' as const,
    },
  }
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
  return session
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

async function seedOrder(options: {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: RestaurantOrderType
  lines: ReadonlyArray<{ quantity: number; unitPrice: string }>
}) {
  const { tenantId, branchId, orderNo, orderType = 'takeaway', lines } = options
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
  if (orderType === 'delivery') {
    await pg.query(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, table_id, order_no, order_type, status,
          delivery_policy_state, delivery_accepted_at, delivery_decision_revision,
          delivery_fee, delivery_eligible_amount, delivery_decision,
          delivery_area_name, delivery_address, delivery_phone)
       values ($1, $2, $3, $4, $5, $6, 'open',
               'accepted', statement_timestamp(), 1,
               '1.000', '1.250', '{}'::jsonb,
               'Area A', 'Street 1', '55555555')`,
      [orderId, tenantId, branchId, tableId, orderNo, orderType],
    )
  } else {
    await pg.query(
      `insert into restaurant_orders
         (id, tenant_id, branch_id, table_id, order_no, order_type, status)
       values ($1, $2, $3, $4, $5, $6, 'open')`,
      [orderId, tenantId, branchId, tableId, orderNo, orderType],
    )
  }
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
  return { orderId, lineIds }
}

async function loadBill(
  db: Parameters<typeof kitchenProjection>[0],
  tenantId: string,
  orderId: string,
): Promise<Bill> {
  const [bill] = await db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.id, orderId),
  )).limit(1)
  if (!bill) throw new Error(`Missing restaurant order ${orderId}`)
  return bill
}

async function submitOrder(
  tenantId: string,
  userId: string,
  orderId: string,
): Promise<{ batchId: string }> {
  return withTenant(asUser(tenantId, userId), async db => {
    const bill = await loadBill(db, tenantId, orderId)
    const result = await submitHeld(db, bill)
    if (!result.batch) throw new Error(`Expected a new kitchen batch for order ${orderId}`)
    return { batchId: result.batch.id }
  })
}

async function prepareTicketFor(
  tenantId: string,
  userId: string,
  orderId: string,
  batchId: string,
) {
  return withTenant(asUser(tenantId, userId), async db => {
    const bill = await loadBill(db, tenantId, orderId)
    const projection = await kitchenProjection(db, bill)
    const batch = projection.kitchenOrders.find(entry => entry.id === batchId)
    if (!batch) throw new Error(`Missing kitchen batch ${batchId}`)
    return prepareTicket(db, projection, batch, 'all_ready')
  })
}

async function createReadyOrder(
  tenantId: string,
  actorUserId: string,
  branchId: string,
  options: { orderNo?: string; orderType?: RestaurantOrderType } = {},
) {
  const orderNo = options.orderNo ?? nextOrderNo()
  const orderType = options.orderType ?? 'takeaway'
  const seeded = await seedOrder({
    tenantId,
    branchId,
    orderNo,
    orderType,
    lines: [{ quantity: 1, unitPrice: '1.250' }],
  })
  const { batchId } = await submitOrder(tenantId, actorUserId, seeded.orderId)
  await prepareTicketFor(tenantId, actorUserId, seeded.orderId, batchId)
  return { ...seeded, orderNo, batchId }
}

async function addOrderLine(tenantId: string, orderId: string, quantity: number, unitPrice: string) {
  const menuItem = await tenantMenuItem(tenantId)
  const lineId = randomUUID()
  await pg.query(
    `insert into restaurant_order_items
       (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [lineId, tenantId, orderId, menuItem.id, menuItem.name, quantity, unitPrice],
  )
  return lineId
}

async function syncOrder(tenantId: string, actorUserId: string, branchId: string, orderId: string) {
  await withTenant(asUser(tenantId, actorUserId), db =>
    syncOrderReadiness(db, tenantId, branchId, orderId),
  )
}

async function readinessOf(tenantId: string, branchId: string, orderId: string) {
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
  if (!row) return null
  return {
    preparationRevision: Number(row.preparation_revision),
    readyCycle: Number(row.ready_cycle),
    readySince: row.ready_since,
  }
}

async function collectionsOf(tenantId: string, orderId: string) {
  const result = await pg.query<{
    id: string
    handed_by: string
    source: string
    payment_checked: boolean | null
    preparation_revision: string
  }>(
    `select id::text as id,
            handed_by::text as handed_by,
            source,
            payment_checked,
            preparation_revision::text as preparation_revision
       from restaurant_customer_collections
      where tenant_id = $1 and order_id = $2
      order by handed_at, id`,
    [tenantId, orderId],
  )
  return result.rows.map(row => ({
    id: row.id,
    handed_by: row.handed_by,
    source: row.source,
    payment_checked: row.payment_checked,
    preparationRevision: Number(row.preparation_revision),
  }))
}

async function collectionItemCount(tenantId: string, orderId: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_customer_collection_items
      where tenant_id = $1 and order_id = $2`,
    [tenantId, orderId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

function pickupRequest(
  paramId: string,
  body: unknown,
  key: string | null = randomUUID(),
): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key
  return new NextRequest(`http://localhost/api/restaurant-orders/${paramId}/picked-up`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function pickupBody(revision = '1') {
  return { expectedPreparationRevision: revision, paymentChecked: true }
}

function callPickedUp(paramId: string, request: NextRequest) {
  return pickedUpRoute(request, { params: Promise.resolve({ id: paramId }) })
}

function callGetOrder(orderId: string) {
  return getOrderRoute(
    new NextRequest(`http://localhost/api/restaurant-orders/${orderId}`, { method: 'GET' }),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function readJson(response: RouteResponse) {
  return { status: response.status, headers: response.headers, body: (await response.json()) as JsonBody }
}

function staffRefusalShape(body: unknown): boolean {
  return staffRefusal.safeParse(body).success
}

async function createCustomCashier(options: CustomCashierOptions = {}) {
  const tenantId = options.tenantId ?? fixture.a.tenantId
  const baseRole = options.baseRole ?? 'cashier'
  const role = options.role ?? baseRole
  const accessMode = options.accessMode ?? 'company'
  const permissions = options.permissions ?? [['takeRestaurantOrders', true] as const]
  const customRoleId = randomUUID()
  await pg.query(
    `insert into custom_roles (id, tenant_id, name, slug, base_role)
     values ($1, $2, $3, $4, $5)`,
    [customRoleId, tenantId, 'Custom ' + customRoleId.slice(0, 8), 'cr-' + customRoleId.slice(0, 12), baseRole],
  )
  for (const [permission, granted] of permissions) {
    await pg.query(
      `insert into role_permission_overrides (tenant_id, custom_role_id, permission_key, is_granted)
       values ($1, $2, $3, $4)`,
      [tenantId, customRoleId, permission, granted],
    )
  }
  const userId = randomUUID()
  await pg.query(
    `insert into users
       (id, tenant_id, full_name, email, password_hash, role, access_mode, custom_role_id, account_id, is_active)
     values ($1, $2, 'Custom Cashier', $3, 'fixture', $4, $5, $6, $7, $8)`,
    [
      userId,
      tenantId,
      `custom-${userId}@picked-up.test`,
      role,
      accessMode,
      customRoleId,
      options.accountId ?? null,
      options.isActive ?? true,
    ],
  )
  if (accessMode === 'scoped' && options.branchId) {
    await pg.query(
      `insert into user_scopes (tenant_id, user_id, branch_id)
       values ($1, $2, $3)`,
      [tenantId, userId, options.branchId],
    )
  }
  return {
    id: userId,
    role,
    customRoleId,
    accountId: options.accountId ?? null,
  } satisfies ActorRef
}

async function createMembershipAccount(tenantId: string) {
  const accountId = randomUUID()
  await pg.query(
    `insert into accounts (id, email, password_hash, full_name)
     values ($1, $2, 'fixture', 'Account Member')`,
    [accountId, `account-${accountId}@picked-up.test`],
  )
  const membershipId = randomUUID()
  await pg.query(
    `insert into account_tenants (id, account_id, tenant_id, role, is_owner, is_active)
     values ($1, $2, $3, 'cashier', false, true)`,
    [membershipId, accountId, tenantId],
  )
  return { accountId, membershipId }
}

async function addPendingPaymentAttempt(
  tenantId: string,
  branchId: string,
  orderId: string,
  actorUserId: string,
) {
  await pg.query(
    `insert into pos_payment_attempts
       (tenant_id, branch_id, restaurant_order_id, attempt_key, actor, terms, amount, currency, state)
     values ($1, $2, $3, $4, $5, '{}'::jsonb, '4.250', 'KWD', 'pending')`,
    [tenantId, branchId, orderId, randomUUID(), actorUserId],
  )
}

async function insertOpenInvoice(
  tenantId: string,
  branchId: string,
  orderId: string,
  total: string,
  actorUserId: string,
): Promise<string> {
  const saleId = randomUUID()
  await pg.query(
    `insert into sales
       (id, tenant_id, invoice_no, branch_id, restaurant_order_id, status, is_return,
        subtotal, total, paid_amount, created_by)
     values ($1, $2, $3, $4, $5, 'completed', false, $6, $6, '0.000', $7)`,
    [saleId, tenantId, 'INV-' + saleId, branchId, orderId, total, actorUserId],
  )
  return saleId
}

async function expectPickupSuccess(
  responsePromise: Promise<RouteResponse>,
  input: { tenantId: string; orderId: string; orderNo: string; actorUserId: string },
) {
  const result = await readJson(await responsePromise)
  expect(result.status).toBe(200)
  expect(result.headers.get('cache-control')).toBe('private, no-store')
  expect(Object.keys(result.body).sort().join(',')).toBe('handedAt,orderNo,pickedUp')
  expect(result.body.pickedUp).toBe(true)
  expect(result.body.orderNo).toBe(input.orderNo)
  expect(typeof result.body.handedAt === 'string' && !Number.isNaN(Date.parse(result.body.handedAt))).toBe(true)
  const rows = await collectionsOf(input.tenantId, input.orderId)
  expect(rows.length).toBe(1)
  expect(rows[0]?.handed_by).toBe(input.actorUserId)
  expect(rows[0]?.source).toBe('cashier')
  expect(rows[0]?.payment_checked).toBe(true)
  expect(rows[0]?.preparationRevision).toBe(1)
  return result
}

async function expectForbiddenPickup(
  responsePromise: Promise<RouteResponse>,
  input: { tenantId: string; orderId: string; collectionCount: number },
) {
  const result = await readJson(await responsePromise)
  expect(result.status).toBe(403)
  expect(result.headers.get('Idempotent-Replay')).toBeNull()
  expect(staffRefusalShape(result.body)).toBe(true)
  expect(result.body.status).toBe(403)
  expect(result.body.code).toBe('CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
  expect(result.body.error).toBe('CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
  expect(result.body.pickedUp === undefined
    && result.body.handedAt === undefined
    && result.body.orderNo === undefined).toBe(true)
  expect((await collectionsOf(input.tenantId, input.orderId)).length).toBe(input.collectionCount)
}

async function expectRowNotFound(
  responsePromise: Promise<RouteResponse>,
  input: { tenantId: string; orderId: string; collectionCount: number },
) {
  const result = await readJson(await responsePromise)
  expect(result.status).toBe(404)
  expect(result.headers.get('Idempotent-Replay')).toBeNull()
  expect(staffRefusalShape(result.body)).toBe(true)
  expect(result.body.status).toBe(404)
  expect(result.body.code).toBe('ROW_NOT_FOUND')
  expect(result.body.error).toBe('ROW_NOT_FOUND')
  expect(result.body.pickedUp === undefined
    && result.body.handedAt === undefined
    && result.body.orderNo === undefined).toBe(true)
  expect((await collectionsOf(input.tenantId, input.orderId)).length).toBe(input.collectionCount)
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

beforeEach(() => {
  jest.clearAllMocks()
  ;(authWithCompany as jest.Mock).mockReset()
  ;(resolveUserIdRequired as jest.Mock).mockImplementation(
    async (session: { user: { id: string } }) => session.user.id,
  )
})

afterAll(async () => {
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  await pg?.close()
})

describe('POST /api/restaurant-orders/[id]/picked-up (PGlite)', () => {
  it('allows default cashier, owner and manager to record pickup with authenticated actor attribution', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const actors = defaultActors()
    for (const role of ['cashier', 'owner', 'manager'] as const) {
      const actor = actors[role]
      const order = await createReadyOrder(tenantId, owner, branchId)
      signInAs(actor, tenantId)
      const result = await expectPickupSuccess(
        callPickedUp(order.orderId, pickupRequest(order.orderId, pickupBody('1'))),
        { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: actor.id },
      )
      expect(result.headers.get('Idempotent-Replay')).toBeNull()
    }
  })

  it('refuses chef and waiter with staffRefusal CUSTOMER_DISPLAY_PICKUP_FORBIDDEN and writes nothing', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const actors = defaultActors()
    for (const role of ['chef', 'waiter'] as const) {
      const actor = actors[role]
      const order = await createReadyOrder(tenantId, owner, branchId)
      signInAs(actor, tenantId)
      await expectForbiddenPickup(
        callPickedUp(order.orderId, pickupRequest(order.orderId, pickupBody('1'))),
        { tenantId, orderId: order.orderId, collectionCount: 0 },
      )
      expect(await collectionItemCount(tenantId, order.orderId)).toBe(0)
    }
  })

  it('returns 401 Unauthorized for an unauthenticated pickup request', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const order = await createReadyOrder(tenantId, owner, branchId)
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)
    const result = await readJson(await callPickedUp(
      order.orderId,
      pickupRequest(order.orderId, pickupBody('1')),
    ))
    expect(result.status).toBe(401)
    expect(staffRefusalShape(result.body)).toBe(true)
    expect(result.body.status).toBe(401)
    expect(result.body.error).toBe('Unauthorized')
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(0)
  })

  it('allows a custom cashier role, replays the same key once and refuses mismatched or foreign replays', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const customCashier = await createCustomCashier({ tenantId })
    const otherCashier = await createCustomCashier({ tenantId })
    const order = await createReadyOrder(tenantId, owner, branchId)
    const otherOrder = await createReadyOrder(tenantId, owner, branchId)
    const key = randomUUID()
    const body = pickupBody('1')

    signInAs(customCashier, tenantId)
    const first = await expectPickupSuccess(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: customCashier.id },
    )
    expect(first.headers.get('Idempotent-Replay')).toBeNull()

    const replay = await readJson(await callPickedUp(
      order.orderId,
      pickupRequest(order.orderId, body, key),
    ))
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(replay.headers.get('cache-control')).toBe('private, no-store')
    expect(replay.body.pickedUp).toBe(true)
    expect(replay.body.orderNo).toBe(first.body.orderNo)
    expect(replay.body.handedAt).toBe(first.body.handedAt)
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(1)

    const differentBody = await readJson(await callPickedUp(
      order.orderId,
      pickupRequest(order.orderId, pickupBody('2'), key),
    ))
    expect(differentBody.status).toBe(422)
    expect(differentBody.headers.get('Idempotent-Replay')).toBeNull()
    expect(staffRefusalShape(differentBody.body)).toBe(true)
    expect(differentBody.body.status).toBe(422)
    expect(differentBody.body.error).toBe('Idempotency-Key reused with a different request')
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(1)

    const differentOrder = await readJson(await callPickedUp(
      otherOrder.orderId,
      pickupRequest(otherOrder.orderId, body, key),
    ))
    expect(differentOrder.status).toBe(422)
    expect(differentOrder.body.status).toBe(422)
    expect(differentOrder.body.error).toBe('Idempotency-Key reused with a different request')
    expect((await collectionsOf(tenantId, otherOrder.orderId)).length).toBe(0)

    signInAs(otherCashier, tenantId)
    const foreignReplay = await readJson(await callPickedUp(
      order.orderId,
      pickupRequest(order.orderId, body, key),
    ))
    expect(foreignReplay.status).toBe(403)
    expect(foreignReplay.headers.get('Idempotent-Replay')).toBeNull()
    expect(staffRefusalShape(foreignReplay.body)).toBe(true)
    expect(foreignReplay.body.status).toBe(403)
    expect(foreignReplay.body.code).toBe('CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
    expect(foreignReplay.body.pickedUp === undefined
      && foreignReplay.body.handedAt === undefined
      && foreignReplay.body.orderNo === undefined).toBe(true)
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(1)

    const missingKeyOrder = await createReadyOrder(tenantId, owner, branchId)
    const missingKey = await readJson(await callPickedUp(
      missingKeyOrder.orderId,
      pickupRequest(missingKeyOrder.orderId, body, null),
    ))
    expect(missingKey.status).toBe(400)
    expect(staffRefusalShape(missingKey.body)).toBe(true)
    expect(missingKey.body.status).toBe(400)
    expect(missingKey.body.error).toBe('Idempotency-Key required')
    expect((await collectionsOf(tenantId, missingKeyOrder.orderId)).length).toBe(0)
  })

  it('refuses fresh and replayed pickup after takeRestaurantOrders is revoked via role_permission_overrides', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const customCashier = await createCustomCashier({ tenantId })
    const order = await createReadyOrder(tenantId, owner, branchId)
    const key = randomUUID()
    const body = pickupBody('1')

    signInAs(customCashier, tenantId)
    await expectPickupSuccess(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: customCashier.id },
    )
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(1)

    await pg.query(
      `update role_permission_overrides
          set is_granted = false
        where tenant_id = $1 and custom_role_id = $2 and permission_key = 'takeRestaurantOrders'`,
      [tenantId, customCashier.customRoleId],
    )

    const freshOrder = await createReadyOrder(tenantId, owner, branchId)
    signInAs(customCashier, tenantId)
    await expectForbiddenPickup(
      callPickedUp(freshOrder.orderId, pickupRequest(freshOrder.orderId, pickupBody('1'))),
      { tenantId, orderId: freshOrder.orderId, collectionCount: 0 },
    )
    expect(await collectionItemCount(tenantId, freshOrder.orderId)).toBe(0)

    await expectForbiddenPickup(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, collectionCount: 1 },
    )
  })

  it('refuses fresh and replayed pickup after the user is deactivated', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const customCashier = await createCustomCashier({ tenantId })
    const order = await createReadyOrder(tenantId, owner, branchId)
    const key = randomUUID()
    const body = pickupBody('1')

    signInAs(customCashier, tenantId)
    await expectPickupSuccess(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: customCashier.id },
    )

    await pg.query(
      `update users set is_active = false where tenant_id = $1 and id = $2`,
      [tenantId, customCashier.id],
    )
    const freshOrder = await createReadyOrder(tenantId, owner, branchId)
    signInAs(customCashier, tenantId)
    await expectForbiddenPickup(
      callPickedUp(freshOrder.orderId, pickupRequest(freshOrder.orderId, pickupBody('1'))),
      { tenantId, orderId: freshOrder.orderId, collectionCount: 0 },
    )
    await expectForbiddenPickup(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, collectionCount: 1 },
    )
  })

  it('refuses fresh and replayed pickup after the account membership is deactivated', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const membership = await createMembershipAccount(tenantId)
    const member = await createCustomCashier({
      tenantId,
      accountId: membership.accountId,
      accessMode: 'company',
    })
    const order = await createReadyOrder(tenantId, owner, branchId)
    const key = randomUUID()
    const body = pickupBody('1')

    signInAs(member, tenantId)
    await expectPickupSuccess(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: member.id },
    )

    await pg.query(
      `update account_tenants set is_active = false where id = $1`,
      [membership.membershipId],
    )
    const freshOrder = await createReadyOrder(tenantId, owner, branchId)
    signInAs(member, tenantId)
    await expectForbiddenPickup(
      callPickedUp(freshOrder.orderId, pickupRequest(freshOrder.orderId, pickupBody('1'))),
      { tenantId, orderId: freshOrder.orderId, collectionCount: 0 },
    )
    await expectForbiddenPickup(
      callPickedUp(order.orderId, pickupRequest(order.orderId, body, key)),
      { tenantId, orderId: order.orderId, collectionCount: 1 },
    )
  })

  it('allows every stored restaurant order type through the real pickup route for a cashier', async () => {
    const cashierTypes = allowedOrderTypesFor('cashier', true)
    expect(cashierTypes.length).toBe(4)
    for (const type of ['dine_in', 'takeaway', 'delivery', 'drive_through'] as const) {
      expect(cashierTypes.includes(type)).toBe(true)
    }
    expect(canRoleRecordRestaurantPickup('chef', true)).toBe(false)
    expect(canRoleRecordRestaurantPickup('waiter', true)).toBe(false)
    expect(canRoleRecordRestaurantPickup('cashier', true)).toBe(true)
    expect(canRoleRecordRestaurantPickup('owner', true)).toBe(true)
    expect(canRoleRecordRestaurantPickup('manager', true)).toBe(true)

    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const cashier = defaultActors().cashier
    signInAs(cashier, tenantId)
    for (const orderType of ['takeaway', 'dine_in', 'delivery', 'drive_through'] as const) {
      const order = await createReadyOrder(tenantId, owner, branchId, { orderType })
      const result = await expectPickupSuccess(
        callPickedUp(order.orderId, pickupRequest(order.orderId, pickupBody('1'))),
        { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: cashier.id },
      )
      expect(result.status).toBe(200)
    }
  })

  it('refuses an out-of-scope branch order and a missing UUID, and refuses replay after branch scope revocation', async () => {
    const tenantId = fixture.a.tenantId
    const owner = fixture.roles[0].owner
    const cashier = defaultActors().cashier
    const foreignBranchOrder = await createReadyOrder(tenantId, owner, fixture.a2.branchId)
    signInAs(cashier, tenantId)
    const foreignBranch = await readJson(await callPickedUp(
      foreignBranchOrder.orderId,
      pickupRequest(foreignBranchOrder.orderId, pickupBody('1')),
    ))
    // restaurant_orders carries the RESTRICTIVE branch RLS policy: a scoped
    // cashier cannot see the row of Branch 2, so the refusal is the same
    // ROW_NOT_FOUND as a missing id (AC-092 accepts 403 or 404 depending on RLS).
    expect(foreignBranch.status === 403 || foreignBranch.status === 404).toBe(true)
    if (foreignBranch.status === 403) {
      expect(foreignBranch.body.code).toBe('BRANCH_OUT_OF_SCOPE')
      expect(foreignBranch.body.error).toBe('BRANCH_OUT_OF_SCOPE')
      expect(staffRefusalShape(foreignBranch.body)).toBe(true)
    } else {
      expect(foreignBranch.body.code).toBe('ROW_NOT_FOUND')
      expect(foreignBranch.body.error).toBe('ROW_NOT_FOUND')
      expect(staffRefusalShape(foreignBranch.body)).toBe(true)
    }
    expect((await collectionsOf(tenantId, foreignBranchOrder.orderId)).length).toBe(0)

    const missingId = randomUUID()
    signInAs(cashier, tenantId)
    await expectRowNotFound(
      callPickedUp(
        missingId,
        pickupRequest(missingId, pickupBody('1')),
      ),
      { tenantId, orderId: missingId, collectionCount: 0 },
    )

    const scopedCashier = await createCustomCashier({
      tenantId,
      accessMode: 'scoped',
      branchId: fixture.a1.branchId,
    })
    const scopedOrder = await createReadyOrder(tenantId, owner, fixture.a1.branchId)
    const key = randomUUID()
    const body = pickupBody('1')
    signInAs(scopedCashier, tenantId)
    await expectPickupSuccess(
      callPickedUp(scopedOrder.orderId, pickupRequest(scopedOrder.orderId, body, key)),
      { tenantId, orderId: scopedOrder.orderId, orderNo: scopedOrder.orderNo, actorUserId: scopedCashier.id },
    )

    await pg.query(
      `delete from user_scopes where tenant_id = $1 and user_id = $2`,
      [tenantId, scopedCashier.id],
    )
    const freshScopedOrder = await createReadyOrder(tenantId, owner, fixture.a1.branchId)
    signInAs(scopedCashier, tenantId)
    const freshAfterRevoke = await readJson(await callPickedUp(
      freshScopedOrder.orderId,
      pickupRequest(freshScopedOrder.orderId, pickupBody('1')),
    ))
    expect(freshAfterRevoke.status === 403 || freshAfterRevoke.status === 404).toBe(true)
    expect(staffRefusalShape(freshAfterRevoke.body)).toBe(true)
    expect(freshAfterRevoke.body.pickedUp === undefined).toBe(true)
    expect((await collectionsOf(tenantId, freshScopedOrder.orderId)).length).toBe(0)

    signInAs(scopedCashier, tenantId)
    const revokedReplay = await readJson(await callPickedUp(
      scopedOrder.orderId,
      pickupRequest(scopedOrder.orderId, body, key),
    ))
    expect(revokedReplay.status === 403 || revokedReplay.status === 404).toBe(true)
    expect(revokedReplay.headers.get('Idempotent-Replay')).toBeNull()
    expect(staffRefusalShape(revokedReplay.body)).toBe(true)
    expect(revokedReplay.body.pickedUp === undefined
      && revokedReplay.body.handedAt === undefined
      && revokedReplay.body.orderNo === undefined).toBe(true)
    expect((await collectionsOf(tenantId, scopedOrder.orderId)).length).toBe(1)
  })

  it('rejects injected client fields and validates id, key, revision and payment confirmation', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const cashier = defaultActors().cashier
    const order = await createReadyOrder(tenantId, owner, branchId)
    signInAs(cashier, tenantId)

    const extras: Array<Record<string, unknown>> = [
      { handedBy: owner },
      { coverage: [{ kitchenOrderItemId: randomUUID(), coveredQuantity: 1 }] },
      { tenantId: fixture.b.tenantId },
      { branchId: fixture.a2.branchId },
    ]
    for (const extra of extras) {
      const result = await readJson(await callPickedUp(
        order.orderId,
        pickupRequest(order.orderId, { ...pickupBody('1'), ...extra }),
      ))
      expect(result.status).toBe(400)
      expect(staffRefusalShape(result.body)).toBe(true)
      expect(result.body.status).toBe(400)
      expect(result.body.code).toBe('CUSTOMER_DISPLAY_INVALID_REQUEST')
      expect(result.body.error).toBe('CUSTOMER_DISPLAY_INVALID_REQUEST')
    }
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(0)

    for (const badPayment of [
      { expectedPreparationRevision: '1', paymentChecked: false },
      { expectedPreparationRevision: '1' },
    ]) {
      const result = await readJson(await callPickedUp(
        order.orderId,
        pickupRequest(order.orderId, badPayment),
      ))
      expect(result.status).toBe(400)
      expect(staffRefusalShape(result.body)).toBe(true)
      expect(result.body.status).toBe(400)
      expect(result.body.code).toBe('CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED')
      expect(result.body.error).toBe('CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED')
    }
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(0)

    const malformedId = await readJson(await callPickedUp(
      'not-a-uuid',
      pickupRequest('not-a-uuid', pickupBody('1')),
    ))
    expect(malformedId.status).toBe(400)
    expect(staffRefusalShape(malformedId.body)).toBe(true)
    expect(malformedId.body.status).toBe(400)
    expect(malformedId.body.code).toBe('CUSTOMER_DISPLAY_INVALID_REQUEST')

    const zeroRevision = await readJson(await callPickedUp(
      order.orderId,
      pickupRequest(order.orderId, pickupBody('0')),
    ))
    expect(zeroRevision.status).toBe(400)
    expect(staffRefusalShape(zeroRevision.body)).toBe(true)
    expect(zeroRevision.body.status).toBe(400)
    expect(zeroRevision.body.code).toBe('CUSTOMER_DISPLAY_INVALID_REQUEST')

    const missingKey = await readJson(await callPickedUp(
      order.orderId,
      pickupRequest(order.orderId, pickupBody('1'), null),
    ))
    expect(missingKey.status).toBe(400)
    expect(missingKey.body.status).toBe(400)
    expect(missingKey.body.error).toBe('Idempotency-Key required')
    expect((await collectionsOf(tenantId, order.orderId)).length).toBe(0)
  })

  it('refuses preparation conflicts, pending payment verification and a new key after collection', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const cashier = defaultActors().cashier
    signInAs(cashier, tenantId)

    const preparing = await seedOrder({
      tenantId,
      branchId,
      orderNo: nextOrderNo(),
      lines: [{ quantity: 1, unitPrice: '1.250' }],
    })
    await submitOrder(tenantId, owner, preparing.orderId)
    const preparingRefusal = await readJson(await callPickedUp(
      preparing.orderId,
      pickupRequest(preparing.orderId, pickupBody('1')),
    ))
    expect(preparingRefusal.status).toBe(409)
    expect(staffRefusalShape(preparingRefusal.body)).toBe(true)
    expect(preparingRefusal.body.status).toBe(409)
    expect(preparingRefusal.body.code).toBe('CUSTOMER_DISPLAY_NOT_READY')
    expect(preparingRefusal.body.error).toBe('CUSTOMER_DISPLAY_NOT_READY')
    expect((await collectionsOf(tenantId, preparing.orderId)).length).toBe(0)
    expect(await collectionItemCount(tenantId, preparing.orderId)).toBe(0)

    const unsentReady = await createReadyOrder(tenantId, owner, branchId)
    const unsentBefore = await readinessOf(tenantId, branchId, unsentReady.orderId)
    await addOrderLine(tenantId, unsentReady.orderId, 1, '0.750')
    const unsentRefusal = await readJson(await callPickedUp(
      unsentReady.orderId,
      pickupRequest(unsentReady.orderId, pickupBody('1')),
    ))
    expect(unsentRefusal.status).toBe(409)
    expect(staffRefusalShape(unsentRefusal.body)).toBe(true)
    expect(unsentRefusal.body.code).toBe('CUSTOMER_DISPLAY_NOT_READY')
    expect((await collectionsOf(tenantId, unsentReady.orderId)).length).toBe(0)
    const unsentAfter = await readinessOf(tenantId, branchId, unsentReady.orderId)
    expect(unsentAfter?.preparationRevision).toBe(unsentBefore?.preparationRevision)
    expect(unsentAfter?.readyCycle).toBe(unsentBefore?.readyCycle)
    expect(unsentAfter?.readySince).toBe(unsentBefore?.readySince)

    const changed = await createReadyOrder(tenantId, owner, branchId)
    await addOrderLine(tenantId, changed.orderId, 1, '0.750')
    await syncOrder(tenantId, owner, branchId, changed.orderId)
    const changedReadiness = await readinessOf(tenantId, branchId, changed.orderId)
    expect(changedReadiness?.preparationRevision).toBe(2)
    const staleRefusal = await readJson(await callPickedUp(
      changed.orderId,
      pickupRequest(changed.orderId, pickupBody('1')),
    ))
    expect(staleRefusal.status).toBe(409)
    expect(staffRefusalShape(staleRefusal.body)).toBe(true)
    expect(staleRefusal.body.status).toBe(409)
    expect(staleRefusal.body.code).toBe('CUSTOMER_DISPLAY_PREPARATION_CHANGED')
    expect((await collectionsOf(tenantId, changed.orderId)).length).toBe(0)
    expect((await readinessOf(tenantId, branchId, changed.orderId))?.preparationRevision).toBe(2)

    const pending = await createReadyOrder(tenantId, owner, branchId)
    await addPendingPaymentAttempt(tenantId, branchId, pending.orderId, cashier.id)
    const pendingRefusal = await readJson(await callPickedUp(
      pending.orderId,
      pickupRequest(pending.orderId, pickupBody('1')),
    ))
    expect(pendingRefusal.status).toBe(409)
    expect(staffRefusalShape(pendingRefusal.body)).toBe(true)
    expect(pendingRefusal.body.status).toBe(409)
    expect(pendingRefusal.body.code).toBe('PAYMENT_VERIFICATION_PENDING')
    expect(pendingRefusal.body.error).toBe('PAYMENT_VERIFICATION_PENDING')
    expect((await collectionsOf(tenantId, pending.orderId)).length).toBe(0)

    const collected = await createReadyOrder(tenantId, owner, branchId)
    await expectPickupSuccess(
      callPickedUp(collected.orderId, pickupRequest(collected.orderId, pickupBody('1'))),
      { tenantId, orderId: collected.orderId, orderNo: collected.orderNo, actorUserId: cashier.id },
    )
    const alreadyPickedUp = await readJson(await callPickedUp(
      collected.orderId,
      pickupRequest(collected.orderId, pickupBody('2')),
    ))
    expect(alreadyPickedUp.status).toBe(409)
    expect(staffRefusalShape(alreadyPickedUp.body)).toBe(true)
    expect(alreadyPickedUp.body.status).toBe(409)
    expect(alreadyPickedUp.body.code).toBe('CUSTOMER_DISPLAY_ALREADY_PICKED_UP')
    expect(alreadyPickedUp.body.error).toBe('CUSTOMER_DISPLAY_ALREADY_PICKED_UP')
    expect((await collectionsOf(tenantId, collected.orderId)).length).toBe(1)
    expect(await collectionItemCount(tenantId, collected.orderId)).toBe(1)
  })

  it('integrates GET /api/restaurant-orders/[id] collection state and invoice outstanding before and after pickup', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const cashier = defaultActors().cashier
    const order = await createReadyOrder(tenantId, owner, branchId)
    const saleId = await insertOpenInvoice(tenantId, branchId, order.orderId, '4.250', cashier.id)

    signInAs(cashier, tenantId)
    const before = await readJson(await callGetOrder(order.orderId))
    expect(before.status).toBe(200)
    expect(before.body.paymentVerificationPending).toBe(false)
    expect(before.body.collection?.available).toBe(true)
    expect(before.body.collection?.preparationRevision).toBe('1')
    expect(before.body.collection?.collected).toBe(false)
    expect(before.body.collection?.handedAt).toBeNull()
    expect(before.body.outstanding).toBe('4.250')
    expect(before.body.paid).toBe(true)
    expect(before.body.saleId).toBe(saleId)

    const pickup = await expectPickupSuccess(
      callPickedUp(order.orderId, pickupRequest(order.orderId, pickupBody('1'))),
      { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: cashier.id },
    )

    signInAs(cashier, tenantId)
    const after = await readJson(await callGetOrder(order.orderId))
    expect(after.status).toBe(200)
    expect(after.body.paymentVerificationPending).toBe(false)
    expect(after.body.collection?.available).toBe(false)
    expect(after.body.collection?.collected).toBe(true)
    expect(typeof after.body.collection?.handedAt === 'string'
      && !Number.isNaN(Date.parse(after.body.collection?.handedAt ?? ''))).toBe(true)
    expect(after.body.collection?.handedAt).toBe(pickup.body.handedAt)
    expect(after.body.outstanding).toBe('4.250')
    expect(after.body.paid).toBe(true)
  })

  it('shows unavailable collection on pending payment and for a chef without pickup authority in GET', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const actors = defaultActors()

    const pendingOrder = await createReadyOrder(tenantId, owner, branchId)
    await addPendingPaymentAttempt(tenantId, branchId, pendingOrder.orderId, actors.cashier.id)
    signInAs(actors.cashier, tenantId)
    const pending = await readJson(await callGetOrder(pendingOrder.orderId))
    expect(pending.status).toBe(200)
    expect(pending.body.paymentVerificationPending).toBe(true)
    expect(pending.body.collection?.available).toBe(false)
    expect(pending.body.collection?.collected).toBe(false)
    expect(pending.body.collection?.handedAt).toBeNull()

    const chefOrder = await createReadyOrder(tenantId, owner, branchId)
    signInAs(actors.chef, tenantId)
    const chefView = await readJson(await callGetOrder(chefOrder.orderId))
    expect(chefView.status).toBe(200)
    expect(chefView.body.paymentVerificationPending).toBe(false)
    expect(chefView.body.collection !== null && typeof chefView.body.collection === 'object').toBe(true)
    expect(chefView.body.collection?.available).toBe(false)
    expect(chefView.body.collection?.collected).toBe(false)
    expect(chefView.body.collection?.handedAt).toBeNull()
  })

  it('reports collection.collected false when a new batch is submitted after pickup and the order sale is void', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const owner = fixture.roles[0].owner
    const cashier = defaultActors().cashier
    const order = await createReadyOrder(tenantId, owner, branchId)

    signInAs(cashier, tenantId)
    await expectPickupSuccess(
      callPickedUp(order.orderId, pickupRequest(order.orderId, pickupBody('1'))),
      { tenantId, orderId: order.orderId, orderNo: order.orderNo, actorUserId: cashier.id },
    )

    await addOrderLine(tenantId, order.orderId, 1, '1.250')
    await submitOrder(tenantId, owner, order.orderId)

    const saleId = randomUUID()
    await pg.query(
      `insert into sales
         (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
          restaurant_order_type, subtotal, total, paid_amount, status, is_return, payment_method, created_by)
       values ($1, $2, $3, $4, $5, $6, 'takeaway', '1.250', '1.250', '0.000', 'void', false, 'cash', $7)`,
      [saleId, tenantId, 'INV-' + saleId, branchId, order.orderId, order.orderNo, owner],
    )

    signInAs(cashier, tenantId)
    const after = await readJson(await callGetOrder(order.orderId))
    expect(after.status).toBe(200)
    expect(after.body.collection?.collected).toBe(false)
  })
})
