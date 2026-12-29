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

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const POS = '/api/mobile/pos'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'

const ITEM_A = {
  id: '37000000-0000-4000-8000-000000000051', name: 'Demo Water', price: '1.500', stock: 10,
}
const ITEM_B = {
  id: '37000000-0000-4000-8000-000000000052', name: 'Demo Juice', price: '2.250', stock: 5,
}
const CUSTOMER = { id: '37000000-0000-4000-8000-000000000061', name: 'Demo Customer' }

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
let sessionHandlers: Record<'POST' | 'GET', Handler>
let contextHandlers: Record<'GET' | 'POST', Handler>
let posGet: Handler
let posOpen: Handler
let posSale: Handler
let posClose: Handler

function request(
  url: string,
  options: { method?: string; host?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(options.headers)
  headers.set('Host', options.host ?? MOBILE_HOST)
  headers.set(VERSION, '1')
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

function readPos(token: string) {
  return posGet(request(POS, { token }))
}

function openShift(token: string, openingCash: string) {
  return posOpen(request(`${POS}/open`, { method: 'POST', token, body: { openingCash } }))
}

function sell(token: string, key: string, body: unknown) {
  return posSale(request(`${POS}/sale`, { method: 'POST', token, body, headers: { 'Idempotency-Key': key } }))
}

function closeShift(token: string, shiftId: string, countedCash: string) {
  return posClose(request(`${POS}/close`, { method: 'POST', token, body: { shiftId, countedCash } }))
}

function sqlText(query: unknown): string {
  return typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
}

async function counts() {
  const result = await database.query<{ sales: number; lines: number }>(
    `SELECT (SELECT count(*)::int FROM mobile_demo.demo_sales WHERE tenant_id = $1) AS sales,
            (SELECT count(*)::int FROM mobile_demo.demo_sale_lines WHERE tenant_id = $1) AS lines`,
    [ALPHA.id],
  )
  return result.rows[0]
}

async function stockOf(itemId: string) {
  const result = await database.query<{ stock: number }>(
    `SELECT stock FROM mobile_demo.demo_items WHERE tenant_id = $1 AND id = $2`,
    [ALPHA.id, itemId],
  )
  return result.rows[0]?.stock
}

async function stockPair() {
  return [await stockOf(ITEM_A.id), await stockOf(ITEM_B.id)]
}

async function shiftBalance(shiftId: string) {
  const result = await database.query<{ expected_cash: string; status: string }>(
    `SELECT expected_cash::text AS expected_cash, status FROM mobile_demo.demo_shifts WHERE tenant_id = $1 AND id = $2`,
    [ALPHA.id, shiftId],
  )
  return result.rows[0]
}

async function resetDemoData() {
  await database.exec(
    'TRUNCATE mobile_demo.demo_return_refunds, mobile_demo.demo_return_lines, mobile_demo.demo_returns, ' +
    'mobile_demo.demo_sale_tenders, mobile_demo.demo_sale_lines, mobile_demo.demo_sales, ' +
    'mobile_demo.demo_output_intents, mobile_demo.demo_shifts, ' +
    'mobile_demo.demo_items, mobile_demo.demo_customers',
  )
  await database.query(
    `INSERT INTO mobile_demo.demo_items (id, tenant_id, branch_id, name, price, stock)
     VALUES ($1, $3, $4, $2, '1.500', 10), ($5, $3, $4, $6, '2.250', 5)`,
    [ITEM_A.id, ITEM_A.name, ALPHA.id, ALPHA.branchId, ITEM_B.id, ITEM_B.name],
  )
  await database.query(
    `INSERT INTO mobile_demo.demo_customers (id, tenant_id, branch_id, name) VALUES ($1, $2, $3, $4)`,
    [CUSTOMER.id, ALPHA.id, ALPHA.branchId, CUSTOMER.name],
  )
}

async function seedOtherBranchCashier() {
  const email = `other-cashier.${randomUUID().slice(0, 8)}@mobile-fixture.test`
  const accountId = randomUUID()
  const userId = randomUUID()
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, 'Other Branch Cashier', 'en')`,
    [accountId, email, await bcrypt.hash(PASSWORD, 4)],
  )
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, 'cashier', false, now())`,
    [accountId, ALPHA.id],
  )
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', 'Other Branch Cashier', 'cashier', 'scoped')`,
    [userId, accountId, ALPHA.id, email],
  )
  await database.query(
    `INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)`,
    [ALPHA.id, userId, ALPHA.otherBranchId],
  )
  return { email }
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-pos-secret-037'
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
  const posModule = '@/app/api/mobile/pos/route'
  const posOpenModule = '@/app/api/mobile/pos/open/route'
  const posSaleModule = '@/app/api/mobile/pos/sale/route'
  const posCloseModule = '@/app/api/mobile/pos/close/route'
  sessionHandlers = await import(sessionModule)
  contextHandlers = await import(contextModule)
  posGet = (await import(posModule)).GET
  posOpen = (await import(posOpenModule)).POST
  posSale = (await import(posSaleModule)).POST
  posClose = (await import(posCloseModule)).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts')
  await resetDemoData()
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

describe('Android demo sale contract', () => {
  it('opens a shift, sells KWD lines once, decrements stock on same-key replay and closes the balance', async () => {
    const token = await login(STAFF.email)
    expect(await bindContext(token)).toMatchObject({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, landing: 'pos',
    })

    const initial = await readPos(token)
    expect(initial.status).toBe(200)
    expectPrivate(initial)
    const initialBody = await initial.json()
    expect(initialBody.shift).toBeNull()
    expect(initialBody.items).toEqual(expect.arrayContaining([
      { id: ITEM_A.id, name: ITEM_A.name, price: ITEM_A.price, stock: ITEM_A.stock },
      { id: ITEM_B.id, name: ITEM_B.name, price: ITEM_B.price, stock: ITEM_B.stock },
    ]))
    expect(initialBody.customers).toEqual(expect.arrayContaining([
      { id: CUSTOMER.id, name: CUSTOMER.name },
    ]))

    const opened = await openShift(token, '10.000')
    expect(opened.status).toBe(200)
    expectPrivate(opened)
    const shift = await opened.json()
    expect(shift).toEqual({ id: expect.stringMatching(UUID_PATTERN), openingCash: '10.000', expectedCash: '10.000' })

    expect((await (await readPos(token)).json()).shift).toEqual(shift)

    const key = randomUUID()
    const cart = {
      shiftId: shift.id,
      customerId: CUSTOMER.id,
      lines: [{ itemId: ITEM_A.id, quantity: 2 }, { itemId: ITEM_B.id, quantity: 1 }],
      payment: 'simulated',
      total: '5.250',
    }
    const sold = await sell(token, key, cart)
    expect(sold.status).toBe(200)
    expectPrivate(sold)
    const receipt = await sold.json()
    expect(receipt).toMatchObject({
      saleId: expect.stringMatching(UUID_PATTERN),
      receiptNo: expect.any(String),
      lines: [
        { itemId: ITEM_A.id, name: ITEM_A.name, quantity: 2, price: '1.500', subtotal: '3.000' },
        { itemId: ITEM_B.id, name: ITEM_B.name, quantity: 1, price: '2.250', subtotal: '2.250' },
      ],
      total: '5.250',
      payment: 'simulated',
    })
    expect(receipt.lines).toHaveLength(2)

    expect(await counts()).toEqual({ sales: 1, lines: 2 })
    expect(await stockPair()).toEqual([8, 4])
    const saleRows = await database.query<{
      receipt_no: string; total: string; payment: string; idempotency_key: string; customer_id: string | null
    }>(
      `SELECT receipt_no, total::text AS total, payment, idempotency_key::text AS idempotency_key,
              customer_id::text AS customer_id
       FROM mobile_demo.demo_sales WHERE id = $1 AND tenant_id = $2`,
      [receipt.saleId, ALPHA.id],
    )
    expect(saleRows.rows).toEqual([{
      receipt_no: receipt.receiptNo, total: '5.250', payment: 'simulated',
      idempotency_key: key, customer_id: CUSTOMER.id,
    }])
    const lineRows = await database.query<{
      item_id: string; name: string; quantity: number; unit_price: string; subtotal: string
    }>(
      `SELECT item_id::text AS item_id, name, quantity, unit_price::text AS unit_price, subtotal::text AS subtotal
       FROM mobile_demo.demo_sale_lines WHERE sale_id = $1 AND tenant_id = $2 ORDER BY item_id`,
      [receipt.saleId, ALPHA.id],
    )
    expect(lineRows.rows).toEqual([
      { item_id: ITEM_A.id, name: ITEM_A.name, quantity: 2, unit_price: '1.500', subtotal: '3.000' },
      { item_id: ITEM_B.id, name: ITEM_B.name, quantity: 1, unit_price: '2.250', subtotal: '2.250' },
    ])
    expect(await shiftBalance(shift.id)).toEqual({ expected_cash: '15.250', status: 'open' })

    const replay = await sell(token, key, cart)
    expect(replay.status).toBe(200)
    expectPrivate(replay)
    expect(await replay.json()).toEqual(receipt)
    expect(await counts()).toEqual({ sales: 1, lines: 2 })
    expect(await stockPair()).toEqual([8, 4])
    expect(await shiftBalance(shift.id)).toEqual({ expected_cash: '15.250', status: 'open' })

    const afterSale = await readPos(token)
    expect(afterSale.status).toBe(200)
    const afterSaleBody = await afterSale.json()
    expect(afterSaleBody.shift).toEqual({ id: shift.id, openingCash: '10.000', expectedCash: '15.250' })
    expect(afterSaleBody.items).toEqual(expect.arrayContaining([
      { id: ITEM_A.id, name: ITEM_A.name, price: '1.500', stock: 8 },
      { id: ITEM_B.id, name: ITEM_B.name, price: '2.250', stock: 4 },
    ]))

    const closed = await closeShift(token, shift.id, '14.750')
    expect(closed.status).toBe(200)
    expectPrivate(closed)
    expect(await closed.json()).toEqual({ expectedCash: '15.250', countedCash: '14.750', variance: '-0.500' })
    const afterClose = await sell(token, key, cart)
    expect(afterClose.status).toBe(200)
    expect(await afterClose.json()).toEqual(receipt)
    expect(await counts()).toEqual({ sales: 1, lines: 2 })
    expect(await stockPair()).toEqual([8, 4])
    expect((await (await readPos(token)).json()).shift).toBeNull()
  })

  it('rejects an incorrect total without writing a sale, line, stock change or shift balance', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const opened = await openShift(token, '5.000')
    expect(opened.status).toBe(200)
    const shift = await opened.json()

    const before = await counts()
    const stockBefore = await stockPair()
    const rejected = await sell(token, randomUUID(), {
      shiftId: shift.id,
      lines: [{ itemId: ITEM_A.id, quantity: 2 }],
      payment: 'simulated',
      total: '9.999',
    })
    expect(rejected.status).toBe(400)
    expectPrivate(rejected)
    expect(await rejected.json()).toEqual({ error: 'INVALID_REQUEST' })

    expect(await counts()).toEqual(before)
    expect(await stockPair()).toEqual(stockBefore)
    expect(await shiftBalance(shift.id)).toEqual({ expected_cash: '5.000', status: 'open' })
    expect((await (await readPos(token)).json()).shift).toEqual({
      id: shift.id, openingCash: '5.000', expectedCash: '5.000',
    })

    const closed = await closeShift(token, shift.id, '5.000')
    expect(closed.status).toBe(200)
    expect(await closed.json()).toEqual({ expectedCash: '5.000', countedCash: '5.000', variance: '0.000' })
  })

  it('denies a sale across branch and tenant context without writes', async () => {
    const staffToken = await login(STAFF.email)
    await bindContext(staffToken)
    const opened = await openShift(staffToken, '10.000')
    expect(opened.status).toBe(200)
    const shift = await opened.json()

    const before = await counts()
    const stockBefore = await stockPair()

    const otherCashier = await seedOtherBranchCashier()
    const otherToken = await login(otherCashier.email)
    expect(await bindContext(otherToken)).toMatchObject({
      tenantId: ALPHA.id, branchId: ALPHA.otherBranchId, landing: 'pos',
    })
    const crossBranch = await sell(otherToken, randomUUID(), {
      shiftId: shift.id,
      lines: [{ itemId: ITEM_A.id, quantity: 1 }],
      payment: 'simulated',
      total: '1.500',
    })
    expect([403, 404]).toContain(crossBranch.status)
    expectPrivate(crossBranch)

    const ownerToken = await login(OWNER.email)
    expect(await bindContext(ownerToken)).toMatchObject({ tenantId: BETA.id, branchId: BETA.branchId })
    const crossTenant = await sell(ownerToken, randomUUID(), {
      shiftId: shift.id,
      lines: [{ itemId: ITEM_A.id, quantity: 1 }],
      payment: 'simulated',
      total: '1.500',
    })
    expect([403, 404]).toContain(crossTenant.status)
    expectPrivate(crossTenant)

    expect(await counts()).toEqual(before)
    expect(await stockPair()).toEqual(stockBefore)
    expect(await shiftBalance(shift.id)).toEqual({ expected_cash: '10.000', status: 'open' })
    expect((await (await readPos(staffToken)).json()).shift).toEqual({
      id: shift.id, openingCash: '10.000', expectedCash: '10.000',
    })
  })
})
