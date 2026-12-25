/** @jest-environment node */
/**
 * Station 021 (T088, T053/T059, AC-076) — guest snapshot announcement cursor tests.
 *
 * Exercises the real `GET /api/customer-display/snapshot` route, the real
 * `syncOrderReadiness` transition writer, and real `prepareTicket` kitchen
 * transitions against a migrated PGlite database:
 *   - first authorized poll is a silent baseline (`announcements: []`);
 *   - a new Ready cycle is announced once and duplicate/lost-response retries
 *     stay read-only;
 *   - a second genuine Ready cycle (`ready_cycle` 1 -> 2) announces even when
 *     the intermediate Preparing poll was missed;
 *   - Ready ordering uses the current Ready timestamp, then public number,
 *     independently of the original submission time;
 *   - policy, device reassignment, re-pairing, and display-bound cursor checks
 *     degrade to a silent baseline;
 *   - forged/tampered/truncated/wrong-token cursors never throw, never write,
 *     and never leak secrets, while `?cursor=` still refuses with neutral 401;
 *   - 60 Ready orders stay within the opaque cursor bound.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { restaurantOrders } from '@/lib/db/schema'
import { withTenant } from '@/lib/db/tenant-context'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { kitchenProjection, prepareTicket } from '@/lib/pos/restaurant-kitchen'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { guestRefusal } from '@/lib/restaurant/customer-display/contracts'
import {
  activateDisplayPairing,
  reassignCustomerDisplay,
  registerCustomerDisplay,
  reissueDisplayPairing,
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
const OPAQUE_CURSOR_PATTERN = /^[A-Za-z0-9_-]{40,4096}$/

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type PortionStatus = 'pending' | 'preparing' | 'ready' | 'cancelled' | 'served'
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
type OrderLineSpec = {
  quantity: number
  unitPrice: string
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
let consoleCapture: ReturnType<typeof captureConsole>

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
const syntheticKey = () => randomBytes(32).toString('base64')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function tamperBase64UrlToken(token: string): string {
  const index = Math.floor(token.length / 2)
  const replacement = token[index] === 'A' ? 'B' : 'A'
  return token.slice(0, index) + replacement + token.slice(index + 1)
}

function containsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some(needle => needle.length > 0 && haystack.includes(needle))
}

// Fail with a boolean only so raw credentials, cookies, tokens, digests, or keys never print.
function assertNonePresent(haystack: string, forbidden: readonly string[]): void {
  expect(containsAny(haystack, forbidden)).toBe(false)
}

function assertGuestSuccessHeaders(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.getSetCookie().length).toBe(0)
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

function issuedSecrets(pairing: string, credential: string): string[] {
  return [pairing, sha256Hex(pairing), credential, sha256Hex(credential)]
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

function captureConsole() {
  const spies = [
    jest.spyOn(console, 'log').mockImplementation(() => undefined),
    jest.spyOn(console, 'info').mockImplementation(() => undefined),
    jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    jest.spyOn(console, 'error').mockImplementation(() => undefined),
  ]
  return {
    output: () => JSON.stringify(spies.flatMap(spy => spy.mock.calls)),
    restore: () => {
      for (const spy of spies) spy.mockRestore()
    },
  }
}

function cursorDecodedText(cursor: string): string {
  return Buffer.from(cursor, 'base64url').toString('utf8')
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
  const [menuItem] = result.rows
  itemByTenant.set(tenantId, menuItem)
  return menuItem
}

async function createEnabledBranch(
  tenantId: string,
  ownerId: string,
  orderTypes: readonly RestaurantOrderType[] = ['takeaway'],
): Promise<{ branchId: string; code: string }> {
  const code = 'CDAN' + String(++branchSequence).padStart(4, '0')
  const existing = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(existing.rows.length).toBe(1)
  const [activity] = existing.rows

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
      `insert into restaurant_tables (id, tenant_id, name, area, status, server_id)
       values ($1, $2, $3, $4, 'occupied', $5)`,
      [tableId, tenantId, 'T-' + orderNo.slice(-6) + '-' + tableId.slice(0, 4), null, null],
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
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price, modifiers, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [
        lineId,
        tenantId,
        orderId,
        menuItem.id,
        menuItem.name,
        line.quantity,
        line.unitPrice,
        JSON.stringify([]),
        null,
      ],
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
      const lineId = lineIds[allocation.lineIndex]
      if (!lineId) throw new Error('Kitchen allocation line index out of range')
      const allocationId = randomUUID()
      allocationIds.push(allocationId)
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

  return { orderId, tableId, lineIds, batchIds, allocationIds }
}

async function insertUnsentLine(tenantId: string, orderId: string, unitPrice: string): Promise<string> {
  const menuItem = await tenantMenuItem(tenantId)
  const lineId = randomUUID()
  await pg.query(
    `insert into restaurant_order_items
       (id, tenant_id, order_id, item_id, item_name, quantity, unit_price, modifiers, notes)
     values ($1, $2, $3, $4, $5, 1, $6, '[]'::jsonb, null)`,
    [lineId, tenantId, orderId, menuItem.id, menuItem.name, unitPrice],
  )
  return lineId
}

async function insertKitchenBatch(options: {
  tenantId: string
  orderId: string
  batchId: string
  batchNo: number
  status: PortionStatus
  createdAt: string
  lineId: string
  submittedQuantity: number
  itemStatus: PortionStatus
}): Promise<string> {
  const allocationId = randomUUID()
  await pg.query(
    `insert into kitchen_orders
       (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz)`,
    [options.batchId, options.tenantId, options.orderId, options.batchNo, options.status, options.createdAt],
  )
  await pg.query(
    `insert into kitchen_order_items
       (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      allocationId,
      options.tenantId,
      options.batchId,
      options.lineId,
      options.submittedQuantity,
      options.itemStatus,
    ],
  )
  return allocationId
}

async function seedReadinessRow(options: {
  tenantId: string
  branchId: string
  orderId: string
  readyCycle: number
  readySince: string
}): Promise<void> {
  await pg.query(
    `insert into restaurant_customer_display_readiness
       (tenant_id, branch_id, order_id, preparation_revision, ready_cycle, ready_since, coverage_digest)
     values ($1, $2, $3, 1, $4, $5::timestamptz, repeat('a', 64))`,
    [options.tenantId, options.branchId, options.orderId, options.readyCycle, options.readySince],
  )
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

async function readReadinessRow(tenantId: string, branchId: string, orderId: string) {
  const result = await pg.query<{
    preparation_revision: string
    ready_cycle: string
    ready_since: string | null
    coverage_digest: string
  }>(
    `select preparation_revision::text as preparation_revision,
            ready_cycle::text as ready_cycle,
            ready_since::text as ready_since,
            coverage_digest
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  expect(result.rows.length).toBe(1)
  return result.rows[0]
}

function expectSameReadinessRow(
  actual: Awaited<ReturnType<typeof readReadinessRow>>,
  expected: Awaited<ReturnType<typeof readReadinessRow>>,
): void {
  expect(actual.preparation_revision).toBe(expected.preparation_revision)
  expect(actual.ready_cycle).toBe(expected.ready_cycle)
  expect(actual.ready_since === expected.ready_since).toBe(true)
  expect(actual.coverage_digest === expected.coverage_digest).toBe(true)
}

async function markTicketAllReady(
  tenantId: string,
  actorId: string,
  orderId: string,
  batchId: string,
): Promise<void> {
  await withTenant(asUser(tenantId, actorId), async db => {
    const [parent] = await db
      .select()
      .from(restaurantOrders)
      .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, orderId)))
      .limit(1)
    if (!parent) throw new Error('Order not found for kitchen preparation')
    const projection = await kitchenProjection(db, parent, true, true)
    const batch = projection.kitchenOrders.find(entry => entry.id === batchId)
    if (!batch) throw new Error('Kitchen batch not found for preparation')
    const outcome = await prepareTicket(db, projection, batch, 'all_ready')
    expect(outcome.outcome).toBe('complete')
  })
}

async function expectGuestUnauthorized(response: Response, secrets: readonly string[]): Promise<void> {
  expect(response.status).toBe(401)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.getSetCookie().length).toBe(0)
  const raw = (await response.json()) as unknown
  expect(guestRefusal.parse(raw)).toStrictEqual({
    status: 401,
    code: 'CUSTOMER_DISPLAY_UNAUTHORIZED',
    error: 'CUSTOMER_DISPLAY_UNAUTHORIZED',
  })
  assertNonePresent(JSON.stringify(raw), secrets)
  assertNonePresent(JSON.stringify([...response.headers.entries()]), secrets)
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
  consoleCapture = captureConsole()
})

afterEach(() => {
  consoleCapture.restore()
})

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

it('returns a silent baseline for an existing Ready order and reads inside the restricted read-only transaction', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const order = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T09:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await syncReadiness(tenantId, ownerId, branch.branchId, order.orderId)
  const readiness = await readReadinessRow(tenantId, branch.branchId, order.orderId)
  expect(readiness.ready_cycle).toBe('1')
  expect(readiness.ready_since).not.toBeNull()

  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Baseline Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    order.orderId,
    ...order.lineIds,
    ...order.batchIds,
    ...order.allocationIds,
  ]

  resetSqlObservation()
  const response = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expectReadOnlyRequestObservation()
  expect(sqlObservation.sawSetLocalAppUser).toBe(true)
  expect(sqlObservation.sawRepeatableRead).toBe(true)
  expect(sqlObservation.sawReadOnly).toBe(true)
  expect(sqlObservation.sawWrite).toBe(false)
  expect(response.status).toBe(200)
  assertGuestSuccessHeaders(response)
  expect(authWithCompany).not.toHaveBeenCalled()

  const raw = (await response.json()) as unknown
  const board = assertGuestBoard(raw)
  expect(board.ready).toEqual(['RO-000042'])
  expect(board.preparing).toEqual([])
  expect(board.announcements).toEqual([])
  expect(OPAQUE_CURSOR_PATTERN.test(board.cursor)).toBe(true)
  assertNonePresent(JSON.stringify(raw), [...secrets, ...internalIds])
  assertNonePresent(cursorDecodedText(board.cursor), [...secrets, ...internalIds, 'RO-000042'])
  assertNonePresent(JSON.stringify([...response.headers.entries()]), secrets)
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})

it('announces a new Ready transition once, stays silent on duplicate polls, and retries a lost response safely', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const order = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T10:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Announce Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    order.orderId,
    ...order.lineIds,
    ...order.batchIds,
    ...order.allocationIds,
  ]

  resetSqlObservation()
  const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expectReadOnlyRequestObservation()
  expect(baselineResponse.status).toBe(200)
  assertGuestSuccessHeaders(baselineResponse)
  const baselineRaw = (await baselineResponse.json()) as unknown
  const baseline = assertGuestBoard(baselineRaw)
  expect(baseline.preparing).toEqual(['RO-000042'])
  expect(baseline.ready).toEqual([])
  expect(baseline.announcements).toEqual([])
  const cursorC1 = baseline.cursor
  assertNonePresent(JSON.stringify(baselineRaw), [...secrets, ...internalIds])

  await markTicketAllReady(tenantId, ownerId, order.orderId, order.batchIds[0])
  const readinessAfterReady = await readReadinessRow(tenantId, branch.branchId, order.orderId)
  expect(readinessAfterReady.ready_cycle).toBe('1')
  expect(readinessAfterReady.ready_since).not.toBeNull()

  resetSqlObservation()
  const announceResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC1 }),
  )
  expectReadOnlyRequestObservation()
  expect(announceResponse.status).toBe(200)
  assertGuestSuccessHeaders(announceResponse)
  const announceRaw = (await announceResponse.json()) as unknown
  const announced = assertGuestBoard(announceRaw)
  expect(announced.ready).toEqual(['RO-000042'])
  expect(announced.preparing).toEqual([])
  expect(announced.announcements).toEqual(['RO-000042'])
  const cursorC2 = announced.cursor
  expect(cursorC2 === cursorC1).toBe(false)
  assertNonePresent(JSON.stringify(announceRaw), [...secrets, ...internalIds])

  resetSqlObservation()
  const duplicateResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC2 }),
  )
  expectReadOnlyRequestObservation()
  expect(duplicateResponse.status).toBe(200)
  assertGuestSuccessHeaders(duplicateResponse)
  const duplicateRaw = (await duplicateResponse.json()) as unknown
  const duplicate = assertGuestBoard(duplicateRaw)
  expect(duplicate.ready).toEqual(['RO-000042'])
  expect(duplicate.announcements).toEqual([])
  const cursorC3 = duplicate.cursor
  expect(cursorC3 === cursorC2).toBe(false)
  assertNonePresent(JSON.stringify(duplicateRaw), [...secrets, ...internalIds])

  const readinessBeforeRetry = await readReadinessRow(tenantId, branch.branchId, order.orderId)
  resetSqlObservation()
  const retryResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC1 }),
  )
  expectReadOnlyRequestObservation()
  expect(sqlObservation.sawWrite).toBe(false)
  expect(retryResponse.status).toBe(200)
  assertGuestSuccessHeaders(retryResponse)
  const retryRaw = (await retryResponse.json()) as unknown
  const retried = assertGuestBoard(retryRaw)
  expect(retried.ready).toEqual(['RO-000042'])
  expect(retried.announcements).toEqual(['RO-000042'])
  assertNonePresent(JSON.stringify(retryRaw), [...secrets, ...internalIds])
  expectSameReadinessRow(await readReadinessRow(tenantId, branch.branchId, order.orderId), readinessBeforeRetry)

  expect(authWithCompany).not.toHaveBeenCalled()
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})

it('announces a genuine second Ready cycle (1 -> 2) even when the Preparing poll was missed', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const order = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T10:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await syncReadiness(tenantId, ownerId, branch.branchId, order.orderId)
  expect((await readReadinessRow(tenantId, branch.branchId, order.orderId)).ready_cycle).toBe('1')

  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Cycle Two Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    order.orderId,
    ...order.lineIds,
    ...order.batchIds,
    ...order.allocationIds,
  ]

  const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expect(baselineResponse.status).toBe(200)
  const baselineRaw = (await baselineResponse.json()) as unknown
  const baseline = assertGuestBoard(baselineRaw)
  expect(baseline.ready).toEqual(['RO-000042'])
  expect(baseline.announcements).toEqual([])
  const cursorC1 = baseline.cursor
  assertNonePresent(JSON.stringify(baselineRaw), [...secrets, ...internalIds])

  resetSqlObservation()
  const observedResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC1 }),
  )
  expectReadOnlyRequestObservation()
  expect(observedResponse.status).toBe(200)
  assertGuestSuccessHeaders(observedResponse)
  const observedRaw = (await observedResponse.json()) as unknown
  const observed = assertGuestBoard(observedRaw)
  expect(observed.ready).toEqual(['RO-000042'])
  expect(observed.announcements).toEqual([])
  const cursorC2 = observed.cursor
  assertNonePresent(JSON.stringify(observedRaw), [...secrets, ...internalIds])

  const addedLineId = await insertUnsentLine(tenantId, order.orderId, '2.000')
  await syncReadiness(tenantId, ownerId, branch.branchId, order.orderId)
  const readinessWhilePreparing = await readReadinessRow(tenantId, branch.branchId, order.orderId)
  expect(readinessWhilePreparing.ready_cycle).toBe('1')
  expect(readinessWhilePreparing.ready_since).toBeNull()

  resetSqlObservation()
  const preparingResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC2 }),
  )
  expectReadOnlyRequestObservation()
  expect(preparingResponse.status).toBe(200)
  assertGuestSuccessHeaders(preparingResponse)
  const preparingRaw = (await preparingResponse.json()) as unknown
  const preparing = assertGuestBoard(preparingRaw)
  expect(preparing.preparing).toEqual(['RO-000042'])
  expect(preparing.ready).toEqual([])
  expect(preparing.announcements).toEqual([])
  const cursorAfterPreparing = preparing.cursor
  assertNonePresent(JSON.stringify(preparingRaw), [...secrets, ...internalIds, addedLineId])

  const batchTwoId = randomUUID()
  const batchTwoAllocationId = await insertKitchenBatch({
    tenantId,
    orderId: order.orderId,
    batchId: batchTwoId,
    batchNo: 2,
    status: 'pending',
    createdAt: '2026-12-22T10:10:00.000Z',
    lineId: addedLineId,
    submittedQuantity: 1,
    itemStatus: 'pending',
  })
  await markTicketAllReady(tenantId, ownerId, order.orderId, batchTwoId)
  const readinessAfterCycleTwo = await readReadinessRow(tenantId, branch.branchId, order.orderId)
  expect(readinessAfterCycleTwo.ready_cycle).toBe('2')
  expect(readinessAfterCycleTwo.ready_since).not.toBeNull()

  resetSqlObservation()
  const cycleTwoResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorAfterPreparing }),
  )
  expectReadOnlyRequestObservation()
  expect(cycleTwoResponse.status).toBe(200)
  assertGuestSuccessHeaders(cycleTwoResponse)
  const cycleTwoRaw = (await cycleTwoResponse.json()) as unknown
  const cycleTwo = assertGuestBoard(cycleTwoRaw)
  expect(cycleTwo.ready).toEqual(['RO-000042'])
  expect(cycleTwo.announcements).toEqual(['RO-000042'])
  assertNonePresent(JSON.stringify(cycleTwoRaw), [...secrets, ...internalIds, addedLineId, batchTwoAllocationId])

  resetSqlObservation()
  const missedPreparingResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC2 }),
  )
  expectReadOnlyRequestObservation()
  expect(missedPreparingResponse.status).toBe(200)
  assertGuestSuccessHeaders(missedPreparingResponse)
  const missedPreparingRaw = (await missedPreparingResponse.json()) as unknown
  const missedPreparing = assertGuestBoard(missedPreparingRaw)
  expect(missedPreparing.ready).toEqual(['RO-000042'])
  expect(missedPreparing.announcements).toEqual(['RO-000042'])
  assertNonePresent(JSON.stringify(missedPreparingRaw), [...secrets, ...internalIds, addedLineId, batchTwoAllocationId])

  expect(authWithCompany).not.toHaveBeenCalled()
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})

it('sorts Ready orders by current Ready timestamp then public number, independent of submission time', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])

  const submittedEarlierLateReady = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000011',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T12:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedReadinessRow({
    tenantId,
    branchId: branch.branchId,
    orderId: submittedEarlierLateReady.orderId,
    readyCycle: 1,
    readySince: '2026-12-22T12:30:00.000Z',
  })

  const submittedLaterEarlyReady = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000012',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T12:05:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedReadinessRow({
    tenantId,
    branchId: branch.branchId,
    orderId: submittedLaterEarlyReady.orderId,
    readyCycle: 1,
    readySince: '2026-12-22T12:10:00.000Z',
  })

  const tieHigherNumber = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000015',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T12:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedReadinessRow({
    tenantId,
    branchId: branch.branchId,
    orderId: tieHigherNumber.orderId,
    readyCycle: 1,
    readySince: '2026-12-22T12:20:00.000Z',
  })

  const tieLowerNumber = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000014',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T12:02:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedReadinessRow({
    tenantId,
    branchId: branch.branchId,
    orderId: tieLowerNumber.orderId,
    readyCycle: 1,
    readySince: '2026-12-22T12:20:00.000Z',
  })

  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Sorting Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    submittedEarlierLateReady.orderId,
    submittedLaterEarlyReady.orderId,
    tieHigherNumber.orderId,
    tieLowerNumber.orderId,
  ]

  resetSqlObservation()
  const response = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expectReadOnlyRequestObservation()
  expect(response.status).toBe(200)
  assertGuestSuccessHeaders(response)
  const raw = (await response.json()) as unknown
  const board = assertGuestBoard(raw)
  expect(board.preparing).toEqual([])
  expect(board.ready).toEqual(['RO-000012', 'RO-000014', 'RO-000015', 'RO-000011'])
  expect(board.announcements).toEqual([])
  assertNonePresent(JSON.stringify(raw), [...secrets, ...internalIds])
  assertNonePresent(cursorDecodedText(board.cursor), [...secrets, ...internalIds, 'RO-000011', 'RO-000012', 'RO-000014', 'RO-000015'])
  assertNonePresent(consoleCapture.output(), secrets)
  expect(authWithCompany).not.toHaveBeenCalled()
  expect(logError).not.toHaveBeenCalled()
})

it('treats a policy change (AC-076) as a silent baseline and then announces later Ready transitions cleanly', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const dineInReady = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    orderType: 'dine_in',
    lines: [{ quantity: 1, unitPrice: '5.500' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T13:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedReadinessRow({
    tenantId,
    branchId: branch.branchId,
    orderId: dineInReady.orderId,
    readyCycle: 1,
    readySince: '2026-12-22T13:05:00.000Z',
  })

  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Policy Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    dineInReady.orderId,
    ...dineInReady.lineIds,
    ...dineInReady.batchIds,
    ...dineInReady.allocationIds,
  ]

  const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expect(baselineResponse.status).toBe(200)
  const baselineRaw = (await baselineResponse.json()) as unknown
  const baseline = assertGuestBoard(baselineRaw)
  expect(baseline.preparing).toEqual([])
  expect(baseline.ready).toEqual([])
  expect(baseline.announcements).toEqual([])
  const cursorC1 = baseline.cursor
  assertNonePresent(JSON.stringify(baselineRaw), [...secrets, ...internalIds])

  const saved = await withTenant(asUser(tenantId, ownerId), db =>
    saveDisplayPolicy(
      db,
      tenantId,
      ownerId,
      updateDisplayPolicy.parse({
        branchId: branch.branchId,
        enabled: true,
        orderTypes: ['takeaway', 'dine_in'],
        expectedRevision: 1,
      }),
    ),
  )
  expect(saved.revision).toBe(2)

  resetSqlObservation()
  const policyChangeResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC1 }),
  )
  expectReadOnlyRequestObservation()
  expect(policyChangeResponse.status).toBe(200)
  assertGuestSuccessHeaders(policyChangeResponse)
  const policyChangeRaw = (await policyChangeResponse.json()) as unknown
  const policyChangeBoard = assertGuestBoard(policyChangeRaw)
  expect(policyChangeBoard.preparing).toEqual([])
  expect(policyChangeBoard.ready).toEqual(['RO-000042'])
  expect(policyChangeBoard.announcements).toEqual([])
  const cursorC2 = policyChangeBoard.cursor
  expect(cursorC2 === cursorC1).toBe(false)
  assertNonePresent(JSON.stringify(policyChangeRaw), [...secrets, ...internalIds])

  const newDineIn = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000043',
    orderType: 'dine_in',
    lines: [{ quantity: 1, unitPrice: '6.250' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T13:10:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  await markTicketAllReady(tenantId, ownerId, newDineIn.orderId, newDineIn.batchIds[0])
  expect((await readReadinessRow(tenantId, branch.branchId, newDineIn.orderId)).ready_cycle).toBe('1')

  resetSqlObservation()
  const announceResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorC2 }),
  )
  expectReadOnlyRequestObservation()
  expect(announceResponse.status).toBe(200)
  assertGuestSuccessHeaders(announceResponse)
  const announceRaw = (await announceResponse.json()) as unknown
  const announced = assertGuestBoard(announceRaw)
  expect([...announced.ready].sort()).toEqual(['RO-000042', 'RO-000043'])
  expect(announced.announcements).toEqual(['RO-000043'])
  expect(announced.preparing).toEqual([])
  assertNonePresent(JSON.stringify(announceRaw), [
    ...secrets,
    ...internalIds,
    newDineIn.orderId,
    ...newDineIn.lineIds,
    ...newDineIn.batchIds,
    ...newDineIn.allocationIds,
  ])
  assertNonePresent(consoleCapture.output(), secrets)
  expect(authWithCompany).not.toHaveBeenCalled()
  expect(logError).not.toHaveBeenCalled()
})

it('invalidates prior cursors on display reassignment and re-pairing, degrading to a silent baseline', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branchA1 = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const branchA2 = await createEnabledBranch(tenantId, ownerId, ['takeaway'])

  const orderA1 = await seedOrder({
    tenantId,
    branchId: branchA1.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T14:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await syncReadiness(tenantId, ownerId, branchA1.branchId, orderA1.orderId)
  const orderA2 = await seedOrder({
    tenantId,
    branchId: branchA2.branchId,
    orderNo: 'RO-000043',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T14:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  await syncReadiness(tenantId, ownerId, branchA2.branchId, orderA2.orderId)

  const display = await issueActivatedDisplay(tenantId, ownerId, branchA1.branchId, 'Reassign Screen')
  const secrets: string[] = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branchA1.branchId,
    branchA2.branchId,
    display.displayId,
    ownerId,
    orderA1.orderId,
    orderA2.orderId,
  ]

  const baselineA1Response = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expect(baselineA1Response.status).toBe(200)
  assertGuestSuccessHeaders(baselineA1Response)
  const baselineA1Raw = (await baselineA1Response.json()) as unknown
  const baselineA1 = assertGuestBoard(baselineA1Raw)
  expect(baselineA1.ready).toEqual(['RO-000042'])
  expect(baselineA1.announcements).toEqual([])
  const cursorBeforeReassign = baselineA1.cursor
  assertNonePresent(JSON.stringify(baselineA1Raw), [...secrets, ...internalIds])

  const reassigned = await withTenant(asUser(tenantId, ownerId), db =>
    reassignCustomerDisplay(db, tenantId, ownerId, display.displayId, {
      branchId: branchA1.branchId,
      targetBranchId: branchA2.branchId,
      expectedDeviceRevision: display.deviceRevision,
    }),
  )
  const reassignedActivated = await activateDisplayPairing(reassigned.pairing)
  if (!reassignedActivated) throw new Error('Expected reassigned pairing activation to succeed')
  secrets.push(...issuedSecrets(reassigned.pairing, reassignedActivated.credential))

  resetSqlObservation()
  const preparingResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: reassignedActivated.credential }),
  )
  expectReadOnlyRequestObservation()
  expect(preparingResponse.status).toBe(200)
  assertGuestSuccessHeaders(preparingResponse)
  const preparingRaw = (await preparingResponse.json()) as unknown
  const preparingBoard = assertGuestBoard(preparingRaw)
  expect(preparingBoard.preparing).toEqual(['RO-000043'])
  expect(preparingBoard.ready).toEqual([])
  expect(preparingBoard.announcements).toEqual([])
  const cursorBeforeReady = preparingBoard.cursor
  assertNonePresent(JSON.stringify(preparingRaw), [...secrets, ...internalIds])

  await markTicketAllReady(tenantId, ownerId, orderA2.orderId, orderA2.batchIds[0])
  expect((await readReadinessRow(tenantId, branchA2.branchId, orderA2.orderId)).ready_cycle).toBe('1')

  // Positive control: the cursor captured while Preparing would announce the Ready transition.
  resetSqlObservation()
  const positiveControlResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: reassignedActivated.credential, cursor: cursorBeforeReady }),
  )
  expectReadOnlyRequestObservation()
  expect(positiveControlResponse.status).toBe(200)
  assertGuestSuccessHeaders(positiveControlResponse)
  const positiveControlRaw = (await positiveControlResponse.json()) as unknown
  const positiveControl = assertGuestBoard(positiveControlRaw)
  expect(positiveControl.ready).toEqual(['RO-000043'])
  expect(positiveControl.announcements).toEqual(['RO-000043'])
  assertNonePresent(JSON.stringify(positiveControlRaw), [...secrets, ...internalIds])

  resetSqlObservation()
  const afterReassignResponse = await getDisplaySnapshot(
    snapshotRequest({
      credential: reassignedActivated.credential,
      cursor: cursorBeforeReassign,
    }),
  )
  expectReadOnlyRequestObservation()
  expect(afterReassignResponse.status).toBe(200)
  assertGuestSuccessHeaders(afterReassignResponse)
  const afterReassignRaw = (await afterReassignResponse.json()) as unknown
  const afterReassign = assertGuestBoard(afterReassignRaw)
  expect(afterReassign.ready).toEqual(['RO-000043'])
  expect(afterReassign.preparing).toEqual([])
  expect(afterReassign.announcements).toEqual([])
  const cursorAfterReassign = afterReassign.cursor
  expect(cursorAfterReassign === cursorBeforeReassign).toBe(false)
  assertNonePresent(JSON.stringify(afterReassignRaw), [...secrets, ...internalIds])

  await expectGuestUnauthorized(
    await getDisplaySnapshot(snapshotRequest({ credential: display.credential })),
    secrets,
  )

  const reissued = await withTenant(asUser(tenantId, ownerId), db =>
    reissueDisplayPairing(db, tenantId, ownerId, display.displayId, {
      branchId: branchA2.branchId,
      expectedDeviceRevision: reassignedActivated.display.deviceRevision,
    }),
  )
  const reissuedActivated = await activateDisplayPairing(reissued.pairing)
  if (!reissuedActivated) throw new Error('Expected reissued pairing activation to succeed')
  secrets.push(...issuedSecrets(reissued.pairing, reissuedActivated.credential))

  resetSqlObservation()
  const afterRepairResponse = await getDisplaySnapshot(
    snapshotRequest({
      credential: reissuedActivated.credential,
      cursor: cursorBeforeReady,
    }),
  )
  expectReadOnlyRequestObservation()
  expect(afterRepairResponse.status).toBe(200)
  assertGuestSuccessHeaders(afterRepairResponse)
  const afterRepairRaw = (await afterRepairResponse.json()) as unknown
  const afterRepair = assertGuestBoard(afterRepairRaw)
  expect(afterRepair.ready).toEqual(['RO-000043'])
  expect(afterRepair.preparing).toEqual([])
  expect(afterRepair.announcements).toEqual([])
  expect(afterRepair.cursor === cursorBeforeReady).toBe(false)
  assertNonePresent(JSON.stringify(afterRepairRaw), [...secrets, ...internalIds])

  await expectGuestUnauthorized(
    await getDisplaySnapshot(snapshotRequest({ credential: reassignedActivated.credential })),
    secrets,
  )

  expect(authWithCompany).not.toHaveBeenCalled()
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})

it('keeps two displays on the same branch independent and treats a peer display cursor as a silent baseline (T088)', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const order = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T15:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  const displayA = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Display A')
  const displayB = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Display B')
  const secrets = [
    ...displaySecrets(displayA),
    ...displaySecrets(displayB),
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
  ]
  const internalIds = [
    tenantId,
    branch.branchId,
    displayA.displayId,
    displayB.displayId,
    ownerId,
    order.orderId,
  ]

  resetSqlObservation()
  const baselineAResponse = await getDisplaySnapshot(snapshotRequest({ credential: displayA.credential }))
  expectReadOnlyRequestObservation()
  expect(baselineAResponse.status).toBe(200)
  assertGuestSuccessHeaders(baselineAResponse)
  const baselineARaw = (await baselineAResponse.json()) as unknown
  const baselineA = assertGuestBoard(baselineARaw)
  expect(baselineA.preparing).toEqual(['RO-000042'])
  expect(baselineA.ready).toEqual([])
  expect(baselineA.announcements).toEqual([])
  const cursorA1 = baselineA.cursor
  assertNonePresent(JSON.stringify(baselineARaw), [...secrets, ...internalIds])

  resetSqlObservation()
  const baselineBResponse = await getDisplaySnapshot(snapshotRequest({ credential: displayB.credential }))
  expectReadOnlyRequestObservation()
  expect(baselineBResponse.status).toBe(200)
  assertGuestSuccessHeaders(baselineBResponse)
  const baselineBRaw = (await baselineBResponse.json()) as unknown
  const baselineB = assertGuestBoard(baselineBRaw)
  expect(baselineB.preparing).toEqual(['RO-000042'])
  expect(baselineB.ready).toEqual([])
  expect(baselineB.announcements).toEqual([])
  const cursorB1 = baselineB.cursor
  expect(cursorA1 === cursorB1).toBe(false)
  assertNonePresent(JSON.stringify(baselineBRaw), [...secrets, ...internalIds])

  await markTicketAllReady(tenantId, ownerId, order.orderId, order.batchIds[0])
  expect((await readReadinessRow(tenantId, branch.branchId, order.orderId)).ready_cycle).toBe('1')

  resetSqlObservation()
  const announceAResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: displayA.credential, cursor: cursorA1 }),
  )
  expectReadOnlyRequestObservation()
  expect(announceAResponse.status).toBe(200)
  assertGuestSuccessHeaders(announceAResponse)
  const announceARaw = (await announceAResponse.json()) as unknown
  const announcedA = assertGuestBoard(announceARaw)
  expect(announcedA.ready).toEqual(['RO-000042'])
  expect(announcedA.announcements).toEqual(['RO-000042'])
  assertNonePresent(JSON.stringify(announceARaw), [...secrets, ...internalIds])

  resetSqlObservation()
  const announceBResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: displayB.credential, cursor: cursorB1 }),
  )
  expectReadOnlyRequestObservation()
  expect(announceBResponse.status).toBe(200)
  assertGuestSuccessHeaders(announceBResponse)
  const announceBRaw = (await announceBResponse.json()) as unknown
  const announcedB = assertGuestBoard(announceBRaw)
  expect(announcedB.ready).toEqual(['RO-000042'])
  expect(announcedB.announcements).toEqual(['RO-000042'])
  assertNonePresent(JSON.stringify(announceBRaw), [...secrets, ...internalIds])

  resetSqlObservation()
  const peerCursorResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: displayB.credential, cursor: cursorA1 }),
  )
  expectReadOnlyRequestObservation()
  expect(peerCursorResponse.status).toBe(200)
  assertGuestSuccessHeaders(peerCursorResponse)
  const peerCursorRaw = (await peerCursorResponse.json()) as unknown
  const peerCursorBoard = assertGuestBoard(peerCursorRaw)
  expect(peerCursorBoard.ready).toEqual(['RO-000042'])
  expect(peerCursorBoard.announcements).toEqual([])
  assertNonePresent(JSON.stringify(peerCursorRaw), [...secrets, ...internalIds])

  expect(authWithCompany).not.toHaveBeenCalled()
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})

it('degrades tampered, forged, truncated, and wrong-token cursors to a silent baseline while ?cursor= still refuses with 401', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const order = await seedOrder({
    tenantId,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T16:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Forged Cursor Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    order.orderId,
    ...order.lineIds,
    ...order.batchIds,
    ...order.allocationIds,
  ]

  const baselineResponse = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expect(baselineResponse.status).toBe(200)
  const baselineRaw = (await baselineResponse.json()) as unknown
  const baseline = assertGuestBoard(baselineRaw)
  expect(baseline.preparing).toEqual(['RO-000042'])
  expect(baseline.announcements).toEqual([])
  const cursorBeforeReady = baseline.cursor

  await markTicketAllReady(tenantId, ownerId, order.orderId, order.batchIds[0])
  // Positive control: the cursor captured while Preparing announces the genuine Ready transition.
  const genuineResponse = await getDisplaySnapshot(
    snapshotRequest({ credential: display.credential, cursor: cursorBeforeReady }),
  )
  expect(genuineResponse.status).toBe(200)
  const genuineRaw = (await genuineResponse.json()) as unknown
  const genuine = assertGuestBoard(genuineRaw)
  expect(genuine.ready).toEqual(['RO-000042'])
  expect(genuine.announcements).toEqual(['RO-000042'])
  const cursorAfterReady = genuine.cursor

  const forgedRandom = randomBytes(96).toString('base64url')
  const invalidHeaders: ReadonlyArray<string> = [
    tamperBase64UrlToken(cursorBeforeReady),
    forgedRandom,
    cursorBeforeReady.slice(0, 44),
    cursorBeforeReady.slice(0, 39),
    display.credential,
    display.pairing,
    'not*a*valid*cursor*' + 'x'.repeat(40),
  ]

  for (const headerValue of invalidHeaders) {
    resetSqlObservation()
    const response = await getDisplaySnapshot(
      snapshotRequest({ credential: display.credential, cursor: headerValue }),
    )
    expectReadOnlyRequestObservation()
    expect(sqlObservation.sawWrite).toBe(false)
    expect(response.status).toBe(200)
    assertGuestSuccessHeaders(response)
    const raw = (await response.json()) as unknown
    const board = assertGuestBoard(raw)
    expect(board.ready).toEqual(['RO-000042'])
    expect(board.preparing).toEqual([])
    expect(board.announcements).toEqual([])
    expect(OPAQUE_CURSOR_PATTERN.test(board.cursor)).toBe(true)
    assertNonePresent(JSON.stringify(raw), [...secrets, ...internalIds])
    assertNonePresent(cursorDecodedText(board.cursor), [...secrets, ...internalIds])
    assertNonePresent(JSON.stringify([...response.headers.entries()]), secrets)
  }

  for (const query of [
    '?cursor=' + encodeURIComponent(cursorAfterReady),
    '?cursor=' + encodeURIComponent(forgedRandom),
  ]) {
    resetSqlObservation()
    const response = await getDisplaySnapshot(
      snapshotRequest({ credential: display.credential, query }),
    )
    await expectGuestUnauthorized(response, secrets)
    expect(sqlObservation.sawWrite).toBe(false)
  }

  expect(authWithCompany).not.toHaveBeenCalled()
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})

it('serves a 60-order Ready baseline silently with a bounded opaque cursor and no leaked internal identifiers', async () => {
  const tenantId = fixture.a.tenantId
  const ownerId = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantId, ownerId, ['takeaway'])
  const expectedOrderNos = Array.from(
    { length: 60 },
    (_, index) => 'RO-' + String(index + 1).padStart(6, '0'),
  )
  const seededOrders: Array<Awaited<ReturnType<typeof seedOrder>>> = []
  for (const orderNo of expectedOrderNos) {
    const order = await seedOrder({
      tenantId,
      branchId: branch.branchId,
      orderNo,
      lines: [{ quantity: 1, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-22T12:00:00.000Z',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    await seedReadinessRow({
      tenantId,
      branchId: branch.branchId,
      orderId: order.orderId,
      readyCycle: 1,
      readySince: '2026-12-22T12:30:00.000Z',
    })
    seededOrders.push(order)
  }

  const display = await issueActivatedDisplay(tenantId, ownerId, branch.branchId, 'Sixty Orders Screen')
  const secrets = [...displaySecrets(display), process.env.CUSTOMER_DISPLAY_KEY ?? '']
  const internalIds = [
    tenantId,
    branch.branchId,
    display.displayId,
    ownerId,
    ...seededOrders.flatMap(order => [
      order.orderId,
      ...order.lineIds,
      ...order.batchIds,
      ...order.allocationIds,
    ]),
  ]

  resetSqlObservation()
  const response = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expectReadOnlyRequestObservation()
  expect(sqlObservation.sawWrite).toBe(false)
  expect(response.status).toBe(200)
  assertGuestSuccessHeaders(response)
  expect(authWithCompany).not.toHaveBeenCalled()

  const raw = (await response.json()) as unknown
  const board = assertGuestBoard(raw)
  expect(board.ready).toEqual(expectedOrderNos)
  expect(board.ready).toHaveLength(60)
  expect(board.preparing).toEqual([])
  expect(board.announcements).toEqual([])
  expect(board.cursor.length).toBeLessThan(2048)
  expect(board.cursor.length).toBeLessThan(4096)
  assertNonePresent(JSON.stringify(raw), [...secrets, ...internalIds])
  assertNonePresent(cursorDecodedText(board.cursor), [...secrets, ...internalIds, ...expectedOrderNos])
  assertNonePresent(JSON.stringify([...response.headers.entries()]), secrets)
  assertNonePresent(consoleCapture.output(), secrets)
  expect(logError).not.toHaveBeenCalled()
})
