/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  ALPHA, BETA, MOBILE_HOST, OWNER, PASSWORD, STAFF, seedMobileFoundation,
} from '@/lib/db/test-support/mobile-foundation'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

// T017 (037-C US2, FR-007/FR-008): draft validation, revoked-cart sealing and
// same-branch supervisor review over the real mobile session, tenant RLS and
// fresh-permission code. The draft lives on the device only: these tests prove
// the server endpoints accept only scoped metadata, never store cart contents,
// never create a sale, payment or kitchen effect, and that a disposal is
// terminal and audited. All data is synthetic; nothing here touches a shared
// database or an external service.

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const BIND = '/api/mobile/drafts/bind'
const DRAFT_ID = '37000000-0000-4000-8000-0000000000d1'
const INSTALLATION = '37000000-0000-4000-8000-0000000000e1'
const OTHER_INSTALLATION = '37000000-0000-4000-8000-0000000000e2'
const DIGEST = 'a'.repeat(64)
const OTHER_DIGEST = 'b'.repeat(64)

const ITEM_IN = '37000000-0000-4000-8000-000000000071'
const ITEM_SCARCE = '37000000-0000-4000-8000-000000000072'
const ITEM_UNTRACKED = '37000000-0000-4000-8000-000000000073'
const ITEM_OTHER_BRANCH = '37000000-0000-4000-8000-000000000074'
const ITEM_OTHER_TENANT = '37000000-0000-4000-8000-000000000075'
const ITEM_INACTIVE = '37000000-0000-4000-8000-000000000076'
const WAREHOUSE_MAIN = '37000000-0000-4000-8000-000000000081'
const WAREHOUSE_OTHER = '37000000-0000-4000-8000-000000000082'
const WAREHOUSE_BETA = '37000000-0000-4000-8000-000000000083'

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET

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
type DraftHandler = (request: NextRequest, context: { params: Promise<{ draftId: string }> }) => Promise<Response>
let sessionHandlers: Record<'POST' | 'GET' | 'DELETE', Handler>
let contextHandlers: Record<'GET' | 'POST', Handler>
let bindPost: Handler
let quotePost: DraftHandler
let reviewPost: DraftHandler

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

function bindDraft(token: string, installationId?: string) {
  return bindPost(request(BIND, { method: 'POST', token, body: installationId ? { installationId } : {} }))
}

async function bound(token: string, installationId?: string) {
  const response = await bindDraft(token, installationId)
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
  return body as { installationId: string; binding: string; tenantId: string; branchId: string; userId: string }
}

function quote(token: string, body: unknown, draftId = DRAFT_ID) {
  return quotePost(request(`/api/mobile/drafts/${draftId}/quote`, { method: 'POST', token, body }), {
    params: Promise.resolve({ draftId }),
  })
}

function review(token: string, body: unknown, draftId = DRAFT_ID) {
  return reviewPost(request(`/api/mobile/drafts/${draftId}/review-access`, { method: 'POST', token, body }), {
    params: Promise.resolve({ draftId }),
  })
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

async function seedCatalog() {
  await database.query(
    `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
     VALUES ($1, $2, $3, 'Main Store', 'MAIN', true, true),
            ($4, $2, $5, 'Other Store', 'OTHER', false, true),
            ($6, $7, $8, 'Beta Store', 'MAIN', true, true)
     ON CONFLICT DO NOTHING`,
    [WAREHOUSE_MAIN, ALPHA.id, ALPHA.branchId, WAREHOUSE_OTHER, ALPHA.otherBranchId, WAREHOUSE_BETA, BETA.id, BETA.branchId],
  )
  await database.query(
    `INSERT INTO items (id, tenant_id, name, sku, selling_price, cost_price, track_stock, is_active, kind)
     VALUES ($1, $6, 'Draft Coffee', 'DRAFT-1', '1.500', '1.000', true, true, 'product'),
            ($2, $6, 'Draft Water', 'DRAFT-2', '2.250', '1.000', true, true, 'product'),
            ($3, $6, 'Draft Service', 'DRAFT-3', '3.000', '0.000', false, true, 'product'),
            ($4, $6, 'Draft Other Branch', 'DRAFT-4', '1.000', '1.000', true, true, 'product'),
            ($5, $7, 'Beta Draft Coffee', 'DRAFT-B', '1.500', '1.000', true, true, 'product'),
            ($8, $6, 'Draft Retired', 'DRAFT-5', '1.000', '1.000', true, false, 'product')
     ON CONFLICT DO NOTHING`,
    [ITEM_IN, ITEM_SCARCE, ITEM_UNTRACKED, ITEM_OTHER_BRANCH, ITEM_OTHER_TENANT, ALPHA.id, BETA.id, ITEM_INACTIVE],
  )
  await database.query(
    `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock, min_stock)
     VALUES ($1, $4, $7, '10.000', '0.000', '0.000'),
            ($1, $4, $8, '2.000', '0.000', '0.000'),
            ($1, $5, $9, '50.000', '0.000', '0.000'),
            ($1, $6, $10, '100.000', '0.000', '0.000'),
            ($2, $3, $11, '10.000', '0.000', '0.000')
     ON CONFLICT DO NOTHING`,
    [ALPHA.id, BETA.id, WAREHOUSE_BETA, WAREHOUSE_MAIN, WAREHOUSE_OTHER, WAREHOUSE_MAIN,
      ITEM_IN, ITEM_SCARCE, ITEM_OTHER_BRANCH, ITEM_UNTRACKED, ITEM_OTHER_TENANT],
  )
}

async function catalogCounts() {
  const result = await database.query<{ sales: number; saleItems: number; kitchen: number; orders: number; attempts: number }>(
    `SELECT (SELECT count(*)::int FROM sales) AS sales,
            (SELECT count(*)::int FROM sale_items) AS "saleItems",
            (SELECT count(*)::int FROM kitchen_orders) AS kitchen,
            (SELECT count(*)::int FROM restaurant_orders) AS orders,
            (SELECT count(*)::int FROM pos_payment_attempts) AS attempts`,
  )
  return result.rows[0]
}

async function stockOf(itemId: string, warehouseId = WAREHOUSE_MAIN) {
  const result = await database.query<{ current_stock: string }>(
    'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
    [ALPHA.id, warehouseId, itemId],
  )
  return result.rows[0]?.current_stock
}

async function auditRows(tenantId: string, draftId = DRAFT_ID) {
  const result = await database.query<{
    user_id: string; action: string; entity_type: string; description: string; metadata: Record<string, unknown>
  }>(
    `SELECT user_id, action, entity_type, description, metadata FROM activity_logs
      WHERE tenant_id = $1 AND entity_id = $2 ORDER BY created_at, id`,
    [tenantId, draftId],
  )
  return result.rows
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-draft-secret-037c'
  __resetAppRoleCheckForTests()

  database = await createMigratedPglite()
  mockPool = {
    ...pgliteAsPool(database),
    async query(query, values) {
      const client = await mockPool.connect()
      try {
        return await client.query(query, values)
      } finally {
        client.release()
      }
    },
  }
  await seedMobileFoundation(database)
  await seedCatalog()

  const sessionModule = '@/app/api/mobile/session/route'
  const contextModule = '@/app/api/mobile/context/route'
  const bindModule = '@/app/api/mobile/drafts/bind/route'
  const quoteModule = '@/app/api/mobile/drafts/[draftId]/quote/route'
  const reviewModule = '@/app/api/mobile/drafts/[draftId]/review-access/route'
  sessionHandlers = await import(sessionModule)
  contextHandlers = await import(contextModule)
  bindPost = (await import(bindModule)).POST
  quotePost = (await import(quoteModule)).POST
  reviewPost = (await import(reviewModule)).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts, activity_logs')
})

afterAll(async () => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
  __resetAppRoleCheckForTests()
  if (database) await database.close()
})

describe('037-C draft binding and quotes', () => {
  it('binds an installation to the validated membership, tenant and branch and reuses the installation id', async () => {
    const token = await login(STAFF.email)
    expect(await bindContext(token)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.branchId, landing: 'pos' })

    const first = await bound(token)
    expect(first.tenantId).toBe(ALPHA.id)
    expect(first.branchId).toBe(ALPHA.branchId)
    expect(first.userId).toBe(STAFF.userId)
    expect(first.installationId).toMatch(/^[0-9a-f-]{36}$/)

    const rebound = await bound(token, first.installationId)
    expect(rebound.installationId).toBe(first.installationId)
    expect(rebound.tenantId).toBe(first.tenantId)
    expect(rebound.branchId).toBe(first.branchId)
    expect(rebound.userId).toBe(first.userId)
    expect(rebound.binding).not.toBe(first.binding)

    const own = await bound(token, INSTALLATION)
    expect(own.installationId).toBe(INSTALLATION)
  })

  it('quotes a ready cart from the branch catalog without writing any business row', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    const before = await catalogCounts()
    const stockBefore = [await stockOf(ITEM_IN), await stockOf(ITEM_SCARCE)]

    const response = await quote(token, {
      installationId: binding.installationId, binding: binding.binding, revision: 1, digest: DIGEST,
      shiftId: randomUUID(),
      lines: [
        { itemId: ITEM_IN, quantity: 2, price: '1.500' },
        { itemId: ITEM_SCARCE, quantity: 1, price: '2.250' },
      ],
    })
    expect(response.status).toBe(200)
    expectPrivate(response)
    expect(await response.json()).toEqual({
      status: 'ready',
      lines: [
        { itemId: ITEM_IN, quantity: 2, price: '1.500' },
        { itemId: ITEM_SCARCE, quantity: 1, price: '2.250' },
      ],
      total: '5.250',
    })

    // A service (untracked) item is never stock-limited.
    const service = await quote(token, {
      installationId: binding.installationId, binding: binding.binding, revision: 1, digest: DIGEST,
      shiftId: randomUUID(), lines: [{ itemId: ITEM_UNTRACKED, quantity: 5, price: '3.000' }],
    })
    expect(service.status).toBe(200)
    expect(await service.json()).toMatchObject({ status: 'ready', total: '15.000' })

    expect(await catalogCounts()).toEqual(before)
    expect([await stockOf(ITEM_IN), await stockOf(ITEM_SCARCE)]).toEqual(stockBefore)
    expect(await auditRows(ALPHA.id)).toHaveLength(0)
  })

  it('answers changed for a moved price and insufficient for stock, with current prices and total', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    const metadata = { installationId: binding.installationId, binding: binding.binding, revision: 1, digest: DIGEST, shiftId: randomUUID() }

    const moved = await quote(token, { ...metadata, lines: [{ itemId: ITEM_IN, quantity: 2, price: '1.000' }] })
    expect(moved.status).toBe(200)
    expect(await moved.json()).toEqual({
      status: 'changed', lines: [{ itemId: ITEM_IN, quantity: 2, price: '1.500' }], total: '3.000',
    })

    const short = await quote(token, { ...metadata, lines: [{ itemId: ITEM_SCARCE, quantity: 3, price: '2.250' }] })
    expect(short.status).toBe(200)
    expect(await short.json()).toEqual({
      status: 'insufficient', lines: [{ itemId: ITEM_SCARCE, quantity: 3, price: '2.250' }], total: '6.750',
    })

    // Insufficient stock takes precedence over a changed price in the same cart.
    const both = await quote(token, {
      ...metadata,
      lines: [
        { itemId: ITEM_IN, quantity: 1, price: '0.500' },
        { itemId: ITEM_SCARCE, quantity: 9, price: '2.250' },
      ],
    })
    expect(both.status).toBe(200)
    expect(await both.json()).toEqual({
      status: 'insufficient',
      lines: [
        { itemId: ITEM_IN, quantity: 1, price: '1.500' },
        { itemId: ITEM_SCARCE, quantity: 9, price: '2.250' },
      ],
      total: '21.750',
    })

    // A server-side stock change is seen live by the next quote.
    await database.query(
      `UPDATE warehouse_stock SET current_stock = '0.000' WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
      [ALPHA.id, WAREHOUSE_MAIN, ITEM_IN],
    )
    try {
      const empty = await quote(token, { ...metadata, lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }] })
      expect(empty.status).toBe(200)
      expect(await empty.json()).toMatchObject({ status: 'insufficient' })
    } finally {
      await database.query(
        `UPDATE warehouse_stock SET current_stock = '10.000' WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
        [ALPHA.id, WAREHOUSE_MAIN, ITEM_IN],
      )
    }
  })

  it('refuses unknown, inactive and foreign-tenant items and never prices stock from another branch', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    const base = { installationId: binding.installationId, binding: binding.binding, revision: 1, digest: DIGEST, shiftId: randomUUID() }

    for (const itemId of [ITEM_INACTIVE, ITEM_OTHER_TENANT, randomUUID()]) {
      await expectError(await quote(token, { ...base, lines: [{ itemId, quantity: 1, price: '1.000' }] }),
        400, 'INVALID_REQUEST')
    }

    // A same-tenant item stocked only in another branch has no stock here: it
    // quotes insufficient and never borrows the other branch's quantity.
    const otherBranchItem = await quote(token, { ...base, lines: [{ itemId: ITEM_OTHER_BRANCH, quantity: 1, price: '1.000' }] })
    expect(otherBranchItem.status).toBe(200)
    expect(await otherBranchItem.json()).toEqual({
      status: 'insufficient', lines: [{ itemId: ITEM_OTHER_BRANCH, quantity: 1, price: '1.000' }], total: '1.000',
    })
  })

  it('rejects malformed quote metadata and bad contract versions', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    const valid = {
      installationId: binding.installationId, binding: binding.binding, revision: 1, digest: DIGEST,
      shiftId: randomUUID(), lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }],
    }

    await expectError(await quote(token, { ...valid, digest: 'A'.repeat(64) }), 400, 'INVALID_REQUEST')
    await expectError(await quote(token, { ...valid, digest: 'a'.repeat(63) }), 400, 'INVALID_REQUEST')
    await expectError(await quote(token, { ...valid, revision: 0 }), 400, 'INVALID_REQUEST')
    await expectError(await quote(token, { ...valid, lines: [{ itemId: ITEM_IN, quantity: 0, price: '1.500' }] }),
      400, 'INVALID_REQUEST')
    await expectError(await quote(token, { ...valid, lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.5' }] }),
      400, 'INVALID_REQUEST')
    await expectError(await quote(token, { ...valid, unexpected: true }), 400, 'INVALID_REQUEST')

    // A malformed handle in the path is not a draft.
    await expectError(await quote(token, valid, 'NOT-A-DRAFT'), 404, 'NOT_FOUND')
    // Wrong host or version never reaches the handler.
    await expectError(await quotePost(
      request(`/api/mobile/drafts/${DRAFT_ID}/quote`, { method: 'POST', host: 'alpha.pospay.test', token, body: valid }),
      { params: Promise.resolve({ draftId: DRAFT_ID }) },
    ), 404, 'NOT_FOUND')
    await expectError(await quotePost(
      request(`/api/mobile/drafts/${DRAFT_ID}/quote`, { method: 'POST', token, body: valid, version: '2' }),
      { params: Promise.resolve({ draftId: DRAFT_ID }) },
    ), 400, 'MOBILE_VERSION_UNSUPPORTED')
  })

  it('seals a stale or foreign binding and locks an expired or revoked session', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    const cart = { lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }], shiftId: randomUUID(), revision: 1, digest: DIGEST }

    // A binding made for another installation is not valid here.
    await expectError(await quote(token, { ...cart, installationId: OTHER_INSTALLATION, binding: binding.binding }),
      400, 'INVALID_REQUEST')
    // A tampered binding is not valid anywhere.
    const tampered = binding.binding.slice(0, -4) + (binding.binding.endsWith('AAAA') ? 'BBBB' : 'AAAA')
    await expectError(await quote(token, { ...cart, installationId: INSTALLATION, binding: tampered }),
      400, 'INVALID_REQUEST')

    // A member granted both branches binds in one branch; switching context
    // makes the old binding stale and it seals with 403.
    const bothBranches = await seedMember({
      email: uniqueEmail('two-branch-cashier'), tenantId: ALPHA.id, role: 'cashier',
      branchIds: [ALPHA.branchId, ALPHA.otherBranchId],
    })
    const bothToken = await login(bothBranches.email)
    expect(await bindContext(bothToken, { tenantId: ALPHA.id, branchId: ALPHA.branchId })).toMatchObject({
      tenantId: ALPHA.id, branchId: ALPHA.branchId,
    })
    const branchBinding = await bound(bothToken, INSTALLATION)
    expect(branchBinding.branchId).toBe(ALPHA.branchId)
    expect(await bindContext(bothToken, { tenantId: ALPHA.id, branchId: ALPHA.otherBranchId })).toMatchObject({
      branchId: ALPHA.otherBranchId,
    })
    await expectError(await quote(bothToken, { ...cart, installationId: INSTALLATION, binding: branchBinding.binding }),
      403, 'BRANCH_DENIED')

    // A binding issued to one member is not accepted under another member's session.
    await bindContext(token, { tenantId: ALPHA.id, branchId: ALPHA.branchId })
    await expectError(await quote(bothToken, { ...cart, installationId: INSTALLATION, binding: binding.binding }),
      403, 'BRANCH_DENIED')

    // A revoked session is locked: 401 UNAUTHENTICATED, never a quote.
    const fresh = await bound(token, INSTALLATION)
    expect((await sessionHandlers.DELETE(request(SESSION, { method: 'DELETE', token }))).status).toBe(200)
    await expectError(await quote(token, { ...cart, installationId: INSTALLATION, binding: fresh.binding }),
      401, 'UNAUTHENTICATED')
  })

  it('seals when sell permission is revoked and keeps the other tenant and branch out', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    const body = {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST,
      shiftId: randomUUID(), lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }],
    }
    expect((await quote(token, body)).status).toBe(200)

    // Revoking createSales on the cashier role seals the existing binding's quote.
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'cashier', 'createSales', false)`, [ALPHA.id])
    try {
      await expectError(await quote(token, body), 403, 'MOBILE_NOT_ALLOWED')
      // The binding endpoint refuses too while permission is missing.
      await expectError(await bindDraft(token), 403, 'MOBILE_NOT_ALLOWED')
    } finally {
      await database.query(`DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'createSales'`,
        [ALPHA.id])
    }
    expect((await quote(token, body)).status).toBe(200)

    // The other tenant's owner cannot use this tenant's binding or items.
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    await expectError(await quote(ownerToken, body), 403, 'BRANCH_DENIED')
    const ownerBinding = await bound(ownerToken, INSTALLATION)
    expect(ownerBinding.tenantId).toBe(BETA.id)
    await expectError(await quote(ownerToken, {
      ...body, binding: ownerBinding.binding, lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }],
    }), 400, 'INVALID_REQUEST')
    // The beta item is priced only from the beta branch catalog.
    const betaQuote = await quote(ownerToken, {
      ...body, binding: ownerBinding.binding, lines: [{ itemId: ITEM_OTHER_TENANT, quantity: 1, price: '1.500' }],
    })
    expect(betaQuote.status).toBe(200)
    expect(await betaQuote.json()).toMatchObject({ status: 'ready', total: '1.500' })

    // A same-tenant cashier scoped to another branch cannot quote the alpha main binding.
    const otherBranch = await seedMember({
      email: uniqueEmail('other-branch'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.otherBranchId],
    })
    const otherToken = await login(otherBranch.email)
    await bindContext(otherToken)
    await expectError(await quote(otherToken, body), 403, 'BRANCH_DENIED')
    // The other branch's own binding prices only its own stock: the scarce main item is unknown there.
    const otherBinding = await bound(otherToken, INSTALLATION)
    expect(otherBinding.branchId).toBe(ALPHA.otherBranchId)
    const otherQuote = await quote(otherToken, {
      ...body, binding: otherBinding.binding, lines: [{ itemId: ITEM_OTHER_BRANCH, quantity: 1, price: '1.000' }],
    })
    expect(otherQuote.status).toBe(200)
    expect(await otherQuote.json()).toMatchObject({ status: 'ready' })
  })

  it('denies a second tenant a session that never bound its context', async () => {
    const ownerToken = await login(OWNER.email)
    await expectError(await bindDraft(ownerToken), 403, 'BRANCH_DENIED')
  })
})

describe('037-C supervisor review and disposal', () => {
  async function setupSealedDraft() {
    const cashierToken = await login(STAFF.email)
    await bindContext(cashierToken)
    const binding = await bound(cashierToken, INSTALLATION)
    const supervisor = await seedMember({
      email: uniqueEmail('supervisor'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.branchId],
    })
    const supervisorToken = await login(supervisor.email)
    await bindContext(supervisorToken)
    return { cashierToken, binding, supervisor, supervisorToken }
  }

  it('opens a five-minute grant bound to installation, draft, revision, digest and supervisor and audits it', async () => {
    const { binding, supervisor, supervisorToken } = await setupSealedDraft()
    const started = Date.now()
    const response = await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 3, digest: DIGEST, action: 'open',
    })
    expect(response.status).toBe(200)
    expectPrivate(response)
    const body = await response.json()
    expect(body).toEqual({ grant: expect.stringMatching(/^drt:v1:[A-Za-z0-9_-]{110,180}$/), expiresAt: expect.any(Number) })
    expect(body.expiresAt).toBeGreaterThan(started)
    expect(body.expiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000)

    const audit = await auditRows(ALPHA.id)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      user_id: supervisor.userId, action: 'create', entity_type: 'mobile_draft_grant',
    })
    expect(audit[0].metadata).toEqual({ installationId: INSTALLATION, revision: 3, digest: DIGEST, channel: 'mobile' })

    // The grant checks against the same metadata and answers success.
    const check = await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 3, digest: DIGEST, action: 'check', grant: body.grant,
    })
    expect(check.status).toBe(200)
    expect(await check.json()).toEqual({ success: true })

    // Never a sale or payment: the review endpoints write audit rows only.
    expect(await catalogCounts()).toEqual({ sales: 0, saleItems: 0, kitchen: 0, orders: 0, attempts: 0 })
  })

  it('refuses self-review and unauthorized or out-of-branch reviewers without issuing a grant', async () => {
    const { cashierToken, binding, supervisorToken } = await setupSealedDraft()
    const base = { installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'open' }

    // The member who issued the binding cannot review it, even with manageSales.
    const manager = await seedMember({
      email: uniqueEmail('self-review-manager'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.branchId],
    })
    const managerToken = await login(manager.email)
    await bindContext(managerToken)
    const managerBinding = await bound(managerToken, INSTALLATION)
    await expectError(await review(managerToken, {
      installationId: INSTALLATION, binding: managerBinding.binding, revision: 1, digest: DIGEST, action: 'open',
    }), 403, 'BRANCH_DENIED')
    // The cashier who owns the binding cannot review it either (no manageSales).
    await expectError(await review(cashierToken, base), 403, 'MOBILE_NOT_ALLOWED')

    // A cashier of the same branch lacks manageSales.
    const otherCashier = await seedMember({
      email: uniqueEmail('review-cashier'), tenantId: ALPHA.id, role: 'cashier', branchIds: [ALPHA.branchId],
    })
    const cashierReviewer = await login(otherCashier.email)
    await bindContext(cashierReviewer)
    await expectError(await review(cashierReviewer, base), 403, 'MOBILE_NOT_ALLOWED')

    // A manager of another branch of the same tenant is refused.
    const otherBranchManager = await seedMember({
      email: uniqueEmail('other-branch-manager'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.otherBranchId],
    })
    const otherBranchToken = await login(otherBranchManager.email)
    await bindContext(otherBranchToken)
    await expectError(await review(otherBranchToken, base), 403, 'BRANCH_DENIED')

    // A manager of another tenant is refused even with the same installation.
    const ownerToken = await login(OWNER.email)
    await bindContext(ownerToken)
    await expectError(await review(ownerToken, base), 403, 'BRANCH_DENIED')

    // A manager of the same branch with manageSales revoked is refused.
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'manager', 'manageSales', false)`, [ALPHA.id])
    try {
      await expectError(await review(supervisorToken, base), 403, 'MOBILE_NOT_ALLOWED')
    } finally {
      await database.query(`DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'manager' AND permission_key = 'manageSales'`,
        [ALPHA.id])
    }

    // None of those attempts wrote a grant audit row.
    expect(await auditRows(ALPHA.id)).toHaveLength(0)
  })

  it('refuses a grant used with a changed digest, revision, installation, draft or reviewer', async () => {
    const { binding, supervisorToken } = await setupSealedDraft()
    const opened = await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 2, digest: DIGEST, action: 'open',
    })
    expect(opened.status).toBe(200)
    const grant = (await opened.json()).grant as string

    // Changed digest.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 2, digest: OTHER_DIGEST, action: 'check', grant,
    }), 403, 'BRANCH_DENIED')
    // Changed revision.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 3, digest: DIGEST, action: 'check', grant,
    }), 403, 'BRANCH_DENIED')
    // Wrong installation.
    await expectError(await review(supervisorToken, {
      installationId: OTHER_INSTALLATION, binding: binding.binding, revision: 2, digest: DIGEST, action: 'check', grant,
    }), 400, 'INVALID_REQUEST')
    // Another draft id.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 2, digest: DIGEST, action: 'check', grant,
    }, '37000000-0000-4000-8000-0000000000d2'), 403, 'BRANCH_DENIED')
    // A different same-branch manager cannot use this supervisor's grant.
    const second = await seedMember({
      email: uniqueEmail('second-manager'), tenantId: ALPHA.id, role: 'manager', branchIds: [ALPHA.branchId],
    })
    const secondToken = await login(second.email)
    await bindContext(secondToken)
    await expectError(await review(secondToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 2, digest: DIGEST, action: 'check', grant,
    }), 403, 'BRANCH_DENIED')

    // check and discard always require a grant.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 2, digest: DIGEST, action: 'check',
    }), 400, 'INVALID_REQUEST')
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 2, digest: DIGEST, action: 'discard',
    }), 400, 'INVALID_REQUEST')
  })

  it('audits a discard as terminal: the old grant and any later action are refused', async () => {
    const { binding, supervisor, supervisorToken } = await setupSealedDraft()
    const opened = await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'open',
    })
    const grant = (await opened.json()).grant as string

    const discarded = await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'discard', grant,
    })
    expect(discarded.status).toBe(200)
    expectPrivate(discarded)
    expect(await discarded.json()).toEqual({ success: true })

    const audit = await auditRows(ALPHA.id)
    expect(audit.map((row) => [row.action, row.entity_type, row.user_id])).toEqual([
      ['create', 'mobile_draft_grant', supervisor.userId],
      ['delete', 'mobile_draft', supervisor.userId],
    ])
    expect(audit[1].metadata).toEqual({ installationId: INSTALLATION, revision: 1, digest: DIGEST, channel: 'mobile' })

    // The disposal is terminal: a previously valid grant no longer checks or discards.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'check', grant,
    }), 403, 'BRANCH_DENIED')
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'discard', grant,
    }), 403, 'BRANCH_DENIED')
    // No new grant may be opened for the disposed handle.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'open',
    }), 403, 'BRANCH_DENIED')
    expect(await auditRows(ALPHA.id)).toHaveLength(2)
  })

  it('accepts the owner expiry report for a sealed draft and audits it, then seals the handle', async () => {
    const { cashierToken, binding, supervisorToken } = await setupSealedDraft()

    // A supervisor cannot report expiry without a grant (they are not the owner).
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'expire',
    }), 403, 'BRANCH_DENIED')

    const expired = await review(cashierToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'expire',
    })
    expect(expired.status).toBe(200)
    expectPrivate(expired)
    expect(await expired.json()).toEqual({ success: true })

    const audit = await auditRows(ALPHA.id)
    expect(audit.map((row) => [row.action, row.entity_type])).toEqual([['status_change', 'mobile_draft']])

    // After the expiry disposal the handle is terminal for the supervisor too.
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'open',
    }), 403, 'BRANCH_DENIED')
  })

  it('refuses an expired grant and never converts review into a sale', async () => {
    const { binding, supervisorToken } = await setupSealedDraft()
    const opened = await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'open',
    })
    const grant = (await opened.json()).grant as string

    const now = Date.now()
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now + 5 * 60 * 1000 + 1000)
    try {
      await expectError(await review(supervisorToken, {
        installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'check', grant,
      }), 403, 'BRANCH_DENIED')
    } finally {
      spy.mockRestore()
    }

    expect(await catalogCounts()).toEqual({ sales: 0, saleItems: 0, kitchen: 0, orders: 0, attempts: 0 })
  })

  it('rejects a review body that carries cart contents or unknown fields', async () => {
    const { binding, supervisorToken } = await setupSealedDraft()
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'open',
      lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }],
    }), 400, 'INVALID_REQUEST')
    await expectError(await review(supervisorToken, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST, action: 'settle',
    }), 400, 'INVALID_REQUEST')
  })
})

describe('037-C station 006 isolation', () => {
  it('keeps the mobile host denied for the web offline worker, shell and replay endpoints', async () => {
    const { allowMobileRequest } = await import('@/lib/mobile/ingress')
    for (const path of [
      '/pos/register', '/pos-register.html', '/pos-shell.js', '/sw.js', '/manifest.webmanifest',
      '/api/pos/offline/settings', '/api/pos/offline/devices', '/api/pos/offline/grants',
      '/api/pos/offline/snapshot', '/api/pos/offline/sync', '/api/pos/offline/actions',
    ]) {
      expect(allowMobileRequest(MOBILE_HOST, path)).toBe(false)
    }
    // The same station 006 paths remain reachable on the web host.
    expect(allowMobileRequest('alpha.pospay.test', '/api/pos/offline/sync')).toBe(true)
    expect(allowMobileRequest('alpha.pospay.test', '/sw.js')).toBe(true)
  })

  it('creates no station 006 device, grant or offline action through the mobile draft routes', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const binding = await bound(token, INSTALLATION)
    expect((await quote(token, {
      installationId: INSTALLATION, binding: binding.binding, revision: 1, digest: DIGEST,
      shiftId: randomUUID(), lines: [{ itemId: ITEM_IN, quantity: 1, price: '1.500' }],
    })).status).toBe(200)

    const offline = await database.query<{ devices: number; grants: number; actions: number }>(
      `SELECT (SELECT count(*)::int FROM pos_offline_devices) AS devices,
              (SELECT count(*)::int FROM pos_offline_grants) AS grants,
              (SELECT count(*)::int FROM pos_offline_actions) AS actions`,
    )
    expect(offline.rows[0]).toEqual({ devices: 0, grants: 0, actions: 0 })
  })

  it('refuses the mobile bearer credential on the web station 006 replay endpoint', async () => {
    const token = await login(STAFF.email)
    await bindContext(token)
    const { POST: replayPost } = await import('@/app/api/pos/offline/sync/route')
    const response = await replayPost(new Request('https://alpha.pospay.test/api/pos/offline/sync', {
      method: 'POST',
      headers: {
        Host: 'alpha.pospay.test',
        Origin: 'https://alpha.pospay.test',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ formatVersion: 1, actions: [], chains: [], deviceId: randomUUID(), currentGrantId: randomUUID() }),
    }))
    expect([400, 401, 403]).toContain(response.status)
    const before = await database.query<{ actions: number }>('SELECT count(*)::int AS actions FROM pos_offline_actions')
    expect(before.rows[0].actions).toBe(0)
  })
})
