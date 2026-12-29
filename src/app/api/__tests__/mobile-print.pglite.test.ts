/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  ALPHA, BETA, MOBILE_HOST, OWNER, PASSWORD, STAFF, seedMobileFoundation,
} from '@/lib/db/test-support/mobile-foundation'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as kitchenPrintPost } from '@/app/api/kitchen-orders/[id]/print/route'

// T041 (037-G US6, FR-020) — independent server acceptance tests of the
// durable mobile print jobs, authored before the T044 implementation. Every
// case runs the real mobile session, context, tenant RLS, branch scope, live
// permissions and the real business handlers (the fenced sale confirmation of
// 037-D and the mobile restaurant order send) over the isolated
// pospay_android_demo database; only the process transport is stood in for
// (pool, web session, broadcast). All data is synthetic.
//
// Contract specified here for T044/T045 (data-model.md "Print routing and
// delivery", contracts/mobile.md "Proposed mobile-specific routes"):
//
// Tables (additive PM-numbered migration, tenant-scoped, forced RLS with a
// restrictive branch-scope policy like mobile_operations; app_user granted
// SELECT, INSERT, UPDATE on mobile_print_jobs and SELECT on
// mobile_print_destinations):
//
//   mobile_print_destinations: id uuid pk, tenant_id, branch_id,
//     name varchar(100), document_kind 'receipt'|'kitchen',
//     mode 'automatic'|'manual', transport 'lan'|'bluetooth'|'system'|'pdf',
//     paper_mm 58|80 (null for system/pdf), printable_dots 384|576 (384 for
//     58 mm, 576 for 80 mm, null for system/pdf), target_ref varchar(200)
//     (registered transport reference, never a raw endpoint from the page),
//     active boolean default true, capability_revision integer default 1
//     (bumped whenever transport, paper or target changes), created_at,
//     updated_at.
//
//   mobile_print_jobs: id uuid pk, tenant_id, branch_id, destination_id,
//     document_kind 'receipt'|'kitchen', document_id uuid,
//     document_revision integer default 1, copy boolean default false,
//     state 'unclaimed'|'claimed'|'not_sent'|'accepted'|'uncertain',
//     claimed_by uuid, claimed_at timestamptz, outcome_at timestamptz,
//     created_at, updated_at.
//     Unique index mobile_print_jobs_one_original on
//       (tenant_id, branch_id, destination_id, document_kind, document_id,
//        document_revision) WHERE copy = false
//     — one original per tenant, branch, document kind, document identity,
//     revision and destination, coordinated with the browser kitchen claim.
//     An 'unclaimed' row carries no claimed_by/claimed_at; a row in
//     not_sent/accepted/uncertain carries outcome_at.
//
// Document identity: a receipt document is the confirmed demo sale
// (document_id = demo_sales.id, revision 1); a kitchen document is one
// station portion of a routed kitchen batch (document_id =
// kitchen_station_portions.id, revision 1) — the same identity the web
// POST /api/kitchen-orders/[id]/print stamps in
// kitchen_station_portions.printed_at.
//
// Persistence: the business transaction persists one 'unclaimed' original
// job per active destination of its branch: the fenced confirmation
// (commitConfirmedSale) for every active 'receipt' destination, and the
// kitchen send (orderSend / submitHeld) for every active 'kitchen'
// destination per station portion. Destinations of another branch, inactive
// destinations and destinations of the other document kind receive no job.
//
// POST /api/mobile/print-jobs/{jobId}/claim — body (strict):
//   { destinationId: uuid, transport: 'lan'|'bluetooth'|'system'|'pdf',
//     paperMm: 58|80|null, capabilityRevision: integer >= 1,
//     copy?: boolean }
// The live mobile session must be bound to a branch (unbound: 403
// BRANCH_DENIED) and the job must belong to its tenant and branch (another
// branch or tenant: 404 NOT_FOUND, no foreign details). Permission:
// 'createSales' for a receipt document, 'takeRestaurantOrders' or
// 'manageRestaurantOrders' for a kitchen document; missing permission: 403
// MOBILE_NOT_ALLOWED. The presented destination must be the job's
// destination, active, with transport, paperMm and capabilityRevision equal
// to its current registration — otherwise 409 PRINT_CAPABILITY_STALE (the
// stale capability message) and the job is untouched.
//   Original (copy absent or false):
//   - 'unclaimed' or a proven 'not_sent' job becomes 'claimed' (claimed_by =
//     actor users.id, claimed_at = now(), outcome cleared);
//   - a job already 'claimed', 'accepted' or 'uncertain' (a stranded claim is
//     treated as uncertain) answers 409 PRINT_ALREADY_CLAIMED: an uncertain
//     delivery never produces an automatic duplicate;
//   - a kitchen job is claimed in the same transaction as the shared kitchen
//     original: the station portion is stamped printed_at = now(),
//     printed_by = actor, print_origin = 'online' only when printed_at is
//     NULL. A portion the browser already stamped answers 409
//     PRINT_ALREADY_CLAIMED; a portion the mobile stamped makes the web
//     POST /api/kitchen-orders/[id]/print answer { copy: true }.
//   Marked copy (copy: true):
//   - always allowed for an authorized member; creates a SEPARATE job row
//     (copy = true, state 'claimed', same document and destination) and
//     answers that row's id. It reads the existing document only and creates
//     no sale, tender, stock, kitchen order or portion.
// 200 answer: { jobId (the claimed row; the new row for a copy), copy,
//   documentKind, documentId, destination: { id, name, transport, paperMm,
//   printableDots, targetRef }, document } where document is
//   receipt: { kind: 'receipt', documentId, revision: 1, copy,
//     mark: 'COPY'|null, demo: true, receiptNo, total, payment: 'simulated',
//     lines: [{ itemId, name, quantity, price, subtotal }] }
//   kitchen: { kind: 'kitchen', documentId, revision: 1, copy,
//     mark: 'COPY'|null, orderNo, batchNo, stationId, stationName,
//     items: [{ name, quantity }] }
//
// POST /api/mobile/print-jobs/{jobId}/outcome — body (strict):
//   { state: 'not_sent'|'accepted'|'uncertain' }
// Same scope and permission as the claim. The job must be 'claimed' and
// belong to the bound branch; any other state answers 409
// PRINT_OUTCOME_INVALID (an outcome is recorded once; a proven 'not_sent'
// original may be claimed again). 200 answer: { jobId, state }.
//
// Refusals: NOT_FOUND (404), MOBILE_VERSION_UNSUPPORTED (400),
// INVALID_REQUEST (400), UNAUTHENTICATED (401), BRANCH_DENIED (403),
// MOBILE_NOT_ALLOWED (403), PRINT_CAPABILITY_STALE (409),
// PRINT_ALREADY_CLAIMED (409), PRINT_OUTCOME_INVALID (409),
// VALIDATION_UNAVAILABLE (503). Every answer is private, no-store, with no
// Set-Cookie. Both routes belong to the mobile ingress allowlist
// (/api/mobile/print-jobs/{lowercase uuid}/{claim|outcome}).

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const OPERATIONS = '/api/mobile/operations'
const RESTAURANT = '/api/mobile/restaurant'
const PRINT_JOBS = '/api/mobile/print-jobs'
const INSTALLATION = '37000000-0000-4000-8000-0000000000e1'

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = '37000000-0000-4000-8000-000000000051'
const ITEM_B = '37000000-0000-4000-8000-000000000052'

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET
const originalDemo = process.env.POSPAY_MOBILE_DEMO

let database: PGlite
let mockPool: ReturnType<typeof pgliteAsPool> & {
  query: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']
}
let mockWebSession: unknown = null

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/auth', () => ({
  // Defer the DB import until the session mock is available to withAuthTenant.
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
  authWithCompany: jest.fn(async () => mockWebSession),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

jest.mock('jose', () => ({
  jwtVerify: jest.fn(async (token: string, _key: unknown, options?: { audience?: string }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jsonwebtoken = require('jsonwebtoken') as typeof import('jsonwebtoken')
    return { payload: jsonwebtoken.verify(token, process.env.NEXTAUTH_SECRET || '', {
      audience: options?.audience, algorithms: ['HS256'],
    }) }
  }),
}))

type Handler = (request: NextRequest) => Promise<Response>
type IdHandler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>
let sessionPost: Handler
let contextGet: Handler
let bindPost: Handler
let operationsPost: Handler
let confirmPost: IdHandler
let restaurantPost: Handler
let printClaimPost: IdHandler
let printOutcomePost: IdHandler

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

async function login(email: string): Promise<string> {
  const response = await sessionPost(request(SESSION, { method: 'POST', body: { email, password: PASSWORD } }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  return (await response.json()).token
}

async function bindContext(token: string): Promise<Record<string, unknown>> {
  const response = await contextGet(request(CONTEXT, { token }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json()
}

interface DraftBinding {
  installationId: string
  binding: string
  tenantId: string
  branchId: string
  userId: string
}

async function bound(token: string, installationId = INSTALLATION): Promise<DraftBinding> {
  const response = await bindPost(request(BIND, { method: 'POST', token, body: { installationId } }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json() as Promise<DraftBinding>
}

function claim(token: string, jobId: string, body: unknown) {
  return printClaimPost(request(`${PRINT_JOBS}/${jobId}/claim`, { method: 'POST', token, body }), {
    params: Promise.resolve({ id: jobId }),
  })
}

function outcome(token: string, jobId: string, body: unknown) {
  return printOutcomePost(request(`${PRINT_JOBS}/${jobId}/outcome`, { method: 'POST', token, body }), {
    params: Promise.resolve({ id: jobId }),
  })
}

function restaurantAction(token: string, name: string, input: unknown = {}) {
  return restaurantPost(request(RESTAURANT, { method: 'POST', token, body: { action: name, input } }))
}

function webKitchenPrint(batchId: string, body: unknown) {
  return kitchenPrintPost(
    new NextRequest(`https://${MOBILE_HOST}/api/kitchen-orders/${batchId}/print`, {
      method: 'POST',
      headers: { host: MOBILE_HOST, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: batchId }) },
  )
}

async function ok<T = Record<string, unknown>>(response: Response): Promise<T> {
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json() as Promise<T>
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

interface Member {
  accountId: string
  userId: string
  email: string
}

function uniqueEmail(label: string) {
  return `${label}.${randomUUID().slice(0, 8)}@mobile-fixture.test`
}

async function seedMember(options: {
  email: string; tenantId: string; role: string; branchIds?: string[]
}): Promise<Member> {
  const accountId = randomUUID()
  const userId = randomUUID()
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Fixture Member', 'en')`,
    [accountId, options.email, await bcrypt.hash(PASSWORD, 4)],
  )
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, false, now())`,
    [accountId, options.tenantId, options.role],
  )
  const scoped = (options.branchIds?.length ?? 0) > 0
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', 'Fixture Member', $5, $6)`,
    [userId, accountId, options.tenantId, options.email, options.role, scoped ? 'scoped' : 'company'],
  )
  for (const branchId of options.branchIds ?? []) {
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [
      options.tenantId, userId, branchId,
    ])
  }
  return { accountId, userId, email: options.email }
}

interface DestinationSeed {
  tenantId: string
  branchId: string
  name: string
  documentKind?: 'receipt' | 'kitchen'
  mode?: 'automatic' | 'manual'
  transport?: 'lan' | 'bluetooth' | 'system' | 'pdf'
  paperMm?: 58 | 80 | null
  printableDots?: number | null
  targetRef?: string
  active?: boolean
  capabilityRevision?: number
}

async function seedDestination(options: DestinationSeed): Promise<string> {
  const id = randomUUID()
  const transport = options.transport ?? 'lan'
  const thermal = transport === 'lan' || transport === 'bluetooth'
  const paperMm = options.paperMm === undefined ? (thermal ? 80 : null) : options.paperMm
  const printableDots = options.printableDots === undefined
    ? (thermal ? (paperMm === 58 ? 384 : 576) : null)
    : options.printableDots
  await database.query(
    `INSERT INTO mobile_print_destinations
       (id, tenant_id, branch_id, name, document_kind, mode, transport, paper_mm, printable_dots,
        target_ref, active, capability_revision)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      id, options.tenantId, options.branchId, options.name, options.documentKind ?? 'receipt',
      options.mode ?? 'automatic', transport, paperMm, printableDots,
      options.targetRef ?? `lan:10.0.0.5:9100`, options.active ?? true, options.capabilityRevision ?? 1,
    ],
  )
  return id
}

interface JobRow {
  id: string
  tenant_id: string
  branch_id: string
  destination_id: string
  document_kind: string
  document_id: string
  document_revision: number
  copy: boolean
  state: string
  claimed_by: string | null
  claimed_at: Date | null
  outcome_at: Date | null
}

async function jobs(tenantId: string): Promise<JobRow[]> {
  const result = await database.query<JobRow>(
    `SELECT id, tenant_id, branch_id, destination_id, document_kind, document_id, document_revision,
            copy, state, claimed_by, claimed_at, outcome_at
       FROM mobile_print_jobs WHERE tenant_id = $1
      ORDER BY document_kind, document_id, copy, destination_id, created_at, id`,
    [tenantId],
  )
  return result.rows
}

async function jobRow(id: string): Promise<JobRow> {
  const result = await database.query<JobRow>(
    `SELECT id, tenant_id, branch_id, destination_id, document_kind, document_id, document_revision,
            copy, state, claimed_by, claimed_at, outcome_at
       FROM mobile_print_jobs WHERE id = $1`,
    [id],
  )
  return result.rows[0]
}

interface CartLine {
  itemId: string
  quantity: number
  price: string
}

function draftDigest(shiftId: string, customerId: string | null, lines: CartLine[]): string {
  const canonical = `${shiftId}\n${customerId ?? '-'}\n${[...lines]
    .sort((left, right) => (left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1 : 0))
    .map((line) => `${line.itemId}|${line.quantity}|${line.price}\n`)
    .join('')}`
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

async function seedDemoCatalog() {
  await database.query(
    `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
     VALUES ($1, $3, $4, 'Demo Water', '1.500', 10), ($2, $3, $4, 'Demo Juice', '2.250', 5)`,
    [ITEM_A, ITEM_B, ALPHA.id, ALPHA.branchId],
  )
}

async function openShift(tenantId: string, branchId: string, userId: string): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash)
     VALUES ($1, $2, $3, $4, '0.000', '0.000')`,
    [id, tenantId, branchId, userId],
  )
  return id
}

async function demoCounts() {
  const result = await database.query<{
    sales: number; lines: number; tenders: number; intents: number; stock: number
  }>(
    `SELECT (SELECT count(*)::int FROM mobile_demo.demo_sales) AS sales,
            (SELECT count(*)::int FROM mobile_demo.demo_sale_lines) AS lines,
            (SELECT count(*)::int FROM mobile_demo.demo_sale_tenders) AS tenders,
            (SELECT count(*)::int FROM mobile_demo.demo_output_intents) AS intents,
            (SELECT stock FROM mobile_demo.demo_items WHERE id = $1) AS stock`,
    [ITEM_A],
  )
  return result.rows[0]
}

/** Confirms one scoped cash sale through the real reserve + fenced confirm handlers. */
async function confirmReceipt(token: string, binding: DraftBinding, shiftId: string): Promise<{ saleId: string; receiptNo: string }> {
  const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
  const operationId = randomUUID()
  const reserved = await operationsPost(request(OPERATIONS, {
    method: 'POST',
    token,
    body: {
      installationId: binding.installationId,
      binding: binding.binding,
      kind: 'sale',
      proposedOperationId: operationId,
      workRef: randomUUID(),
      revision: 1,
      termsFingerprint: draftDigest(shiftId, null, lines),
      shiftId,
      lines,
    },
  }))
  expect(reserved.status).toBe(200)
  expect(await reserved.json()).toMatchObject({ status: 'reserved', operationId })
  const confirmed = await confirmPost(request(`${OPERATIONS}/${operationId}/confirm`, {
    method: 'POST',
    token,
    body: {
      installationId: binding.installationId,
      binding: binding.binding,
      revision: 1,
      generation: 1,
      termsFingerprint: draftDigest(shiftId, null, lines),
      shiftId,
      lines,
      tenders: [{ method: 'cash', amount: '1.500' }],
    },
  }), { params: Promise.resolve({ id: operationId }) })
  const view = await ok<{ state: string; resultRef: string; receipt: { receiptNo: string } }>(confirmed)
  expect(view.state).toBe('committed')
  return { saleId: view.resultRef, receiptNo: view.receipt.receiptNo }
}

interface KitchenTicket {
  ticketId: string
  stationId: string
  stationName: string
}

interface SentKitchenOrder {
  orderId: string
  orderNo: string
  batchId: string
  tickets: KitchenTicket[]
}

/** Creates and sends one dine-in order (Burger on Grill, Tea x2 on Drinks) through the real mobile restaurant bridge. */
async function sentKitchenOrder(token: string): Promise<SentKitchenOrder> {
  const stateResponse = await restaurantAction(token, 'state')
  const state = await ok<{
    tables: Array<{ id: string; name: string }>
    menu: Array<{ id: string; name: string }>
  }>(stateResponse)
  const table = state.tables.find((entry) => entry.name === 'T1')
  const burger = state.menu.find((entry) => entry.name === 'Burger')
  const tea = state.menu.find((entry) => entry.name === 'Tea')
  expect(table).toBeDefined()
  expect(burger).toBeDefined()
  expect(tea).toBeDefined()
  const created = await restaurantAction(token, 'orderCreate', {
    orderType: 'dine_in',
    tableId: table!.id,
    items: [{ itemId: burger!.id, quantity: 1 }, { itemId: tea!.id, quantity: 2 }],
  })
  const order = await ok<{ orderId: string; orderNo: string }>(created)
  const sent = await restaurantAction(token, 'orderSend', { orderId: order.orderId })
  const view = await ok<{ orderId: string; tickets: KitchenTicket[] }>(sent)
  expect(view.tickets.map((ticket) => ticket.stationName).sort()).toEqual(['Drinks', 'Grill'])
  const batch = await database.query<{ id: string }>(
    `SELECT id FROM kitchen_orders WHERE tenant_id = $1 AND restaurant_order_id = $2`,
    [BETA.id, order.orderId],
  )
  return { orderId: order.orderId, orderNo: order.orderNo, batchId: batch.rows[0].id, tickets: view.tickets }
}

async function portionStamp(portionId: string) {
  const result = await database.query<{ printed_at: Date | null; printed_by: string | null; print_origin: string | null }>(
    'SELECT printed_at, printed_by, print_origin FROM kitchen_station_portions WHERE id = $1',
    [portionId],
  )
  return result.rows[0]
}

async function kitchenCounts() {
  const result = await database.query<{ orders: number; batches: number; portions: number; items: number }>(
    `SELECT (SELECT count(*)::int FROM restaurant_orders WHERE tenant_id = $1) AS orders,
            (SELECT count(*)::int FROM kitchen_orders WHERE tenant_id = $1) AS batches,
            (SELECT count(*)::int FROM kitchen_station_portions WHERE tenant_id = $1) AS portions,
            (SELECT count(*)::int FROM kitchen_order_items WHERE tenant_id = $1) AS items`,
    [BETA.id],
  )
  return result.rows[0]
}

async function resetKitchen() {
  await database.query('DELETE FROM restaurant_customer_collection_items WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM restaurant_customer_collections WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM restaurant_customer_display_readiness WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_order_items WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_station_portions WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_orders WHERE tenant_id = $1', [BETA.id])
  await database.transaction(async (tx) => {
    await tx.query('DELETE FROM restaurant_bill_part_lines WHERE tenant_id = $1', [BETA.id])
    await tx.query('DELETE FROM restaurant_bill_parts WHERE tenant_id = $1', [BETA.id])
    await tx.query('DELETE FROM restaurant_order_items WHERE tenant_id = $1', [BETA.id])
    await tx.query('DELETE FROM restaurant_orders WHERE tenant_id = $1', [BETA.id])
  })
  await database.query(
    'UPDATE restaurant_tables SET status = $2, current_order_id = NULL, occupied_at = NULL WHERE tenant_id = $1',
    [BETA.id, 'available'],
  )
  await database.query(
    'UPDATE branches SET kitchen_stations_enabled = false WHERE tenant_id = $1',
    [BETA.id],
  )
  await database.query('DELETE FROM kitchen_station_assignments WHERE tenant_id = $1', [BETA.id])
  await database.query('DELETE FROM kitchen_stations WHERE tenant_id = $1', [BETA.id])
  await database.query(`UPDATE branches SET kitchen_output = 'kds' WHERE tenant_id = $1`, [BETA.id])
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-print-secret-037g'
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
  await database.query(`UPDATE tenants SET currency = 'KWD' WHERE id = $1`, [BETA.id])
  // The deployed demo schema as bootstrap.mjs applies it: provision.sql, then
  // the idempotent mobile_demo DDL and app_user grants of pos.sql.
  const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
  await database.exec(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
  await database.exec(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

  sessionPost = (await import('@/app/api/mobile/session/route')).POST
  contextGet = (await import('@/app/api/mobile/context/route')).GET
  bindPost = (await import('@/app/api/mobile/drafts/bind/route')).POST
  operationsPost = (await import('@/app/api/mobile/operations/route')).POST
  confirmPost = (await import('@/app/api/mobile/operations/[id]/confirm/route')).POST
  restaurantPost = (await import('@/app/api/mobile/restaurant/route')).POST
  // T044 routes: resolved through string variables so this suite lists and
  // fails at run time (not at compile time) until the handlers exist.
  const claimModule = '@/app/api/mobile/print-jobs/[id]/claim/route'
  const outcomeModule = '@/app/api/mobile/print-jobs/[id]/outcome/route'
  printClaimPost = (await import(claimModule)).POST
  printOutcomePost = (await import(outcomeModule)).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  mockWebSession = null
  await database.exec(
    'TRUNCATE mobile_print_jobs, mobile_print_destinations, mobile_management_results, mobile_operations, ' +
    'account_sessions, rate_limit_attempts',
  )
  await database.exec(
    'TRUNCATE mobile_demo.demo_return_refunds, mobile_demo.demo_return_lines, mobile_demo.demo_returns, ' +
    'mobile_demo.demo_sale_lines, mobile_demo.demo_sale_tenders, mobile_demo.demo_sales, ' +
    'mobile_demo.demo_output_intents, mobile_demo.demo_shifts, mobile_demo.demo_items, mobile_demo.demo_customers',
  )
  await resetKitchen()
  await seedDemoCatalog()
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

describe('T041 mobile print jobs: ingress, routing, original/copy and uncertain delivery', () => {
  it('refuses a wrong host, version, unauthenticated call, malformed or unknown id and a non-strict body', async () => {
    const destinationId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Front LAN', targetRef: 'lan:10.0.0.5:9100',
    })
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    await confirmReceipt(token, binding, shiftId)
    const [job] = await jobs(ALPHA.id)
    expect(job).toBeDefined()
    const body = { destinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }

    await expectError(
      await printClaimPost(request(`${PRINT_JOBS}/${job.id}/claim`, { method: 'POST', host: 'alpha.pospay.test', token, body }), { params: Promise.resolve({ id: job.id }) }),
      404, 'NOT_FOUND')
    await expectError(
      await printClaimPost(request(`${PRINT_JOBS}/${job.id}/claim`, { method: 'POST', version: '2', token, body }), { params: Promise.resolve({ id: job.id }) }),
      400, 'MOBILE_VERSION_UNSUPPORTED')
    await expectError(await claim('', job.id, body), 401, 'UNAUTHENTICATED')
    await expectError(
      await printClaimPost(request(`${PRINT_JOBS}/NOT-A-JOB/claim`, { method: 'POST', token, body }), { params: Promise.resolve({ id: 'NOT-A-JOB' }) }),
      404, 'NOT_FOUND')
    await expectError(await claim(token, randomUUID(), body), 404, 'NOT_FOUND')
    await expectError(await claim(token, job.id, { ...body, extra: true }), 400, 'INVALID_REQUEST')
    await expectError(await claim(token, job.id, { destinationId, transport: 'lan', paperMm: 80 }), 400, 'INVALID_REQUEST')
    await expectError(await claim(token, job.id, { ...body, transport: 'usb' }), 400, 'INVALID_REQUEST')
    await expectError(await claim(token, job.id, { ...body, capabilityRevision: 0 }), 400, 'INVALID_REQUEST')

    await expectError(await outcome('', job.id, { state: 'accepted' }), 401, 'UNAUTHENTICATED')
    await expectError(
      await printOutcomePost(request(`${PRINT_JOBS}/${job.id}/outcome`, { method: 'POST', host: 'alpha.pospay.test', token, body: { state: 'accepted' } }), { params: Promise.resolve({ id: job.id }) }),
      404, 'NOT_FOUND')
    await expectError(await outcome(token, job.id, { state: 'claimed' }), 400, 'INVALID_REQUEST')
    await expectError(await outcome(token, job.id, { state: 'accepted', note: 'x' }), 400, 'INVALID_REQUEST')
    // An unclaimed job has no outcome to record.
    await expectError(await outcome(token, job.id, { state: 'accepted' }), 409, 'PRINT_OUTCOME_INVALID')
    expect(await jobRow(job.id)).toMatchObject({ state: 'unclaimed', claimed_by: null, claimed_at: null, outcome_at: null })
  })

  it('routes a confirmed receipt to the active receipt destinations of its branch and claims one original per destination', async () => {
    const autoId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Front LAN', targetRef: 'lan:10.0.0.5:9100',
    })
    const manualId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Counter BT', mode: 'manual', transport: 'bluetooth',
      paperMm: 58, targetRef: 'bt:POS-58-01',
    })
    const otherBranchId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.otherBranchId, name: 'Other LAN', targetRef: 'lan:10.0.0.6:9100',
    })
    const inactiveId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Closed LAN', targetRef: 'lan:10.0.0.7:9100', active: false,
    })
    const kitchenId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Main Kitchen', documentKind: 'kitchen', targetRef: 'lan:10.0.0.8:9100',
    })
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const { saleId, receiptNo } = await confirmReceipt(token, binding, shiftId)

    // One unclaimed original per active receipt destination of the branch only.
    const created = await jobs(ALPHA.id)
    expect(created).toHaveLength(2)
    expect(created.map((job) => job.destination_id).sort()).toEqual([autoId, manualId].sort())
    for (const job of created) {
      expect(job).toMatchObject({
        tenant_id: ALPHA.id, branch_id: ALPHA.branchId, document_kind: 'receipt', document_id: saleId,
        document_revision: 1, copy: false, state: 'unclaimed', claimed_by: null, claimed_at: null, outcome_at: null,
      })
    }
    expect(created.map((job) => job.destination_id)).not.toContain(otherBranchId)
    expect(created.map((job) => job.destination_id)).not.toContain(inactiveId)
    expect(created.map((job) => job.destination_id)).not.toContain(kitchenId)
    const autoJob = created.find((job) => job.destination_id === autoId)!
    const manualJob = created.find((job) => job.destination_id === manualId)!
    const before = await demoCounts()

    // The automatic destination claim returns the prepared receipt document once.
    const first = await claim(token, autoJob.id, { destinationId: autoId, transport: 'lan', paperMm: 80, capabilityRevision: 1 })
    expectPrivate(first)
    expect(first.status).toBe(200)
    const view = await first.json()
    expect(view).toMatchObject({
      jobId: autoJob.id,
      copy: false,
      documentKind: 'receipt',
      documentId: saleId,
      destination: {
        id: autoId, name: 'Front LAN', transport: 'lan', paperMm: 80, printableDots: 576, targetRef: 'lan:10.0.0.5:9100',
      },
      document: {
        kind: 'receipt', documentId: saleId, revision: 1, copy: false, mark: null, demo: true,
        receiptNo, total: '1.500', payment: 'simulated',
        lines: [{ itemId: ITEM_A, name: 'Demo Water', quantity: 1, price: '1.500', subtotal: '1.500' }],
      },
    })
    expect(await jobRow(autoJob.id)).toMatchObject({
      state: 'claimed', copy: false, claimed_by: STAFF.userId, outcome_at: null,
    })
    expect((await jobRow(autoJob.id)).claimed_at).not.toBeNull()

    // A second claim of the same original is refused: no duplicate automatic print.
    await expectError(await claim(token, autoJob.id, { destinationId: autoId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }),
      409, 'PRINT_ALREADY_CLAIMED')
    expect(await jobs(ALPHA.id)).toHaveLength(2)
    expect(await jobRow(autoJob.id)).toMatchObject({ state: 'claimed', claimed_by: STAFF.userId })

    // The manual destination is its own original with its own 58 mm profile.
    const manual = await claim(token, manualJob.id, { destinationId: manualId, transport: 'bluetooth', paperMm: 58, capabilityRevision: 1 })
    expect(manual.status).toBe(200)
    expect(await manual.json()).toMatchObject({
      jobId: manualJob.id, copy: false,
      destination: { id: manualId, name: 'Counter BT', transport: 'bluetooth', paperMm: 58, printableDots: 384, targetRef: 'bt:POS-58-01' },
      document: { kind: 'receipt', documentId: saleId, copy: false, mark: null, receiptNo, total: '1.500' },
    })

    // The outcome is recorded once; a recorded job refuses another outcome.
    const accepted = await outcome(token, autoJob.id, { state: 'accepted' })
    expect(accepted.status).toBe(200)
    expectPrivate(accepted)
    expect(await accepted.json()).toEqual({ jobId: autoJob.id, state: 'accepted' })
    expect(await jobRow(autoJob.id)).toMatchObject({ state: 'accepted', claimed_by: STAFF.userId })
    expect((await jobRow(autoJob.id)).outcome_at).not.toBeNull()
    await expectError(await outcome(token, autoJob.id, { state: 'uncertain' }), 409, 'PRINT_OUTCOME_INVALID')
    expect(await jobRow(autoJob.id)).toMatchObject({ state: 'accepted' })

    // Claiming and recording outcomes never touches the sale, stock or drawer.
    expect(await demoCounts()).toEqual(before)
  }, 60_000)

  it('refuses a stale or mismatched print capability and accepts the current registration', async () => {
    const destinationId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Front LAN', targetRef: 'lan:10.0.0.5:9100',
    })
    const otherDestinationId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Counter BT', mode: 'manual', transport: 'bluetooth',
      paperMm: 58, targetRef: 'bt:POS-58-01',
    })
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    await confirmReceipt(token, binding, shiftId)
    const created = await jobs(ALPHA.id)
    const job = created.find((entry) => entry.destination_id === destinationId)!
    const otherJob = created.find((entry) => entry.destination_id === otherDestinationId)!
    expect(job).toBeDefined()

    // The printer is reconfigured after the job was prepared: capability revision 2.
    await database.query(
      `UPDATE mobile_print_destinations
          SET capability_revision = 2, transport = 'bluetooth', paper_mm = 58, printable_dots = 384,
              target_ref = 'bt:NEW-58'
        WHERE id = $1`,
      [destinationId],
    )

    // The device still presents its old capability: refused, the job stays unclaimed.
    await expectError(await claim(token, job.id, { destinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }),
      409, 'PRINT_CAPABILITY_STALE')
    await expectError(await claim(token, job.id, { destinationId, transport: 'bluetooth', paperMm: 58, capabilityRevision: 1 }),
      409, 'PRINT_CAPABILITY_STALE')
    await expectError(await claim(token, job.id, { destinationId, transport: 'bluetooth', paperMm: 80, capabilityRevision: 2 }),
      409, 'PRINT_CAPABILITY_STALE')
    // The destination named by the device is not the destination of this job.
    await expectError(await claim(token, job.id, { destinationId: otherDestinationId, transport: 'bluetooth', paperMm: 58, capabilityRevision: 1 }),
      409, 'PRINT_CAPABILITY_STALE')
    expect(await jobRow(job.id)).toMatchObject({ state: 'unclaimed', claimed_by: null })

    // A deactivated destination is a stale capability too.
    await database.query('UPDATE mobile_print_destinations SET active = false WHERE id = $1', [destinationId])
    await expectError(await claim(token, job.id, { destinationId, transport: 'bluetooth', paperMm: 58, capabilityRevision: 2 }),
      409, 'PRINT_CAPABILITY_STALE')
    await database.query('UPDATE mobile_print_destinations SET active = true WHERE id = $1', [destinationId])

    // The refreshed capability claims the same untouched original.
    const claimed = await claim(token, job.id, { destinationId, transport: 'bluetooth', paperMm: 58, capabilityRevision: 2 })
    expect(claimed.status).toBe(200)
    expectPrivate(claimed)
    expect(await claimed.json()).toMatchObject({
      jobId: job.id, copy: false,
      destination: { id: destinationId, name: 'Front LAN', transport: 'bluetooth', paperMm: 58, printableDots: 384, targetRef: 'bt:NEW-58' },
      document: { kind: 'receipt', copy: false, mark: null },
    })
    expect(await jobRow(job.id)).toMatchObject({ state: 'claimed', claimed_by: STAFF.userId })
    expect(await jobRow(otherJob.id)).toMatchObject({ state: 'unclaimed' })
  }, 60_000)

  it('scopes claims to the bound branch and the print permission', async () => {
    const mainDestinationId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Front LAN', targetRef: 'lan:10.0.0.5:9100',
    })
    await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.otherBranchId, name: 'Other LAN', targetRef: 'lan:10.0.0.6:9100',
    })
    await seedDestination({
      tenantId: BETA.id, branchId: BETA.branchId, name: 'Beta LAN', targetRef: 'lan:10.0.0.9:9100',
    })
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    await confirmReceipt(token, binding, shiftId)
    const [job] = await jobs(ALPHA.id)
    const body = { destinationId: mainDestinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }

    // Another branch of the same tenant, and another tenant: no foreign details.
    const otherCashier = await seedMember({
      email: uniqueEmail('other-cashier'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.otherBranchId],
    })
    const otherToken = await login(otherCashier.email)
    expect(await bindContext(otherToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.otherBranchId })
    await expectError(await claim(otherToken, job.id, body), 404, 'NOT_FOUND')

    const betaToken = await login(OWNER.email)
    expect(await bindContext(betaToken)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })
    await expectError(await claim(betaToken, job.id, body), 404, 'NOT_FOUND')

    // A member of the branch without createSales cannot claim a receipt document.
    const chef = await seedMember({
      email: uniqueEmail('chef'), tenantId: ALPHA.id, role: 'chef', branchIds: [ALPHA.branchId],
    })
    const chefToken = await login(chef.email)
    expect(await bindContext(chefToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.branchId })
    await expectError(await claim(chefToken, job.id, body), 403, 'MOBILE_NOT_ALLOWED')

    const technician = await seedMember({
      email: uniqueEmail('technician'), tenantId: ALPHA.id, role: 'technician', branchIds: [ALPHA.branchId],
    })
    const technicianToken = await login(technician.email)
    await bindContext(technicianToken)
    await expectError(await claim(technicianToken, job.id, body), 403, 'MOBILE_NOT_ALLOWED')

    // A company-wide member with two branches and no selected branch has no operating context.
    const companyManager = await seedMember({
      email: uniqueEmail('company-manager'), tenantId: ALPHA.id, role: 'manager',
    })
    const managerToken = await login(companyManager.email)
    expect(await bindContext(managerToken)).toMatchObject({ tenantId: ALPHA.id, branchId: null })
    await expectError(await claim(managerToken, job.id, body), 403, 'BRANCH_DENIED')

    // None of the refusals changed the original; the bound cashier still claims it.
    expect(await jobRow(job.id)).toMatchObject({ state: 'unclaimed', claimed_by: null })
    const claimed = await claim(token, job.id, body)
    expect(claimed.status).toBe(200)
    expect(await claimed.json()).toMatchObject({ jobId: job.id, copy: false, document: { receiptNo: expect.stringMatching(/^DEMO-/) } })
    // The outcome carries the same permission: the chef cannot record it.
    await expectError(await outcome(chefToken, job.id, { state: 'accepted' }), 403, 'MOBILE_NOT_ALLOWED')
    expect(await jobRow(job.id)).toMatchObject({ state: 'claimed', claimed_by: STAFF.userId, outcome_at: null })
  }, 60_000)

  it('routes a kitchen ticket to the kitchen destination and keeps one shared original with the browser', async () => {
    const kitchenDestinationId = await seedDestination({
      tenantId: BETA.id, branchId: BETA.branchId, name: 'Kitchen LAN', documentKind: 'kitchen',
      targetRef: 'lan:10.0.0.9:9100',
    })
    const receiptDestinationId = await seedDestination({
      tenantId: BETA.id, branchId: BETA.branchId, name: 'Cashier LAN', documentKind: 'receipt',
      targetRef: 'lan:10.0.0.10:9100',
    })
    const betaManager = await seedMember({
      email: uniqueEmail('beta-manager'), tenantId: BETA.id, role: 'manager', branchIds: [BETA.branchId],
    })
    const token = await login(OWNER.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })
    const sent = await sentKitchenOrder(token)
    const grill = sent.tickets.find((ticket) => ticket.stationName === 'Grill')!
    const drinks = sent.tickets.find((ticket) => ticket.stationName === 'Drinks')!

    // One unclaimed original per station portion, on the kitchen destination only.
    const created = await jobs(BETA.id)
    expect(created).toHaveLength(2)
    expect(created.map((job) => job.document_id).sort()).toEqual([grill.ticketId, drinks.ticketId].sort())
    for (const job of created) {
      expect(job).toMatchObject({
        tenant_id: BETA.id, branch_id: BETA.branchId, destination_id: kitchenDestinationId,
        document_kind: 'kitchen', document_revision: 1, copy: false, state: 'unclaimed',
        claimed_by: null, claimed_at: null, outcome_at: null,
      })
    }
    expect(created.map((job) => job.destination_id)).not.toContain(receiptDestinationId)
    const grillJob = created.find((job) => job.document_id === grill.ticketId)!
    const drinksJob = created.find((job) => job.document_id === drinks.ticketId)!
    const capability = { destinationId: kitchenDestinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }
    const before = await kitchenCounts()

    // The mobile claim of the Grill portion is the shared original: the portion is stamped once.
    const claimed = await claim(token, grillJob.id, capability)
    expect(claimed.status).toBe(200)
    expectPrivate(claimed)
    expect(await claimed.json()).toMatchObject({
      jobId: grillJob.id, copy: false, documentKind: 'kitchen', documentId: grill.ticketId,
      destination: { id: kitchenDestinationId, name: 'Kitchen LAN', transport: 'lan', paperMm: 80, printableDots: 576, targetRef: 'lan:10.0.0.9:9100' },
      document: {
        kind: 'kitchen', documentId: grill.ticketId, revision: 1, copy: false, mark: null,
        orderNo: sent.orderNo, batchNo: 1, stationId: grill.stationId, stationName: 'Grill',
        items: [{ name: 'Burger', quantity: 1 }],
      },
    })
    const grillStamped = await portionStamp(grill.ticketId)
    expect(grillStamped.printed_at).not.toBeNull()
    expect(grillStamped).toMatchObject({ printed_by: OWNER.userId, print_origin: 'online' })
    await expectError(await claim(token, grillJob.id, capability), 409, 'PRINT_ALREADY_CLAIMED')

    // The browser route now sees the shared original already claimed and answers COPY.
    mockWebSession = {
      user: {
        id: betaManager.userId, tenantId: BETA.id, accountId: betaManager.accountId, role: 'manager',
        isOwner: false, mode: 'company', tenantSlug: 'beta-fixture', businessType: 'restaurant',
        email: betaManager.email, name: 'Fixture Member', sessionVersion: 0,
      },
    }
    await database.query(`UPDATE branches SET kitchen_output = 'kitchen_pc' WHERE tenant_id = $1 AND id = $2`, [BETA.id, BETA.branchId])
    const webGrill = await webKitchenPrint(sent.batchId, { branchId: BETA.branchId, screen: 'kds', stationId: grill.stationId })
    expect(webGrill.status).toBe(200)
    expect(await webGrill.json()).toEqual({ copy: true, stationId: grill.stationId, portionId: grill.ticketId })
    expect(await portionStamp(grill.ticketId)).toEqual(grillStamped)

    // The browser claims the Drinks original first; the mobile claim is refused.
    const webDrinks = await webKitchenPrint(sent.batchId, { branchId: BETA.branchId, screen: 'kds', stationId: drinks.stationId })
    expect(webDrinks.status).toBe(200)
    expect(await webDrinks.json()).toEqual({ copy: false, stationId: drinks.stationId, portionId: drinks.ticketId })
    expect(await portionStamp(drinks.ticketId)).toMatchObject({ printed_by: betaManager.userId, print_origin: 'online' })
    await expectError(await claim(token, drinksJob.id, capability), 409, 'PRINT_ALREADY_CLAIMED')

    // An explicit reprint is a separate marked-copy claim: it reads the document only.
    const copyResponse = await claim(token, grillJob.id, { ...capability, copy: true })
    expect(copyResponse.status).toBe(200)
    expectPrivate(copyResponse)
    const copy = await copyResponse.json() as { jobId: string; copy: boolean; documentKind: string; documentId: string; document: Record<string, unknown> }
    expect(copy.jobId).not.toBe(grillJob.id)
    expect(copy).toMatchObject({
      copy: true, documentKind: 'kitchen', documentId: grill.ticketId,
      document: {
        kind: 'kitchen', documentId: grill.ticketId, revision: 1, copy: true, mark: 'COPY',
        orderNo: sent.orderNo, batchNo: 1, stationId: grill.stationId, stationName: 'Grill',
        items: [{ name: 'Burger', quantity: 1 }],
      },
    })
    expect(await jobRow(copy.jobId)).toMatchObject({
      tenant_id: BETA.id, branch_id: BETA.branchId, destination_id: kitchenDestinationId,
      document_kind: 'kitchen', document_id: grill.ticketId, copy: true, state: 'claimed',
      claimed_by: OWNER.userId, outcome_at: null,
    })
    // The original row and the shared kitchen stamp are unchanged; no business work was created.
    expect(await jobRow(grillJob.id)).toMatchObject({ state: 'claimed', copy: false, claimed_by: OWNER.userId })
    expect(await portionStamp(grill.ticketId)).toEqual(grillStamped)
    expect(await kitchenCounts()).toEqual(before)
    const accepted = await outcome(token, copy.jobId, { state: 'accepted' })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ jobId: copy.jobId, state: 'accepted' })
    expect(await jobRow(copy.jobId)).toMatchObject({ state: 'accepted' })
  }, 60_000)

  it('suppresses an automatic duplicate after an uncertain delivery and lets an explicit marked copy run', async () => {
    const destinationId = await seedDestination({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, name: 'Front LAN', targetRef: 'lan:10.0.0.5:9100',
    })
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const capability = { destinationId, transport: 'lan', paperMm: 80, capabilityRevision: 1 }

    // First receipt: claimed, then the delivery becomes uncertain.
    const first = await confirmReceipt(token, binding, shiftId)
    const [firstJob] = await jobs(ALPHA.id)
    const claimed = await claim(token, firstJob.id, capability)
    expect(claimed.status).toBe(200)
    expect((await claimed.json()).document).toMatchObject({ receiptNo: first.receiptNo, copy: false, mark: null })
    const uncertain = await outcome(token, firstJob.id, { state: 'uncertain' })
    expect(uncertain.status).toBe(200)
    expectPrivate(uncertain)
    expect(await uncertain.json()).toEqual({ jobId: firstJob.id, state: 'uncertain' })
    expect(await jobRow(firstJob.id)).toMatchObject({ state: 'uncertain', claimed_by: STAFF.userId })
    const beforeCopy = await demoCounts()

    // No automatic duplicate: the original refuses another claim while uncertain.
    await expectError(await claim(token, firstJob.id, capability), 409, 'PRINT_ALREADY_CLAIMED')
    expect(await jobRow(firstJob.id)).toMatchObject({ state: 'uncertain' })
    expect(await jobs(ALPHA.id)).toHaveLength(1)

    // The explicit reprint is a separate marked-copy claim of the same document.
    const copyResponse = await claim(token, firstJob.id, { ...capability, copy: true })
    expect(copyResponse.status).toBe(200)
    expectPrivate(copyResponse)
    const copy = await copyResponse.json() as { jobId: string; copy: boolean; documentKind: string; documentId: string; document: Record<string, unknown> }
    expect(copy.jobId).not.toBe(firstJob.id)
    expect(copy).toMatchObject({
      copy: true, documentKind: 'receipt', documentId: first.saleId,
      document: {
        kind: 'receipt', documentId: first.saleId, revision: 1, copy: true, mark: 'COPY', demo: true,
        receiptNo: first.receiptNo, total: '1.500', payment: 'simulated',
      },
    })
    expect(await jobRow(copy.jobId)).toMatchObject({
      destination_id: destinationId, document_kind: 'receipt', document_id: first.saleId,
      document_revision: 1, copy: true, state: 'claimed', claimed_by: STAFF.userId,
    })
    // The original stays uncertain; the copy created no sale, tender or stock effect.
    expect(await jobRow(firstJob.id)).toMatchObject({ state: 'uncertain' })
    expect(await demoCounts()).toEqual(beforeCopy)
    const accepted = await outcome(token, copy.jobId, { state: 'accepted' })
    expect(accepted.status).toBe(200)
    expect(await jobRow(copy.jobId)).toMatchObject({ state: 'accepted' })
    await expectError(await outcome(token, copy.jobId, { state: 'not_sent' }), 409, 'PRINT_OUTCOME_INVALID')

    // A proven not_sent outcome releases the same original row for a fresh claim.
    const second = await confirmReceipt(token, binding, shiftId)
    const secondJob = (await jobs(ALPHA.id)).find((job) => job.document_id === second.saleId && !job.copy)!
    expect(secondJob).toBeDefined()
    const secondClaim = await claim(token, secondJob.id, capability)
    expect(secondClaim.status).toBe(200)
    const notSent = await outcome(token, secondJob.id, { state: 'not_sent' })
    expect(notSent.status).toBe(200)
    expect(await notSent.json()).toEqual({ jobId: secondJob.id, state: 'not_sent' })
    expect(await jobRow(secondJob.id)).toMatchObject({ state: 'not_sent' })
    const reclaimed = await claim(token, secondJob.id, capability)
    expect(reclaimed.status).toBe(200)
    expect(await reclaimed.json()).toMatchObject({ jobId: secondJob.id, copy: false, document: { receiptNo: second.receiptNo, copy: false, mark: null } })
    expect(await jobRow(secondJob.id)).toMatchObject({ state: 'claimed', claimed_by: STAFF.userId, outcome_at: null })
    const originals = (await jobs(ALPHA.id)).filter((job) => job.document_id === second.saleId && !job.copy)
    expect(originals).toHaveLength(1)
  }, 60_000)
})
