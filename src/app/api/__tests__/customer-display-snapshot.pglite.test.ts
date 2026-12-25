/** @jest-environment node */
/**
 * Station 021 (US1, T035, AC-007, AC-025) — guest snapshot API route tests.
 *
 * Proposed contract for forthcoming `GET /api/customer-display/snapshot` (T040):
 *   File: src/app/api/customer-display/snapshot/route.ts
 *   Signature: export async function GET(request: NextRequest)
 *   Failure mode before T040 lands:
 *     - Missing import (`Cannot find module '@/app/api/customer-display/snapshot/route'`),
 *       distinct from behavioral RED after the route file exists.
 *   Request:
 *     - No staff session required (`authWithCompany` is never called).
 *     - Strict empty query validated by `guestQuery` (`z.strictObject({})`) in
 *       `src/lib/validation/schemas/customer-display.ts`: any caller-supplied scope
 *       query parameter (`tenantId`, `branchId`, `displayId`, `orderId`, `orderTypes`,
 *       `saleId`, `customerId`, `actorId`, etc.) is refused neutrally with 401.
 *     - Reads the guest browser credential from the `pospay_customer_display` cookie
 *       only (no `Authorization: Bearer` fallback and no employee session cookie).
 *   Execution boundary:
 *     - Runs through real `withCustomerDisplay(credential, ...)` from
 *       `src/lib/db/tenant-context.ts` (which switches to `DATABASE_APP_ROLE`, sets
 *       `app.tenant_id` and single-branch `app.branch_ids`, opens a read-only
 *       `repeatable read` transaction, rechecks `displayScope`, and exposes only
 *       `{ select }`).
 *     - Never writes to orders, kitchen tables, readiness, collections, displays,
 *       policies, commercial/financial tables, or `activity_logs`.
 *   Success response (200):
 *     - Header: `Cache-Control: private, no-store`.
 *     - Does not set `pospay_customer_display` or any employee session cookie.
 *     - Body: exact `guestBoard` strict allow-list from
 *       `src/lib/restaurant/customer-display/contracts.ts`:
 *       `{ preparing: string[], ready: string[], announcements: string[], cursor: string }`.
 *       - First authorized baseline returns `announcements: []`.
 *       - `cursor` is opaque (`^[A-Za-z0-9_-]{40,4096}$`) and carries no raw credential,
 *         token, digest, key, order number, or internal database identifier.
 *       - No customer, table, staff, item, modifier, note, delivery, financial, branch,
 *         policy, device, or internal record values or keys appear in body or headers.
 *   Refusal responses (strict `guestRefusal` from `contracts.ts`):
 *     - Always `Cache-Control: private, no-store` and zero `Set-Cookie` headers.
 *     - 401 `{ status: 401, code: 'CUSTOMER_DISPLAY_UNAUTHORIZED', error: 'CUSTOMER_DISPLAY_UNAUTHORIZED' }`
 *       for missing/empty/malformed/tampered/wrong-purpose/unknown cookie, bearer-only
 *       requests, caller-selected query parameters, revoked display, disabled policy,
 *       or stale authorization generation.
 *     - 503 `{ status: 503, code: 'CUSTOMER_DISPLAY_UNAVAILABLE', error: 'CUSTOMER_DISPLAY_UNAVAILABLE' }`
 *       when `CUSTOMER_DISPLAY_KEY` or `DATABASE_APP_ROLE` is missing or unusable.
 *   Secret hygiene:
 *     - Raw pairing tokens, browser credentials, digests, and keys are never logged and
 *       never placed directly inside Jest matcher operands that print values on failure.
 *   Assumptions documented for T040:
 *     - Any unexpected query parameter fails `guestQuery` and returns neutral 401
 *       `CUSTOMER_DISPLAY_UNAUTHORIZED` (since `guestRefusal` has only 401 and 503).
 *     - Spoofed scope headers (`x-tenant-id`, `x-branch-id`, `x-display-id`,
 *       `authorization`) and decoy staff cookies are ignored when a valid
 *       `pospay_customer_display` cookie is present.
 *     - Duplicate `pospay_customer_display` cookies are not pinned here pending T040's
 *       cookie-parsing choice; `announcements` continuity across cursors lives in T088.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { assertGuestBoard, commercialSnapshot } from '@/lib/db/test-support/customer-display-assertions'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { guestRefusal } from '@/lib/restaurant/customer-display/contracts'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
  revokeCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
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
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { GET as getDisplaySnapshot } from '@/app/api/customer-display/snapshot/route'

jest.setTimeout(120000)

const SNAPSHOT_PATH = '/api/customer-display/snapshot'
const DISPLAY_COOKIE_NAME = 'pospay_customer_display'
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
const FORBIDDEN_RESPONSE_KEYS = [
  'tenantId',
  'branchId',
  'orderId',
  'saleId',
  'customerId',
  'kitchenOrderId',
  'restaurantOrderItemId',
  'handedBy',
  'tableId',
  'serverId',
  'serverName',
  'paymentStatus',
  'prices',
  'quantities',
  'subtotal',
  'total',
  'unitPrice',
  'taxAmount',
  'discountAmount',
  'tipAmount',
  'deliveryFee',
  'modifiers',
  'notes',
  'items',
  'phone',
  'address',
  'email',
  'label',
  'displayId',
  'deviceRevision',
  'authorizationGeneration',
  'preparationRevision',
  'readyCycle',
  'readySince',
] as const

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
  itemName?: string
  modifiers?: ReadonlyArray<Record<string, unknown>>
  notes?: string | null
}
type SeedOrderOptions = {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: RestaurantOrderType
  status?: 'open' | 'closed' | 'completed' | 'cancelled'
  customerId?: string | null
  serverId?: string | null
  createdBy?: string | null
  table?: { name: string; area: string; serverId?: string | null }
  discountAmount?: string
  discountReason?: string | null
  taxAmount?: string
  tipAmount?: string
  deliveryFee?: string
  deliveryAddress?: string | null
  deliveryPhone?: string | null
  deliveryNotes?: string | null
  driverName?: string | null
  driverPhone?: string | null
  lines: readonly OrderLineSpec[]
  batches?: readonly OrderBatchSpec[]
}
type IssuedDisplay = {
  displayId: string
  branchId: string
  label: string
  pairing: string
  pairingDigest: string
  credential: string
  credentialDigest: string
}

let fixture: Fixture
let branchSequence = 0
let phoneSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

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

function snapshotRequest(
  options: {
    credential?: string
    rawCookieHeader?: string
    query?: string
    extraHeaders?: Record<string, string>
  } = {},
): NextRequest {
  const { credential, rawCookieHeader, query = '', extraHeaders = {} } = options
  const headers = new Headers(extraHeaders)
  if (rawCookieHeader !== undefined) {
    headers.set('cookie', rawCookieHeader)
  } else if (credential !== undefined) {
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

function toFils(amount: string): number {
  const [whole, fraction = ''] = amount.split('.')
  return Number(whole) * 1000 + Number(fraction.padEnd(3, '0'))
}

function formatKwd(fils: number): string {
  return `${Math.floor(fils / 1000)}.${String(fils % 1000).padStart(3, '0')}`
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
  expect(result.rows).toHaveLength(1)
  itemByTenant.set(tenantId, result.rows[0])
  return result.rows[0]
}

async function createEnabledBranch(
  tenantId: string,
  ownerId: string,
  orderTypes: readonly RestaurantOrderType[] = ['takeaway'],
): Promise<{ branchId: string; code: string }> {
  const code = 'CDSN' + String(++branchSequence).padStart(4, '0')
  const existing = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(existing.rows).toHaveLength(1)

  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, 'kds')`,
    [branchId, tenantId, existing.rows[0].id, code, code],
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
  expect(activated !== null).toBe(true)
  return {
    displayId: issued.display.id,
    branchId,
    label,
    pairing: issued.pairing,
    pairingDigest: sha256Hex(issued.pairing),
    credential: activated!.credential,
    credentialDigest: sha256Hex(activated!.credential),
  }
}

async function seedOrder(options: SeedOrderOptions) {
  const {
    tenantId,
    branchId,
    orderNo,
    orderType = 'takeaway',
    status = 'open',
    customerId = null,
    serverId = null,
    createdBy = null,
    table,
    discountAmount = '0.000',
    discountReason = null,
    taxAmount = '0.000',
    tipAmount = '0.000',
    deliveryFee = '0.000',
    deliveryAddress = null,
    deliveryPhone = null,
    deliveryNotes = null,
    driverName = null,
    driverPhone = null,
    lines,
    batches = [],
  } = options

  const orderId = randomUUID()
  const menuItem = await tenantMenuItem(tenantId)
  const subtotalFils = lines.reduce((sum, line) => sum + toFils(line.unitPrice) * line.quantity, 0)
  const totalFils =
    subtotalFils - toFils(discountAmount) + toFils(taxAmount) + toFils(tipAmount) + toFils(deliveryFee)
  const subtotal = formatKwd(subtotalFils)
  const total = formatKwd(totalFils)

  let tableId: string | null = null
  if (table || orderType === 'dine_in') {
    tableId = randomUUID()
    await pg.query(
      `insert into restaurant_tables (id, tenant_id, name, area, status, server_id)
       values ($1, $2, $3, $4, 'occupied', $5)`,
      [
        tableId,
        tenantId,
        table?.name ?? 'T-' + orderNo.slice(-6) + '-' + tableId.slice(0, 4),
        table?.area ?? null,
        table?.serverId ?? serverId,
      ],
    )
  }

  await pg.query(
    `insert into restaurant_orders
       (id, tenant_id, branch_id, table_id, customer_id, order_no, order_type, status,
        discount_amount, discount_reason, subtotal, tax_amount, tip_amount, delivery_fee, total,
        delivery_address, delivery_phone, delivery_notes, driver_name, driver_phone,
        server_id, created_by)
     values
       ($1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20,
        $21, $22)`,
    [
      orderId,
      tenantId,
      branchId,
      tableId,
      customerId,
      orderNo,
      orderType,
      status,
      discountAmount,
      discountReason,
      subtotal,
      taxAmount,
      tipAmount,
      deliveryFee,
      total,
      deliveryAddress,
      deliveryPhone,
      deliveryNotes,
      driverName,
      driverPhone,
      serverId,
      createdBy,
    ],
  )

  if (tableId && (status === 'open' || status === 'closed')) {
    await pg.query(
      `update restaurant_tables
          set current_order_id = $3
        where tenant_id = $1 and id = $2`,
      [tenantId, tableId, orderId],
    )
  }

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
        line.itemName ?? menuItem.name,
        line.quantity,
        line.unitPrice,
        JSON.stringify(line.modifiers ?? []),
        line.notes ?? null,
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
          lineIds[allocation.lineIndex],
          allocation.submittedQuantity,
          allocation.status,
        ],
      )
    }
  }

  return { orderId, tableId, lineIds, batchIds, allocationIds, subtotal, total }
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
        `select id::text, restaurant_order_id::text, batch_no, status, left_screen_at::text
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

function cursorDecodedText(cursor: string): string {
  return Buffer.from(cursor, 'base64url').toString('utf8')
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

it('serves isolated boards for two tenants sharing RO-000042 through restricted read-only app_user execution with no staff session (AC-025)', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner

  const branchA1 = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  const branchA2 = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  const branchB1 = await createEnabledBranch(tenantB, ownerB, ['takeaway'])

  // Shared RO-000042 has distinct states across A1 (preparing), sibling A2 (ready), and tenant B1 (ready).
  const orderA1Preparing = await seedOrder({
    tenantId: tenantA,
    branchId: branchA1.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T09:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  const orderA1Ready = await seedOrder({
    tenantId: tenantA,
    branchId: branchA1.branchId,
    orderNo: 'RO-000043',
    lines: [{ quantity: 1, unitPrice: '2.250' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T09:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  // Unsent draft in branch A1 stays absent from both lists.
  await seedOrder({
    tenantId: tenantA,
    branchId: branchA1.branchId,
    orderNo: 'RO-000044',
    lines: [{ quantity: 1, unitPrice: '1.500' }],
  })
  // Sibling branch A2 orders must never leak into A1.
  const orderA2 = await seedOrder({
    tenantId: tenantA,
    branchId: branchA2.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T09:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedOrder({
    tenantId: tenantA,
    branchId: branchA2.branchId,
    orderNo: 'RO-000051',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T09:02:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  // Tenant B1 orders (including identical RO-000042 as ready) stay strictly isolated.
  const orderB1Shared = await seedOrder({
    tenantId: tenantB,
    branchId: branchB1.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T09:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  const orderB1Extra = await seedOrder({
    tenantId: tenantB,
    branchId: branchB1.branchId,
    orderNo: 'RO-000052',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T09:03:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })

  const displayA1 = await issueActivatedDisplay(tenantA, ownerA, branchA1.branchId, 'Branch A1 Display')
  const displayB1 = await issueActivatedDisplay(tenantB, ownerB, branchB1.branchId, 'Branch B1 Display')

  // Verify the underlying restricted context exposes only `select` (tenant-context.ts).
  expect(await withCustomerDisplay(displayA1.credential, async db => Object.keys(db))).toEqual(['select'])

  const secrets = [
    displayA1.pairing,
    displayA1.pairingDigest,
    displayA1.credential,
    displayA1.credentialDigest,
    displayB1.pairing,
    displayB1.pairingDigest,
    displayB1.credential,
    displayB1.credentialDigest,
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
  ]
  const internalIds = [
    tenantA,
    tenantB,
    branchA1.branchId,
    branchA2.branchId,
    branchB1.branchId,
    displayA1.displayId,
    displayB1.displayId,
    ownerA,
    ownerB,
    orderA1Preparing.orderId,
    orderA1Ready.orderId,
    orderA2.orderId,
    orderB1Shared.orderId,
    orderB1Extra.orderId,
    ...orderA1Preparing.batchIds,
    ...orderA1Preparing.lineIds,
    ...orderA1Preparing.allocationIds,
    ...orderA1Ready.batchIds,
    ...orderA1Ready.lineIds,
    ...orderA1Ready.allocationIds,
  ]

  const before = await dbSnapshot()
  const consoleCapture = captureConsole()

  try {
    // Decoy employee cookies must be ignored; snapshot never reads or requires staff auth.
    resetSqlObservation()
    const resA1 = await getDisplaySnapshot(
      snapshotRequest({
        credential: displayA1.credential,
        extraHeaders: {
          cookie: 'company-session=decoy-staff-session; account-session=decoy-account-session',
        },
      }),
    )
    expect(sqlObservation).toEqual({
      sawSetLocalAppUser: true,
      sawRepeatableRead: true,
      sawReadOnly: true,
      sawReset: false,
      sawWrite: false,
    })
    expect(resA1.status).toBe(200)
    assertPrivateNoStore(resA1)
    assertNoDisplayOrEmployeeSetCookie(resA1)
    expect(authWithCompany).not.toHaveBeenCalled()

    const rawA1 = (await resA1.json()) as unknown
    const boardA1 = assertGuestBoard(rawA1)
    expect(boardA1.preparing).toEqual(['RO-000042'])
    expect(boardA1.ready).toEqual(['RO-000043'])
    expect(boardA1.announcements).toEqual([])
    assertNonePresent(boardA1.cursor, [...secrets, ...internalIds, 'RO-000042', 'RO-000043'])
    assertNonePresent(cursorDecodedText(boardA1.cursor), [...secrets, ...internalIds, 'RO-000042', 'RO-000043'])
    assertNonePresent(JSON.stringify(rawA1), [...secrets, ...internalIds])
    assertNonePresent(JSON.stringify([...resA1.headers.entries()]), [...secrets, ...internalIds])

    resetSqlObservation()
    const resB1 = await getDisplaySnapshot(snapshotRequest({ credential: displayB1.credential }))
    expect(sqlObservation).toEqual({
      sawSetLocalAppUser: true,
      sawRepeatableRead: true,
      sawReadOnly: true,
      sawReset: false,
      sawWrite: false,
    })
    expect(resB1.status).toBe(200)
    assertPrivateNoStore(resB1)
    assertNoDisplayOrEmployeeSetCookie(resB1)
    expect(authWithCompany).not.toHaveBeenCalled()

    const rawB1 = (await resB1.json()) as unknown
    const boardB1 = assertGuestBoard(rawB1)
    expect(boardB1.preparing).toEqual([])
    expect(boardB1.ready).toEqual(['RO-000042', 'RO-000052'])
    expect(boardB1.announcements).toEqual([])
    expect(boardB1.cursor === boardA1.cursor).toBe(false)
    assertNonePresent(boardB1.cursor, [...secrets, ...internalIds, 'RO-000042', 'RO-000052'])
    assertNonePresent(cursorDecodedText(boardB1.cursor), [...secrets, ...internalIds, 'RO-000042', 'RO-000052'])
    assertNonePresent(JSON.stringify(rawB1), [...secrets, ...internalIds])
    assertNonePresent(JSON.stringify([...resB1.headers.entries()]), [...secrets, ...internalIds])

    expect(await dbSnapshot()).toEqual(before)
    expect(logError).not.toHaveBeenCalled()
    assertNonePresent(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
    assertNonePresent(consoleCapture.output(), secrets)
  } finally {
    consoleCapture.restore()
  }
})

it('enforces the exact guestBoard allow-list and omits all sensitive values, identifiers, and keys (AC-007)', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const waiterA = fixture.roles[0].waiter
  const branch = await createEnabledBranch(tenantA, ownerA, ['dine_in', 'takeaway', 'delivery', 'drive_through'])

  const customerId = randomUUID()
  const customerName = 'Nadia Sensitive Guest'
  const customerEmail = 'nadia.sensitive.' + customerId.slice(0, 8) + '@example.test'
  const customerPhone = '+965599' + String(++phoneSequence).padStart(5, '0')
  const customerMobile = '+965699' + String(phoneSequence).padStart(5, '0')
  const customerAddress = 'Block 9 Street 44 House 12 Sensitive'
  const customerNotes = 'PRIVATE_CUSTOMER_ALLERGY_NOTE'
  await pg.query(
    `insert into customers
       (id, tenant_id, name, first_name, last_name, email, phone, mobile_phone, address, notes, special_instructions)
     values ($1, $2, $3, 'Nadia', 'Sensitive', $4, $5, $6, $7, $8, 'PRIVATE_SPECIAL_INSTRUCTION')`,
    [customerId, tenantA, customerName, customerEmail, customerPhone, customerMobile, customerAddress, customerNotes],
  )

  const longOrderNo = 'RO-' + '0'.repeat(45) + '42'
  const takeawayOrder = await seedOrder({
    tenantId: tenantA,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    orderType: 'takeaway',
    customerId,
    serverId: waiterA,
    createdBy: ownerA,
    discountAmount: '0.250',
    discountReason: 'PRIVATE_DISCOUNT_REASON',
    taxAmount: '0.188',
    tipAmount: '0.500',
    deliveryFee: '1.000',
    deliveryAddress: 'PRIVATE_DELIVERY_ADDRESS_99',
    deliveryPhone: '+96551122334',
    deliveryNotes: 'PRIVATE_GATE_CODE_4499',
    driverName: 'PRIVATE_DRIVER_NAME',
    driverPhone: '+96552233445',
    lines: [{
      quantity: 1,
      unitPrice: '3.750',
      itemName: 'PRIVATE_BURGER_NAME',
      modifiers: [{ name: 'PRIVATE_MODIFIER_EXTRA_CHILLI', price: '0.250' }],
      notes: 'PRIVATE_KITCHEN_NOTE_NO_ONIONS',
    }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T10:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  const dineInOrder = await seedOrder({
    tenantId: tenantA,
    branchId: branch.branchId,
    orderNo: longOrderNo,
    orderType: 'dine_in',
    customerId,
    serverId: waiterA,
    createdBy: ownerA,
    table: { name: 'TABLE-VIP-77', area: 'TERRACE-PRIVATE', serverId: waiterA },
    lines: [{ quantity: 2, unitPrice: '4.125', itemName: 'PRIVATE_PASTA_NAME' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T10:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 2, status: 'ready' }],
    }],
  })

  const display = await issueActivatedDisplay(tenantA, ownerA, branch.branchId, 'PRIVATE_STAFF_DISPLAY_LABEL')
  const sensitiveValues = [
    display.pairing,
    display.pairingDigest,
    display.credential,
    display.credentialDigest,
    display.label,
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
    tenantA,
    branch.branchId,
    branch.code,
    display.displayId,
    ownerA,
    waiterA,
    customerId,
    customerName,
    customerEmail,
    customerPhone,
    customerMobile,
    customerAddress,
    customerNotes,
    'PRIVATE_SPECIAL_INSTRUCTION',
    'PRIVATE_DISCOUNT_REASON',
    'PRIVATE_DELIVERY_ADDRESS_99',
    '+96551122334',
    'PRIVATE_GATE_CODE_4499',
    'PRIVATE_DRIVER_NAME',
    '+96552233445',
    'PRIVATE_BURGER_NAME',
    'PRIVATE_MODIFIER_EXTRA_CHILLI',
    'PRIVATE_KITCHEN_NOTE_NO_ONIONS',
    'PRIVATE_PASTA_NAME',
    'TABLE-VIP-77',
    'TERRACE-PRIVATE',
    '3.750',
    '0.250',
    '0.188',
    '0.500',
    '1.000',
    '4.125',
    takeawayOrder.total,
    dineInOrder.total,
    takeawayOrder.orderId,
    takeawayOrder.lineIds[0],
    takeawayOrder.batchIds[0],
    takeawayOrder.allocationIds[0],
    dineInOrder.orderId,
    dineInOrder.tableId ?? '',
    dineInOrder.lineIds[0],
    dineInOrder.batchIds[0],
    dineInOrder.allocationIds[0],
  ]

  const res = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expect(res.status).toBe(200)
  assertPrivateNoStore(res)
  assertNoDisplayOrEmployeeSetCookie(res)
  expect(authWithCompany).not.toHaveBeenCalled()

  const rawText = await res.text()
  const raw = JSON.parse(rawText) as Record<string, unknown>
  const board = assertGuestBoard(raw)
  expect(Object.keys(raw).sort()).toEqual(['announcements', 'cursor', 'preparing', 'ready'])
  expect(board.preparing).toEqual(['RO-000042'])
  expect(board.ready).toEqual([longOrderNo])
  expect(board.announcements).toEqual([])

  for (const forbiddenKey of FORBIDDEN_RESPONSE_KEYS) {
    expect(Object.prototype.hasOwnProperty.call(raw, forbiddenKey)).toBe(false)
  }
  assertNonePresent(rawText, sensitiveValues)
  assertNonePresent(cursorDecodedText(board.cursor), [...sensitiveValues, 'RO-000042', longOrderNo])
  assertNonePresent(JSON.stringify([...res.headers.entries()]), sensitiveValues)
})

it('filters excluded order types and returns an exact empty guestBoard for empty scopes', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const defaultBranch = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  const subsetBranch = await createEnabledBranch(tenantA, ownerA, ['delivery', 'drive_through'])
  const emptyBranch = await createEnabledBranch(tenantA, ownerA, ['dine_in', 'takeaway', 'delivery', 'drive_through'])
  const draftAndExcludedBranch = await createEnabledBranch(tenantA, ownerA, ['takeaway'])

  const allTypes: ReadonlyArray<{ type: RestaurantOrderType; orderNo: string; status: PortionStatus; price: string }> = [
    { type: 'takeaway', orderNo: 'RO-000011', status: 'pending', price: '3.750' },
    { type: 'dine_in', orderNo: 'RO-000012', status: 'ready', price: '8.500' },
    { type: 'delivery', orderNo: 'RO-000013', status: 'preparing', price: '5.250' },
    { type: 'drive_through', orderNo: 'RO-000014', status: 'ready', price: '4.125' },
  ]
  for (const target of [defaultBranch, subsetBranch]) {
    for (const [index, entry] of allTypes.entries()) {
      await seedOrder({
        tenantId: tenantA,
        branchId: target.branchId,
        orderNo: entry.orderNo,
        orderType: entry.type,
        lines: [{ quantity: 1, unitPrice: entry.price }],
        batches: [{
          batchNo: 1,
          status: entry.status,
          createdAt: `2026-12-22T11:0${index}:00.000Z`,
          items: [{ lineIndex: 0, submittedQuantity: 1, status: entry.status }],
        }],
      })
    }
  }

  await seedOrder({
    tenantId: tenantA,
    branchId: draftAndExcludedBranch.branchId,
    orderNo: 'RO-000301',
    orderType: 'takeaway',
    lines: [{ quantity: 1, unitPrice: '2.000' }],
  })
  await seedOrder({
    tenantId: tenantA,
    branchId: draftAndExcludedBranch.branchId,
    orderNo: 'RO-000302',
    orderType: 'delivery',
    lines: [{ quantity: 1, unitPrice: '4.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T11:10:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })

  const defaultDisplay = await issueActivatedDisplay(tenantA, ownerA, defaultBranch.branchId, 'Takeaway Only')
  const subsetDisplay = await issueActivatedDisplay(tenantA, ownerA, subsetBranch.branchId, 'Delivery And Drive')
  const emptyDisplay = await issueActivatedDisplay(tenantA, ownerA, emptyBranch.branchId, 'Empty Board')
  const draftOnlyDisplay = await issueActivatedDisplay(tenantA, ownerA, draftAndExcludedBranch.branchId, 'No Eligible')

  const defaultRes = await getDisplaySnapshot(snapshotRequest({ credential: defaultDisplay.credential }))
  expect(defaultRes.status).toBe(200)
  assertPrivateNoStore(defaultRes)
  const defaultBoard = assertGuestBoard((await defaultRes.json()) as unknown)
  expect(defaultBoard.preparing).toEqual(['RO-000011'])
  expect(defaultBoard.ready).toEqual([])
  expect(defaultBoard.announcements).toEqual([])

  const subsetRes = await getDisplaySnapshot(snapshotRequest({ credential: subsetDisplay.credential }))
  expect(subsetRes.status).toBe(200)
  assertPrivateNoStore(subsetRes)
  const subsetBoard = assertGuestBoard((await subsetRes.json()) as unknown)
  expect(subsetBoard.preparing).toEqual(['RO-000013'])
  expect(subsetBoard.ready).toEqual(['RO-000014'])
  expect(subsetBoard.announcements).toEqual([])

  for (const display of [emptyDisplay, draftOnlyDisplay]) {
    const emptyRes = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
    expect(emptyRes.status).toBe(200)
    assertPrivateNoStore(emptyRes)
    assertNoDisplayOrEmployeeSetCookie(emptyRes)
    const emptyBoard = assertGuestBoard((await emptyRes.json()) as unknown)
    expect(emptyBoard.preparing).toEqual([])
    expect(emptyBoard.ready).toEqual([])
    expect(emptyBoard.announcements).toEqual([])
  }
  expect(authWithCompany).not.toHaveBeenCalled()
})

it('refuses caller-selected scope query parameters and ignores spoofed scope headers', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner

  const branchA1 = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  const branchA2 = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  const branchB1 = await createEnabledBranch(tenantB, ownerB, ['takeaway'])

  const orderA1 = await seedOrder({
    tenantId: tenantA,
    branchId: branchA1.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T12:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  await seedOrder({
    tenantId: tenantA,
    branchId: branchA2.branchId,
    orderNo: 'RO-000061',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T12:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedOrder({
    tenantId: tenantB,
    branchId: branchB1.branchId,
    orderNo: 'RO-000062',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T12:02:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })

  const displayA1 = await issueActivatedDisplay(tenantA, ownerA, branchA1.branchId, 'Scope A1')
  const displayB1 = await issueActivatedDisplay(tenantB, ownerB, branchB1.branchId, 'Scope B1')
  const secrets = [
    displayA1.credential,
    displayA1.credentialDigest,
    displayB1.credential,
    displayB1.credentialDigest,
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
  ]
  const before = await dbSnapshot()

  const rejectedQueries = [
    '?tenantId=' + tenantB,
    '?branchId=' + branchB1.branchId,
    '?branchId=' + branchA2.branchId,
    '?displayId=' + displayB1.displayId,
    '?orderId=' + orderA1.orderId,
    '?orderTypes=dine_in',
    '?saleId=' + randomUUID(),
    '?customerId=' + randomUUID(),
    '?actorId=' + ownerA,
  ]
  for (const query of rejectedQueries) {
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: displayA1.credential, query })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      secrets,
    )
  }

  // Spoofed headers and a different bearer token cannot switch the cookie-bound branch.
  const spoofedRes = await getDisplaySnapshot(
    snapshotRequest({
      credential: displayA1.credential,
      extraHeaders: {
        'x-tenant-id': tenantB,
        'x-branch-id': branchB1.branchId,
        'x-display-id': displayB1.displayId,
        authorization: 'Bearer ' + displayB1.credential,
        cookie: 'company-session=decoy-staff-session; account-session=decoy-account-session',
      },
    }),
  )
  expect(spoofedRes.status).toBe(200)
  assertPrivateNoStore(spoofedRes)
  assertNoDisplayOrEmployeeSetCookie(spoofedRes)
  const spoofedBoard = assertGuestBoard((await spoofedRes.json()) as unknown)
  expect(spoofedBoard.preparing).toEqual(['RO-000042'])
  expect(spoofedBoard.ready).toEqual([])
  expect(spoofedBoard.announcements).toEqual([])

  expect(authWithCompany).not.toHaveBeenCalled()
  expect(await dbSnapshot()).toEqual(before)
})

it('returns neutral 401 for missing, invalid, wrong-purpose, revoked, and disabled display authority without affecting peers', async () => {
  const tenantA = fixture.a.tenantId
  const tenantB = fixture.b.tenantId
  const ownerA = fixture.roles[0].owner
  const ownerB = fixture.roles[1].owner

  const branchA = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  const branchB = await createEnabledBranch(tenantB, ownerB, ['takeaway'])
  await seedOrder({
    tenantId: tenantA,
    branchId: branchA.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'preparing',
      createdAt: '2026-12-22T13:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
    }],
  })
  await seedOrder({
    tenantId: tenantB,
    branchId: branchB.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T13:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })

  const display1 = await issueActivatedDisplay(tenantA, ownerA, branchA.branchId, 'Revoke Target')
  const display2 = await issueActivatedDisplay(tenantA, ownerA, branchA.branchId, 'Disable Target')
  const displayB = await issueActivatedDisplay(tenantB, ownerB, branchB.branchId, 'Tenant B Survivor')
  const unconsumedPairing = await withTenant(asUser(tenantA, ownerA), db =>
    registerCustomerDisplay(db, tenantA, ownerA, {
      branchId: branchA.branchId,
      label: 'Pending Pairing Only',
      expectedPolicyRevision: 1,
    }),
  )
  const unknownToken = randomBytes(96).toString('base64url')
  const tamperedToken = tamperBase64UrlToken(display1.credential)
  const secrets = [
    display1.pairing,
    display1.pairingDigest,
    display1.credential,
    display1.credentialDigest,
    display2.pairing,
    display2.pairingDigest,
    display2.credential,
    display2.credentialDigest,
    displayB.credential,
    displayB.credentialDigest,
    unconsumedPairing.pairing,
    sha256Hex(unconsumedPairing.pairing),
    unknownToken,
    tamperedToken,
    process.env.CUSTOMER_DISPLAY_KEY ?? '',
  ]
  const consoleCapture = captureConsole()

  try {
    const unauthorizedRequests: ReadonlyArray<() => NextRequest> = [
      () => snapshotRequest(),
      () => snapshotRequest({ extraHeaders: { cookie: 'company-session=decoy-staff-session' } }),
      () => snapshotRequest({ extraHeaders: { authorization: 'Bearer ' + display1.credential } }),
      () => snapshotRequest({ rawCookieHeader: DISPLAY_COOKIE_NAME + '=' }),
      () => snapshotRequest({ credential: 'not-a-valid-token' }),
      () => snapshotRequest({ credential: tamperedToken }),
      () => snapshotRequest({ credential: unconsumedPairing.pairing }),
      () => snapshotRequest({ credential: unknownToken }),
    ]
    for (const build of unauthorizedRequests) {
      await expectGuestRefusalResponse(
        await getDisplaySnapshot(build()),
        401,
        'CUSTOMER_DISPLAY_UNAUTHORIZED',
        secrets,
      )
    }

    // Both active displays on branch A initially succeed.
    for (const active of [display1, display2]) {
      const ok = await getDisplaySnapshot(snapshotRequest({ credential: active.credential }))
      expect(ok.status).toBe(200)
      assertPrivateNoStore(ok)
      const board = assertGuestBoard((await ok.json()) as unknown)
      expect(board.preparing).toEqual(['RO-000042'])
      expect(board.ready).toEqual([])
      expect(board.announcements).toEqual([])
    }

    // Revoking display1 clears only display1; display2 and tenant B stay authorized.
    await withTenant(asUser(tenantA, ownerA), db =>
      revokeCustomerDisplay(db, tenantA, ownerA, display1.displayId, {
        branchId: branchA.branchId,
        expectedDeviceRevision: 2,
      }),
    )
    const afterRevoke = await dbSnapshot()
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: display1.credential })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      secrets,
    )
    const peerRes = await getDisplaySnapshot(snapshotRequest({ credential: display2.credential }))
    expect(peerRes.status).toBe(200)
    assertPrivateNoStore(peerRes)
    expect(assertGuestBoard((await peerRes.json()) as unknown).preparing).toEqual(['RO-000042'])
    expect(await dbSnapshot()).toEqual(afterRevoke)

    // Disabling branch A bumps authorizationGeneration, stopping display2 immediately even after re-enable.
    await withTenant(asUser(tenantA, ownerA), db =>
      saveDisplayPolicy(
        db,
        tenantA,
        ownerA,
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
      secrets,
    )
    await withTenant(asUser(tenantA, ownerA), db =>
      saveDisplayPolicy(
        db,
        tenantA,
        ownerA,
        updateDisplayPolicy.parse({
          branchId: branchA.branchId,
          enabled: true,
          orderTypes: ['takeaway'],
          expectedRevision: 2,
        }),
      ),
    )
    const afterReenable = await dbSnapshot()
    await expectGuestRefusalResponse(
      await getDisplaySnapshot(snapshotRequest({ credential: display2.credential })),
      401,
      'CUSTOMER_DISPLAY_UNAUTHORIZED',
      secrets,
    )
    expect(await dbSnapshot()).toEqual(afterReenable)

    // Tenant B remains unaffected.
    const tenantBRes = await getDisplaySnapshot(snapshotRequest({ credential: displayB.credential }))
    expect(tenantBRes.status).toBe(200)
    assertPrivateNoStore(tenantBRes)
    const tenantBBoard = assertGuestBoard((await tenantBRes.json()) as unknown)
    expect(tenantBBoard.preparing).toEqual([])
    expect(tenantBBoard.ready).toEqual(['RO-000042'])
    expect(tenantBBoard.announcements).toEqual([])

    expect(authWithCompany).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
    assertNonePresent(consoleCapture.output(), secrets)
  } finally {
    consoleCapture.restore()
  }
})

it('returns neutral 503 CUSTOMER_DISPLAY_UNAVAILABLE when display key or app role is unavailable without leaking secrets', async () => {
  const tenantA = fixture.a.tenantId
  const ownerA = fixture.roles[0].owner
  const branch = await createEnabledBranch(tenantA, ownerA, ['takeaway'])
  await seedOrder({
    tenantId: tenantA,
    branchId: branch.branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T14:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  const display = await issueActivatedDisplay(tenantA, ownerA, branch.branchId, 'Config Guard')

  const validKey = process.env.CUSTOMER_DISPLAY_KEY
  const validRole = process.env.DATABASE_APP_ROLE
  const invalidKey = 'synthetic-invalid-key-do-not-log'
  const secrets = [
    display.pairing,
    display.pairingDigest,
    display.credential,
    display.credentialDigest,
    validKey ?? '',
    invalidKey,
  ]
  const before = await dbSnapshot()
  const consoleCapture = captureConsole()

  const mutations: ReadonlyArray<() => void> = [
    () => {
      delete process.env.CUSTOMER_DISPLAY_KEY
    },
    () => {
      process.env.CUSTOMER_DISPLAY_KEY = invalidKey
    },
    () => {
      delete process.env.DATABASE_APP_ROLE
    },
  ]

  try {
    for (const mutate of mutations) {
      if (validKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
      else process.env.CUSTOMER_DISPLAY_KEY = validKey
      if (validRole === undefined) delete process.env.DATABASE_APP_ROLE
      else process.env.DATABASE_APP_ROLE = validRole

      mutate()
      await expectGuestRefusalResponse(
        await getDisplaySnapshot(snapshotRequest({ credential: display.credential })),
        503,
        'CUSTOMER_DISPLAY_UNAVAILABLE',
        secrets,
      )
      expect(await dbSnapshot()).toEqual(before)
    }

    assertNonePresent(JSON.stringify((logError as jest.Mock).mock.calls), secrets)
    assertNonePresent(consoleCapture.output(), secrets)
  } finally {
    if (validKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
    else process.env.CUSTOMER_DISPLAY_KEY = validKey
    if (validRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = validRole
    consoleCapture.restore()
  }

  // Once configuration is restored, the same display cookie serves its authorized board again.
  const recovered = await getDisplaySnapshot(snapshotRequest({ credential: display.credential }))
  expect(recovered.status).toBe(200)
  assertPrivateNoStore(recovered)
  assertNoDisplayOrEmployeeSetCookie(recovered)
  const recoveredBoard = assertGuestBoard((await recovered.json()) as unknown)
  expect(recoveredBoard.preparing).toEqual([])
  expect(recoveredBoard.ready).toEqual(['RO-000042'])
  expect(recoveredBoard.announcements).toEqual([])
})
