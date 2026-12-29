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

// T018 (037-D US2), T022/T023 portion: the scoped sale-operation registry
// and its reserve, discovery, status and no-effect close routes over the real
// mobile session, tenant RLS, branch scope and fresh-permission code. These
// tests prove the registry constraints (composite tenant references, pending
// uniqueness, terminal markers, RLS and branch scope) and the operation
// lifecycle (matching reserve, changed-terms refusal, initiating-cashier
// scope, external exposure blocking closure and terminal replay refused)
// with two tenants. All data is synthetic; nothing here touches a shared
// database or an external service.

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const OPERATIONS = '/api/mobile/operations'
const INSTALLATION = '37000000-0000-4000-8000-0000000000e1'
const CUSTOMER = '37000000-0000-4000-8000-000000000061'

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = '37000000-0000-4000-8000-000000000051'
const ITEM_B = '37000000-0000-4000-8000-000000000052'
const ITEM_OTHER = '37000000-0000-4000-8000-000000000053'
const ITEM_BETA = '37000000-0000-4000-8000-000000000054'

const FINGERPRINT = 'c'.repeat(64)

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET
const originalDemo = process.env.POSPAY_MOBILE_DEMO

let database: PGlite
let mockPool: ReturnType<typeof pgliteAsPool> & {
  query: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']
}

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
let sessionHandlers: Record<'POST' | 'GET' | 'DELETE', Handler>
let contextHandlers: Record<'GET' | 'POST', Handler>
let bindPost: Handler
let operationsPost: Handler
let operationsGet: Handler
let statusGet: IdHandler
let closePost: IdHandler
let externalPost: IdHandler
let resolvePost: IdHandler
let confirmPost: IdHandler

interface CartLine {
  itemId: string
  quantity: number
  price: string
}

interface DraftBinding {
  installationId: string
  binding: string
  tenantId: string
  branchId: string
  userId: string
}

interface ReserveBody {
  installationId: string
  binding: string
  kind: 'sale'
  proposedOperationId?: string
  workRef: string
  revision: number
  termsFingerprint: string
  shiftId: string
  customerId?: string
  lines: CartLine[]
}

interface OperationRow {
  tenant_id: string
  branch_id: string
  user_id: string
  kind: string
  work_ref: string
  revision: number
  terms_fingerprint: string
  generation: number
  state: string
  result_ref: string | null
  payment_attempt_id: string | null
  created_at: Date
  updated_at: Date
}

interface DiscoveryExpectation {
  operationId: string
  kind: string
  workRef: string
  revision: number
  generation: number
  state: string
}

function request(
  url: string,
  options: { method?: string; host?: string; token?: string; body?: unknown; version?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(options.headers)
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

async function bindContext(token: string, body?: unknown) {
  const response = body === undefined
    ? await contextHandlers.GET(request(CONTEXT, { token }))
    : await contextHandlers.POST(request(CONTEXT, { method: 'POST', token, body }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json()
}

async function bound(token: string, installationId = INSTALLATION): Promise<DraftBinding> {
  const response = await bindPost(request(BIND, { method: 'POST', token, body: { installationId } }))
  expect(response.status).toBe(200)
  expectPrivate(response)
  const body = await response.json()
  expect(body).toEqual({
    installationId: expect.any(String),
    binding: expect.stringMatching(/^drt:v1:[A-Za-z0-9_-]{110,180}$/),
    tenantId: expect.any(String),
    branchId: expect.any(String),
    userId: expect.any(String),
  })
  return body as DraftBinding
}

function reserve(token: string, body: unknown) {
  return operationsPost(request(OPERATIONS, { method: 'POST', token, body }))
}

function discover(token: string) {
  return operationsGet(request(OPERATIONS, { token }))
}

function status(token: string, id: string) {
  return statusGet(request(`${OPERATIONS}/${id}`, { token }), { params: Promise.resolve({ id }) })
}

function close(token: string, id: string) {
  return closePost(request(`${OPERATIONS}/${id}/close`, { method: 'POST', token }), { params: Promise.resolve({ id }) })
}

function external(token: string, id: string, body: unknown) {
  return externalPost(request(`${OPERATIONS}/${id}/external`, { method: 'POST', token, body }), {
    params: Promise.resolve({ id }),
  })
}

function resolveOp(token: string, id: string, body: unknown) {
  return resolvePost(request(`${OPERATIONS}/${id}/resolve`, { method: 'POST', token, body }), {
    params: Promise.resolve({ id }),
  })
}

function confirm(token: string, id: string, body: unknown) {
  return confirmPost(request(`${OPERATIONS}/${id}/confirm`, { method: 'POST', token, body }), {
    params: Promise.resolve({ id }),
  })
}

async function expectDiscovery(token: string, expected: DiscoveryExpectation[]) {
  const response = await discover(token)
  expect(response.status).toBe(200)
  expectPrivate(response)
  const body = await response.json() as { operations: Array<DiscoveryExpectation & { createdAt: string }> }
  const byId = (left: { operationId: string }, right: { operationId: string }) => left.operationId.localeCompare(right.operationId)
  expect([...body.operations].sort(byId)).toEqual([...expected].sort(byId)
    .map((entry) => ({ ...entry, createdAt: expect.any(String) })))
}

/** The canonical DraftStore content digest: shift, customer or `-`, sorted `itemId|quantity|price` lines. */
function draftDigest(shiftId: string, customerId: string | null, lines: CartLine[]): string {
  const canonical = `${shiftId}\n${customerId ?? '-'}\n${[...lines]
    .sort((left, right) => (left.itemId < right.itemId ? -1 : left.itemId > right.itemId ? 1 : 0))
    .map((line) => `${line.itemId}|${line.quantity}|${line.price}\n`)
    .join('')}`
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function reserveBody(binding: DraftBinding, options: {
  shiftId: string
  lines: CartLine[]
  workRef?: string
  proposedOperationId?: string | null
  revision?: number
  customerId?: string | null
  termsFingerprint?: string
}): ReserveBody {
  const customerId = options.customerId ?? null
  const body: ReserveBody = {
    installationId: binding.installationId,
    binding: binding.binding,
    kind: 'sale',
    workRef: options.workRef ?? randomUUID(),
    revision: options.revision ?? 1,
    termsFingerprint: options.termsFingerprint ?? draftDigest(options.shiftId, customerId, options.lines),
    shiftId: options.shiftId,
    lines: options.lines,
  }
  if (options.proposedOperationId !== null) body.proposedOperationId = options.proposedOperationId ?? randomUUID()
  if (customerId) body.customerId = customerId
  return body
}

function sqlText(query: unknown): string {
  return typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
}

async function seedMember(options: {
  email: string; tenantId: string; role: string; branchIds?: string[]; isOwner?: boolean
}) {
  const id = randomUUID()
  const hash = await bcrypt.hash(PASSWORD, 4)
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Fixture Member', 'en')`,
    [id, options.email, hash],
  )
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, $4, now())`,
    [id, options.tenantId, options.role, options.isOwner ?? false],
  )
  const userId = randomUUID()
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', 'Fixture Member', $5, 'scoped')`,
    [userId, id, options.tenantId, options.email, options.role],
  )
  for (const branchId of options.branchIds ?? []) {
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [
      options.tenantId, userId, branchId,
    ])
  }
  return { id, email: options.email, userId }
}

function uniqueEmail(label: string) {
  return `${label}.${randomUUID().slice(0, 8)}@mobile-fixture.test`
}

async function seedDemoCatalog() {
  await database.query(
    `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
     VALUES ($1, $5, $6, 'Demo Water', '1.500', 10),
            ($2, $5, $6, 'Demo Juice', '2.250', 5),
            ($3, $5, $7, 'Demo Other', '1.000', 3),
            ($4, $8, $9, 'Beta Water', '2.000', 4)`,
    [ITEM_A, ITEM_B, ITEM_OTHER, ITEM_BETA, ALPHA.id, ALPHA.branchId, ALPHA.otherBranchId, BETA.id, BETA.branchId],
  )
  await database.query(
    `INSERT INTO mobile_demo.demo_customers (id, tenant_id, branch_id, name) VALUES ($1, $2, $3, 'Demo Customer')`,
    [CUSTOMER, ALPHA.id, ALPHA.branchId],
  )
}

async function openShift(
  tenantId: string, branchId: string, userId: string, expectedCash = '0.000',
): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash)
     VALUES ($1, $2, $3, $4, '0.000', $5)`,
    [id, tenantId, branchId, userId, expectedCash],
  )
  return id
}

async function shiftState(id: string): Promise<{ status: string; expected_cash: string }> {
  const result = await database.query<{ status: string; expected_cash: string }>(
    'SELECT status, expected_cash::text AS expected_cash FROM mobile_demo.demo_shifts WHERE id = $1', [id])
  return result.rows[0]
}

async function confirmEffects() {
  const result = await database.query<{
    demoSales: number; demoSaleLines: number; demoSaleTenders: number; demoOutputIntents: number
    sales: number; saleItems: number; payments: number; journalEntries: number; creditTransactions: number
  }>(
    `SELECT (SELECT count(*)::int FROM mobile_demo.demo_sales) AS "demoSales",
            (SELECT count(*)::int FROM mobile_demo.demo_sale_lines) AS "demoSaleLines",
            (SELECT count(*)::int FROM mobile_demo.demo_sale_tenders) AS "demoSaleTenders",
            (SELECT count(*)::int FROM mobile_demo.demo_output_intents) AS "demoOutputIntents",
            (SELECT count(*)::int FROM sales) AS sales,
            (SELECT count(*)::int FROM sale_items) AS "saleItems",
            (SELECT count(*)::int FROM payments) AS payments,
            (SELECT count(*)::int FROM journal_entries) AS "journalEntries",
            (SELECT count(*)::int FROM customer_credit_transactions) AS "creditTransactions"`,
  )
  return result.rows[0]
}

function confirmBody(binding: DraftBinding, options: {
  shiftId: string
  lines: CartLine[]
  revision?: number
  generation?: number
  customerId?: string | null
  termsFingerprint?: string
  tenders?: unknown
}): Record<string, unknown> {
  const customerId = options.customerId ?? null
  const body: Record<string, unknown> = {
    installationId: binding.installationId,
    binding: binding.binding,
    revision: options.revision ?? 1,
    generation: options.generation ?? 1,
    termsFingerprint: options.termsFingerprint ?? draftDigest(options.shiftId, customerId, options.lines),
    shiftId: options.shiftId,
    lines: options.lines,
  }
  if (customerId) body.customerId = customerId
  if (options.tenders !== undefined) body.tenders = options.tenders
  return body
}

function demoReceiptNumber(saleId: string): string {
  return `DEMO-${saleId.replace(/-/g, '').slice(0, 8).toUpperCase()}`
}

async function demoStock(itemId: string): Promise<number | undefined> {
  const result = await database.query<{ stock: number }>(
    'SELECT stock FROM mobile_demo.demo_items WHERE id = $1', [itemId])
  return result.rows[0]?.stock
}

async function businessCounts() {
  const result = await database.query<{
    sales: number; saleItems: number; kitchen: number; orders: number; attempts: number; demoSales: number; demoSaleLines: number
  }>(
    `SELECT (SELECT count(*)::int FROM sales) AS sales,
            (SELECT count(*)::int FROM sale_items) AS "saleItems",
            (SELECT count(*)::int FROM kitchen_orders) AS kitchen,
            (SELECT count(*)::int FROM restaurant_orders) AS orders,
            (SELECT count(*)::int FROM pos_payment_attempts) AS attempts,
            (SELECT count(*)::int FROM mobile_demo.demo_sales) AS "demoSales",
            (SELECT count(*)::int FROM mobile_demo.demo_sale_lines) AS "demoSaleLines"`,
  )
  return result.rows[0]
}

async function operationRow(id: string): Promise<OperationRow> {
  const result = await database.query<OperationRow>(
    `SELECT tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint, generation,
            state, result_ref, payment_attempt_id, created_at, updated_at
       FROM mobile_operations WHERE id = $1`, [id])
  return result.rows[0]
}

async function operationCount(tenantId?: string): Promise<number> {
  const result = tenantId
    ? await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM mobile_operations WHERE tenant_id = $1', [tenantId])
    : await database.query<{ count: number }>('SELECT count(*)::int AS count FROM mobile_operations')
  return result.rows[0].count
}

interface AttemptRow {
  id: string
  branch_id: string
  actor: string
  attempt_key: string
  state: string
  version: number
  amount: string
  currency: string
  terms: { operation?: string; operationId?: string; payments?: Array<{ method: string; amount: string; terminalId?: string; businessDate?: string }> }
  results: {
    evidence?: Record<number, { outcome: string; reference: string; actualAmount: string; currency: string; approvalCode?: string }>
    resolution?: { decision: string; decisionId: string; expectedAttemptRevision: number }
    commands?: Record<number, string>
  }
  sale_id: string | null
  resolved_by: string | null
  resolved_at: Date | null
}

async function attemptRow(id: string): Promise<AttemptRow> {
  const result = await database.query<AttemptRow>(
    `SELECT id, branch_id, actor, attempt_key, state, version, amount::text AS amount, currency, terms, results,
            sale_id, resolved_by, resolved_at
       FROM pos_payment_attempts WHERE id = $1`, [id])
  return result.rows[0]
}

async function attemptCount(tenantId?: string): Promise<number> {
  const result = tenantId
    ? await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM pos_payment_attempts WHERE tenant_id = $1', [tenantId])
    : await database.query<{ count: number }>('SELECT count(*)::int AS count FROM pos_payment_attempts')
  return result.rows[0].count
}

async function insertOperation(row: {
  tenantId: string
  id?: string
  branchId: string
  userId: string
  kind?: string
  workRef?: string
  revision?: number
  fingerprint?: string
  state?: string
}): Promise<string> {
  const id = row.id ?? randomUUID()
  await database.query(
    `INSERT INTO mobile_operations (tenant_id, id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint, state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [row.tenantId, id, row.branchId, row.userId, row.kind ?? 'sale', row.workRef ?? randomUUID(),
      row.revision ?? 1, row.fingerprint ?? FINGERPRINT, row.state ?? 'reserved'],
  )
  return id
}

/** The operation ids visible to app_user under one tenant and branch-scope setting. */
async function visibleOperations(tenantId: string, branchIds: string): Promise<string[]> {
  await database.query('BEGIN')
  try {
    await database.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId])
    await database.query(`SELECT set_config('app.branch_ids', $1, true)`, [branchIds])
    await database.query('SET LOCAL ROLE app_user')
    const result = await database.query<{ id: string }>(
      'SELECT id FROM mobile_operations WHERE tenant_id = $1 ORDER BY id', [tenantId])
    await database.query('COMMIT')
    return result.rows.map((row) => row.id)
  } catch (error) {
    await database.query('ROLLBACK')
    throw error
  }
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-sales-secret-037d'
  process.env.POSPAY_MOBILE_DEMO = '1'
  __resetAppRoleCheckForTests()

  database = await createMigratedPglite()
  mockPool = {
    ...pgliteAsPool(database),
    async query(query, values) {
      if (sqlText(query).replace(/\s+/g, ' ').trim() === 'SELECT current_database() AS name') {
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
  // The deployed demo schema as bootstrap.mjs applies it: provision.sql, then
  // the idempotent mobile_demo DDL and app_user grants of pos.sql.
  const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
  await database.exec(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
  await database.exec(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

  const sessionModule = '@/app/api/mobile/session/route'
  const contextModule = '@/app/api/mobile/context/route'
  const bindModule = '@/app/api/mobile/drafts/bind/route'
  const operationsModule = '@/app/api/mobile/operations/route'
  const statusModule = '@/app/api/mobile/operations/[id]/route'
  const closeModule = '@/app/api/mobile/operations/[id]/close/route'
  const externalModule = '@/app/api/mobile/operations/[id]/external/route'
  const resolveModule = '@/app/api/mobile/operations/[id]/resolve/route'
  const confirmModule = '@/app/api/mobile/operations/[id]/confirm/route'
  sessionHandlers = await import(sessionModule)
  contextHandlers = await import(contextModule)
  bindPost = (await import(bindModule)).POST
  const operationsRoute = await import(operationsModule)
  operationsPost = operationsRoute.POST
  operationsGet = operationsRoute.GET
  statusGet = (await import(statusModule)).GET
  closePost = (await import(closeModule)).POST
  externalPost = (await import(externalModule)).POST
  resolvePost = (await import(resolveModule)).POST
  confirmPost = (await import(confirmModule)).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  await database.exec('TRUNCATE mobile_management_results, mobile_operations, pos_payment_attempts, account_sessions, rate_limit_attempts')
  await database.exec(
    'TRUNCATE mobile_demo.demo_return_refunds, mobile_demo.demo_return_lines, mobile_demo.demo_returns, ' +
    'mobile_demo.demo_sale_lines, mobile_demo.demo_sale_tenders, mobile_demo.demo_sales, ' +
    'mobile_demo.demo_output_intents, mobile_demo.demo_shifts, mobile_demo.demo_items, mobile_demo.demo_customers',
  )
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

describe('037-D T022 scoped operation registry constraints', () => {
  it('isolates operations by tenant RLS and by branch scope for app_user', async () => {
    const alphaMain = await insertOperation({
      tenantId: ALPHA.id, id: '37000000-0000-4000-8000-0000000001a1',
      branchId: ALPHA.branchId, userId: STAFF.userId, workRef: 'work-main',
    })
    const alphaOther = await insertOperation({
      tenantId: ALPHA.id, id: '37000000-0000-4000-8000-0000000001a2',
      branchId: ALPHA.otherBranchId, userId: STAFF.userId, workRef: 'work-other',
    })
    const betaMain = await insertOperation({
      tenantId: BETA.id, id: '37000000-0000-4000-8000-0000000001b1',
      branchId: BETA.branchId, userId: OWNER.userId, workRef: 'work-beta',
    })

    expect(await visibleOperations(ALPHA.id, '*')).toEqual([alphaMain, alphaOther])
    expect(await visibleOperations(ALPHA.id, ALPHA.branchId)).toEqual([alphaMain])
    expect(await visibleOperations(ALPHA.id, ALPHA.otherBranchId)).toEqual([alphaOther])
    expect(await visibleOperations(ALPHA.id, '')).toEqual([])
    expect(await visibleOperations(BETA.id, '*')).toEqual([betaMain])

    // A session of the other tenant cannot insert a row of this tenant.
    await database.query('BEGIN')
    try {
      await database.query(`SELECT set_config('app.tenant_id', $1, true)`, [BETA.id])
      await database.query(`SELECT set_config('app.branch_ids', '*', true)`)
      await database.query('SET LOCAL ROLE app_user')
      await expect(database.query(
        `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint)
         VALUES ($1, $2, $3, 'sale', 'work-intruder', 1, $4)`,
        [ALPHA.id, ALPHA.branchId, STAFF.userId, FINGERPRINT],
      )).rejects.toMatchObject({ code: '42501' })
    } finally {
      await database.query('ROLLBACK')
    }

    // A branch-scoped session cannot update a row of another branch of its tenant.
    await database.query('BEGIN')
    try {
      await database.query(`SELECT set_config('app.tenant_id', $1, true)`, [ALPHA.id])
      await database.query(`SELECT set_config('app.branch_ids', $1, true)`, [ALPHA.otherBranchId])
      await database.query('SET LOCAL ROLE app_user')
      await database.query(`UPDATE mobile_operations SET state = 'in_progress' WHERE id = $1`, [alphaMain])
    } finally {
      await database.query('ROLLBACK')
    }
    expect(await operationRow(alphaMain)).toMatchObject({ state: 'reserved' })
    expect(await operationRow(betaMain)).toMatchObject({ tenant_id: BETA.id, state: 'reserved' })
  })

  it('refuses branch, user and payment-attempt references outside the tenant', async () => {
    const betaAttempt = randomUUID()
    await database.query(
      `INSERT INTO pos_payment_attempts (tenant_id, id, branch_id, attempt_key, actor, terms, amount, currency, state)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, '1.000', 'SAR', 'pending')`,
      [BETA.id, betaAttempt, BETA.branchId, randomUUID(), OWNER.userId],
    )
    const insert = (values: { tenantId: string; branchId: string; userId: string; paymentAttemptId?: string }) => database.query(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint, payment_attempt_id)
       VALUES ($1, $2, $3, 'sale', $4, 1, $5, $6)`,
      [values.tenantId, values.branchId, values.userId, randomUUID(), FINGERPRINT, values.paymentAttemptId ?? null],
    )

    // Another tenant's branch, member and payment attempt cannot satisfy the composite references.
    await expect(insert({ tenantId: ALPHA.id, branchId: BETA.branchId, userId: STAFF.userId }))
      .rejects.toMatchObject({ code: '23503', constraint: 'mobile_operations_branch_fk' })
    await expect(insert({ tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: OWNER.userId }))
      .rejects.toMatchObject({ code: '23503', constraint: 'mobile_operations_user_fk' })
    await expect(insert({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId, paymentAttemptId: betaAttempt,
    })).rejects.toMatchObject({ code: '23503', constraint: 'mobile_operations_payment_attempt_fk' })
    expect(await operationCount()).toBe(0)

    // The same attempt linked by its own tenant is accepted.
    await insert({ tenantId: BETA.id, branchId: BETA.branchId, userId: OWNER.userId, paymentAttemptId: betaAttempt })
    expect(await operationCount()).toBe(1)

    // Kind, revision and fingerprint checks hold at the registry.
    await expect(database.query(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint)
       VALUES ($1, $2, $3, 'refund', $4, 1, $5)`,
      [ALPHA.id, ALPHA.branchId, STAFF.userId, randomUUID(), FINGERPRINT],
    )).rejects.toMatchObject({ code: '23514', constraint: 'mobile_operations_kind_check' })
    await expect(database.query(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint)
       VALUES ($1, $2, $3, 'sale', $4, 0, $5)`,
      [ALPHA.id, ALPHA.branchId, STAFF.userId, randomUUID(), FINGERPRINT],
    )).rejects.toMatchObject({ code: '23514', constraint: 'mobile_operations_terms_check' })
    await expect(database.query(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint)
       VALUES ($1, $2, $3, 'sale', $4, 1, $5)`,
      [ALPHA.id, ALPHA.branchId, STAFF.userId, randomUUID(), 'C'.repeat(64)],
    )).rejects.toMatchObject({ code: '23514', constraint: 'mobile_operations_terms_check' })
  })

  it('keeps one pending operation per scoped work and opens the key again only after a terminal marker', async () => {
    const first = await insertOperation({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId, workRef: 'work-1',
    })
    const duplicate = (state: string) => database.query(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint, state)
       VALUES ($1, $2, $3, 'sale', 'work-1', 1, $4, $5)`,
      [ALPHA.id, ALPHA.branchId, STAFF.userId, FINGERPRINT, state],
    )
    await expect(duplicate('reserved'))
      .rejects.toMatchObject({ code: '23505', constraint: 'mobile_operations_pending_work_key' })
    await expect(duplicate('in_progress'))
      .rejects.toMatchObject({ code: '23505', constraint: 'mobile_operations_pending_work_key' })
    await expect(duplicate('manual_review'))
      .rejects.toMatchObject({ code: '23505', constraint: 'mobile_operations_pending_work_key' })

    // Another branch, another tenant and another kind stay independent.
    const otherBranch = await insertOperation({
      tenantId: ALPHA.id, branchId: ALPHA.otherBranchId, userId: STAFF.userId, workRef: 'work-1',
    })
    const beta = await insertOperation({
      tenantId: BETA.id, branchId: BETA.branchId, userId: OWNER.userId, workRef: 'work-1',
    })
    const returnKind = await database.query<{ id: string }>(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint)
       VALUES ($1, $2, $3, 'return', 'work-1', 1, $4) RETURNING id`,
      [ALPHA.id, ALPHA.branchId, STAFF.userId, FINGERPRINT],
    )

    // The same work of the same branch cannot be pending for two cashiers at once.
    const secondUser = randomUUID()
    await database.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, NULL, $2, $3, '', 'Second Cashier', 'cashier', 'scoped')`,
      [secondUser, ALPHA.id, uniqueEmail('second-cashier')],
    )
    await expect(database.query(
      `INSERT INTO mobile_operations (tenant_id, branch_id, user_id, kind, work_ref, revision, terms_fingerprint)
       VALUES ($1, $2, $3, 'sale', 'work-1', 1, $4)`,
      [ALPHA.id, ALPHA.branchId, secondUser, FINGERPRINT],
    )).rejects.toMatchObject({ code: '23505', constraint: 'mobile_operations_pending_work_key' })

    // A terminal row frees the work key for a fresh explicit attempt.
    await database.query(`UPDATE mobile_operations SET state = 'closed_no_effect' WHERE id = $1`, [first])
    const second = await insertOperation({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId, workRef: 'work-1',
    })
    await database.query(`UPDATE mobile_operations SET state = 'committed', result_ref = $1 WHERE id = $2`, [randomUUID(), second])
    const third = await insertOperation({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: secondUser, workRef: 'work-1',
    })
    expect(new Set([first, second, third, otherBranch, beta, returnKind.rows[0].id]).size).toBe(6)
    expect(await operationRow(first)).toMatchObject({ state: 'closed_no_effect' })
    expect(await operationRow(second)).toMatchObject({ state: 'committed' })
  })

  it('freezes accepted terms and never revives a terminal generation', async () => {
    const reserved = await insertOperation({ tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId })
    const closed = await insertOperation({ tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId })
    const committed = await insertOperation({ tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId })
    const review = await insertOperation({ tenantId: ALPHA.id, branchId: ALPHA.branchId, userId: STAFF.userId })
    await database.query(`UPDATE mobile_operations SET state = 'closed_no_effect' WHERE id = $1`, [closed])
    await database.query(`UPDATE mobile_operations SET state = 'committed', result_ref = $1 WHERE id = $2`, [randomUUID(), committed])
    await database.query(`UPDATE mobile_operations SET state = 'manual_review' WHERE id = $1`, [review])

    const update = (id: string, assignment: string, ...values: unknown[]) =>
      database.query(`UPDATE mobile_operations SET ${assignment} WHERE id = $1`, [id, ...values])

    // A terminal generation never leaves its state.
    await expect(update(closed, `state = 'reserved'`))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_TERMINAL') })
    await expect(update(committed, `state = 'closed_no_effect', result_ref = NULL`))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_TERMINAL') })

    // Identity, accepted revision, terms fingerprint and generation are immutable.
    for (const assignment of [
      `revision = 2`,
      `generation = 2`,
      `work_ref = 'rewritten'`,
      `kind = 'return'`,
      `user_id = '${OWNER.userId}'`,
    ]) {
      await expect(update(reserved, assignment))
        .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_IMMUTABLE') })
    }
    await expect(update(reserved, `terms_fingerprint = $2`, 'd'.repeat(64)))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_IMMUTABLE') })

    // Illegal transitions and a committed state without a result reference are refused.
    await expect(update(review, `state = 'reserved'`))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_TRANSITION') })
    await expect(update(review, `state = 'in_progress'`))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_TRANSITION') })
    await expect(update(reserved, `state = 'committed'`))
      .rejects.toMatchObject({ code: '23514', constraint: 'mobile_operations_state_check' })
    await expect(update(reserved, `result_ref = $2`, randomUUID()))
      .rejects.toMatchObject({ code: '23514', constraint: 'mobile_operations_state_check' })

    // The legal path still works and settles once.
    await database.query(`UPDATE mobile_operations SET state = 'in_progress' WHERE id = $1`, [reserved])
    await database.query(`UPDATE mobile_operations SET state = 'manual_review' WHERE id = $1`, [reserved])
    await database.query(`UPDATE mobile_operations SET state = 'closed_no_effect' WHERE id = $1`, [reserved])
    await database.query(`UPDATE mobile_operations SET state = 'closed_no_effect' WHERE id = $1`, [review])
    expect(await operationRow(reserved)).toMatchObject({ state: 'closed_no_effect', result_ref: null })
    expect(await operationRow(review)).toMatchObject({ state: 'closed_no_effect', result_ref: null })
  })
})

describe('037-D T023 scoped sale operations', () => {
  it('reserves a matching reviewed sale once, replays it by proposed id or work binding, and writes no business row', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [
      { itemId: ITEM_A, quantity: 2, price: '1.500' },
      { itemId: ITEM_B, quantity: 1, price: '2.250' },
    ]
    const proposedId = randomUUID()
    const workRef = randomUUID()
    const digest = draftDigest(shiftId, CUSTOMER, lines)
    const body = reserveBody(binding, {
      shiftId, lines, customerId: CUSTOMER, proposedOperationId: proposedId, workRef, revision: 1,
    })
    expect(body.termsFingerprint).toBe(digest)
    const before = await businessCounts()
    const stockBefore = [await demoStock(ITEM_A), await demoStock(ITEM_B)]

    const first = await reserve(token, body)
    expect(first.status).toBe(200)
    expectPrivate(first)
    expect(await first.json()).toEqual({
      status: 'reserved', operationId: proposedId, kind: 'sale', workRef, revision: 1, generation: 1,
      termsFingerprint: digest, terms: { lines, total: '5.250' },
    })
    expect(await operationRow(proposedId)).toMatchObject({
      tenant_id: ALPHA.id, branch_id: ALPHA.branchId, user_id: STAFF.userId, kind: 'sale', work_ref: workRef,
      revision: 1, terms_fingerprint: digest, generation: 1, state: 'reserved',
      result_ref: null, payment_attempt_id: null,
    })

    // Repeat by the same proposed id returns the canonical operation without re-pricing.
    const replay = await reserve(token, body)
    expect(replay.status).toBe(200)
    expectPrivate(replay)
    expect(await replay.json()).toEqual({
      status: 'reserved', operationId: proposedId, kind: 'sale', workRef, revision: 1, generation: 1, termsFingerprint: digest,
    })

    // A repeat by the scoped work binding returns the same canonical operation, even under a new proposed id.
    const byWork = await reserve(token, reserveBody(binding, {
      shiftId, lines, customerId: CUSTOMER, workRef, revision: 1, proposedOperationId: randomUUID(),
    }))
    expect(byWork.status).toBe(200)
    expect(await byWork.json()).toEqual({
      status: 'reserved', operationId: proposedId, kind: 'sale', workRef, revision: 1, generation: 1, termsFingerprint: digest,
    })
    const byBinding = await reserve(token, reserveBody(binding, {
      shiftId, lines, customerId: CUSTOMER, workRef, revision: 1, proposedOperationId: null,
    }))
    expect(byBinding.status).toBe(200)
    expect(await byBinding.json()).toMatchObject({ status: 'reserved', operationId: proposedId })
    expect(await operationCount(ALPHA.id)).toBe(1)

    // Reserve holds no payment and creates no sale, line or kitchen effect.
    expect(await businessCounts()).toEqual(before)
    expect([await demoStock(ITEM_A), await demoStock(ITEM_B)]).toEqual(stockBefore)

    const statusResponse = await status(token, proposedId)
    expect(statusResponse.status).toBe(200)
    expectPrivate(statusResponse)
    expect(await statusResponse.json()).toMatchObject({
      operationId: proposedId, kind: 'sale', workRef, revision: 1, generation: 1, state: 'reserved', resultRef: null,
      createdAt: expect.any(String), updatedAt: expect.any(String),
    })
    await expectDiscovery(token, [{ operationId: proposedId, kind: 'sale', workRef, revision: 1, generation: 1, state: 'reserved' }])
  }, 60_000)

  it('refuses a tampered fingerprint, answers review_required for changed terms, and refuses stale or unready intents', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 2, price: '1.500' }]
    const before = await businessCounts()

    // The presented fingerprint must equal the DraftStore digest of the submitted cart.
    await expectError(await reserve(token, reserveBody(binding, {
      shiftId, lines, workRef: randomUUID(), revision: 1, termsFingerprint: draftDigest(randomUUID(), null, lines),
    })), 400, 'INVALID_REQUEST')
    await expectError(await reserve(token, reserveBody(binding, {
      shiftId, lines, workRef: randomUUID(), revision: 1, customerId: CUSTOMER,
      termsFingerprint: draftDigest(shiftId, null, lines),
    })), 400, 'INVALID_REQUEST')
    expect(await operationCount(ALPHA.id)).toBe(0)

    const workRef = randomUUID()
    const proposedId = randomUUID()
    expect((await reserve(token, reserveBody(binding, {
      shiftId, lines, workRef, revision: 1, proposedOperationId: proposedId,
    }))).status).toBe(200)
    const frozen = await operationRow(proposedId)

    // Changed lines under the same work binding at the same revision: review_required, nothing frozen.
    const changedLines = await reserve(token, reserveBody(binding, {
      shiftId, lines: [{ itemId: ITEM_A, quantity: 3, price: '1.500' }], workRef, revision: 1,
    }))
    expect(changedLines.status).toBe(200)
    expect(await changedLines.json()).toEqual({ status: 'review_required', operationId: proposedId, revision: 1, generation: 1 })
    // A newer revision of the same terms is also a material change while the pending intent stands.
    const newerRevision = await reserve(token, reserveBody(binding, { shiftId, lines, workRef, revision: 2 }))
    expect(newerRevision.status).toBe(200)
    expect(await newerRevision.json()).toEqual({ status: 'review_required', operationId: proposedId, revision: 1, generation: 1 })
    expect(await operationCount(ALPHA.id)).toBe(1)
    expect(await operationRow(proposedId)).toMatchObject({
      revision: frozen.revision, terms_fingerprint: frozen.terms_fingerprint, state: 'reserved',
    })

    // An older revision of a pending intent is stale.
    const staleWorkRef = randomUUID()
    expect((await reserve(token, reserveBody(binding, { shiftId, lines, workRef: staleWorkRef, revision: 3 }))).status).toBe(200)
    await expectError(await reserve(token, reserveBody(binding, { shiftId, lines, workRef: staleWorkRef, revision: 2 })),
      400, 'OPERATION_STALE')

    // A moved catalog price is a material change: no operation is frozen at the stale price.
    await database.query(`UPDATE mobile_demo.demo_items SET price = '1.750' WHERE id = $1`, [ITEM_A])
    try {
      const movedPrice = await reserve(token, reserveBody(binding, { shiftId, lines, workRef: randomUUID(), revision: 1 }))
      expect(movedPrice.status).toBe(200)
      expect(await movedPrice.json()).toEqual({ status: 'review_required' })
    } finally {
      await database.query(`UPDATE mobile_demo.demo_items SET price = '1.500' WHERE id = $1`, [ITEM_A])
    }

    // Stock, shift and item eligibility are revalidated before anything is frozen.
    await expectError(await reserve(token, reserveBody(binding, {
      shiftId, lines: [{ itemId: ITEM_B, quantity: 6, price: '2.250' }], workRef: randomUUID(), revision: 1,
    })), 400, 'INSUFFICIENT_STOCK')
    await expectError(await reserve(token, reserveBody(binding, {
      shiftId: randomUUID(), lines, workRef: randomUUID(), revision: 1,
    })), 400, 'SHIFT_NOT_OPEN')
    await expectError(await reserve(token, reserveBody(binding, {
      shiftId, lines: [{ itemId: randomUUID(), quantity: 1, price: '1.500' }], workRef: randomUUID(), revision: 1,
    })), 400, 'INVALID_REQUEST')

    expect(await operationCount(ALPHA.id)).toBe(2)
    expect(await businessCounts()).toEqual(before)
  }, 60_000)

  it('limits discovery, status and close to the initiating cashier in the bound branch and tenant', async () => {
    const staffToken = await login(STAFF.email)
    await bindContext(staffToken)
    const staffBinding = await bound(staffToken)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const proposedId = randomUUID()
    const workRef = randomUUID()
    expect((await reserve(staffToken, reserveBody(staffBinding, { shiftId, lines, workRef, proposedOperationId: proposedId }))).status)
      .toBe(200)

    // A second cashier of the same branch neither discovers, reads nor closes the operation.
    const sameBranch = await seedMember({
      email: uniqueEmail('second-cashier'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.branchId],
    })
    const sameBranchToken = await login(sameBranch.email)
    await bindContext(sameBranchToken)
    const sameBranchBinding = await bound(sameBranchToken)
    await expectDiscovery(sameBranchToken, [])
    await expectError(await status(sameBranchToken, proposedId), 404, 'NOT_FOUND')
    await expectError(await close(sameBranchToken, proposedId), 404, 'NOT_FOUND')
    // Reusing the initiating cashier's proposed id is refused without disclosing the operation.
    const sameBranchShift = await openShift(ALPHA.id, ALPHA.branchId, sameBranch.userId)
    await expectError(await reserve(sameBranchToken, reserveBody(sameBranchBinding, {
      shiftId: sameBranchShift, lines, workRef: randomUUID(), proposedOperationId: proposedId,
    })), 404, 'NOT_FOUND')
    expect(await operationRow(proposedId)).toMatchObject({ user_id: STAFF.userId, state: 'reserved' })

    // A cashier scoped to another branch of the same tenant sees nothing of this branch.
    const otherBranch = await seedMember({
      email: uniqueEmail('other-branch'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.otherBranchId],
    })
    const otherToken = await login(otherBranch.email)
    expect(await bindContext(otherToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.otherBranchId })
    const otherBinding = await bound(otherToken)
    await expectDiscovery(otherToken, [])
    await expectError(await status(otherToken, proposedId), 404, 'NOT_FOUND')
    await expectError(await close(otherToken, proposedId), 404, 'NOT_FOUND')
    // Each branch's binding is refused under the other branch's session.
    const otherShift = await openShift(ALPHA.id, ALPHA.otherBranchId, otherBranch.userId)
    await expectError(await reserve(otherToken, {
      ...reserveBody(otherBinding, { shiftId: otherShift, lines, workRef: randomUUID() }),
      binding: staffBinding.binding,
    }), 403, 'BRANCH_DENIED')
    await expectError(await reserve(staffToken, {
      ...reserveBody(staffBinding, { shiftId, lines, workRef: randomUUID() }),
      binding: otherBinding.binding,
    }), 403, 'BRANCH_DENIED')
    // The other branch prices only its own catalog.
    await expectError(await reserve(otherToken, reserveBody(otherBinding, {
      shiftId: otherShift, lines, workRef: randomUUID(),
    })), 400, 'INVALID_REQUEST')
    const otherReserved = await reserve(otherToken, reserveBody(otherBinding, {
      shiftId: otherShift, lines: [{ itemId: ITEM_OTHER, quantity: 1, price: '1.000' }], workRef: randomUUID(),
    }))
    expect(otherReserved.status).toBe(200)
    const otherId = (await otherReserved.json()).operationId as string
    // The main-branch cashier cannot read or close the other branch's operation either.
    await expectError(await status(staffToken, otherId), 404, 'NOT_FOUND')
    await expectError(await close(staffToken, otherId), 404, 'NOT_FOUND')

    // The owner of the other tenant discovers nothing and reads nothing of this tenant.
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    const ownerBinding = await bound(ownerToken)
    expect(ownerBinding.tenantId).toBe(BETA.id)
    await expectDiscovery(ownerToken, [])
    await expectError(await status(ownerToken, proposedId), 404, 'NOT_FOUND')
    await expectError(await close(ownerToken, proposedId), 404, 'NOT_FOUND')
    await expectError(await reserve(ownerToken, {
      ...reserveBody(ownerBinding, { shiftId, lines, workRef: randomUUID() }),
      binding: staffBinding.binding,
    }), 403, 'BRANCH_DENIED')
    // The beta operation is invisible to the alpha cashier, and its id cannot be proposed in alpha.
    const ownerShift = await openShift(BETA.id, BETA.branchId, OWNER.userId)
    const betaReserved = await reserve(ownerToken, reserveBody(ownerBinding, {
      shiftId: ownerShift, lines: [{ itemId: ITEM_BETA, quantity: 1, price: '2.000' }], workRef: randomUUID(),
    }))
    expect(betaReserved.status).toBe(200)
    const betaBody = await betaReserved.json() as { operationId: string }
    await expectError(await status(staffToken, betaBody.operationId), 404, 'NOT_FOUND')
    await expectDiscovery(staffToken, [{ operationId: proposedId, kind: 'sale', workRef, revision: 1, generation: 1, state: 'reserved' }])
    await expectError(await reserve(staffToken, reserveBody(staffBinding, {
      shiftId, lines, workRef: randomUUID(), proposedOperationId: betaBody.operationId,
    })), 400, 'OPERATION_CONFLICT')
    expect(await operationRow(betaBody.operationId)).toMatchObject({ tenant_id: BETA.id, state: 'reserved' })

    // Unknown and malformed ids answer the same 404; wrong host and version never reach the handler.
    await expectError(await status(staffToken, randomUUID()), 404, 'NOT_FOUND')
    await expectError(await close(staffToken, 'NOT-AN-OPERATION'), 404, 'NOT_FOUND')
    await expectError(await operationsPost(request(OPERATIONS, {
      method: 'POST', host: 'alpha.pospay.test', token: staffToken,
      body: reserveBody(staffBinding, { shiftId, lines, workRef: randomUUID() }),
    })), 404, 'NOT_FOUND')
    await expectError(await operationsPost(request(OPERATIONS, {
      method: 'POST', token: staffToken, version: '2',
      body: reserveBody(staffBinding, { shiftId, lines, workRef: randomUUID() }),
    })), 400, 'MOBILE_VERSION_UNSUPPORTED')
  }, 60_000)

  it('closes a pending generation without effect and refuses the terminal replay without business writes', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 2, price: '1.500' }]
    const workRef = randomUUID()
    const proposedId = randomUUID()
    const body = reserveBody(binding, { shiftId, lines, workRef, proposedOperationId: proposedId, revision: 1 })
    expect((await reserve(token, body)).status).toBe(200)
    const before = await businessCounts()
    const stockBefore = await demoStock(ITEM_A)

    const closed = await close(token, proposedId)
    expect(closed.status).toBe(200)
    expectPrivate(closed)
    expect(await closed.json()).toEqual({ operationId: proposedId, status: 'closed_no_effect', generation: 1, resultRef: null })
    const sealed = await operationRow(proposedId)
    expect(sealed).toMatchObject({
      state: 'closed_no_effect', result_ref: null, payment_attempt_id: null, generation: 1,
    })

    // Repeating the close answers the same terminal outcome and rewrites nothing.
    const again = await close(token, proposedId)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ operationId: proposedId, status: 'closed_no_effect', generation: 1, resultRef: null })
    expect(await operationRow(proposedId)).toEqual(sealed)

    // Status still answers the sealed outcome; discovery no longer lists it.
    expect(await (await status(token, proposedId)).json()).toMatchObject({
      operationId: proposedId, state: 'closed_no_effect', resultRef: null, generation: 1,
    })
    await expectDiscovery(token, [])

    // A replay of the closed generation — the late confirm intent — is refused.
    await expectError(await reserve(token, body), 400, 'OPERATION_STALE')
    await expectError(await reserve(token, { ...body, revision: 2 }), 400, 'OPERATION_STALE')
    // The registry trigger refuses any revival of the sealed generation.
    await expect(database.query(`UPDATE mobile_operations SET state = 'reserved' WHERE id = $1`, [proposedId]))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('MOBILE_OPERATION_TERMINAL') })
    expect(await operationRow(proposedId)).toEqual(sealed)

    // Only a new explicit reserve with a fresh proposed id starts a new attempt of the same work.
    const freshId = randomUUID()
    const fresh = await reserve(token, { ...body, proposedOperationId: freshId })
    expect(fresh.status).toBe(200)
    expect(await fresh.json()).toMatchObject({ status: 'reserved', operationId: freshId, workRef, revision: 1, generation: 1 })
    expect(await operationRow(proposedId)).toEqual(sealed)
    expect(await operationRow(freshId)).toMatchObject({ state: 'reserved' })
    await expectDiscovery(token, [{ operationId: freshId, kind: 'sale', workRef, revision: 1, generation: 1, state: 'reserved' }])

    expect(await businessCounts()).toEqual(before)
    expect(await demoStock(ITEM_A)).toBe(stockBefore)
  }, 60_000)

  it('refuses no-effect closure while an external attempt is linked and keeps committed and review outcomes', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const reserveFresh = async () => {
      const workRef = randomUUID()
      const proposedOperationId = randomUUID()
      const response = await reserve(token, reserveBody(binding, { shiftId, lines, workRef, proposedOperationId }))
      expect(response.status).toBe(200)
      return { operationId: proposedOperationId, workRef }
    }
    const exposed = await reserveFresh()
    const committed = await reserveFresh()
    const review = await reserveFresh()

    // External exposure recorded before collection: the linked pending attempt blocks closure.
    const attemptId = randomUUID()
    await database.query(
      `INSERT INTO pos_payment_attempts (tenant_id, id, branch_id, attempt_key, actor, terms, amount, currency, state)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, '1.500', 'KWD', 'pending')`,
      [ALPHA.id, attemptId, ALPHA.branchId, randomUUID(), STAFF.userId],
    )
    await database.query('UPDATE mobile_operations SET payment_attempt_id = $1 WHERE id = $2', [attemptId, exposed.operationId])
    const before = await businessCounts()

    await expectError(await close(token, exposed.operationId), 400, 'OPERATION_NOT_CLOSABLE')
    expect(await operationRow(exposed.operationId)).toMatchObject({
      state: 'reserved', payment_attempt_id: attemptId, result_ref: null,
    })

    // A committed result is reported unchanged, never erased by a close.
    const resultRef = randomUUID()
    await database.query(`UPDATE mobile_operations SET state = 'committed', result_ref = $1 WHERE id = $2`,
      [resultRef, committed.operationId])
    const committedClose = await close(token, committed.operationId)
    expect(committedClose.status).toBe(200)
    expect(await committedClose.json()).toEqual({
      operationId: committed.operationId, status: 'committed', generation: 1, resultRef,
    })
    expect(await operationRow(committed.operationId)).toMatchObject({ state: 'committed', result_ref: resultRef })

    // A generation under manual review is reported unchanged as well.
    await database.query(`UPDATE mobile_operations SET state = 'manual_review' WHERE id = $1`, [review.operationId])
    const reviewClose = await close(token, review.operationId)
    expect(reviewClose.status).toBe(200)
    expect(await reviewClose.json()).toEqual({
      operationId: review.operationId, status: 'manual_review', generation: 1, resultRef: null,
    })
    expect(await operationRow(review.operationId)).toMatchObject({ state: 'manual_review', result_ref: null })

    // Status and discovery carry the authoritative state; no sale or settlement is created.
    expect(await (await status(token, exposed.operationId)).json()).toMatchObject({
      operationId: exposed.operationId, state: 'reserved', resultRef: null,
    })
    expect(await (await status(token, committed.operationId)).json()).toMatchObject({
      operationId: committed.operationId, state: 'committed', resultRef,
    })
    await expectDiscovery(token, [
      { operationId: exposed.operationId, kind: 'sale', workRef: exposed.workRef, revision: 1, generation: 1, state: 'reserved' },
      { operationId: review.operationId, kind: 'sale', workRef: review.workRef, revision: 1, generation: 1, state: 'manual_review' },
    ])
    expect(await businessCounts()).toEqual(before)
  }, 60_000)

  it('seals reserve, status, discovery and close when createSales is revoked or the session ends', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const proposedId = randomUUID()
    const body = reserveBody(binding, { shiftId, lines, workRef: randomUUID(), proposedOperationId: proposedId })
    const revokePermission = (granted: boolean) => database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'cashier', 'createSales', $2)`, [ALPHA.id, granted])
    const restorePermission = () => database.query(
      `DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'createSales'`,
      [ALPHA.id])

    await revokePermission(false)
    try {
      await expectError(await reserve(token, body), 403, 'MOBILE_NOT_ALLOWED')
      await expectError(await discover(token), 403, 'MOBILE_NOT_ALLOWED')
      await expectError(await status(token, proposedId), 403, 'MOBILE_NOT_ALLOWED')
      await expectError(await close(token, proposedId), 403, 'MOBILE_NOT_ALLOWED')
      expect(await operationCount(ALPHA.id)).toBe(0)
    } finally {
      await restorePermission()
    }

    expect((await reserve(token, body)).status).toBe(200)
    expect(await operationCount(ALPHA.id)).toBe(1)

    // Revoking the permission after reserve also seals close; the pending row stays untouched.
    await revokePermission(false)
    try {
      await expectError(await close(token, proposedId), 403, 'MOBILE_NOT_ALLOWED')
      expect(await operationRow(proposedId)).toMatchObject({ state: 'reserved' })
    } finally {
      await restorePermission()
    }
    expect((await close(token, proposedId)).status).toBe(200)

    // An ended session is locked: no lifecycle action is served with the old credential.
    expect((await sessionHandlers.DELETE(request(SESSION, { method: 'DELETE', token }))).status).toBe(200)
    await expectError(await reserve(token, reserveBody(binding, { shiftId, lines, workRef: randomUUID() })), 401, 'UNAUTHENTICATED')
    await expectError(await status(token, proposedId), 401, 'UNAUTHENTICATED')
    await expectError(await close(token, proposedId), 401, 'UNAUTHENTICATED')
    await expectError(await discover(token), 401, 'UNAUTHENTICATED')
  }, 60_000)
})

const TERMINAL = { terminalId: 'TERM-01', businessDate: '2026-12-28' }
const CAPTURED_AT = '2026-12-28T10:00:00Z'

function startBody(attemptKey: string, amount: string, method: 'knet' | 'card' = 'knet') {
  return { action: 'start', attemptKey, method, amount, ...TERMINAL }
}

function evidenceBody(attemptKey: string, expectedAttemptRevision: number, overrides: Record<string, unknown> = {}) {
  return {
    action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision,
    legIndex: 0, ...TERMINAL, currency: 'KWD', reference: '000101', actualAmount: '1.500',
    outcome: 'approved', capturedAt: CAPTURED_AT, ...overrides,
  }
}

function resolutionBody(attemptKey: string, expectedAttemptRevision: number, decision: string, overrides: Record<string, unknown> = {}) {
  return {
    action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision,
    decisionId: randomUUID(), decision,
    evidenceReference: 'Terminal slip', reason: 'Verified against terminal receipt',
    terminalResults: [], ...overrides,
  }
}

describe('037-D T024 external collection and review', () => {
  async function setupOperation() {
    const cashierToken = await login(STAFF.email)
    await bindContext(cashierToken)
    const binding = await bound(cashierToken)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId)
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const proposedOperationId = randomUUID()
    const reserved = await reserve(cashierToken, reserveBody(binding, {
      shiftId, lines, workRef: randomUUID(), proposedOperationId,
    }))
    expect(reserved.status).toBe(200)
    return { cashierToken, binding, shiftId, lines, operationId: proposedOperationId }
  }

  async function startExternal(cashierToken: string, operationId: string, attemptKey = randomUUID()) {
    const response = await external(cashierToken, operationId, startBody(attemptKey, '1.500'))
    expect(response.status).toBe(200)
    expectPrivate(response)
    const body = await response.json()
    expect(body).toEqual({
      operationId, operationState: 'reserved', generation: 1,
      attempt: {
        attemptKey, state: 'pending', attemptRevision: 1, amount: '1.500', currency: 'KWD', created: true,
      },
    })
    return { attemptKey, body }
  }

  async function seedManager() {
    const manager = await seedMember({
      email: uniqueEmail('terminal-manager'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.branchId],
    })
    const managerToken = await login(manager.email)
    await bindContext(managerToken)
    return { manager, managerToken }
  }

  it('records one simulated external attempt, blocks repeat collection, and keeps approval as manual_review without any sale or stock effect', async () => {
    const { cashierToken, operationId } = await setupOperation()
    const before = await businessCounts()
    const stockBefore = await demoStock(ITEM_A)

    const attemptKey = randomUUID()
    const { body: started } = await startExternal(cashierToken, operationId, attemptKey)
    expect(started.operationState).toBe('reserved')

    // The pending attempt is linked to the operation and durably records exposure before any terminal.
    const linked = await operationRow(operationId)
    expect(linked.payment_attempt_id).toBeTruthy()
    expect(linked.state).toBe('reserved')
    const attempt = await attemptRow(linked.payment_attempt_id as string)
    expect(attempt).toMatchObject({
      branch_id: ALPHA.branchId, actor: STAFF.userId, attempt_key: attemptKey, state: 'pending', version: 1,
      amount: '1.500', currency: 'KWD', sale_id: null, resolved_by: null, resolved_at: null,
    })
    expect(attempt.terms).toMatchObject({
      operation: 'mobile_external', operationId, operationRevision: 1, operationGeneration: 1,
      currency: 'KWD', payments: [{ method: 'knet', amount: '1.500', terminalId: 'TERM-01', businessDate: '2026-12-28' }],
    })

    // Repeating the same attempt key replays the current attempt and operation state.
    const replay = await external(cashierToken, operationId, startBody(attemptKey, '1.500'))
    expect(replay.status).toBe(200)
    expectPrivate(replay)
    expect(await replay.json()).toEqual({
      operationId, operationState: 'reserved', generation: 1,
      attempt: { attemptKey, state: 'pending', attemptRevision: 1, amount: '1.500', currency: 'KWD', created: false },
    })
    expect(await attemptCount(ALPHA.id)).toBe(1)

    // A different attempt key while an attempt is open is refused: no repeat collection.
    await expectError(await external(cashierToken, operationId, startBody(randomUUID(), '1.500')),
      400, 'EXTERNAL_COLLECTION_BLOCKED')
    expect(await attemptCount(ALPHA.id)).toBe(1)
    expect(await operationRow(operationId)).toMatchObject({ state: 'reserved', payment_attempt_id: linked.payment_attempt_id })

    // An exposed pending generation cannot be closed without effect.
    await expectError(await close(cashierToken, operationId), 400, 'OPERATION_NOT_CLOSABLE')

    // Approved evidence with the matching reference is recorded once and flags manual_review.
    const recorded = await external(cashierToken, operationId, evidenceBody(attemptKey, 1, { approvalCode: 'A123' }))
    expect(recorded.status).toBe(200)
    expectPrivate(recorded)
    expect(await recorded.json()).toEqual({
      operationId, operationState: 'manual_review', generation: 1,
      attempt: { attemptKey, state: 'approved', attemptRevision: 2 },
      evidence: {
        legIndex: 0, outcome: 'approved', reference: '000101', actualAmount: '1.500', currency: 'KWD', approvalCode: 'A123',
      },
    })
    const approved = await attemptRow(linked.payment_attempt_id as string)
    expect(approved).toMatchObject({ state: 'approved', version: 2 })
    expect(approved.results.evidence?.[0]).toMatchObject({ outcome: 'approved', reference: '000101', actualAmount: '1.500' })
    expect(await operationRow(operationId)).toMatchObject({
      state: 'manual_review', result_ref: null, payment_attempt_id: linked.payment_attempt_id,
    })

    // Status and discovery carry the review block and the linked attempt pointer.
    expect(await (await status(cashierToken, operationId)).json()).toMatchObject({
      operationId, state: 'manual_review', resultRef: null, paymentAttemptId: linked.payment_attempt_id, generation: 1,
    })
    await expectDiscovery(cashierToken, [{ operationId, kind: 'sale', workRef: linked.work_ref, revision: 1, generation: 1, state: 'manual_review' }])

    // A second evidence for the same leg, repeat collection and closure are all refused;
    // a close of the manual-review generation reports that outcome unchanged.
    await expectError(await external(cashierToken, operationId, evidenceBody(attemptKey, 1)),
      400, 'OPERATION_RESOLUTION_REFUSED')
    await expectError(await external(cashierToken, operationId, startBody(randomUUID(), '1.500')),
      400, 'EXTERNAL_COLLECTION_BLOCKED')
    const closeReview = await close(cashierToken, operationId)
    expect(closeReview.status).toBe(200)
    expect(await closeReview.json()).toEqual({
      operationId, status: 'manual_review', generation: 1, resultRef: null,
    })
    expect(await operationRow(operationId)).toMatchObject({ state: 'manual_review', result_ref: null })

    // The approval is evidence of exposure, not a settled invoice: the single attempt row
    // is the only write, and there is no sale, stock or settlement effect.
    expect(await businessCounts()).toEqual({ ...before, attempts: 1 })
    expect(await demoStock(ITEM_A)).toBe(stockBefore)
    expect((await attemptRow(linked.payment_attempt_id as string)).sale_id).toBeNull()
  }, 60_000)

  it('refuses a cashier resolution and allows the same-branch manager to settle only once with an auditable decision', async () => {
    const { cashierToken, operationId } = await setupOperation()
    const { attemptKey } = await startExternal(cashierToken, operationId)
    expect((await external(cashierToken, operationId, evidenceBody(attemptKey, 1))).status).toBe(200)
    const linked = await operationRow(operationId)
    const attemptId = linked.payment_attempt_id as string
    const { managerToken } = await seedManager()
    const before = await businessCounts()
    const stockBefore = await demoStock(ITEM_A)

    const verified = resolutionBody(attemptKey, 2, 'verified_approved', {
      terminalResults: [{
        legIndex: 0, ...TERMINAL, currency: 'KWD', reference: '000101', method: 'knet', amount: '1.500', result: 'approved',
      }],
    })

    // The initiating cashier lacks manageSales: resolution is refused and nothing is recorded.
    await expectError(await resolveOp(cashierToken, operationId, verified), 403, 'MOBILE_NOT_ALLOWED')
    expect(await attemptRow(attemptId)).toMatchObject({ state: 'approved', version: 2, resolved_by: null, resolved_at: null })
    expect((await attemptRow(attemptId)).results.resolution).toBeUndefined()

    // The manager settles once: verified_approved keeps the operation blocked in manual_review.
    const decided = await resolveOp(managerToken, operationId, verified)
    expect(decided.status).toBe(200)
    expectPrivate(decided)
    expect(await decided.json()).toEqual({
      operationId, operationState: 'manual_review', generation: 1, decision: 'verified_approved',
      attempt: { attemptKey, state: 'approved', attemptRevision: 3 },
    })
    const settled = await attemptRow(attemptId)
    expect(settled).toMatchObject({ state: 'approved', version: 3, resolved_by: expect.any(String) })
    expect(settled.resolved_at?.getTime()).toBeGreaterThan(0)
    expect(settled.results.resolution).toEqual(verified)
    expect(settled.results.commands?.[2]).toEqual(expect.any(String))
    expect(await operationRow(operationId)).toMatchObject({ state: 'manual_review', result_ref: null })

    // An identical authorized replay acknowledges the recorded disposition without writing again.
    const replay = await resolveOp(managerToken, operationId, verified)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual({
      operationId, operationState: 'manual_review', generation: 1, decision: 'verified_approved',
      attempt: { attemptKey, state: 'approved', attemptRevision: 3 },
    })
    expect(await attemptRow(attemptId)).toEqual(settled)

    // A changed decision can never replace the settled verified_approved outcome.
    for (const decision of ['review_required', 'verified_declined', 'verified_compensated']) {
      await expectError(await resolveOp(managerToken, operationId, resolutionBody(attemptKey, 3, decision, {
        terminalResults: [{ legIndex: 0, ...TERMINAL, currency: 'KWD', reference: '000101', method: 'knet', amount: '1.500', result: 'declined' }],
        ...(decision === 'verified_compensated'
          ? { cashReceived: '0.000', cashReturned: '0.000' }
          : decision === 'verified_declined' ? { cashReceived: '0.000' } : {}),
      })), 400, 'OPERATION_RESOLUTION_REFUSED')
    }
    expect(await attemptRow(attemptId)).toEqual(settled)
    expect(await operationRow(operationId)).toMatchObject({ state: 'manual_review', result_ref: null })
    expect(await businessCounts()).toEqual(before)
    expect(await demoStock(ITEM_A)).toBe(stockBefore)
  }, 60_000)

  it('resolves an unresolved review_required to verified_declined and closes the generation, refusing any replacement', async () => {
    const { cashierToken, operationId } = await setupOperation()
    const { attemptKey } = await startExternal(cashierToken, operationId)
    const { managerToken } = await seedManager()

    // An unknown outcome keeps the review block.
    const unknown = await external(cashierToken, operationId, evidenceBody(attemptKey, 1, {
      outcome: 'unknown', actualAmount: '1.500',
    }))
    expect(unknown.status).toBe(200)
    expect(await unknown.json()).toMatchObject({
      operationId, operationState: 'manual_review', generation: 1,
      attempt: { attemptKey, state: 'review', attemptRevision: 2 },
      evidence: { legIndex: 0, outcome: 'unknown', reference: '000101', actualAmount: '1.500', currency: 'KWD' },
    })
    const linked = await operationRow(operationId)
    const attemptId = linked.payment_attempt_id as string
    expect(await attemptRow(attemptId)).toMatchObject({ state: 'review', version: 2 })

    // The manager first marks the review as still required: the operation stays blocked in manual_review.
    const stillRequired = resolutionBody(attemptKey, 2, 'review_required', {
      evidenceReference: 'Terminal log pending', reason: 'Terminal log not yet readable',
    })
    const marked = await resolveOp(managerToken, operationId, stillRequired)
    expect(marked.status).toBe(200)
    expect(await marked.json()).toEqual({
      operationId, operationState: 'manual_review', generation: 1, decision: 'review_required',
      attempt: { attemptKey, state: 'review', attemptRevision: 3 },
    })
    expect(await attemptRow(attemptId)).toMatchObject({ state: 'review', version: 3 })
    expect(await operationRow(operationId)).toMatchObject({ state: 'manual_review', result_ref: null })

    // The same replay is acknowledged without rewriting.
    const replay = await resolveOp(managerToken, operationId, stillRequired)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual({
      operationId, operationState: 'manual_review', generation: 1, decision: 'review_required',
      attempt: { attemptKey, state: 'review', attemptRevision: 3 },
    })

    // The unresolved review can then be resolved to verified_declined, which seals the generation.
    const declined = resolutionBody(attemptKey, 3, 'verified_declined', {
      evidenceReference: 'Terminal slip declined', reason: 'Terminal confirmed the collection did not complete',
      cashReceived: '0.000',
      terminalResults: [{
        legIndex: 0, ...TERMINAL, currency: 'KWD', reference: '000101', method: 'knet', amount: '0.000', result: 'declined',
      }],
    })
    const closed = await resolveOp(managerToken, operationId, declined)
    expect(closed.status).toBe(200)
    expectPrivate(closed)
    expect(await closed.json()).toEqual({
      operationId, operationState: 'closed_no_effect', generation: 1, decision: 'verified_declined',
      attempt: { attemptKey, state: 'declined', attemptRevision: 4 },
    })
    const finalAttempt = await attemptRow(attemptId)
    expect(finalAttempt).toMatchObject({
      state: 'declined', version: 4, resolved_by: expect.any(String), sale_id: null,
    })
    expect(finalAttempt.resolved_at?.getTime()).toBeGreaterThan(0)
    expect(finalAttempt.results.resolution).toEqual(declined)
    expect(await operationRow(operationId)).toMatchObject({ state: 'closed_no_effect', result_ref: null })

    // The operation is terminal: a changed decision or replay cannot replace the outcome or reopen it.
    for (const decision of ['verified_approved', 'verified_compensated', 'review_required']) {
      await expectError(await resolveOp(managerToken, operationId, resolutionBody(attemptKey, 4, decision, {
        terminalResults: [{ legIndex: 0, ...TERMINAL, currency: 'KWD', reference: '000101', method: 'knet', amount: '1.500', result: 'approved' }],
        ...(decision === 'verified_compensated' ? { cashReceived: '0.000', cashReturned: '0.000' } : {}),
      })), 400, 'OPERATION_RESOLUTION_REFUSED')
    }
    expect(await attemptRow(attemptId)).toEqual(finalAttempt)
    expect(await operationRow(operationId)).toMatchObject({ state: 'closed_no_effect', result_ref: null })

    // The same-branch reviewer of a closed generation still sees the terminal answer, never a rewrite.
    expect(await (await status(cashierToken, operationId)).json()).toMatchObject({
      operationId, state: 'closed_no_effect', resultRef: null, paymentAttemptId: attemptId,
    })
    await expectDiscovery(cashierToken, [])
    expect(await businessCounts()).toMatchObject({
      sales: 0, saleItems: 0, kitchen: 0, orders: 0, demoSales: 0, demoSaleLines: 0,
    })
  }, 60_000)
})

describe('037-D T025 fenced sale confirmation', () => {
  async function seedManager() {
    const manager = await seedMember({
      email: uniqueEmail('confirm-manager'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.branchId],
    })
    const managerToken = await login(manager.email)
    await bindContext(managerToken)
    return { manager, managerToken }
  }

  async function setupCashier(shiftExpected = '0.000') {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token)
    const shiftId = await openShift(ALPHA.id, ALPHA.branchId, STAFF.userId, shiftExpected)
    return { token, binding, shiftId }
  }

  async function reserveOp(
    token: string, binding: DraftBinding, shiftId: string, lines: CartLine[], customerId: string | null = null,
  ) {
    const operationId = randomUUID()
    const response = await reserve(token, reserveBody(binding, {
      shiftId, lines, workRef: randomUUID(), proposedOperationId: operationId, customerId,
    }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'reserved', operationId })
    return operationId
  }

  async function demoTenders(saleId: string) {
    const result = await database.query<{ method: string; amount: string; change: string; sort_order: number }>(
      `SELECT method, amount::text AS amount, change::text AS change, sort_order
         FROM mobile_demo.demo_sale_tenders WHERE sale_id = $1 ORDER BY sort_order`, [saleId])
    return result.rows
  }

  it('confirms a scoped cash sale once with exact change, stock, drawer and output effects and refuses changed or replayed terms', async () => {
    const { token, binding, shiftId } = await setupCashier()
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOp(token, binding, shiftId, lines)
    const before = await confirmEffects()
    const stockBefore = await demoStock(ITEM_A)
    // Cash handed over 2.000 with 0.500 change: the net 1.500 is what balances the total.
    const tenders = [{ method: 'cash', amount: '2.000', change: '0.500' }]
    const body = confirmBody(binding, { shiftId, lines, tenders })

    const confirmed = await confirm(token, operationId, body)
    expect(confirmed.status).toBe(200)
    expectPrivate(confirmed)
    const view = await confirmed.json()
    expect(view).toEqual({
      operationId, state: 'committed', revision: 1, generation: 1,
      resultRef: expect.any(String),
      receipt: {
        saleId: expect.any(String), receiptNo: expect.stringMatching(/^DEMO-[0-9A-F]{8}$/), total: '1.500',
        payment: 'simulated',
        lines: [{ itemId: ITEM_A, name: 'Demo Water', quantity: 1, price: '1.500', subtotal: '1.500' }],
      },
      tenders: [{ method: 'cash', amount: '2.000', change: '0.500' }],
      cashKept: '1.500', change: '0.500',
      outputIntent: { kind: 'receipt', documentId: view.resultRef, revision: 1, state: 'unclaimed', created: true },
      settledAttempt: null,
    })
    expect(view.receipt.saleId).toBe(view.resultRef)
    expect(view.receipt.receiptNo).toBe(demoReceiptNumber(view.resultRef))

    // The single atomic commit: sale, line, tender, output intent, stock and drawer once.
    expect(await operationRow(operationId)).toMatchObject({
      state: 'committed', result_ref: view.resultRef, revision: 1, generation: 1, payment_attempt_id: null,
    })
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1,
    })
    expect(await demoTenders(view.resultRef)).toEqual([
      { method: 'cash', amount: '2.000', change: '0.500', sort_order: 0 },
    ])
    const storedSale = await database.query<{ idempotency_key: string; total: string; customer_id: string | null }>(
      `SELECT idempotency_key::text AS idempotency_key, total::text AS total, customer_id
         FROM mobile_demo.demo_sales WHERE id = $1`, [view.resultRef])
    expect(storedSale.rows[0]).toMatchObject({ idempotency_key: operationId, total: '1.500', customer_id: null })
    const storedIntent = await database.query<{ state: string; revision: number; document_id: string }>(
      `SELECT state, revision, document_id FROM mobile_demo.demo_output_intents WHERE document_id = $1`,
      [view.resultRef])
    expect(storedIntent.rows).toEqual([{ state: 'unclaimed', revision: 1, document_id: view.resultRef }])
    expect(await demoStock(ITEM_A)).toBe((stockBefore ?? 0) - 1)
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '1.500' })

    // A matching replay returns the stored result and writes nothing again.
    const replay = await confirm(token, operationId, body)
    expect(replay.status).toBe(200)
    expectPrivate(replay)
    expect(await replay.json()).toEqual({ ...view, outputIntent: { ...view.outputIntent, created: false } })
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1,
    })
    expect(await demoStock(ITEM_A)).toBe((stockBefore ?? 0) - 1)
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '1.500' })

    // A replay under the same operation key with changed tenders is refused.
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }],
    })), 400, 'IDEMPOTENCY_CONFLICT')
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'knet', amount: '1.500' }],
    })), 400, 'IDEMPOTENCY_CONFLICT')

    // A changed cart or a changed revision/generation is refused.
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines: [{ itemId: ITEM_A, quantity: 2, price: '1.500' }], termsFingerprint: draftDigest(shiftId, null, lines),
      tenders: [{ method: 'cash', amount: '3.000' }],
    })), 400, 'INVALID_REQUEST')
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines: [{ itemId: ITEM_A, quantity: 2, price: '1.500' }], tenders: [{ method: 'cash', amount: '3.000' }],
    })), 400, 'OPERATION_STALE')
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, revision: 2, tenders,
    })), 400, 'OPERATION_STALE')
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, generation: 2, tenders,
    })), 400, 'OPERATION_STALE')
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1,
    })

    // A late confirmation of a closed generation is refused.
    const closedId = await reserveOp(token, binding, shiftId, lines)
    expect((await close(token, closedId)).status).toBe(200)
    await expectError(await confirm(token, closedId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }],
    })), 400, 'OPERATION_STALE')

    // Another cashier of the same branch, the other tenant and a malformed id disclose nothing.
    const second = await seedMember({
      email: uniqueEmail('confirm-second'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.branchId],
    })
    const secondToken = await login(second.email)
    await bindContext(secondToken)
    const secondBinding = await bound(secondToken)
    await expectError(await confirm(secondToken, operationId, confirmBody(secondBinding, {
      shiftId, lines, tenders,
    })), 404, 'NOT_FOUND')
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    const ownerBinding = await bound(ownerToken)
    await expectError(await confirm(ownerToken, operationId, confirmBody(ownerBinding, {
      shiftId, lines, tenders,
    })), 404, 'NOT_FOUND')
    await expectError(await confirm(token, 'NOT-AN-OPERATION', body), 404, 'NOT_FOUND')
    await expectError(await confirmPost(request(`${OPERATIONS}/${operationId}/confirm`, {
      method: 'POST', host: 'alpha.pospay.test', token, body,
    }), { params: Promise.resolve({ id: operationId }) }), 404, 'NOT_FOUND')
    await expectError(await confirmPost(request(`${OPERATIONS}/${operationId}/confirm`, {
      method: 'POST', token, version: '2', body,
    }), { params: Promise.resolve({ id: operationId }) }), 400, 'MOBILE_VERSION_UNSUPPORTED')
  }, 60_000)

  it('records the supported tender combinations and exact scale-3 totals and refuses unready tenders', async () => {
    const { token, binding, shiftId } = await setupCashier()
    const before = await confirmEffects()

    // Mixed cash and knet: 1.500 + 2.250 = 3.750; only cash touches the drawer.
    const mixedLines: CartLine[] = [
      { itemId: ITEM_A, quantity: 1, price: '1.500' },
      { itemId: ITEM_B, quantity: 1, price: '2.250' },
    ]
    const mixedId = await reserveOp(token, binding, shiftId, mixedLines)
    const mixed = await confirm(token, mixedId, confirmBody(binding, {
      shiftId, lines: mixedLines,
      tenders: [{ method: 'cash', amount: '2.000' }, { method: 'knet', amount: '1.750' }],
    }))
    expect(mixed.status).toBe(200)
    const mixedView = await mixed.json()
    expect(mixedView.receipt.total).toBe('3.750')
    expect(mixedView.tenders).toEqual([
      { method: 'cash', amount: '2.000', change: '0.000' },
      { method: 'knet', amount: '1.750', change: '0.000' },
    ])
    expect(mixedView.cashKept).toBe('2.000')
    expect(mixedView.change).toBe('0.000')
    expect(await demoTenders(mixedView.resultRef)).toEqual([
      { method: 'cash', amount: '2.000', change: '0.000', sort_order: 0 },
      { method: 'knet', amount: '1.750', change: '0.000', sort_order: 1 },
    ])
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '2.000' })
    expect(await demoStock(ITEM_A)).toBe(9)
    expect(await demoStock(ITEM_B)).toBe(4)

    // Credit on account of the named customer: no drawer movement, receivable grows.
    const creditLines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const creditId = await reserveOp(token, binding, shiftId, creditLines, CUSTOMER)
    const credit = await confirm(token, creditId, confirmBody(binding, {
      shiftId, lines: creditLines, customerId: CUSTOMER,
      tenders: [{ method: 'credit', amount: '1.500' }],
    }))
    expect(credit.status).toBe(200)
    const creditView = await credit.json()
    expect(creditView.tenders).toEqual([{ method: 'credit', amount: '1.500', change: '0.000' }])
    expect(creditView.cashKept).toBe('0.000')
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '2.000' })
    const customer = await database.query<{ receivable: string }>(
      'SELECT receivable::text AS receivable FROM mobile_demo.demo_customers WHERE id = $1', [CUSTOMER])
    expect(customer.rows[0].receivable).toBe('1.500')

    // Exact scale-3 arithmetic: 3 x 0.333 = 0.999 without float drift.
    const roundItem = '37000000-0000-4000-8000-000000000055'
    await database.query(
      `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
       VALUES ($1, $2, $3, 'Demo Mills', '0.333', 5)`,
      [roundItem, ALPHA.id, ALPHA.branchId],
    )
    const roundLines: CartLine[] = [{ itemId: roundItem, quantity: 3, price: '0.333' }]
    const roundId = await reserveOp(token, binding, shiftId, roundLines)
    const rounded = await confirm(token, roundId, confirmBody(binding, {
      shiftId, lines: roundLines, tenders: [{ method: 'cash', amount: '0.999' }],
    }))
    expect(rounded.status).toBe(200)
    const roundView = await rounded.json()
    expect(roundView.receipt.total).toBe('0.999')
    expect(roundView.receipt.lines).toEqual([
      { itemId: roundItem, name: 'Demo Mills', quantity: 3, price: '0.333', subtotal: '0.999' },
    ])
    expect(roundView.cashKept).toBe('0.999')
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '2.999' })
    expect(await demoStock(roundItem)).toBe(2)
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 3, demoSaleLines: 4, demoSaleTenders: 4, demoOutputIntents: 3,
    })

    // Unsupported or unready tenders are refused with no effect.
    const refusedBefore = await confirmEffects()
    const badId = await reserveOp(token, binding, shiftId, creditLines)
    await expectError(await confirm(token, badId, confirmBody(binding, { shiftId, lines: creditLines })),
      400, 'INVALID_REQUEST')
    await expectError(await confirm(token, badId, confirmBody(binding, {
      shiftId, lines: creditLines, tenders: [{ method: 'cash', amount: '1.000' }],
    })), 400, 'INVALID_REQUEST')
    await expectError(await confirm(token, badId, confirmBody(binding, {
      shiftId, lines: creditLines, tenders: [{ method: 'cash', amount: '2.000', change: '1.500' }],
    })), 400, 'INVALID_REQUEST')
    await expectError(await confirm(token, badId, confirmBody(binding, {
      shiftId, lines: creditLines, tenders: [{ method: 'knet', amount: '1.500', change: '0.100' }],
    })), 400, 'INVALID_REQUEST')
    await expectError(await confirm(token, badId, confirmBody(binding, {
      shiftId, lines: creditLines, tenders: [{ method: 'credit', amount: '1.500' }],
    })), 400, 'INVALID_REQUEST')
    await expectError(await confirm(token, badId, confirmBody(binding, {
      shiftId, lines: creditLines, tenders: [{ method: 'gift_card', amount: '1.500' }],
    })), 400, 'INVALID_REQUEST')
    expect(await confirmEffects()).toEqual(refusedBefore)
    expect(await operationRow(badId)).toMatchObject({ state: 'reserved', result_ref: null })
  }, 60_000)

  it('settles a verified approved external collection once with its canonical sale and keeps unresolved exposure refused', async () => {
    const { token, binding, shiftId } = await setupCashier()
    const { managerToken } = await seedManager()
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOp(token, binding, shiftId, lines)
    const attemptKey = randomUUID()
    expect((await external(token, operationId, startBody(attemptKey, '1.500'))).status).toBe(200)
    const linked = await operationRow(operationId)
    const attemptId = linked.payment_attempt_id as string

    // Pending exposure: confirmation is refused and nothing is written.
    const before = await confirmEffects()
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'knet', amount: '1.500' }],
    })), 400, 'EXTERNAL_COLLECTION_BLOCKED')
    expect(await confirmEffects()).toEqual(before)
    expect(await operationRow(operationId)).toMatchObject({ state: 'reserved', result_ref: null })

    // Approved evidence keeps the block until the manager records verified_approved.
    expect((await external(token, operationId, evidenceBody(attemptKey, 1))).status).toBe(200)
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'knet', amount: '1.500' }],
    })), 400, 'OPERATION_RESOLUTION_REFUSED')
    const resolved = await resolveOp(managerToken, operationId, resolutionBody(attemptKey, 2, 'verified_approved', {
      terminalResults: [{
        legIndex: 0, ...TERMINAL, currency: 'KWD', reference: '000101', method: 'knet', amount: '1.500', result: 'approved',
      }],
    }))
    expect(resolved.status).toBe(200)
    expect(await resolved.json()).toMatchObject({
      decision: 'verified_approved', attempt: { state: 'approved', attemptRevision: 3 },
    })

    // A presented tender that contradicts the verified approval is refused.
    await expectError(await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'knet', amount: '1.400' }],
    })), 400, 'OPERATION_RESOLUTION_REFUSED')
    expect(await confirmEffects()).toEqual(before)

    // The settlement presents the verified tender verbatim and commits once.
    const settled = await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'knet', amount: '1.500' }],
    }))
    expect(settled.status).toBe(200)
    expectPrivate(settled)
    const settledView = await settled.json()
    expect(settledView).toMatchObject({
      operationId, state: 'committed', revision: 1, generation: 1,
      resultRef: expect.any(String),
      receipt: { saleId: settledView.resultRef, total: '1.500', payment: 'simulated' },
      tenders: [{ method: 'knet', amount: '1.500', change: '0.000' }],
      cashKept: '0.000', change: '0.000',
      outputIntent: { kind: 'receipt', documentId: settledView.resultRef, revision: 1, state: 'unclaimed', created: true },
      settledAttempt: { attemptKey, state: 'settled', attemptRevision: 4 },
    })

    // The attempt's settled marker links the canonical real sale the 0180 FK demands.
    const settledAttempt = await attemptRow(attemptId)
    expect(settledAttempt).toMatchObject({ state: 'settled', version: 4, sale_id: expect.any(String) })
    const realSaleId = settledAttempt.sale_id as string
    const realSale = await database.query<{
      tenant_id: string; branch_id: string; invoice_no: string; status: string; subtotal: string; total: string;
      paid_amount: string; payment_method: string; is_return: boolean; created_by: string
    }>(
      `SELECT tenant_id, branch_id, invoice_no, status::text AS status, subtotal::text AS subtotal, total::text AS total,
              paid_amount::text AS paid_amount, payment_method::text AS payment_method, is_return, created_by
         FROM sales WHERE id = $1`, [realSaleId])
    expect(realSale.rows[0]).toMatchObject({
      tenant_id: ALPHA.id, branch_id: ALPHA.branchId, status: 'completed', subtotal: '1.500', total: '1.500',
      paid_amount: '1.500', payment_method: 'knet', is_return: false, created_by: STAFF.userId,
    })
    expect(realSale.rows[0].invoice_no).toMatch(/^INV-\d{6}$/)
    const realLines = await database.query<{ item_name: string; quantity: string; unit_price: string; total: string }>(
      `SELECT item_name, quantity::text AS quantity, unit_price::text AS unit_price, total::text AS total
         FROM sale_items WHERE sale_id = $1`, [realSaleId])
    expect(realLines.rows).toEqual([
      { item_name: 'Demo Water', quantity: '1.000', unit_price: '1.500', total: '1.500' },
    ])
    const realPayments = await database.query<{
      method: string; amount: string; reference: string; terminal_id: string; terminal_business_date: string;
      received_by: string; sort_order: number
    }>(
      `SELECT method::text AS method, amount::text AS amount, reference, terminal_id,
              terminal_business_date::text AS terminal_business_date, received_by, sort_order
         FROM payments WHERE sale_id = $1`, [realSaleId])
    expect(realPayments.rows).toEqual([{
      method: 'knet', amount: '1.500', reference: '000101', terminal_id: 'TERM-01',
      terminal_business_date: '2026-12-28', received_by: STAFF.userId, sort_order: 0,
    }])
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1,
      sales: before.sales + 1, saleItems: before.saleItems + 1, payments: before.payments + 1,
    })
    expect(await demoStock(ITEM_A)).toBe(9)
    expect(await shiftState(shiftId)).toEqual({ status: 'open', expected_cash: '0.000' })
    expect(await operationRow(operationId)).toMatchObject({
      state: 'committed', result_ref: settledView.resultRef, payment_attempt_id: attemptId,
    })

    // The composite FK on the attempt's sale reference is still enforced.
    const strayAttemptKey = randomUUID()
    const strayAttemptId = randomUUID()
    await database.query(
      `INSERT INTO pos_payment_attempts (tenant_id, id, branch_id, attempt_key, actor, terms, amount, currency, state)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, '1.500', 'KWD', 'approved')`,
      [ALPHA.id, strayAttemptId, ALPHA.branchId, strayAttemptKey, STAFF.userId],
    )
    await expect(database.query(
      `UPDATE pos_payment_attempts SET state = 'settled', sale_id = $1 WHERE id = $2`,
      [randomUUID(), strayAttemptId],
    )).rejects.toMatchObject({ code: '23503', constraint: 'pos_payment_attempts_sale_fk' })
    expect((await attemptRow(strayAttemptId)).state).toBe('approved')

    // A matching replay returns the same answer and writes nothing again.
    const replay = await confirm(token, operationId, confirmBody(binding, {
      shiftId, lines, tenders: [{ method: 'knet', amount: '1.500' }],
    }))
    expect(replay.status).toBe(200)
    const replayed = await replay.json()
    expect(replayed).toEqual({
      ...settledView,
      outputIntent: { ...settledView.outputIntent, created: false },
      settledAttempt: { attemptKey, state: 'settled', attemptRevision: 4 },
    })
    expect(await attemptRow(attemptId)).toMatchObject({ state: 'settled', version: 4, sale_id: realSaleId })
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1,
      sales: before.sales + 1, saleItems: before.saleItems + 1, payments: before.payments + 1,
    })

    // Terminal markers persist: close reports committed and a repeat reserve is stale.
    const closed = await close(token, operationId)
    expect(closed.status).toBe(200)
    expect(await closed.json()).toEqual({
      operationId, status: 'committed', generation: 1, resultRef: settledView.resultRef,
    })
    await expectError(await reserve(token, reserveBody(binding, {
      shiftId, lines, workRef: linked.work_ref, proposedOperationId: operationId,
    })), 400, 'OPERATION_STALE')
    expect(await (await status(token, operationId)).json()).toMatchObject({
      operationId, state: 'committed', resultRef: settledView.resultRef, paymentAttemptId: attemptId,
    })
  }, 60_000)

  it('refuses confirmation when the shift is closed or foreign, or createSales is revoked, without effects', async () => {
    const { token, binding, shiftId } = await setupCashier()
    const lines: CartLine[] = [{ itemId: ITEM_A, quantity: 1, price: '1.500' }]
    const operationId = await reserveOp(token, binding, shiftId, lines)
    const body = confirmBody(binding, { shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }] })
    const before = await confirmEffects()
    const stockBefore = await demoStock(ITEM_A)

    // A closed shift cannot confirm.
    await database.query(`UPDATE mobile_demo.demo_shifts SET status = 'closed' WHERE id = $1`, [shiftId])
    await expectError(await confirm(token, operationId, body), 400, 'SHIFT_NOT_OPEN')
    await database.query(`UPDATE mobile_demo.demo_shifts SET status = 'open' WHERE id = $1`, [shiftId])

    // Revoking createSales seals confirmation.
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'cashier', 'createSales', false)`, [ALPHA.id])
    try {
      await expectError(await confirm(token, operationId, body), 403, 'MOBILE_NOT_ALLOWED')
    } finally {
      await database.query(
        `DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'createSales'`,
        [ALPHA.id])
    }

    // Another cashier's shift is denied: the confirmation binds the initiating cashier's own shift.
    const other = await seedMember({
      email: uniqueEmail('foreign-shift'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.branchId],
    })
    await database.query(`UPDATE mobile_demo.demo_shifts SET user_id = $1 WHERE id = $2`, [other.userId, shiftId])
    try {
      await expectError(await confirm(token, operationId, body), 403, 'BRANCH_DENIED')
    } finally {
      await database.query(`UPDATE mobile_demo.demo_shifts SET user_id = $1 WHERE id = $2`, [STAFF.userId, shiftId])
    }

    // The other tenant's owner cannot confirm this operation.
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    const ownerBinding = await bound(ownerToken)
    await expectError(await confirm(ownerToken, operationId, confirmBody(ownerBinding, {
      shiftId, lines, tenders: [{ method: 'cash', amount: '1.500' }],
    })), 404, 'NOT_FOUND')

    // None of the refusals wrote anything.
    expect(await confirmEffects()).toEqual(before)
    expect(await demoStock(ITEM_A)).toBe(stockBefore)
    expect(await operationRow(operationId)).toMatchObject({ state: 'reserved', result_ref: null })

    // The same request succeeds once the shift is open and the permission is present.
    const confirmed = await confirm(token, operationId, body)
    expect(confirmed.status).toBe(200)
    expect(await confirmEffects()).toEqual({
      ...before, demoSales: 1, demoSaleLines: 1, demoSaleTenders: 1, demoOutputIntents: 1,
    })
  }, 60_000)
})
