/** @jest-environment node */

/**
 * Station 1.9b.ii (B20, B22):
 * - GET /api/auth/ws-token resolves `uid` to the tenant `users.id` for both
 *   a credentials session (id === users.id) and an account-transfer session
 *   (id === accounts.id, resolved via accountId), and carries no scope in JWT.
 * - PUT /api/users/[id]/scope updates the scope in DB and refreshes live
 *   WS + SSE connections of that user in place via `notifyUserScopeChanged`.
 * - Deactivating a user via PUT /api/users/[id] (`isActive: false`) or
 *   DELETE /api/users/[id] disconnects live connections via `notifyUserScopeChanged`.
 * - HTTP `/_internal/user-scope-changed` fallback sends `X-Broadcast-Secret` and
 *   `isValidInternalSecret` refuses a wrong or missing `INTERNAL_API_SECRET`.
 */

import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import jwt from 'jsonwebtoken'
import { NextRequest } from 'next/server'
import { WebSocket } from 'ws'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

import { auth, authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'
import { WS_AUDIENCE } from '@/lib/auth/token-audience'
import { emptyScope, loadBranchScope } from '@/lib/branches/scope'
import { withoutTenant, withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { isValidInternalSecret } from '@/lib/security/internal-secret'
import { wsManager, notifyDataChange } from '@/lib/websocket/server'
import { handleInternalUserScopeChanged } from '@/lib/websocket/internal-user-scope'
import { GET as getWsToken } from '@/app/api/auth/ws-token/route'
import { PUT as putUserScope } from '@/app/api/users/[id]/scope/route'
import { DELETE as deleteUser, PUT as putUser } from '@/app/api/users/[id]/route'

const mockAuth = auth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockAccountAuth = accountAuth as jest.Mock

const TEST_SECRET = 'test-ws-scope-pglite-secret'
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const CRED_USER_ID = '22222222-2222-4222-8222-222222222222'
const LINKED_USER_ID = '22222222-2222-4222-8222-222222222223'
const DEACTIVATE_USER_ID = '22222222-2222-4222-8222-222222222224'
const LINKED_ACCOUNT_ID = '33333333-3333-4333-8333-333333333331'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111111111'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'

class FakeWebSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN
  sent: Array<Record<string, unknown>> = []
  closedWith: { code?: number; reason?: string } | null = null

  send(payload: string) {
    this.sent.push(JSON.parse(payload) as Record<string, unknown>)
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason }
    this.readyState = WebSocket.CLOSED
    this.emit('close')
  }

  ping() {}
  terminate() {
    this.readyState = WebSocket.CLOSED
  }
}

async function connectFakeWs(token: string): Promise<FakeWebSocket> {
  const ws = new FakeWebSocket()
  const req = {
    url: `/?token=${encodeURIComponent(token)}`,
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage

  const wss = (wsManager as unknown as { wss: EventEmitter }).wss
  wss.emit('connection', ws, req)
  await new Promise((resolve) => setTimeout(resolve, 25))
  return ws
}

function makeOwnerSession() {
  return {
    user: {
      id: OWNER_ID,
      accountId: null,
      email: 'owner@ws-scope.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'ws-scope-test',
      tenantName: 'WS Scope Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** A request of the internal endpoint, with a JSON body. */
function makeInternalRequest(body: unknown, headers: Record<string, string>): IncomingMessage {
  const payload = JSON.stringify(body)
  const req = new EventEmitter() as unknown as IncomingMessage
  // Node lowercases the header names, and the handler reads them in lower case.
  req.headers = {
    host: 'localhost:3000',
    'content-type': 'application/json',
    'x-internal-broadcast': 'user-scope-changed',
    ...headers,
  }
  req.method = 'POST'
  req.url = '/_internal/user-scope-changed'
  setTimeout(() => {
    req.emit('data', Buffer.from(payload))
    req.emit('end')
  }, 0)
  return req
}

/** The answer of the internal endpoint. */
function makeInternalResponse(): ServerResponse & { body: string } {
  const res = {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(payload?: string) {
      this.body = payload ?? ''
    },
  }
  return res as unknown as ServerResponse & { body: string }
}

/** The body of the request, read the way the server reads it. */
function readRequestBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString()
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(body))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

/**
 * Calls the internal endpoint of the scope change, the way the server calls
 * it: the handler is the one of the module, not a copy of it.
 */
async function callUserScopeChanged(headers: Record<string, string>) {
  const req = makeInternalRequest(
    { tenantId: TENANT_ID, userId: LINKED_USER_ID, kind: 'refresh' },
    headers
  )
  const res = makeInternalResponse()
  const handled = await handleInternalUserScopeChanged(req, res, {
    wsManager,
    parseJsonBody: readRequestBody,
  })
  return { handled, status: res.statusCode, body: res.body }
}

describe('Station 1.9b.ii (B20, B22): ws-token uid, scope PUT refresh, deactivation disconnect (PGlite)', () => {
  const originalNextAuthSecret = process.env.NEXTAUTH_SECRET
  const originalInternalSecret = process.env.INTERNAL_API_SECRET
  const originalPort = process.env.PORT

  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'WS Scope Tenant',
        slug: 'ws-scope-test',
        email: 'owner@ws-scope.test',
      })
      await tx.insert(schema.accounts).values({
        id: LINKED_ACCOUNT_ID,
        email: 'linked@ws-scope.test',
        passwordHash: 'hash',
        fullName: 'Linked Account User',
        phone: '+96550000001',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main Activity',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        {
          id: BRANCH_A,
          tenantId: TENANT_ID,
          activityId: ACT_ID,
          name: 'Branch A',
          code: 'BR-A',
          isDefault: true,
          isActive: true,
        },
        {
          id: BRANCH_B,
          tenantId: TENANT_ID,
          activityId: ACT_ID,
          name: 'Branch B',
          code: 'BR-B',
          isDefault: false,
          isActive: true,
        },
      ])
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@ws-scope.test',
          passwordHash: 'hash',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: CRED_USER_ID,
          tenantId: TENANT_ID,
          email: 'cred@ws-scope.test',
          passwordHash: 'hash',
          fullName: 'Credentials Cashier',
          role: 'cashier',
          accessMode: 'scoped',
          isActive: true,
        },
        {
          id: LINKED_USER_ID,
          tenantId: TENANT_ID,
          accountId: LINKED_ACCOUNT_ID,
          email: 'linked@ws-scope.test',
          passwordHash: 'hash',
          fullName: 'Linked Manager',
          role: 'manager',
          accessMode: 'scoped',
          isActive: true,
        },
        {
          id: DEACTIVATE_USER_ID,
          tenantId: TENANT_ID,
          email: 'deact@ws-scope.test',
          passwordHash: 'hash',
          fullName: 'Deactivate Cashier',
          role: 'cashier',
          accessMode: 'scoped',
          isActive: true,
        },
      ])
      await tx.insert(schema.userScopes).values([
        {
          tenantId: TENANT_ID,
          userId: CRED_USER_ID,
          branchId: BRANCH_A,
          createdBy: OWNER_ID,
        },
        {
          tenantId: TENANT_ID,
          userId: LINKED_USER_ID,
          branchId: BRANCH_A,
          createdBy: OWNER_ID,
        },
      ])
    })

    wsManager.init()
    wsManager.setScopeLoader(async (tenantId, userId) => {
      return withTenant({ user: { id: OWNER_ID, tenantId } }, async (db) => {
        const [person] = await db
          .select({ id: schema.users.id, isActive: schema.users.isActive })
          .from(schema.users)
          .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, userId)))
          .limit(1)
        if (!person) return { scope: emptyScope(), active: false }
        const scope = await loadBranchScope(db, tenantId, person.id)
        return { scope, active: person.isActive === true }
      })
    })
  }, 180_000)

  afterAll(async () => {
    wsManager.setScopeLoader(null)
    wsManager.shutdown()
    if (originalNextAuthSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalNextAuthSecret
    if (originalInternalSecret === undefined) delete process.env.INTERNAL_API_SECRET
    else process.env.INTERNAL_API_SECRET = originalInternalSecret
    if (originalPort === undefined) delete process.env.PORT
    else process.env.PORT = originalPort
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAccountAuth.mockResolvedValue(null)
  })

  it('ws-token sets uid to tenant users.id for credentials and account-transfer sessions without scope in JWT (B20)', async () => {
    // 1. Credentials session: session.user.id === users.id
    mockAuth.mockResolvedValueOnce({
      user: {
        id: CRED_USER_ID,
        accountId: null,
        name: 'Credentials Cashier',
        tenantId: TENANT_ID,
        tenantSlug: 'ws-scope-test',
        role: 'cashier',
      },
    })
    const resCred = await getWsToken()
    expect(resCred.status).toBe(200)
    const { token: credToken } = (await resCred.json()) as { token: string }
    const credDecoded = jwt.verify(credToken, TEST_SECRET, { audience: WS_AUDIENCE }) as Record<string, unknown>
    expect(credDecoded.id).toBe(CRED_USER_ID)
    expect(credDecoded.uid).toBe(CRED_USER_ID)
    expect(credDecoded).not.toHaveProperty('scope')
    expect(credDecoded).not.toHaveProperty('branchIds')

    // 2. Account-transfer session: session.user.id is accounts.id, accountId is set
    mockAuth.mockResolvedValueOnce({
      user: {
        id: LINKED_ACCOUNT_ID,
        accountId: LINKED_ACCOUNT_ID,
        name: 'Linked Manager',
        tenantId: TENANT_ID,
        tenantSlug: 'ws-scope-test',
        role: 'manager',
      },
    })
    const resLinked = await getWsToken()
    expect(resLinked.status).toBe(200)
    const { token: linkedToken } = (await resLinked.json()) as { token: string }
    const linkedDecoded = jwt.verify(linkedToken, TEST_SECRET, { audience: WS_AUDIENCE }) as Record<string, unknown>
    expect(linkedDecoded.id).toBe(LINKED_ACCOUNT_ID)
    expect(linkedDecoded.uid).toBe(LINKED_USER_ID)
    expect(linkedDecoded).not.toHaveProperty('scope')
    expect(linkedDecoded).not.toHaveProperty('branchIds')
  })

  it('PUT /api/users/[id]/scope refreshes a live connection in place via PGlite scope loader (B22)', async () => {
    mockAuth.mockResolvedValueOnce({
      user: {
        id: LINKED_ACCOUNT_ID,
        accountId: LINKED_ACCOUNT_ID,
        name: 'Linked Manager',
        tenantId: TENANT_ID,
        tenantSlug: 'ws-scope-test',
        role: 'manager',
      },
    })
    const tokenRes = await getWsToken()
    const { token } = (await tokenRes.json()) as { token: string }

    const ws = await connectFakeWs(token)
    const sseEvents: Array<Record<string, unknown>> = []
    const sseId = await wsManager.addSSEClient(token, (chunk) => {
      if (chunk.startsWith('data: ')) sseEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    expect(sseId).toBeTruthy()
    ws.sent = []

    notifyDataChange(TENANT_ID, 'restaurant-order', 'updated', 'other-branch', {}, [BRANCH_B])
    notifyDataChange(TENANT_ID, 'kitchen-order', 'created', 'other-branch-batch', {}, [BRANCH_B])
    notifyDataChange(TENANT_ID, 'table', 'updated', 'company-table')
    expect(ws.sent).toEqual([])
    expect(sseEvents).toEqual([])

    // Initially scoped to Branch A: receives A only, without data
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-before-a', { total: '10' }, [BRANCH_A])
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-before-b', { total: '20' }, [BRANCH_B])
    expect(ws.sent.map((e) => e.id)).toEqual(['sale-before-a'])
    expect(sseEvents.map((e) => e.id)).toEqual(['sale-before-a'])

    // Owner updates target scope to company via PUT /api/users/[id]/scope
    mockAuthWithCompany.mockImplementation(async () => makeOwnerSession())
    mockResolveUserIdRequired.mockResolvedValue(OWNER_ID)

    const putRes = await putUserScope(
      new NextRequest(`http://localhost/api/users/${LINKED_USER_ID}/scope`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessMode: 'company', activityIds: [], branchIds: [] }),
      }),
      { params: Promise.resolve({ id: LINKED_USER_ID }) }
    )
    expect(putRes.status).toBe(200)

    // Allow async refreshUserScope to finish
    await new Promise((resolve) => setTimeout(resolve, 30))

    ws.sent = []
    sseEvents.length = 0
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-after-b', { total: '30' }, [BRANCH_B])
    expect(ws.sent.map((e) => e.id)).toEqual(['sale-after-b'])
    expect(ws.sent[0].data).toEqual({ total: '30' })
    expect(sseEvents.map((e) => e.id)).toEqual(['sale-after-b'])

    ws.close()
    if (sseId) wsManager.removeSSEClient(sseId)
  })

  it('PUT /api/users/[id] with isActive=false and DELETE /api/users/[id] disconnect live connections (B22)', async () => {
    const signForUser = (uid: string) =>
      jwt.sign(
        {
          id: uid,
          uid,
          name: 'User',
          tenantId: TENANT_ID,
          tenantSlug: 'ws-scope-test',
          role: 'cashier',
          mode: 'tenant',
        },
        TEST_SECRET,
        { expiresIn: '1h', audience: WS_AUDIENCE }
      )

    const wsPut = await connectFakeWs(signForUser(CRED_USER_ID))
    let ssePutEnded = false
    const ssePutId = await wsManager.addSSEClient(signForUser(CRED_USER_ID), () => true, () => {
      ssePutEnded = true
    })
    expect(ssePutId).toBeTruthy()

    mockAuthWithCompany.mockImplementation(async () => makeOwnerSession())
    const deactivatePutRes = await putUser(
      new NextRequest(`http://localhost/api/users/${CRED_USER_ID}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: CRED_USER_ID }) }
    )
    expect(deactivatePutRes.status).toBe(200)
    expect(wsPut.closedWith?.code).toBe(4002)
    expect(ssePutEnded).toBe(true)

    const wsDel = await connectFakeWs(signForUser(DEACTIVATE_USER_ID))
    let sseDelEnded = false
    const sseDelId = await wsManager.addSSEClient(signForUser(DEACTIVATE_USER_ID), () => true, () => {
      sseDelEnded = true
    })
    expect(sseDelId).toBeTruthy()

    const delRes = await deleteUser(
      new NextRequest(`http://localhost/api/users/${DEACTIVATE_USER_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: DEACTIVATE_USER_ID }) }
    )
    expect(delRes.status).toBe(200)
    expect(wsDel.closedWith?.code).toBe(4002)
    expect(sseDelEnded).toBe(true)
  })

  it('internal user-scope-changed refuses a wrong/missing INTERNAL_API_SECRET and refreshes the live scope (B22)', async () => {
    process.env.INTERNAL_API_SECRET = 'expected-secret-value'
    expect(isValidInternalSecret(undefined)).toBe(false)
    expect(isValidInternalSecret('')).toBe(false)
    expect(isValidInternalSecret('wrong-secret')).toBe(false)
    expect(isValidInternalSecret('expected-secret-valuX')).toBe(false)
    expect(isValidInternalSecret('expected-secret-value')).toBe(true)

    const badRes = await callUserScopeChanged({ 'x-broadcast-secret': 'bad-secret' })
    expect(badRes.handled).toBe(true)
    expect(badRes.status).toBe(403)

    const goodRes = await callUserScopeChanged({ 'x-broadcast-secret': 'expected-secret-value' })
    expect(goodRes.handled).toBe(true)
    expect(goodRes.status).toBe(200)
    expect(JSON.parse(goodRes.body)).toEqual({ success: true })
  })
})
