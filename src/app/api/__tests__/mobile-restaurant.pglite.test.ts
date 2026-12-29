/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  ALPHA, BETA, MOBILE_HOST, OWNER, PASSWORD, STAFF, seedMobileFoundation,
} from '@/lib/db/test-support/mobile-foundation'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

// T033 (037-E1 US4, FR-016): the PosPayRestaurant v1 bridge endpoint over the
// real mobile session, tenant RLS and fresh permission code, writing the
// shared web restaurant records of the demo restaurant tenant (restaurant_
// orders, restaurant_order_items, restaurant_tables, kitchen_orders and its
// portions/items, restaurant_bill_parts). Authorized dine-in/table, delivery,
// kitchen routing and actions, order status and equal split are proven on the
// canonical tables; scoped refusals (non-restaurant tenant, order type outside
// the role, foreign branch, revoked permission) and ineligible splits leave
// them untouched. All data is synthetic; nothing here touches a shared
// database or an external service.

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const RESTAURANT = '/api/mobile/restaurant'

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'
const SECOND_BETA_BRANCH = '37000000-0000-4000-8000-000000000045'

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET
const originalDemo = process.env.POSPAY_MOBILE_DEMO

let database: PGlite
let mockPool: ReturnType<typeof pgliteAsPool> & {
  query: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']
}
let passwordHash: string

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

type Handler = (request: NextRequest) => Promise<Response>
let sessionHandlers: Record<'POST' | 'GET', Handler>
let contextHandlers: Record<'GET' | 'POST', Handler>
let restaurantPost: Handler

interface RestaurantMenuItem {
  id: string
  name: string
  price: string
  stationId: string
  stationName: string
}

interface RestaurantTableView {
  id: string
  name: string
  status: string
}

interface RestaurantTicketView {
  ticketId: string
  stationName: string
  status: string
  items: Array<{ name: string; quantity: number; status: string }>
}

interface RestaurantOrderView {
  orderId: string
  orderNo: string
  orderType: string
  status: string
  total: string
  tableId?: string
  tableName?: string
  deliveryAddress?: string
  deliveryPhone?: string
  deliveryStatus?: string
  items: Array<{ name: string; quantity: number; price: string; subtotal: string; stationName: string }>
  kitchen: RestaurantTicketView[]
  split: null | { mode: string; partCount: number; parts: Array<{ partNo: number; total: string }> }
}

interface RestaurantStateView {
  station006: boolean
  orderTypes: string[]
  permissions: { takeOrders: boolean; manageKitchen: boolean; split: boolean }
  tables: RestaurantTableView[]
  menu: RestaurantMenuItem[]
  openOrders: RestaurantOrderView[]
}

function request(
  url: string,
  options: { method?: string; host?: string; token?: string; body?: unknown; version?: string } = {},
): NextRequest {
  const headers = new Headers()
  headers.set('Host', options.host ?? MOBILE_HOST)
  headers.set(VERSION, options.version ?? '1')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  return new NextRequest(`https://${MOBILE_HOST}${url}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function expectPrivate(response: Response) {
  expect(response.headers.get('Cache-Control')).toMatch(/\bno-store\b/i)
  expect(response.headers.has('Set-Cookie')).toBe(false)
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expectPrivate(response)
  expect(await response.json()).toEqual({ error: code })
}

async function login(email: string, password = PASSWORD): Promise<string> {
  const response = await sessionHandlers.POST(request(SESSION, { method: 'POST', body: { email, password } }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  const body = await response.json()
  expect(body).toEqual({ token: expect.any(String), expiresAt: expect.any(String) })
  return body.token
}

async function bindContext(token: string) {
  const response = await contextHandlers.GET(request(CONTEXT, { token }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json()
}

function action(token: string, name: string, input: unknown = {}) {
  return restaurantPost(request(RESTAURANT, { method: 'POST', token, body: { action: name, input } }))
}

async function openState(token: string): Promise<RestaurantStateView> {
  const response = await action(token, 'state')
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json()
}

function tableId(state: RestaurantStateView, name: string): string {
  const table = state.tables.find((entry) => entry.name === name)
  if (!table) throw new Error(`Table ${name} not seeded`)
  return table.id
}

function menuItem(state: RestaurantStateView, name: string): RestaurantMenuItem {
  const item = state.menu.find((entry) => entry.name === name)
  if (!item) throw new Error(`Menu item ${name} not seeded`)
  return item
}

function uniqueEmail(label: string) {
  return `${label}.${randomUUID().slice(0, 8)}@mobile-fixture.test`
}

/** A linked member of the restaurant tenant (role and branch scope), as mobile-returns seeds members. */
async function seedMember(options: { email: string; role: string; branchIds?: string[] }) {
  const id = randomUUID()
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Fixture Member', 'en')`,
    [id, options.email, passwordHash],
  )
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, false, now())`,
    [id, BETA.id, options.role],
  )
  const userId = randomUUID()
  const scoped = (options.branchIds?.length ?? 0) > 0
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', 'Fixture Member', $5, $6)`,
    [userId, id, BETA.id, options.email, options.role, scoped ? 'scoped' : 'company'],
  )
  for (const branchId of options.branchIds ?? []) {
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [
      BETA.id, userId, branchId,
    ])
  }
  return { id, email: options.email, userId }
}

/** The shared web restaurant records of the demo restaurant tenant. */
async function sharedCounts() {
  const result = await database.query<{
    orders: number
    orderItems: number
    occupiedTables: number
    kitchenBatches: number
    kitchenPortions: number
    kitchenItems: number
    billParts: number
  }>(
    `SELECT (SELECT count(*)::int FROM restaurant_orders WHERE tenant_id = $1) AS orders,
            (SELECT count(*)::int FROM restaurant_order_items WHERE tenant_id = $1) AS "orderItems",
            (SELECT count(*)::int FROM restaurant_tables WHERE tenant_id = $1 AND status = 'occupied') AS "occupiedTables",
            (SELECT count(*)::int FROM kitchen_orders WHERE tenant_id = $1) AS "kitchenBatches",
            (SELECT count(*)::int FROM kitchen_station_portions WHERE tenant_id = $1) AS "kitchenPortions",
            (SELECT count(*)::int FROM kitchen_order_items WHERE tenant_id = $1) AS "kitchenItems",
            (SELECT count(*)::int FROM restaurant_bill_parts WHERE tenant_id = $1) AS "billParts"`,
    [BETA.id],
  )
  return result.rows[0]
}

async function storedOrder(orderId: string) {
  const result = await database.query<{
    order_type: string
    status: string
    total: string
    table_id: string | null
    delivery_status: string | null
    delivery_address: string | null
    delivery_phone: string | null
    split_mode: string | null
  }>(
    `SELECT order_type, status, total::text AS total, table_id, delivery_status, delivery_address,
            delivery_phone, split_mode
       FROM restaurant_orders WHERE id = $1`, [orderId])
  return result.rows[0]
}

async function storedTable(id: string) {
  const result = await database.query<{ status: string; current_order_id: string | null }>(
    'SELECT status, current_order_id FROM restaurant_tables WHERE id = $1', [id])
  return result.rows[0]
}

async function storedOrderItemStatuses(orderId: string): Promise<string[]> {
  const result = await database.query<{ status: string }>(
    `SELECT koi.status
       FROM kitchen_order_items koi
       JOIN kitchen_orders ko ON ko.tenant_id = koi.tenant_id AND ko.id = koi.kitchen_order_id
      WHERE koi.tenant_id = $1 AND ko.restaurant_order_id = $2
      ORDER BY koi.status`, [BETA.id, orderId])
  return result.rows.map((row) => row.status)
}

async function storedBillParts(orderId: string) {
  const result = await database.query<{ part_no: number; mode: string; total: string }>(
    `SELECT part_no, mode, total::text AS total FROM restaurant_bill_parts
      WHERE tenant_id = $1 AND order_id = $2 ORDER BY part_no`, [BETA.id, orderId])
  return result.rows
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-restaurant-secret-037e'
  process.env.POSPAY_MOBILE_DEMO = '1'
  __resetAppRoleCheckForTests()

  database = await createMigratedPglite()
  mockPool = {
    ...pgliteAsPool(database),
    async query(query, values) {
      const text = typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
      if (text.replace(/\s+/g, ' ').trim() === 'SELECT current_database() AS name') {
        return { rows: [{ name: DEMO_DATABASE }], rowCount: 1, fields: [], command: 'SELECT' }
      }
      const client = await mockPool.connect()
      try {
        return await client.query(query, values)
      } finally {
        client.release()
      }
    },
  }
  await seedMobileFoundation(database)
  passwordHash = await bcrypt.hash(PASSWORD, 4)
  // The mobile restaurant contract is the KWD three-decimal money of the demo.
  await database.query(`UPDATE tenants SET currency = 'KWD' WHERE id = $1`, [BETA.id])
  // The deployed demo schema as bootstrap.mjs applies it: provision.sql, then
  // the idempotent mobile_demo DDL and app_user grants of pos.sql.
  const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
  await database.exec(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
  await database.exec(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

  sessionHandlers = await import('@/app/api/mobile/session/route')
  contextHandlers = await import('@/app/api/mobile/context/route')
  restaurantPost = (await import('@/app/api/mobile/restaurant/route')).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts')
  // The shared records of the demo restaurant tenant: the orders and their
  // kitchen and split children are cleared per test, the seeded tables/menu
  // keep their rows and only the table occupancy resets.
  await database.query('DELETE FROM restaurant_customer_collection_items WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM restaurant_customer_collections WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM restaurant_customer_display_readiness WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_order_items WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_station_portions WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_orders WHERE tenant_id = $1', [BETA.id])
  // The deferred split_order_check must see the order and its parts removed together.
  await database.transaction(async (tx) => {
    await tx.query('DELETE FROM restaurant_bill_part_lines WHERE tenant_id = $1', [BETA.id])
    await tx.query('DELETE FROM restaurant_bill_parts WHERE tenant_id = $1', [BETA.id])
    await tx.query('DELETE FROM restaurant_order_items WHERE tenant_id = $1', [BETA.id])
    await tx.query('DELETE FROM restaurant_orders WHERE tenant_id = $1', [BETA.id])
  })
  await database.query(
    `UPDATE restaurant_tables SET status = 'available', current_order_id = NULL, occupied_at = NULL WHERE tenant_id = $1`,
    [BETA.id])
  await database.query('DELETE FROM role_permission_overrides WHERE tenant_id = $1', [BETA.id])
  await database.query('UPDATE account_tenants SET is_active = true WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM branches WHERE id = $1', [SECOND_BETA_BRANCH])
})

afterAll(async () => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
  if (originalDemo === undefined) delete process.env.POSPAY_MOBILE_DEMO
  else process.env.POSPAY_MOBILE_DEMO = originalDemo
  __resetAppRoleCheckForTests()
  if (database) await database.close()
})

describe('T033 mobile restaurant shared records', () => {
  it('seeds the restaurant state for an authorized owner and refuses a non-restaurant tenant', async () => {
    const token = await login(OWNER.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })

    const state = await openState(token)
    expect(state).toMatchObject({
      station006: false,
      orderTypes: ['dine_in', 'takeaway', 'delivery'],
      permissions: { takeOrders: true, manageKitchen: true, split: true },
      openOrders: [],
    })
    expect(state.tables).toEqual([
      { id: expect.any(String), name: 'T1', status: 'available' },
      { id: expect.any(String), name: 'T2', status: 'available' },
    ])
    expect(state.menu).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Burger', price: '3.500', stationName: 'Grill' }),
      expect.objectContaining({ name: 'Salad', price: '2.000', stationName: 'Grill' }),
      expect.objectContaining({ name: 'Tea', price: '1.250', stationName: 'Drinks' }),
      expect.objectContaining({ name: 'Cola', price: '1.000', stationName: 'Drinks' }),
    ]))
    // The shared web tables carry the seeded branch fixture.
    expect(await sharedCounts()).toMatchObject({
      orders: 0, occupiedTables: 0, kitchenBatches: 0, billParts: 0,
    })
    const tables = await database.query<{ name: string; status: string }>(
      `SELECT name, status FROM restaurant_tables WHERE tenant_id = $1 ORDER BY name`, [BETA.id])
    expect(tables.rows).toEqual([
      { name: 'T1', status: 'available' },
      { name: 'T2', status: 'available' },
    ])

    // The retail tenant of the same foundation never gets a restaurant state.
    const staffToken = await login(STAFF.email)
    expect(await bindContext(staffToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.branchId })
    await expectError(await action(staffToken, 'state'), 403, 'FORBIDDEN')
    const alphaOrders = await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM restaurant_orders WHERE tenant_id = $1', [ALPHA.id])
    expect(alphaOrders.rows[0].count).toBe(0)
  })

  it('creates an authorized dine-in order on a table and stores the shared order, lines and table state', async () => {
    const token = await login(OWNER.email)
    await bindContext(token)
    const state = await openState(token)
    const t1 = tableId(state, 'T1')
    const burger = menuItem(state, 'Burger')
    const tea = menuItem(state, 'Tea')

    const created = await action(token, 'orderCreate', {
      orderType: 'dine_in', tableId: t1,
      items: [{ itemId: burger.id, quantity: 1 }, { itemId: tea.id, quantity: 2 }],
    })
    expect(created.status).toBe(200)
    expectPrivate(created)
    const order = await created.json() as RestaurantOrderView
    expect(order).toMatchObject({
      orderType: 'dine_in', status: 'open', tableId: t1, tableName: 'T1',
      total: '6.000', kitchen: [], split: null,
    })
    expect(order.orderId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(order.orderNo.length).toBeGreaterThan(0)
    expect([...order.items].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      expect.objectContaining({ name: 'Burger', quantity: 1, price: '3.500', subtotal: '3.500', stationName: 'Grill' }),
      expect.objectContaining({ name: 'Tea', quantity: 2, price: '1.250', subtotal: '2.500', stationName: 'Drinks' }),
    ])
    expect(await storedOrder(order.orderId)).toMatchObject({
      order_type: 'dine_in', status: 'open', total: '6.000', table_id: t1, split_mode: null,
    })
    expect(await storedTable(t1)).toEqual({ status: 'occupied', current_order_id: order.orderId })
    expect(await sharedCounts()).toMatchObject({ orders: 1, orderItems: 2, occupiedTables: 1 })
    const lines = await database.query<{ item_name: string; quantity: number; unit_price: string }>(
      `SELECT item_name, quantity, unit_price::text AS unit_price FROM restaurant_order_items
        WHERE tenant_id = $1 AND order_id = $2 ORDER BY id`, [BETA.id, order.orderId])
    expect([...lines.rows].sort((a, b) => a.item_name.localeCompare(b.item_name))).toEqual([
      { item_name: 'Burger', quantity: 1, unit_price: '3.500' },
      { item_name: 'Tea', quantity: 2, unit_price: '1.250' },
    ])

    // The table that already runs an open bill is occupied: a second order is refused with no record.
    await expectError(await action(token, 'orderCreate', {
      orderType: 'dine_in', tableId: t1, items: [{ itemId: burger.id, quantity: 1 }],
    }), 409, 'TABLE_OCCUPIED')
    expect(await sharedCounts()).toMatchObject({ orders: 1, orderItems: 2, occupiedTables: 1 })
  })

  it('records a delivery destination and walks pending, dispatched and delivered over the shared order', async () => {
    const token = await login(OWNER.email)
    await bindContext(token)
    const state = await openState(token)
    const burger = menuItem(state, 'Burger')

    const created = await action(token, 'orderCreate', {
      orderType: 'delivery', items: [{ itemId: burger.id, quantity: 1 }],
      deliveryAddress: 'Block 4, Street 12', deliveryPhone: '55500001',
    })
    expect(created.status).toBe(200)
    const order = await created.json() as RestaurantOrderView
    expect(order).toMatchObject({
      orderType: 'delivery', deliveryStatus: 'pending',
      deliveryAddress: 'Block 4, Street 12', deliveryPhone: '55500001',
    })
    expect(order.tableId).toBeUndefined()
    expect(await storedOrder(order.orderId)).toMatchObject({
      order_type: 'delivery', delivery_status: 'pending', table_id: null,
      delivery_address: 'Block 4, Street 12', delivery_phone: '55500001',
    })
    expect(await sharedCounts()).toMatchObject({ orders: 1, occupiedTables: 0 })

    const dispatched = await action(token, 'deliveryUpdate', { orderId: order.orderId, deliveryStatus: 'dispatched' })
    expect(dispatched.status).toBe(200)
    expectPrivate(dispatched)
    expect(await dispatched.json()).toEqual({ orderId: order.orderId, deliveryStatus: 'dispatched' })
    expect((await storedOrder(order.orderId)).delivery_status).toBe('dispatched')

    const delivered = await action(token, 'deliveryUpdate', { orderId: order.orderId, deliveryStatus: 'delivered' })
    expect(delivered.status).toBe(200)
    expect(await delivered.json()).toEqual({ orderId: order.orderId, deliveryStatus: 'delivered' })
    expect((await storedOrder(order.orderId)).delivery_status).toBe('delivered')

    // An invalid step is refused INVALID_STATE and leaves the recorded status.
    await expectError(
      await action(token, 'deliveryUpdate', { orderId: order.orderId, deliveryStatus: 'dispatched' }),
      409, 'INVALID_STATE',
    )
    expect((await storedOrder(order.orderId)).delivery_status).toBe('delivered')
  })

  it('sends one kitchen batch and station tickets, replays the same tickets, and advances kitchen work under the live permission', async () => {
    const owner = await login(OWNER.email)
    await bindContext(owner)
    const state = await openState(owner)
    const burger = menuItem(state, 'Burger')
    const tea = menuItem(state, 'Tea')
    const created = await action(owner, 'orderCreate', {
      orderType: 'dine_in', tableId: tableId(state, 'T1'),
      items: [{ itemId: burger.id, quantity: 1 }, { itemId: tea.id, quantity: 2 }],
    })
    const order = await created.json() as RestaurantOrderView

    const sent = await action(owner, 'orderSend', { orderId: order.orderId })
    expect(sent.status).toBe(200)
    expectPrivate(sent)
    const first = await sent.json() as { orderId: string; tickets: RestaurantTicketView[] }
    expect(first.orderId).toBe(order.orderId)
    expect(first.tickets).toHaveLength(2)
    expect(first.tickets.map((ticket) => ticket.stationName).sort()).toEqual(['Drinks', 'Grill'])
    expect(first.tickets.find((ticket) => ticket.stationName === 'Grill')?.items).toEqual([
      expect.objectContaining({ name: 'Burger', quantity: 1, status: 'pending' }),
    ])
    expect(first.tickets.find((ticket) => ticket.stationName === 'Drinks')?.items).toEqual([
      expect.objectContaining({ name: 'Tea', quantity: 2, status: 'pending' }),
    ])
    // One shared kitchen batch with one routed portion per station and one item per order line.
    expect(await sharedCounts()).toMatchObject({ kitchenBatches: 1, kitchenPortions: 2, kitchenItems: 2 })

    // A repeated send returns the committed tickets: no second batch is written.
    const replay = await action(owner, 'orderSend', { orderId: order.orderId })
    expect(replay.status).toBe(200)
    const again = await replay.json() as { tickets: RestaurantTicketView[] }
    expect(again.tickets.map((ticket) => ticket.ticketId).sort())
      .toEqual(first.tickets.map((ticket) => ticket.ticketId).sort())
    expect(await sharedCounts()).toMatchObject({ kitchenBatches: 1, kitchenPortions: 2, kitchenItems: 2 })

    const boardResponse = await action(owner, 'kitchenState', {})
    expect(boardResponse.status).toBe(200)
    const board = await boardResponse.json() as { tickets: Array<Record<string, unknown>> }
    expect(board.tickets).toHaveLength(2)
    expect(board.tickets).toEqual(expect.arrayContaining([
      expect.objectContaining({
        orderId: order.orderId, orderNo: order.orderNo, orderType: 'dine_in', stationName: 'Grill', status: 'pending',
      }),
      expect.objectContaining({ stationName: 'Drinks', status: 'pending' }),
    ]))

    const grill = first.tickets.find((ticket) => ticket.stationName === 'Grill')!
    const ready = await action(owner, 'kitchenAction', { ticketId: grill.ticketId, action: 'all_ready' })
    expect(ready.status).toBe(200)
    expectPrivate(ready)
    expect(await ready.json()).toEqual({ ticketId: grill.ticketId, status: 'ready' })
    const served = await action(owner, 'kitchenAction', { ticketId: grill.ticketId, action: 'mark_served' })
    expect(served.status).toBe(200)
    expect(await served.json()).toEqual({ ticketId: grill.ticketId, status: 'served' })
    // The shared kitchen items: the Grill line is served, the Drinks line stays pending.
    expect(await storedOrderItemStatuses(order.orderId)).toEqual(['pending', 'served'])

    // An invalid transition is refused INVALID_STATE and leaves the served line served.
    await expectError(await action(owner, 'kitchenAction', { ticketId: grill.ticketId, action: 'all_ready' }),
      409, 'INVALID_STATE')
    expect(await storedOrderItemStatuses(order.orderId)).toEqual(['pending', 'served'])

    // A cashier drives no kitchen: without manageRestaurantOrders the action is refused.
    const cashier = await seedMember({ email: uniqueEmail('cashier'), role: 'cashier', branchIds: [BETA.branchId] })
    const cashierToken = await login(cashier.email)
    await bindContext(cashierToken)
    const drinks = first.tickets.find((ticket) => ticket.stationName === 'Drinks')!
    await expectError(await action(cashierToken, 'kitchenAction', { ticketId: drinks.ticketId, action: 'all_ready' }),
      403, 'FORBIDDEN')
    expect(await storedOrderItemStatuses(order.orderId)).toEqual(['pending', 'served'])
  })

  it('splits an eligible open bill equally in the shared bill parts and refuses ineligible, repeated and scoped splits', async () => {
    const owner = await login(OWNER.email)
    await bindContext(owner)
    const state = await openState(owner)
    const burger = menuItem(state, 'Burger')
    const salad = menuItem(state, 'Salad')
    const tea = menuItem(state, 'Tea')
    const created = await action(owner, 'orderCreate', {
      orderType: 'dine_in', tableId: tableId(state, 'T1'),
      items: [
        { itemId: burger.id, quantity: 1 },
        { itemId: salad.id, quantity: 1 },
        { itemId: tea.id, quantity: 2 },
      ],
    })
    const order = await created.json() as RestaurantOrderView
    expect(order.total).toBe('8.000')

    const split = await action(owner, 'splitOrder', { orderId: order.orderId, mode: 'equal', partCount: 3 })
    expect(split.status).toBe(200)
    expectPrivate(split)
    const expected = {
      orderId: order.orderId, mode: 'equal', partCount: 3,
      parts: [{ partNo: 1, total: '2.667' }, { partNo: 2, total: '2.667' }, { partNo: 3, total: '2.666' }],
    }
    expect(await split.json()).toEqual(expected)
    expect((await storedOrder(order.orderId)).split_mode).toBe('equal')
    expect(await storedBillParts(order.orderId)).toEqual([
      { part_no: 1, mode: 'equal', total: '2.667' },
      { part_no: 2, mode: 'equal', total: '2.667' },
      { part_no: 3, mode: 'equal', total: '2.666' },
    ])
    // A split bill stays one order: the parts are its allocation, not new orders.
    expect(await sharedCounts()).toMatchObject({ orders: 1, billParts: 3 })

    // An already split bill is ineligible.
    await expectError(await action(owner, 'splitOrder', { orderId: order.orderId, mode: 'equal', partCount: 2 }),
      409, 'SPLIT_INELIGIBLE')

    // Ineligible counts (outside 2..50) on an open bill leave the bill unsplit.
    const takeaway = await (await action(owner, 'orderCreate', {
      orderType: 'takeaway', items: [{ itemId: burger.id, quantity: 1 }],
    })).json() as RestaurantOrderView
    await expectError(await action(owner, 'splitOrder', { orderId: takeaway.orderId, mode: 'equal', partCount: 1 }),
      409, 'SPLIT_INELIGIBLE')
    await expectError(await action(owner, 'splitOrder', { orderId: takeaway.orderId, mode: 'equal', partCount: 51 }),
      409, 'SPLIT_INELIGIBLE')
    expect((await storedOrder(takeaway.orderId)).split_mode).toBeNull()
    expect(await storedBillParts(takeaway.orderId)).toEqual([])

    // The waiter takes the tables only: takeout create, send and split are outside the role.
    const waiter = await seedMember({ email: uniqueEmail('waiter'), role: 'waiter', branchIds: [BETA.branchId] })
    const waiterToken = await login(waiter.email)
    await bindContext(waiterToken)
    expect((await openState(waiterToken)).orderTypes).toEqual(['dine_in'])
    await expectError(await action(waiterToken, 'orderCreate', {
      orderType: 'takeaway', items: [{ itemId: burger.id, quantity: 1 }],
    }), 403, 'ORDER_TYPE_NOT_ALLOWED')
    await expectError(await action(waiterToken, 'orderSend', { orderId: takeaway.orderId }),
      403, 'ORDER_TYPE_NOT_ALLOWED')
    await expectError(await action(waiterToken, 'splitOrder', {
      orderId: takeaway.orderId, mode: 'equal', partCount: 2,
    }), 403, 'ORDER_TYPE_NOT_ALLOWED')
    expect(await sharedCounts()).toMatchObject({ orders: 2, billParts: 3, kitchenBatches: 0 })

    // A cashier whose live takeRestaurantOrders permission is revoked is refused and writes nothing.
    const cashier = await seedMember({ email: uniqueEmail('cashier'), role: 'cashier', branchIds: [BETA.branchId] })
    const cashierToken = await login(cashier.email)
    await bindContext(cashierToken)
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'cashier', 'takeRestaurantOrders', false)`, [BETA.id])
    expect((await openState(cashierToken)).permissions).toMatchObject({ takeOrders: false })
    await expectError(await action(cashierToken, 'orderCreate', {
      orderType: 'takeaway', items: [{ itemId: burger.id, quantity: 1 }],
    }), 403, 'FORBIDDEN')
    expect(await sharedCounts()).toMatchObject({ orders: 2 })

    // An order of another branch of the same tenant is outside the bound branch.
    const activity = await database.query<{ activity_id: string }>(
      'SELECT activity_id FROM branches WHERE id = $1', [BETA.branchId])
    await database.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, is_default, is_active)
       VALUES ($1, $2, $3, 'Beta Second', 'الفرع الثاني', 'SECOND', false, true)`,
      [SECOND_BETA_BRANCH, BETA.id, activity.rows[0].activity_id])
    const foreign = await database.query<{ id: string }>(
      `INSERT INTO restaurant_orders (tenant_id, branch_id, order_no, order_type, status, total, created_by)
       VALUES ($1, $2, 'ORD-FOREIGN-1', 'takeaway', 'open', '1.000', $3) RETURNING id`,
      [BETA.id, SECOND_BETA_BRANCH, OWNER.userId])
    await expectError(await action(owner, 'orderStatus', { orderId: foreign.rows[0].id }), 404, 'NOT_FOUND')
  })

  it('answers a restricted cashier state with false flags and no order data, and refuses order status', async () => {
    const owner = await login(OWNER.email)
    await bindContext(owner)
    const state = await openState(owner)
    const burger = menuItem(state, 'Burger')
    const create = await action(owner, 'orderCreate', {
      orderType: 'takeaway', items: [{ itemId: burger.id, quantity: 1 }],
    })
    expect(create.status).toBe(200)
    const order = await create.json() as RestaurantOrderView

    const cashier = await seedMember({ email: uniqueEmail('cashier'), role: 'cashier', branchIds: [BETA.branchId] })
    const cashierToken = await login(cashier.email)
    await bindContext(cashierToken)
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'cashier', 'takeRestaurantOrders', false)`, [BETA.id])

    // The state keeps the live flags but strips the order types and every order record.
    const restricted = await openState(cashierToken)
    expect(restricted.permissions).toEqual({ takeOrders: false, manageKitchen: false, split: true })
    expect(restricted.orderTypes).toEqual([])
    expect(restricted.openOrders).toEqual([])

    // The read-only order status is behind the same live permission and writes nothing.
    await expectError(await action(cashierToken, 'orderStatus', { orderId: order.orderId }), 403, 'FORBIDDEN')
    expect(await sharedCounts()).toMatchObject({ orders: 1, orderItems: 1 })
  })

  it('refuses a cashier delivery dispatch without manageRestaurantOrders and leaves the delivery pending', async () => {
    const owner = await login(OWNER.email)
    await bindContext(owner)
    const state = await openState(owner)
    const burger = menuItem(state, 'Burger')
    const created = await action(owner, 'orderCreate', {
      orderType: 'delivery', items: [{ itemId: burger.id, quantity: 1 }],
      deliveryAddress: 'Block 4, Street 12', deliveryPhone: '55500001',
    })
    expect(created.status).toBe(200)
    const order = await created.json() as RestaurantOrderView

    // The cashier takes orders but never dispatches the driver (web [id] route rule).
    const cashier = await seedMember({ email: uniqueEmail('cashier'), role: 'cashier', branchIds: [BETA.branchId] })
    const cashierToken = await login(cashier.email)
    await bindContext(cashierToken)
    expect((await openState(cashierToken)).permissions).toMatchObject({ takeOrders: true, manageKitchen: false })
    await expectError(await action(cashierToken, 'deliveryUpdate', {
      orderId: order.orderId, deliveryStatus: 'dispatched',
    }), 403, 'FORBIDDEN')
    expect((await storedOrder(order.orderId)).delivery_status).toBe('pending')

    // The authorized station (the owner) dispatches the same delivery.
    const dispatched = await action(owner, 'deliveryUpdate', { orderId: order.orderId, deliveryStatus: 'dispatched' })
    expect(dispatched.status).toBe(200)
    expect((await storedOrder(order.orderId)).delivery_status).toBe('dispatched')
  })

  it('refuses a non-dine-in order that names a table without persisting any effect', async () => {
    const token = await login(OWNER.email)
    await bindContext(token)
    const state = await openState(token)
    const burger = menuItem(state, 'Burger')
    const t1 = tableId(state, 'T1')
    const before = await sharedCounts()

    await expectError(await action(token, 'orderCreate', {
      orderType: 'takeaway', tableId: t1, items: [{ itemId: burger.id, quantity: 1 }],
    }), 400, 'INVALID_REQUEST')
    await expectError(await action(token, 'orderCreate', {
      orderType: 'delivery', tableId: t1, items: [{ itemId: burger.id, quantity: 1 }],
      deliveryAddress: 'Block 4, Street 12',
    }), 400, 'INVALID_REQUEST')

    // No order, line or table claim was written.
    expect(await sharedCounts()).toEqual(before)
    expect(await storedTable(t1)).toEqual({ status: 'available', current_order_id: null })
  })
})
