/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { loadPermissionsForRequest, resetPermissionCacheForTests } from '@/lib/auth/permission-cache'
import type { UserRole } from '@/lib/auth/roles'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture, seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'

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
  // Defer the DB import until the session mock is available to withAuthTenant.
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

const mockPublication = jest.fn()
jest.mock('@/lib/websocket/broadcast', () => {
  const { deferIfCollecting } = jest.requireActual<typeof import('@/lib/effects/scope')>('@/lib/effects/scope')
  function broadcast(...args: unknown[]) {
    const emit = () => mockPublication(...args)
    if (!deferIfCollecting(emit)) emit()
  }
  return { logAndBroadcast: broadcast, broadcastChange: broadcast }
})

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

import { GET as listOrdersRoute, POST as createOrderRoute } from '@/app/api/restaurant-orders/route'
import { GET as readOrderRoute, PUT as updateOrderRoute } from '@/app/api/restaurant-orders/[id]/route'
import { GET as readOrderItemsRoute, POST as addOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/route'
import { POST as sendOrderRoute } from '@/app/api/restaurant-orders/[id]/send/route'
import { POST as resumeOrderRoute } from '@/app/api/restaurant-orders/[id]/resume/route'

type Fixture = Awaited<ReturnType<typeof seedRestaurantFixture>>
type Stations = Awaited<ReturnType<typeof seedStationBranch>>

export interface ActorOptions {
  role?: UserRole
  tenantId?: string
  tenantSlug?: string
  mode?: 'company' | 'scoped'
  isOwner?: boolean
  businessType?: string
  customRoleId?: string | null
  loadPermissions?: boolean
}

export interface KitchenOrderRow {
  id: string
  tenant_id: string
  restaurant_order_id: string
  batch_no: number | null
  routing_version: number
  status: string
  left_screen_at: Date | null
  printed_at: Date | null
  printed_by: string | null
  offline_submitted_at: Date | null
  offline_handoff: string | null
  offline_handoff_revision: number | null
  offline_handoff_digest: string | null
  offline_handoff_at: Date | null
  offline_handoff_by: string | null
  offline_delivery_required: boolean
  created_at: Date
  updated_at: Date
}

export interface KitchenStationPortionRow {
  id: string
  tenant_id: string
  branch_id: string
  restaurant_order_id: string
  kitchen_order_id: string
  station_id: string
  station_name: string
  station_name_ar: string
  routing_revision: number
  routing_source_version: number
  left_screen_at: Date | null
  departure_reason: string | null
  handoff_state: string | null
  handoff_revision: number | null
  handoff_at: Date | null
  handoff_by: string | null
  handoff_digest: string | null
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
  created_at: Date
  updated_at: Date
}

export interface KitchenOrderItemRow {
  id: string
  tenant_id: string
  kitchen_order_id: string
  restaurant_order_item_id: string
  station_portion_id: string | null
  submitted_quantity: number | null
  legacy_baseline_quantity: number | null
  status: string
}

const oldRole = process.env.DATABASE_APP_ROLE
let f: Fixture
let stations: Stations

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
  // Isolated in-memory PGlite only: enable test stations on branch A1 (revision 1),
  // leaving A2 as single-kitchen (revision 0) and tenant B untouched.
  stations = await seedStationBranch(pg, f.a1)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

beforeEach(() => {
  jest.clearAllMocks()
  resetPermissionCacheForTests()
  const user = {
    id: f.cashier,
    tenantId: f.a.tenantId,
    tenantSlug: 'kitchen-a',
    role: 'owner',
    mode: 'company',
    isOwner: true,
    businessType: 'restaurant',
  }
  jest.mocked(authWithCompany).mockResolvedValue({ user } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
})

afterAll(async () => {
  resetPermissionCacheForTests()
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

async function setActor(userId: string, options: ActorOptions = {}) {
  const role = options.role ?? 'owner'
  const tenantId = options.tenantId ?? f.a.tenantId
  const user = {
    id: userId,
    tenantId,
    tenantSlug: options.tenantSlug ?? (tenantId === f.b.tenantId ? 'kitchen-b' : 'kitchen-a'),
    role,
    mode: options.mode ?? (role === 'owner' ? 'company' : 'scoped'),
    isOwner: options.isOwner ?? role === 'owner',
    businessType: options.businessType ?? 'restaurant',
    ...(options.customRoleId ? { customRoleId: options.customRoleId } : {}),
  }
  jest.mocked(authWithCompany).mockResolvedValue({ user } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
  if (options.loadPermissions) {
    const loaded = await loadPermissionsForRequest(tenantId)
    if (!loaded) throw new Error(`Failed to load permission cache for tenant ${tenantId}`)
  }
}

function jsonRequest(path: string, method: string, data?: unknown, key: string = crypto.randomUUID()) {
  const headers: Record<string, string> = { 'Idempotency-Key': key }
  if (data !== undefined) headers['content-type'] = 'application/json'
  return new NextRequest('http://localhost/api/restaurant-orders' + path, {
    method,
    headers,
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
  })
}

function post(path: string, data: unknown, key: string = crypto.randomUUID()) {
  return jsonRequest(path, 'POST', data, key)
}

function createOrder(data: unknown, key?: string) {
  return createOrderRoute(post('', data, key))
}

function addOrderItem(id: string, data: unknown, key?: string) {
  return addOrderItemRoute(post('/' + id + '/items', data, key), { params: Promise.resolve({ id }) })
}

function sendOrderRaw(id: string, data: unknown, key?: string) {
  return sendOrderRoute(post('/' + id + '/send', data, key), { params: Promise.resolve({ id }) })
}

function sendOrder(id: string, expectedUpdatedAt: string, key?: string) {
  return sendOrderRaw(id, { expectedUpdatedAt }, key)
}

function resumeOrder(id: string, branchId: string, expectedUpdatedAt: string, key?: string) {
  return resumeOrderRoute(
    post('/' + id + '/resume', { branchId, expectedUpdatedAt }, key),
    { params: Promise.resolve({ id }) },
  )
}

function readOrder(id: string) {
  return readOrderRoute(
    new NextRequest('http://localhost/api/restaurant-orders/' + id),
    { params: Promise.resolve({ id }) },
  )
}

function listOrders(query = '?all=true') {
  return listOrdersRoute(new NextRequest('http://localhost/api/restaurant-orders' + query))
}

function readOrderItems(id: string) {
  return readOrderItemsRoute(
    new NextRequest('http://localhost/api/restaurant-orders/' + id + '/items'),
    { params: Promise.resolve({ id }) },
  )
}

async function seedItem(
  tenantId: string,
  input: {
    name: string
    sellingPrice: string
    costPrice?: string
    categoryId?: string | null
    sku?: string
    trackStock?: boolean
  },
) {
  const id = crypto.randomUUID()
  const sku = input.sku ?? `KS-${id.slice(0, 8)}`
  await pg.query(
    `insert into items (id, tenant_id, name, sku, category_id, selling_price, cost_price, track_stock)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      tenantId,
      input.name,
      sku,
      input.categoryId ?? null,
      input.sellingPrice,
      input.costPrice ?? '0.500',
      input.trackStock ?? false,
    ],
  )
  return { id, name: input.name, sellingPrice: input.sellingPrice, categoryId: input.categoryId ?? null, sku }
}

async function seedModifier(
  tenantId: string,
  itemId: string,
  input: { name: string; price: string; groupName?: string },
) {
  const groupId = crypto.randomUUID()
  const modifierId = crypto.randomUUID()
  await pg.query(
    `insert into modifier_groups (id, tenant_id, name, is_active)
     values ($1, $2, $3, true)`,
    [groupId, tenantId, input.groupName ?? `Group ${groupId.slice(0, 8)}`],
  )
  await pg.query(
    `insert into modifiers (id, tenant_id, group_id, name, price, is_active)
     values ($1, $2, $3, $4, $5, true)`,
    [modifierId, tenantId, groupId, input.name, input.price],
  )
  await pg.query(
    `insert into modifier_group_items (tenant_id, modifier_group_id, item_id)
     values ($1, $2, $3)`,
    [tenantId, groupId, itemId],
  )
  return { id: modifierId, groupId, name: input.name, price: input.price }
}

async function assignStation(
  tenantId: string,
  branchId: string,
  stationId: string,
  subject: { itemId: string; categoryId?: never } | { categoryId: string; itemId?: never },
) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into kitchen_station_assignments (id, tenant_id, branch_id, station_id, item_id, category_id)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, tenantId, branchId, stationId, subject.itemId ?? null, subject.categoryId ?? null],
  )
  return id
}

async function seedTable(tenantId: string, name: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into restaurant_tables (id, tenant_id, name) values ($1, $2, $3)`,
    [id, tenantId, name],
  )
  return id
}

async function branchRoutingState(tenantId: string, branchId: string) {
  const result = await pg.query<{ kitchen_stations_enabled: boolean; kitchen_station_revision: number }>(
    `select kitchen_stations_enabled, kitchen_station_revision
     from branches where tenant_id = $1 and id = $2`,
    [tenantId, branchId],
  )
  return result.rows[0]
}

async function kitchenRows(orderId: string) {
  const batches = await pg.query<KitchenOrderRow>(
    `select * from kitchen_orders where restaurant_order_id = $1 order by batch_no nulls last, id`,
    [orderId],
  )
  const portions = await pg.query<KitchenStationPortionRow>(
    `select * from kitchen_station_portions where restaurant_order_id = $1 order by kitchen_order_id, station_id`,
    [orderId],
  )
  const allocations = await pg.query<KitchenOrderItemRow>(
    `select koi.* from kitchen_order_items koi
     join kitchen_orders ko on ko.tenant_id = koi.tenant_id and ko.id = koi.kitchen_order_id
     where ko.restaurant_order_id = $1
     order by ko.batch_no nulls last, koi.id`,
    [orderId],
  )
  return {
    batches: batches.rows,
    portions: portions.rows,
    allocations: allocations.rows,
  }
}

async function expectTenantBKitchenEmpty() {
  expect((await pg.query('select id from kitchen_orders where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
  expect((await pg.query('select id from kitchen_station_portions where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
  expect((await pg.query('select id from kitchen_order_items where tenant_id = $1', [f.b.tenantId])).rows).toEqual([])
}

function kitchenCreatedEvents() {
  return mockPublication.mock.calls.filter(call => call[1] === 'kitchen-order' && call[2] === 'created')
}

export {
  addOrderItem,
  assignStation,
  branchRoutingState,
  createOrder,
  expectTenantBKitchenEmpty,
  f,
  jsonRequest,
  kitchenCreatedEvents,
  kitchenRows,
  listOrders,
  mockPublication,
  pg,
  post,
  readOrder,
  readOrderItems,
  resumeOrder,
  seedItem,
  seedModifier,
  seedTable,
  sendOrder,
  sendOrderRaw,
  setActor,
  stations,
  updateOrderRoute,
}
