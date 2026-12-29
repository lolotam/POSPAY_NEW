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

// T027 (037-D US3): linked and partial returns over the real mobile session,
// tenant RLS, branch scope and fresh processReturns permission. The tests
// cover the preview and confirm of one in-scope invoice with its remaining
// per-line and per-tender amounts, a full return, a partial return followed
// by a later distinct partial, an excess over one tender's remaining balance
// (even when the combined balances would cover it), a foreign branch and
// tenant, missing permission, a repeated matching intent and a changed intent
// under the same operation id — with exact DB effect counts. All data is
// synthetic; nothing here touches a shared database or an external service.

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const PREVIEW = '/api/mobile/returns/preview'
const CONFIRM = '/api/mobile/returns/confirm'
const RETURNS = '/api/mobile/returns'
const OPERATIONS = '/api/mobile/operations'
const POS = '/api/mobile/pos'
const INSTALLATION = '37000000-0000-4000-8000-0000000000e1'

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = '37000000-0000-4000-8000-000000000051'
const ITEM_B = '37000000-0000-4000-8000-000000000052'
const ITEM_OTHER = '37000000-0000-4000-8000-000000000053'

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
let previewPost: Handler
let confirmPost: Handler
let returnStatusGet: IdHandler
let operationStatusGet: IdHandler
let operationClosePost: IdHandler
let operationsGet: Handler
let posGet: Handler

interface DraftBinding {
  installationId: string
  binding: string
  tenantId: string
  branchId: string
  userId: string
}

interface SeededLine {
  lineId: string
  itemId: string
  name: string
  quantity: number
  price: string
}

interface SeededTender {
  tenderId: string
  method: string
  amount: string
}

interface SeededInvoice {
  saleId: string
  lines: SeededLine[]
  tenders: SeededTender[]
}

interface ReturnEffects {
  demoReturns: number
  demoReturnLines: number
  demoReturnRefunds: number
  demoSales: number
  demoSaleLines: number
  demoSaleTenders: number
  operations: number
  returnOperations: number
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

function preview(token: string, body: unknown) {
  return previewPost(request(PREVIEW, { method: 'POST', token, body }))
}

function confirm(token: string, body: unknown) {
  return confirmPost(request(CONFIRM, { method: 'POST', token, body }))
}

function returnStatus(token: string, id: string) {
  return returnStatusGet(request(`${RETURNS}/${id}`, { token }), { params: Promise.resolve({ id }) })
}

function saleStatus(token: string, id: string) {
  return operationStatusGet(request(`${OPERATIONS}/${id}`, { token }), { params: Promise.resolve({ id }) })
}

function saleClose(token: string, id: string) {
  return operationClosePost(request(`${OPERATIONS}/${id}/close`, { method: 'POST', token }), {
    params: Promise.resolve({ id }),
  })
}

function readPos(token: string) {
  return posGet(request(POS, { token }))
}

/** The POS projection of the bound member: the live processReturns flag is carried only when granted. */
async function expectPosReturnFlag(token: string, expected: boolean) {
  const response = await readPos(token)
  expect(response.status).toBe(200)
  expectPrivate(response)
  const body = await response.json() as { canProcessReturns?: unknown; items: unknown[] }
  if (expected) expect(body.canProcessReturns).toBe(true)
  else expect(body.canProcessReturns).not.toBe(true)
  return body
}

function sqlText(query: unknown): string {
  return typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
}

async function seedMember(options: {
  email: string; tenantId: string; role: string; branchIds?: string[]
}) {
  const id = randomUUID()
  const hash = await bcrypt.hash(PASSWORD, 4)
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Fixture Member', 'en')`,
    [id, options.email, hash],
  )
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, false, now())`,
    [id, options.tenantId, options.role],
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
     VALUES ($1, $4, $5, 'Demo Water', '1.500', 10),
            ($2, $4, $5, 'Demo Juice', '2.250', 5),
            ($3, $4, $6, 'Demo Other', '1.000', 3)`,
    [ITEM_A, ITEM_B, ITEM_OTHER, ALPHA.id, ALPHA.branchId, ALPHA.otherBranchId],
  )
}

async function openShift(
  tenantId: string, branchId: string, userId: string, expectedCash = '0.000', status: 'open' | 'closed' = 'open',
): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO mobile_demo.demo_shifts (id, tenant_id, branch_id, user_id, opening_cash, expected_cash, status)
     VALUES ($1, $2, $3, $4, '0.000', $5, $6)`,
    [id, tenantId, branchId, userId, expectedCash, status],
  )
  return id
}

async function shiftExpectedCash(id: string): Promise<string> {
  const result = await database.query<{ expected_cash: string }>(
    'SELECT expected_cash::text AS expected_cash FROM mobile_demo.demo_shifts WHERE id = $1', [id])
  return result.rows[0].expected_cash
}

async function stockOf(itemId: string): Promise<number | undefined> {
  const result = await database.query<{ stock: number }>(
    'SELECT stock FROM mobile_demo.demo_items WHERE id = $1', [itemId])
  return result.rows[0]?.stock
}

/** Seeds a paid T025-style demo invoice of the given branch with its lines and tender legs. */
async function seedPaidInvoice(options: {
  tenantId: string
  branchId: string
  userId: string
  shiftId: string
  lines: Array<{ itemId: string; name: string; quantity: number; price: string; subtotal: string }>
  tenders: Array<{ method: 'cash' | 'knet' | 'card' | 'credit'; amount: string; change?: string }>
}): Promise<SeededInvoice> {
  const saleId = randomUUID()
  const totalMills = options.lines.reduce((sum, line) => sum + Math.round(Number(line.subtotal) * 1000), 0)
  await database.query(
    `INSERT INTO mobile_demo.demo_sales
       (id, tenant_id, branch_id, user_id, shift_id, receipt_no, idempotency_key, fingerprint, total, payment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'simulated')`,
    [saleId, options.tenantId, options.branchId, options.userId, options.shiftId,
      `DEMO-${saleId.replace(/-/g, '').slice(0, 8).toUpperCase()}`, randomUUID(), 'a'.repeat(64),
      (totalMills / 1000).toFixed(3)],
  )
  const lines: SeededLine[] = []
  for (const line of options.lines) {
    const inserted = await database.query<{ id: string }>(
      `INSERT INTO mobile_demo.demo_sale_lines
         (tenant_id, sale_id, item_id, name, quantity, unit_price, subtotal)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [options.tenantId, saleId, line.itemId, line.name, line.quantity, line.price, line.subtotal],
    )
    lines.push({ lineId: inserted.rows[0].id, itemId: line.itemId, name: line.name, quantity: line.quantity, price: line.price })
  }
  const tenders: SeededTender[] = []
  for (const [index, tender] of options.tenders.entries()) {
    const inserted = await database.query<{ id: string }>(
      `INSERT INTO mobile_demo.demo_sale_tenders (tenant_id, sale_id, method, amount, change, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [options.tenantId, saleId, tender.method, tender.amount, tender.change ?? '0.000', index],
    )
    tenders.push({ tenderId: inserted.rows[0].id, method: tender.method, amount: tender.amount })
  }
  return { saleId, lines, tenders }
}

async function returnEffects(): Promise<ReturnEffects> {
  const result = await database.query<ReturnEffects>(
    `SELECT (SELECT count(*)::int FROM mobile_demo.demo_returns) AS "demoReturns",
            (SELECT count(*)::int FROM mobile_demo.demo_return_lines) AS "demoReturnLines",
            (SELECT count(*)::int FROM mobile_demo.demo_return_refunds) AS "demoReturnRefunds",
            (SELECT count(*)::int FROM mobile_demo.demo_sales) AS "demoSales",
            (SELECT count(*)::int FROM mobile_demo.demo_sale_lines) AS "demoSaleLines",
            (SELECT count(*)::int FROM mobile_demo.demo_sale_tenders) AS "demoSaleTenders",
            (SELECT count(*)::int FROM mobile_operations) AS operations,
            (SELECT count(*)::int FROM mobile_operations WHERE kind = 'return') AS "returnOperations"`,
  )
  return result.rows[0]
}

async function operationRow(id: string): Promise<{
  kind: string; work_ref: string; state: string; result_ref: string | null; user_id: string
}> {
  const result = await database.query<{
    kind: string; work_ref: string; state: string; result_ref: string | null; user_id: string
  }>(
    `SELECT kind, work_ref, state, result_ref, user_id FROM mobile_operations WHERE id = $1`, [id])
  return result.rows[0]
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-returns-secret-037d'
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
  const deployDir = path.join(process.cwd(), 'deploy', 'mobile-demo')
  await database.exec(fs.readFileSync(path.join(deployDir, 'provision.sql'), 'utf8'))
  await database.exec(fs.readFileSync(path.join(deployDir, 'pos.sql'), 'utf8'))

  sessionHandlers = await import('@/app/api/mobile/session/route')
  contextHandlers = await import('@/app/api/mobile/context/route')
  bindPost = (await import('@/app/api/mobile/drafts/bind/route')).POST
  previewPost = (await import('@/app/api/mobile/returns/preview/route')).POST
  confirmPost = (await import('@/app/api/mobile/returns/confirm/route')).POST
  returnStatusGet = (await import('@/app/api/mobile/returns/[id]/route')).GET
  operationStatusGet = (await import('@/app/api/mobile/operations/[id]/route')).GET
  operationClosePost = (await import('@/app/api/mobile/operations/[id]/close/route')).POST
  operationsGet = (await import('@/app/api/mobile/operations/route')).GET
  posGet = (await import('@/app/api/mobile/pos/route')).GET
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  await database.exec(
    'TRUNCATE mobile_management_results, mobile_operations, pos_payment_attempts, account_sessions, rate_limit_attempts, role_permission_overrides',
  )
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

describe('037-D T027 linked and partial returns', () => {
  async function setupManager(role = 'manager') {
    const member = await seedMember({
      email: uniqueEmail('return-manager'), tenantId: ALPHA.id, role, branchIds: [ALPHA.branchId],
    })
    const token = await login(member.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.branchId })
    const binding = await bound(token)
    return { member, token, binding }
  }

  async function setupInvoice(userId: string, shiftExpected = '5.000') {
    // The shift that sold the invoice is already closed: only one open demo
    // shift per cashier and branch is allowed, and the return pays out of the
    // cashier's open shift.
    const saleShift = await openShift(ALPHA.id, ALPHA.branchId, userId, '0.000', 'closed')
    const invoice = await seedPaidInvoice({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, userId, shiftId: saleShift,
      lines: [
        { itemId: ITEM_A, name: 'Demo Water', quantity: 2, price: '1.500', subtotal: '3.000' },
        { itemId: ITEM_B, name: 'Demo Juice', quantity: 1, price: '2.250', subtotal: '2.250' },
      ],
      tenders: [
        { method: 'cash', amount: '3.000', change: '0.000' },
        { method: 'knet', amount: '2.250', change: '0.000' },
      ],
    })
    const returnShift = await openShift(ALPHA.id, ALPHA.branchId, userId, shiftExpected)
    return { invoice, returnShift }
  }

  it('previews the remaining lines and tenders of an in-scope invoice and refuses foreign tenant, foreign branch and missing permission', async () => {
    const { member, token, binding } = await setupManager()
    const { invoice } = await setupInvoice(member.userId)
    const before = await returnEffects()

    const view = await preview(token, { installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId })
    expect(view.status).toBe(200)
    expectPrivate(view)
    const viewBody = await view.json() as { invoiceId: string; lines: unknown[]; tenders: unknown[] }
    expect(viewBody).toEqual({
      invoiceId: invoice.saleId,
      lines: expect.arrayContaining([
        { lineId: invoice.lines[0].lineId, itemId: ITEM_A, remainingQuantity: 2, price: '1.500' },
        { lineId: invoice.lines[1].lineId, itemId: ITEM_B, remainingQuantity: 1, price: '2.250' },
      ]),
      tenders: [
        { tenderId: invoice.tenders[0].tenderId, method: 'cash', remaining: '3.000' },
        { tenderId: invoice.tenders[1].tenderId, method: 'knet', remaining: '2.250' },
      ],
    })
    expect(viewBody.lines).toHaveLength(2)

    // The bound manager is granted processReturns: the POS projection of the
    // same bound member carries the return capability.
    await expectPosReturnFlag(token, true)

    // An unknown invoice answers the same 404 as a foreign one.
    await expectError(await preview(token, {
      installationId: binding.installationId, binding: binding.binding, invoiceId: randomUUID(),
    }), 404, 'NOT_FOUND')

    // A cashier without processReturns cannot preview, keeps the POS but its
    // projection carries no granted return capability.
    const cashierToken = await login(STAFF.email)
    await bindContext(cashierToken)
    const cashierBinding = await bound(cashierToken)
    await expectError(await preview(cashierToken, {
      installationId: cashierBinding.installationId, binding: cashierBinding.binding, invoiceId: invoice.saleId,
    }), 403, 'MOBILE_NOT_ALLOWED')
    const cashierPos = await expectPosReturnFlag(cashierToken, false)
    expect(cashierPos).toMatchObject({ items: expect.any(Array) })
    expect(cashierPos.items.length).toBeGreaterThan(0)

    // A manager of another branch of the same tenant cannot see this branch's invoice.
    const otherBranch = await seedMember({
      email: uniqueEmail('return-other-branch'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.otherBranchId],
    })
    const otherToken = await login(otherBranch.email)
    expect(await bindContext(otherToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.otherBranchId })
    const otherBinding = await bound(otherToken)
    await expectError(await preview(otherToken, {
      installationId: otherBinding.installationId, binding: otherBinding.binding, invoiceId: invoice.saleId,
    }), 404, 'NOT_FOUND')

    // The owner of the other tenant cannot see it either, and the foreign binding is refused.
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    const ownerBinding = await bound(ownerToken)
    expect(ownerBinding.tenantId).toBe(BETA.id)
    await expectError(await preview(ownerToken, {
      installationId: ownerBinding.installationId, binding: ownerBinding.binding, invoiceId: invoice.saleId,
    }), 404, 'NOT_FOUND')
    await expectError(await preview(ownerToken, {
      installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId,
    }), 403, 'BRANCH_DENIED')

    // The preview wrote nothing.
    expect(await returnEffects()).toEqual(before)
  }, 60_000)

  it('commits a full return once, replays the matching intent and refuses a changed intent under the same operation id', async () => {
    const { member, token, binding } = await setupManager()
    const { invoice, returnShift } = await setupInvoice(member.userId)
    const before = await returnEffects()
    const operationId = randomUUID()
    const body = {
      installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId,
      operationId, shiftId: returnShift,
      lines: [
        { lineId: invoice.lines[0].lineId, quantity: 2 },
        { lineId: invoice.lines[1].lineId, quantity: 1 },
      ],
      refunds: [
        { tenderId: invoice.tenders[0].tenderId, amount: '3.000' },
        { tenderId: invoice.tenders[1].tenderId, amount: '2.250' },
      ],
    }

    const confirmed = await confirm(token, body)
    expect(confirmed.status).toBe(200)
    expectPrivate(confirmed)
    const answer = await confirmed.json()
    expect(answer).toEqual({
      operationId, state: 'committed', resultRef: expect.any(String), invoiceId: invoice.saleId, total: '5.250',
    })

    // The single atomic commit: one return, its lines and refund legs, stock restock and drawer movement once.
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 2, demoReturnRefunds: 2, operations: 1, returnOperations: 1,
    })
    expect(await operationRow(operationId)).toMatchObject({
      kind: 'return', work_ref: invoice.saleId, state: 'committed', result_ref: answer.resultRef, user_id: member.userId,
    })
    const returnLines = await database.query<{ line_id: string; quantity: number; unit_price: string; subtotal: string }>(
      `SELECT line_id, quantity, unit_price::text AS unit_price, subtotal::text AS subtotal
         FROM mobile_demo.demo_return_lines WHERE return_id = $1 ORDER BY unit_price DESC`, [answer.resultRef])
    expect(returnLines.rows).toEqual([
      { line_id: invoice.lines[1].lineId, quantity: 1, unit_price: '2.250', subtotal: '2.250' },
      { line_id: invoice.lines[0].lineId, quantity: 2, unit_price: '1.500', subtotal: '3.000' },
    ])
    const returnRefunds = await database.query<{ tender_id: string; method: string; amount: string }>(
      `SELECT tender_id, method, amount::text AS amount
         FROM mobile_demo.demo_return_refunds WHERE return_id = $1 ORDER BY sort_order`, [answer.resultRef])
    expect(returnRefunds.rows).toEqual([
      { tender_id: invoice.tenders[0].tenderId, method: 'cash', amount: '3.000' },
      { tender_id: invoice.tenders[1].tenderId, method: 'knet', amount: '2.250' },
    ])
    expect(await stockOf(ITEM_A)).toBe(12)
    expect(await stockOf(ITEM_B)).toBe(6)
    expect(await shiftExpectedCash(returnShift)).toBe('2.000')

    // The preview after the return has no remaining quantity and no refundable tender.
    const after = await preview(token, { installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId })
    expect(after.status).toBe(200)
    const afterBody = await after.json() as { invoiceId: string; lines: unknown[]; tenders: unknown[] }
    expect(afterBody).toEqual({
      invoiceId: invoice.saleId,
      lines: expect.arrayContaining([
        { lineId: invoice.lines[0].lineId, itemId: ITEM_A, remainingQuantity: 0, price: '1.500' },
        { lineId: invoice.lines[1].lineId, itemId: ITEM_B, remainingQuantity: 0, price: '2.250' },
      ]),
      tenders: [],
    })
    expect(afterBody.lines).toHaveLength(2)

    // A matching replay returns the stored answer and writes nothing again.
    const replay = await confirm(token, body)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(answer)
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 2, demoReturnRefunds: 2, operations: 1, returnOperations: 1,
    })
    expect(await stockOf(ITEM_A)).toBe(12)
    expect(await shiftExpectedCash(returnShift)).toBe('2.000')

    // A changed intent under the same operation id is refused with no effect.
    await expectError(await confirm(token, {
      ...body,
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }],
    }), 400, 'IDEMPOTENCY_CONFLICT')
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 2, demoReturnRefunds: 2, operations: 1, returnOperations: 1,
    })

    // The authoritative status of the return operation answers the committed outcome.
    const statusResponse = await returnStatus(token, operationId)
    expect(statusResponse.status).toBe(200)
    expectPrivate(statusResponse)
    expect(await statusResponse.json()).toMatchObject({
      operationId, kind: 'return', workRef: invoice.saleId, state: 'committed',
      resultRef: answer.resultRef, generation: 1,
    })
    await expectError(await returnStatus(token, randomUUID()), 404, 'NOT_FOUND')
  }, 60_000)

  it('returns a partial line, then a later distinct partial within the remaining amounts, refusing excess per line and per tender', async () => {
    const { member, token, binding } = await setupManager()
    const { invoice, returnShift } = await setupInvoice(member.userId)
    const base = { installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId, shiftId: returnShift }
    const before = await returnEffects()

    // First partial: 1 of the 2 water lines, refunded over the cash tender.
    const firstId = randomUUID()
    const first = await confirm(token, {
      ...base, operationId: firstId,
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }],
    })
    expect(first.status).toBe(200)
    const firstAnswer = await first.json()
    expect(firstAnswer).toEqual({
      operationId: firstId, state: 'committed', resultRef: expect.any(String), invoiceId: invoice.saleId, total: '1.500',
    })
    expect(await stockOf(ITEM_A)).toBe(11)
    expect(await shiftExpectedCash(returnShift)).toBe('3.500')
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 1, demoReturnRefunds: 1, operations: 1, returnOperations: 1,
    })

    // The preview reflects the prior partial: 1 water left, cash remaining 1.500.
    const view = await preview(token, {
      installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId,
    })
    const viewBody = await view.json() as { invoiceId: string; lines: unknown[]; tenders: unknown[] }
    expect(viewBody).toEqual({
      invoiceId: invoice.saleId,
      lines: expect.arrayContaining([
        { lineId: invoice.lines[0].lineId, itemId: ITEM_A, remainingQuantity: 1, price: '1.500' },
        { lineId: invoice.lines[1].lineId, itemId: ITEM_B, remainingQuantity: 1, price: '2.250' },
      ]),
      tenders: [
        { tenderId: invoice.tenders[0].tenderId, method: 'cash', remaining: '1.500' },
        { tenderId: invoice.tenders[1].tenderId, method: 'knet', remaining: '2.250' },
      ],
    })
    expect(viewBody.lines).toHaveLength(2)

    // Excess over the remaining line quantity is refused before any effect.
    await expectError(await confirm(token, {
      ...base, operationId: randomUUID(),
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 2 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '3.000' }],
    }), 400, 'RETURN_EXCEEDS_REMAINING')
    // Excess over one tender's remaining balance is refused even when the combined balances cover the total:
    // the juice line (2.250) refunded 2.500 over knet exceeds knet's 2.250 remaining.
    await expectError(await confirm(token, {
      ...base, operationId: randomUUID(),
      lines: [{ lineId: invoice.lines[1].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[1].tenderId, amount: '2.500' }],
    }), 400, 'RETURN_EXCEEDS_REMAINING')
    // A refund sum different from the returned lines' value is a malformed intent.
    await expectError(await confirm(token, {
      ...base, operationId: randomUUID(),
      lines: [{ lineId: invoice.lines[1].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[1].tenderId, amount: '2.000' }],
    }), 400, 'INVALID_REQUEST')
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 1, demoReturnRefunds: 1, operations: 1, returnOperations: 1,
    })

    // A later distinct partial under a fresh operation id takes the rest within the remaining amounts.
    const secondId = randomUUID()
    const second = await confirm(token, {
      ...base, operationId: secondId,
      lines: [
        { lineId: invoice.lines[0].lineId, quantity: 1 },
        { lineId: invoice.lines[1].lineId, quantity: 1 },
      ],
      refunds: [
        { tenderId: invoice.tenders[0].tenderId, amount: '1.500' },
        { tenderId: invoice.tenders[1].tenderId, amount: '2.250' },
      ],
    })
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({
      operationId: secondId, state: 'committed', resultRef: expect.any(String), invoiceId: invoice.saleId, total: '3.750',
    })
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 2, demoReturnLines: 3, demoReturnRefunds: 3, operations: 2, returnOperations: 2,
    })
    expect(await stockOf(ITEM_A)).toBe(12)
    expect(await stockOf(ITEM_B)).toBe(6)
    expect(await shiftExpectedCash(returnShift)).toBe('2.000')

    // Nothing remains: another return is refused without effect.
    await expectError(await confirm(token, {
      ...base, operationId: randomUUID(),
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }],
    }), 400, 'RETURN_EXCEEDS_REMAINING')
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 2, demoReturnLines: 3, demoReturnRefunds: 3, operations: 2, returnOperations: 2,
    })
  }, 60_000)

  it('refuses confirmation without an open shift, with a revoked permission, and for a foreign branch or tenant without effects', async () => {
    const { member, token, binding } = await setupManager()
    const { invoice, returnShift } = await setupInvoice(member.userId)
    const body = {
      installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId,
      operationId: randomUUID(), shiftId: returnShift,
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }],
    }
    const before = await returnEffects()

    // A closed shift cannot pay the refund out.
    await database.query(`UPDATE mobile_demo.demo_shifts SET status = 'closed' WHERE id = $1`, [returnShift])
    await expectError(await confirm(token, body), 400, 'SHIFT_NOT_OPEN')
    await database.query(`UPDATE mobile_demo.demo_shifts SET status = 'open' WHERE id = $1`, [returnShift])

    // Revoking processReturns seals the confirmation and withdraws the POS
    // return capability, while the bound member keeps the POS projection itself.
    await expectPosReturnFlag(token, true)
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'manager', 'processReturns', false)`, [ALPHA.id])
    try {
      await expectError(await confirm(token, body), 403, 'MOBILE_NOT_ALLOWED')
      const revokedPos = await expectPosReturnFlag(token, false)
      expect(revokedPos).toMatchObject({ items: expect.any(Array), customers: expect.any(Array) })
      expect(revokedPos.items.length).toBeGreaterThan(0)
    } finally {
      await database.query(
        `DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'manager' AND permission_key = 'processReturns'`,
        [ALPHA.id])
    }
    await expectPosReturnFlag(token, true)

    // The cashier without processReturns cannot confirm.
    const cashierToken = await login(STAFF.email)
    await bindContext(cashierToken)
    const cashierBinding = await bound(cashierToken)
    await expectError(await confirm(cashierToken, {
      ...body, installationId: cashierBinding.installationId, binding: cashierBinding.binding,
    }), 403, 'MOBILE_NOT_ALLOWED')

    // A manager of another branch of the same tenant cannot confirm this branch's invoice.
    const otherBranch = await seedMember({
      email: uniqueEmail('confirm-other-branch'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.otherBranchId],
    })
    const otherToken = await login(otherBranch.email)
    expect(await bindContext(otherToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.otherBranchId })
    const otherBinding = await bound(otherToken)
    const otherShift = await openShift(ALPHA.id, ALPHA.otherBranchId, otherBranch.userId, '5.000')
    await expectError(await confirm(otherToken, {
      ...body, installationId: otherBinding.installationId, binding: otherBinding.binding, shiftId: otherShift,
    }), 404, 'NOT_FOUND')

    // The owner of the other tenant cannot confirm it either.
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    const ownerBinding = await bound(ownerToken)
    const ownerShift = await openShift(BETA.id, BETA.branchId, OWNER.userId, '5.000')
    await expectError(await confirm(ownerToken, {
      ...body, installationId: ownerBinding.installationId, binding: ownerBinding.binding, shiftId: ownerShift,
    }), 404, 'NOT_FOUND')

    // None of the refusals wrote a return, restocked stock or moved the drawer.
    expect(await returnEffects()).toEqual(before)
    expect(await stockOf(ITEM_A)).toBe(10)
    expect(await shiftExpectedCash(returnShift)).toBe('5.000')

    // The same request succeeds once the shift is open and the permission is present.
    const confirmed = await confirm(token, body)
    expect(confirmed.status).toBe(200)
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 1, demoReturnRefunds: 1, operations: 1, returnOperations: 1,
    })
  }, 60_000)

  it('answers the committed return only on the return status endpoint; the sale status endpoint refuses it 404 without effects', async () => {
    const { member, token, binding } = await setupManager()
    const { invoice, returnShift } = await setupInvoice(member.userId)
    const operationId = randomUUID()
    const confirmed = await confirm(token, {
      installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId,
      operationId, shiftId: returnShift,
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }],
    })
    expect(confirmed.status).toBe(200)
    const before = await returnEffects()

    // The return endpoint answers the committed return with the shared view fields.
    const onReturn = await returnStatus(token, operationId)
    expect(onReturn.status).toBe(200)
    expectPrivate(onReturn)
    expect(await onReturn.json()).toEqual({
      operationId, kind: 'return', workRef: invoice.saleId, revision: 1, generation: 1,
      state: 'committed', resultRef: expect.any(String), paymentAttemptId: null,
      createdAt: expect.any(String), updatedAt: expect.any(String),
    })

    // The sale status endpoint serves sale operations only: the same id is
    // answered exactly like an unknown id and discloses nothing.
    const onSale = await saleStatus(token, operationId)
    expect(onSale.status).toBe(404)
    expectPrivate(onSale)
    expect(await onSale.json()).toEqual({ error: 'NOT_FOUND' })
    await expectError(await saleStatus(token, randomUUID()), 404, 'NOT_FOUND')

    // Discovery is the sale flow's read after local index loss: a committed
    // return never appears there.
    const discovered = await operationsGet(request(OPERATIONS, { token }))
    expect(discovered.status).toBe(200)
    expectPrivate(discovered)
    expect(await discovered.json()).toEqual({ operations: [] })

    // The sale close endpoint serves sale operations only: the authorized
    // sales actor who committed this return gets the same 404 as an unknown
    // id — never the committed resultRef — and the return stays committed.
    await expectError(await saleClose(token, operationId), 404, 'NOT_FOUND')
    expect((await operationRow(operationId)).state).toBe('committed')

    // Reading the status or closing the return touched nothing.
    expect(await returnEffects()).toEqual(before)
  }, 60_000)

  it('refuses a refund leg of zero amount with 400 INVALID_REQUEST and writes nothing, even beside a valid leg', async () => {
    const { member, token, binding } = await setupManager()
    const { invoice, returnShift } = await setupInvoice(member.userId)
    const base = { installationId: binding.installationId, binding: binding.binding, invoiceId: invoice.saleId, shiftId: returnShift }
    const before = await returnEffects()
    const stockBefore = { a: await stockOf(ITEM_A), b: await stockOf(ITEM_B) }

    // A zero leg alone, beside the single valid leg that covers the value, and
    // offered for the other tender: every zero leg is refused individually
    // before any merging, so a zero leg can never be smuggled alongside a total.
    const zeroIntents = [
      [{ tenderId: invoice.tenders[0].tenderId, amount: '0.000' }],
      [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }, { tenderId: invoice.tenders[1].tenderId, amount: '0.000' }],
      [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }, { tenderId: invoice.tenders[0].tenderId, amount: '0.000' }],
    ]
    for (const refunds of zeroIntents) {
      await expectError(await confirm(token, {
        ...base, operationId: randomUUID(),
        lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
        refunds,
      }), 400, 'INVALID_REQUEST')
    }

    // None of the refusals wrote a return or left a reserved operation behind.
    expect(await returnEffects()).toEqual(before)
    expect(await stockOf(ITEM_A)).toBe(stockBefore.a)
    expect(await stockOf(ITEM_B)).toBe(stockBefore.b)
    expect(await shiftExpectedCash(returnShift)).toBe('5.000')

    // The same intent without the zero leg still commits once.
    const ok = await confirm(token, {
      ...base, operationId: randomUUID(),
      lines: [{ lineId: invoice.lines[0].lineId, quantity: 1 }],
      refunds: [{ tenderId: invoice.tenders[0].tenderId, amount: '1.500' }],
    })
    expect(ok.status).toBe(200)
    expect(await returnEffects()).toEqual({
      ...before, demoReturns: 1, demoReturnLines: 1, demoReturnRefunds: 1, operations: 1, returnOperations: 1,
    })
  }, 60_000)
})
