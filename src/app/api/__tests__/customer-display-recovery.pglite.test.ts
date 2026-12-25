/** @jest-environment node */
/**
 * Station 021 Slice 4 Batch 4D (T079) — guest snapshot recovery tests.
 *
 * Exercises the real `GET /api/customer-display/snapshot` route against a
 * migrated PGlite database for:
 *   - current-state replacement after a disconnected period (AC-058, AC-111);
 *   - idempotent, read-only repeated polls with the same cursor (AC-059);
 *   - revocation, branch disable and reassignment while offline (AC-028, AC-060);
 *   - neutral 503 configuration refusal and recovery (AC-106);
 *   - stateless fresh-request recovery across a simulated server restart (AC-111).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { withTenant } from '@/lib/db/tenant-context'
import { assertGuestBoard, commercialSnapshot } from '@/lib/db/test-support/customer-display-assertions'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { restaurantOrders } from '@/lib/db/schema'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { kitchenProjection, prepareTicket } from '@/lib/pos/restaurant-kitchen'
import { guestRefusal } from '@/lib/restaurant/customer-display/contracts'
import {
  CustomerDisplayCollectionError,
  recordCashierCollection,
} from '@/lib/restaurant/customer-display/collection'
import {
  activateDisplayPairing,
  reassignCustomerDisplay,
  registerCustomerDisplay,
  revokeCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

let pg: PGlite

type SqlObservation = {
  sawSetLocalAppUser: boolean
  sawRepeatableRead: boolean
  sawReadOnly: boolean
  sawReset: boolean
  sawWrite: boolean
}

let sqlObservation: SqlObservation = {
  sawSetLocalAppUser: false,
  sawRepeatableRead: false,
  sawReadOnly: false,
  sawReset: false,
  sawWrite: false,
}

function resetSqlObservation(): void {
  sqlObservation = {
    sawSetLocalAppUser: false,
    sawRepeatableRead: false,
    sawReadOnly: false,
    sawReset: false,
    sawWrite: false,
  }
}

// Observe SQL statement kinds only (boolean flags); never retain query strings or parameters.
function recordSqlStatement(queryOrText: string | { text: string }): void {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  if (/^\s*set\s+local\s+role\s+app_user(?:\s|;|$)/i.test(text)) {
    sqlObservation.sawSetLocalAppUser = true
  }
  if (/^\s*(?:begin|start\s+transaction|set\s+transaction)\b[\s\S]*\bisolation\s+level\s+repeatable\s+read\b/i.test(text)) {
    sqlObservation.sawRepeatableRead = true
  }
  if (/^\s*(?:begin|start\s+transaction|set\s+transaction)\b[\s\S]*\bread\s+only\b/i.test(text)) {
    sqlObservation.sawReadOnly = true
  }
  if (/^\s*reset\b/i.test(text)) {
    sqlObservation.sawReset = true
  }
  if (/^\s*(?:insert|update|delete|merge|truncate|alter|drop|create)\b/i.test(text)) {
    sqlObservation.sawWrite = true
  }
}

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
          ) => {
            recordSqlStatement(queryOrText)
            return client.query(queryOrText, values)
          },
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => {
        recordSqlStatement(queryOrText)
        return (await base.connect()).query(queryOrText, values)
      },
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { GET as getDisplaySnapshot } from '@/app/api/customer-display/snapshot/route'

jest.setTimeout(120000)

const SNAPSHOT_PATH = '/api/customer-display/snapshot'
const DISPLAY_COOKIE_NAME = 'pospay_customer_display'
const CURSOR_HEADER = 'x-customer-display-cursor'
const EMPLOYEE_COOKIE_NAMES = [
  'company-session',
  'account-session',
  'company-auth.callback-url',
  'company-auth.csrf-token',
  'company-auth.pkce.code_verifier',
  'account-auth.callback-url',
  'account-auth.csrf-token',
  'account-auth.pkce.code_verifier',
] as const

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type PortionStatus = 'pending' | 'preparing' | 'ready' | 'cancelled' | 'served'
type OrderLineSpec = { quantity: number; unitPrice: string }
type OrderBatchSpec = {
  batchNo: number
  status: PortionStatus
  createdAt: string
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
  lines: readonly OrderLineSpec[]
  batches?: readonly OrderBatchSpec[]
}
type IssuedDisplay = {
  displayId: string
  branchId: string
  label: string
  deviceRevision: number
  pairing: string
  pairingDigest: string
  credential: string
  credentialDigest: string
}

let fixture: Fixture
let branchSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
const syntheticKey = () => randomBytes(32).toString('base64')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function containsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some(needle => needle.length > 0 && haystack.includes(needle))
}

// Fail with a boolean only so raw credentials, cookies, tokens, digests, or keys never print.
function assertNonePresent(haystack: string, forbidden: readonly string[]): void {
  expect(containsAny(haystack, forbidden)).toBe(false)
}

function assertPrivateNoStore(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
}

function assertNoDisplayOrEmployeeSetCookie(response: Response): void {
  const cookieNames = response.headers.getSetCookie().map(header => {
    const firstPair = header.split(';', 1)[0] ?? ''
    const eqIdx = firstPair.indexOf('=')
    return (eqIdx === -1 ? firstPair : firstPair.slice(0, eqIdx)).trim()
  })
  const forbidden = new Set<string>([DISPLAY_COOKIE_NAME, ...EMPLOYEE_COOKIE_NAMES])
  expect(cookieNames.some(name => forbidden.has(name))).toBe(false)
}

function assertGuestSuccessHeaders(response: Response): void {
  assertPrivateNoStore(response)
  assertNoDisplayOrEmployeeSetCookie(response)
}

function expectReadOnlyRequestObservation(): void {
  expect(sqlObservation).toEqual({
    sawSetLocalAppUser: true,
    sawRepeatableRead: true,
    sawReadOnly: true,
    sawReset: false,
    sawWrite: false,
  })
}

function displaySecrets(display: IssuedDisplay): string[] {
  return [display.pairing, display.pairingDigest, display.credential, display.credentialDigest]
}

function snapshotRequest(
  options: {
    credential?: string
    cursor?: string
    query?: string
    extraHeaders?: Record<string, string>
  } = {},
): NextRequest {
  const { credential, cursor, query = '', extraHeaders = {} } = options
  const headers = new Headers(extraHeaders)
  if (cursor !== undefined) headers.set(CURSOR_HEADER, cursor)
  if (credential !== undefined) {
    const existing = headers.get('cookie')
    const displayCookie = DISPLAY_COOKIE_NAME + '=' + credential
    headers.set('cookie', existing ? existing + '; ' + displayCookie : displayCookie)
  }
  return new NextRequest('http://localhost' + SNAPSHOT_PATH + query, {
    method: 'GET',
    headers,
  })
}

async function expectGuestRefusalResponse(
  response: Response,
  expectedStatus: 401 | 503,
  expectedCode: 'CUSTOMER_DISPLAY_UNAUTHORIZED' | 'CUSTOMER_DISPLAY_UNAVAILABLE',
  secrets: readonly string[],
): Promise<void> {
  expect(response.status).toBe(expectedStatus)
  assertPrivateNoStore(response)
  expect(response.headers.getSetCookie()).toEqual([])
  const raw = (await response.json()) as unknown
  expect(guestRefusal.parse(raw)).toStrictEqual({
    status: expectedStatus,
    code: expectedCode,
    error: expectedCode,
  })
  expect(raw).toStrictEqual({
    status: expectedStatus,
    code: expectedCode,
    error: expectedCode,
  })
  assertNonePresent(JSON.stringify(raw), secrets)
  assertNonePresent(JSON.stringify([...response.headers.entries()]), secrets)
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

async function createEnabledBranch(
  tenantId: string,
  ownerId: string,
  orderTypes: readonly RestaurantOrderType[] = ['takeaway'],
): Promise<{ branchId: string; code: string }> {
  const code = 'CDR' + String(++branchSequence).padStart(4, '0')
  const existing = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(existing.rows.length).toBe(1)
  const activity = existing.rows[0]
  if (!activity) throw new Error(`Missing restaurant activity for tenant ${tenantId}`)

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, 'kds')`,
    [branchId, tenantId, activity.id, code, code],
  )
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
  return { branchId, code }
}

async function issueActivatedDisplay(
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
    branchId,
    label,
    deviceRevision: activated.display.deviceRevision,
    pairing: issued.pairing,
    pairingDigest: sha256Hex(issued.pairing),
    credential: activated.credential,
    credentialDigest: sha256Hex(activated.credential),
  }
}

async function seedOrder(options: SeedOrderOptions) {
  const {
    tenantId,
    branchId,
    orderNo,
    orderType = 'takeaway',
    status = 'open',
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
       (id, tenant_id, branch_id, table_id, order_no, order_type, status)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [orderId, tenantId, branchId, tableId, orderNo, orderType, status],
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
  const allocationIds: string[] = []
  for (const batch of batches) {
    const batchId = randomUUID()
    batchIds.push(batchId)
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz)`,
      [batchId, tenantId, orderId, batch.batchNo, batch.status, batch.createdAt],
    )
    for (const allocation of batch.items) {
      const allocationId = randomUUID()
      allocationIds.push(allocationId)
      const lineId = lineIds[allocation.lineIndex]
      if (!lineId) throw new Error('Kitchen allocation line index out of range')
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          allocationId,
          tenantId,
          batchId,
          lineId,
          allocation.submittedQuantity,
          allocation.status,
        ],
      )
    }
  }
  return { orderId, lineIds, batchIds, allocationIds }
}

async function syncReadiness(
  tenantId: string,
  actorId: string,
  branchId: string,
  orderId: string,
): Promise<void> {
  await withTenant(asUser(tenantId, actorId), db =>
    syncOrderReadiness(db, tenantId, branchId, orderId),
  )
}

async function readinessRevision(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<string> {
  const result = await pg.query<{ preparation_revision: string }>(
    `select preparation_revision::text as preparation_revision
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  const revision = result.rows[0]?.preparation_revision
  if (!revision) throw new Error(`Missing readiness row for order ${orderId}`)
  return revision
}

async function createScopedActor(
  tenantId: string,
  branchId: string,
  role: string,
): Promise<string> {
  const label = `${role}-${randomUUID()}`
  const result = await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, $2, $3, 'fixture', $4, 'scoped')
     returning id::text as id`,
    [tenantId, label, `${label}@display.test`, role],
  )
  const id = result.rows[0]?.id
  if (!id) throw new Error(`Could not create ${role} actor`)
  await pg.query(
    `insert into user_scopes (tenant_id, user_id, branch_id)
     values ($1, $2, $3)`,
    [tenantId, id, branchId],
  )
  return id
}

async function collectOrder(
  tenantId: string,
  branchId: string,
  actorId: string,
  orderId: string,
  expectedPreparationRevision: string,
) {
  try {
    return await withTenant(asUser(tenantId, actorId), db =>
      recordCashierCollection(db, {
        tenantId,
        branchId,
        orderId,
        actorUserId: actorId,
        expectedPreparationRevision,
        paymentChecked: true,
      }),
    )
  } catch (error) {
    if (error instanceof CustomerDisplayCollectionError) {
      throw new Error(`Collection refused: ${error.status} ${error.code}`)
    }
    throw error
  }
}

async function prepareAllReady(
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

async function tenantState(tenantId: string) {
  const [policies, displays, readiness, collections, collectionItems, orders, batches, allocations, audits] =
    await Promise.all([
      pg.query(
        `select branch_id::text, enabled, order_types, revision::text, authorization_generation::text, updated_by::text
           from restaurant_customer_display_policies
          where tenant_id = $1
          order by branch_id`,
        [tenantId],
      ),
      pg.query(
        `select id::text, branch_id::text, authorization_generation::text, device_revision::text,
                credential_digest, pairing_digest, pairing_expires_at::text, paired_at::text,
                expires_at::text, revoked_at::text, revoked_by::text
           from restaurant_customer_displays
          where tenant_id = $1
          order by branch_id, id`,
        [tenantId],
      ),
      pg.query(
        `select branch_id::text, order_id::text, preparation_revision::text, ready_cycle::text,
                ready_since::text, coverage_digest
           from restaurant_customer_display_readiness
          where tenant_id = $1
          order by branch_id, order_id`,
        [tenantId],
      ),
      pg.query(
        `select id::text, branch_id::text, order_id::text, handed_by::text, handed_at::text,
                source, coverage_digest, preparation_revision::text, payment_checked
           from restaurant_customer_collections
          where tenant_id = $1
          order by id`,
        [tenantId],
      ),
      pg.query(
        `select branch_id::text, order_id::text, collection_id::text, kitchen_order_id::text,
                kitchen_order_item_id::text, restaurant_order_item_id::text, covered_quantity
           from restaurant_customer_collection_items
          where tenant_id = $1
          order by collection_id, kitchen_order_item_id`,
        [tenantId],
      ),
      pg.query(
        `select id::text, branch_id::text, order_no, status
           from restaurant_orders
          where tenant_id = $1
          order by id`,
        [tenantId],
      ),
      pg.query(
        `select id::text, restaurant_order_id::text, batch_no, status, left_screen_at::text,
                offline_handoff, offline_delivery_required
           from kitchen_orders
          where tenant_id = $1
          order by id`,
        [tenantId],
      ),
      pg.query(
        `select id::text, kitchen_order_id::text, restaurant_order_item_id::text, submitted_quantity, status
           from kitchen_order_items
          where tenant_id = $1
          order by id`,
        [tenantId],
      ),
      pg.query(
        `select id::text, user_id::text, action::text, entity_type, entity_id::text, metadata
           from activity_logs
          where tenant_id = $1
          order by id`,
        [tenantId],
      ),
    ])
  return {
    policies: policies.rows,
    displays: displays.rows,
    readiness: readiness.rows,
    collections: collections.rows,
    collectionItems: collectionItems.rows,
    orders: orders.rows,
    batches: batches.rows,
    allocations: allocations.rows,
    audits: audits.rows,
  }
}

async function dbSnapshot() {
  return {
    a: await tenantState(fixture.a.tenantId),
    b: await tenantState(fixture.b.tenantId),
    commercialA: await commercialSnapshot(pg, fixture.a.tenantId),
    commercialB: await commercialSnapshot(pg, fixture.b.tenantId),
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

beforeEach(() => {
  jest.clearAllMocks()
  resetSqlObservation()
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue(null)
})

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

describe('customer display recovery (PGlite, T079)', () => {
  it('replaces a disconnected board with current state on reconnect and silently baselines removed orders (AC-058, AC-111)', async () => {
    const tenantId = fixture.a.tenantId
    const ownerId = fixture.roles[0].owner
    const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])

    const orderA = await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-710001',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-22T10:00:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const orderB = await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-710002',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T10:01:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Reconnect Board')
    const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']

    resetSqlObservation()
    const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expectReadOnlyRequestObservation()
    expect(baselineResponse.status).toBe(200)
    assertGuestSuccessHeaders(baselineResponse)
    const baseline = assertGuestBoard((await baselineResponse.json()) as unknown)
    expect(baseline.preparing).toEqual(['RO-710001'])
    expect(baseline.ready).toEqual(['RO-710002'])
    expect(baseline.announcements).toEqual([])

    // While the display is disconnected: cancel RO-A, collect RO-B by cashier,
    // add RO-C ready and submit RO-D preparing.
    await pg.query(
      "update restaurant_orders set status='cancelled' where tenant_id=$1 and id=$2",
      [tenantId, orderA.orderId],
    )
    await syncReadiness(tenantId, ownerId, branch.branchId, orderB.orderId)
    const revision = await readinessRevision(tenantId, branch.branchId, orderB.orderId)
    const cashierId = await createScopedActor(tenantId, branch.branchId, 'cashier')
    const collected = await collectOrder(tenantId, branch.branchId, cashierId, orderB.orderId, revision)
    expect(collected.result.pickedUp).toBe(true)

    await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-710003',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T10:02:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-710004',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-22T10:03:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })

    // Reconnect with no cursor header (simulating a lost continuity / >30s cutoff).
    const beforeReconnect = await dbSnapshot()
    resetSqlObservation()
    const reconnectResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expectReadOnlyRequestObservation()
    expect(reconnectResponse.status).toBe(200)
    assertGuestSuccessHeaders(reconnectResponse)
    const reconnectRaw = (await reconnectResponse.json()) as unknown
    const reconnectBoard = assertGuestBoard(reconnectRaw)
    expect(reconnectBoard.preparing).toEqual(['RO-710004'])
    expect(reconnectBoard.ready).toEqual(['RO-710003'])
    expect(reconnectBoard.announcements).toEqual([])
    assertNonePresent(JSON.stringify(reconnectRaw), [...secrets, 'RO-710001', 'RO-710002'])
    expect(await dbSnapshot()).toEqual(beforeReconnect)
    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it('keeps repeated polls with the same returned cursor idempotent and read-only (AC-059)', async () => {
    const tenantId = fixture.a.tenantId
    const ownerId = fixture.roles[0].owner
    const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
    const order = await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-720001',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-22T11:00:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Replay Board')
    const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']

    await syncReadiness(tenantId, ownerId, branch.branchId, order.orderId)
    resetSqlObservation()
    const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expectReadOnlyRequestObservation()
    expect(baselineResponse.status).toBe(200)
    assertGuestSuccessHeaders(baselineResponse)
    const baseline = assertGuestBoard((await baselineResponse.json()) as unknown)
    expect(baseline.preparing).toEqual(['RO-720001'])
    expect(baseline.ready).toEqual([])
    expect(baseline.announcements).toEqual([])
    const baselineCursor = baseline.cursor

    await prepareAllReady(tenantId, ownerId, order.orderId, order.batchIds[0])
    resetSqlObservation()
    const announceResponse = await getDisplaySnapshot(
      snapshotRequest({ credential: display.credential, cursor: baselineCursor }),
    )
    expectReadOnlyRequestObservation()
    expect(announceResponse.status).toBe(200)
    assertGuestSuccessHeaders(announceResponse)
    const announceRaw = (await announceResponse.json()) as unknown
    const announced = assertGuestBoard(announceRaw)
    expect(announced.ready).toEqual(['RO-720001'])
    expect(announced.announcements).toEqual(['RO-720001'])
    const returnedCursor = announced.cursor
    expect(returnedCursor === baselineCursor).toBe(false)
    assertNonePresent(JSON.stringify(announceRaw), secrets)

    // Repeated polls with the same returned cursor stay silent and write nothing.
    for (let poll = 0; poll < 2; poll += 1) {
      const beforePoll = await dbSnapshot()
      resetSqlObservation()
      const repeatedResponse = await getDisplaySnapshot(
        snapshotRequest({ credential: display.credential, cursor: returnedCursor }),
      )
      expectReadOnlyRequestObservation()
      expect(repeatedResponse.status).toBe(200)
      assertGuestSuccessHeaders(repeatedResponse)
      const repeatedRaw = (await repeatedResponse.json()) as unknown
      const repeated = assertGuestBoard(repeatedRaw)
      expect(repeated.ready).toEqual(['RO-720001'])
      expect(repeated.preparing).toEqual([])
      expect(repeated.announcements).toEqual([])
      assertNonePresent(JSON.stringify(repeatedRaw), secrets)
      expect(await dbSnapshot()).toEqual(beforePoll)
    }
    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it('restores current work across fresh requests after a server restart without in-memory sessions (AC-111)', async () => {
    const tenantId = fixture.a.tenantId
    const ownerId = fixture.roles[0].owner
    const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
    const order = await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-730001',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-22T12:00:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Restart Board')
    const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']

    await syncReadiness(tenantId, ownerId, branch.branchId, order.orderId)
    const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expect(baselineResponse.status).toBe(200)
    const baseline = assertGuestBoard((await baselineResponse.json()) as unknown)
    expect(baseline.preparing).toEqual(['RO-730001'])
    const beforeCursor = baseline.cursor

    await prepareAllReady(tenantId, ownerId, order.orderId, order.batchIds[0])

    // A brand-new request object with the same display cookie and cursor works
    // without any server-side session map: the cursor alone carries continuity.
    resetSqlObservation()
    const restartResponse = await getDisplaySnapshot(
      snapshotRequest({ credential: display.credential, cursor: beforeCursor }),
    )
    expectReadOnlyRequestObservation()
    expect(restartResponse.status).toBe(200)
    assertGuestSuccessHeaders(restartResponse)
    const restartRaw = (await restartResponse.json()) as unknown
    const restarted = assertGuestBoard(restartRaw)
    expect(restarted.ready).toEqual(['RO-730001'])
    expect(restarted.announcements).toEqual(['RO-730001'])
    const afterCursor = restarted.cursor
    assertNonePresent(JSON.stringify(restartRaw), secrets)

    // A second fresh request with the returned cursor repeats the same current
    // state silently and performs zero database writes.
    const beforeRepeat = await dbSnapshot()
    resetSqlObservation()
    const repeatResponse = await getDisplaySnapshot(
      snapshotRequest({ credential: display.credential, cursor: afterCursor }),
    )
    expectReadOnlyRequestObservation()
    expect(repeatResponse.status).toBe(200)
    const repeated = assertGuestBoard((await repeatResponse.json()) as unknown)
    expect(repeated.ready).toEqual(['RO-730001'])
    expect(repeated.announcements).toEqual([])
    expect(await dbSnapshot()).toEqual(beforeRepeat)

    // A fresh request without a cursor restores current state with a silent baseline.
    resetSqlObservation()
    const noCursorResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expectReadOnlyRequestObservation()
    expect(noCursorResponse.status).toBe(200)
    const noCursor = assertGuestBoard((await noCursorResponse.json()) as unknown)
    expect(noCursor.ready).toEqual(['RO-730001'])
    expect(noCursor.announcements).toEqual([])
    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it('refuses revoked, disabled and reassigned displays with neutral 401 and zero cookies or orders (AC-028, AC-060)', async () => {
    const tenantId = fixture.a.tenantId
    const ownerId = fixture.roles[0].owner
    const branchA = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
    const branchB = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
    const branchC = await createEnabledBranch(tenantId, ownerId, ['takeaway'])

    await seedOrder({
      tenantId,
      branchId: branchA.branchId,
      orderNo: 'RO-740001',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-22T13:00:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    await seedOrder({
      tenantId,
      branchId: branchB.branchId,
      orderNo: 'RO-740002',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T13:01:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    await seedOrder({
      tenantId,
      branchId: branchC.branchId,
      orderNo: 'RO-740003',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-22T13:02:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })

    const display1 = await issueActivatedDisplay(tenantId, ownerId, branchA.branchId, 'Revoke Target')
    const display2 = await issueActivatedDisplay(tenantId, ownerId, branchA.branchId, 'Disable Peer')
    const display3 = await issueActivatedDisplay(tenantId, ownerId, branchC.branchId, 'Reassign Source')
    const baseSecrets = [
      ...displaySecrets(display1),
      ...displaySecrets(display2),
      ...displaySecrets(display3),
      process.env.CUSTOMER_DISPLAY_KEY ?? '',
      tenantId,
      branchA.branchId,
      branchB.branchId,
      branchC.branchId,
      display1.displayId,
      display2.displayId,
      display3.displayId,
    ]
    const refusalSecrets = [...baseSecrets, 'RO-740001', 'RO-740002', 'RO-740003']

    for (const display of [display1, display2]) {
      const res = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
      expect(res.status).toBe(200)
      const board = assertGuestBoard((await res.json()) as unknown)
      expect(board.preparing).toEqual(['RO-740001'])
      expect(board.ready).toEqual([])
    }
    const sourceRes = await getDisplaySnapshot(snapshotRequest({ credential: display3.credential }))
    expect(sourceRes.status).toBe(200)
    const sourceBoard = assertGuestBoard((await sourceRes.json()) as unknown)
    expect(sourceBoard.preparing).toEqual(['RO-740003'])

    // Revoke display 1 while it is disconnected: only its own credential stops,
    // and its cached order is never returned.
    await withTenant(asUser(tenantId, ownerId), db =>
      revokeCustomerDisplay(db, tenantId, ownerId, display1.displayId, {
        branchId: branchA.branchId,
        expectedDeviceRevision: display1.deviceRevision,
      }),
    )
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: display1.credential })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      refusalSecrets,
    )
    const peerStillActive = await getDisplaySnapshot(snapshotRequest({ credential: display2.credential }))
    expect(peerStillActive.status).toBe(200)
    assertGuestSuccessHeaders(peerStillActive)
    const peerBoard = assertGuestBoard((await peerStillActive.json()) as unknown)
    expect(peerBoard.preparing).toEqual(['RO-740001'])
    expect(peerBoard.announcements).toEqual([])

    // Disabling branch A stops its remaining display and invalidates prior authority,
    // even after the branch is re-enabled.
    await withTenant(asUser(tenantId, ownerId), db =>
      saveDisplayPolicy(
        db,
        tenantId,
        ownerId,
        updateDisplayPolicy.parse({
          branchId: branchA.branchId,
          enabled: false,
          orderTypes: ['takeaway'],
          expectedRevision: 1,
        }),
      ),
    )
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: display2.credential })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      refusalSecrets,
    )
    await withTenant(asUser(tenantId, ownerId), db =>
      saveDisplayPolicy(
        db,
        tenantId,
        ownerId,
        updateDisplayPolicy.parse({
          branchId: branchA.branchId,
          enabled: true,
          orderTypes: ['takeaway'],
          expectedRevision: 2,
        }),
      ),
    )
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: display2.credential })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      refusalSecrets,
    )

    // Reassigning display 3 to branch B invalidates its old A-branch credential;
    // the newly activated credential sees branch B state only.
    const reassigned = await withTenant(asUser(tenantId, ownerId), db =>
      reassignCustomerDisplay(db, tenantId, ownerId, display3.displayId, {
        branchId: branchC.branchId,
        targetBranchId: branchB.branchId,
        expectedDeviceRevision: display3.deviceRevision,
      }),
    )
    const activated = await activateDisplayPairing(reassigned.pairing)
    if (!activated) throw new Error('Expected reassigned pairing activation to succeed')
    const movedSecrets = [
      reassigned.pairing,
      sha256Hex(reassigned.pairing),
      activated.credential,
      sha256Hex(activated.credential),
    ]
    baseSecrets.push(...movedSecrets)
    refusalSecrets.push(...movedSecrets)
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: display3.credential })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      refusalSecrets,
    )
    const movedResponse = await getDisplaySnapshot(snapshotRequest({ credential: activated.credential }))
    expect(movedResponse.status).toBe(200)
    assertGuestSuccessHeaders(movedResponse)
    const movedRaw = (await movedResponse.json()) as unknown
    const movedBoard = assertGuestBoard(movedRaw)
    expect(movedBoard.preparing).toEqual([])
    expect(movedBoard.ready).toEqual(['RO-740002'])
    expect(movedBoard.announcements).toEqual([])
    assertNonePresent(JSON.stringify(movedRaw), [...baseSecrets, 'RO-740001', 'RO-740003'])
    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it('returns neutral 503 without configuration leakage while display key or app role is unavailable and recovers after restore (AC-106)', async () => {
    const tenantId = fixture.a.tenantId
    const ownerId = fixture.roles[0].owner
    const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
    await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo: 'RO-750001',
      lines: [{ quantity: 1, unitPrice: '3.125' }],
      batches: [{
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T14:00:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Config Guard')
    const validKey = process.env.CUSTOMER_DISPLAY_KEY
    const validRole = process.env.DATABASE_APP_ROLE
    const secrets = [
      ...displaySecrets(display),
      validKey ?? '',
      'CUSTOMER_DISPLAY_KEY',
      'DATABASE_APP_ROLE',
      'RO-750001',
    ]

    const baselineRes = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expect(baselineRes.status).toBe(200)
    const baselineBoard = assertGuestBoard((await baselineRes.json()) as unknown)
    expect(baselineBoard.ready).toEqual(['RO-750001'])
    const before = await dbSnapshot()

    try {
      delete process.env.CUSTOMER_DISPLAY_KEY
      const missingKeyRes = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
      await expectGuestRefusalResponse(missingKeyRes, 503, 'CUSTOMER_DISPLAY_UNAVAILABLE', secrets)
      expect(await dbSnapshot()).toEqual(before)

      if (validKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
      else process.env.CUSTOMER_DISPLAY_KEY = validKey
      const restoredKeyRes = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
      expect(restoredKeyRes.status).toBe(200)
      assertGuestSuccessHeaders(restoredKeyRes)
      const restoredKeyBoard = assertGuestBoard((await restoredKeyRes.json()) as unknown)
      expect(restoredKeyBoard.ready).toEqual(['RO-750001'])
      expect(restoredKeyBoard.announcements).toEqual([])

      delete process.env.DATABASE_APP_ROLE
      const missingRoleRes = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
      await expectGuestRefusalResponse(missingRoleRes, 503, 'CUSTOMER_DISPLAY_UNAVAILABLE', secrets)
      expect(await dbSnapshot()).toEqual(before)

      if (validRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = validRole
      const restoredRoleRes = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
      expect(restoredRoleRes.status).toBe(200)
      assertGuestSuccessHeaders(restoredRoleRes)
      const restoredRoleBoard = assertGuestBoard((await restoredRoleRes.json()) as unknown)
      expect(restoredRoleBoard.ready).toEqual(['RO-750001'])
      expect(restoredRoleBoard.announcements).toEqual([])
      expect(await dbSnapshot()).toEqual(before)
    } finally {
      if (validKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
      else process.env.CUSTOMER_DISPLAY_KEY = validKey
      if (validRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = validRole
    }
    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })
})
