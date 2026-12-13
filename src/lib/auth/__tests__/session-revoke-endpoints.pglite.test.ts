/** @jest-environment node */

/**
 * POSPAY #6b part 1: the two endpoints that end the sessions of a person.
 *
 * POST /api/auth/logout-all ends every session of the caller; the admin action
 * POST /api/users/[id]/revoke-sessions ends every session of another person of
 * the same company. A refresh below is re-signed with a fresh `iat`, like a tab
 * that keeps calling GET /api/auth/session.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import bcrypt from 'bcryptjs'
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
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

type Query = string | { text: string; values?: unknown[]; rowMode?: 'array' }
/** What the pool of the test database answers to a query. */
type QueryResult = {
  rows: unknown[]
  rowCount: number
  fields: { name: string; dataTypeID: number }[]
  command: string
}
type Hook = (text: string, values: unknown[]) => void | Promise<void>

/**
 * What the single session of the test database is doing, and the two hooks a
 * test may install to change a row between two statements of the code under
 * test. `open` is true while a transaction of that code is open.
 */
const dbState: { open: boolean; before: Hook | null; after: Hook | null } = {
  open: false,
  before: null,
  after: null,
}

/** The client behind the pool, for a hook that writes a row of its own. */
let rawClient: { query: (queryOrText: Query, values?: unknown[]) => Promise<QueryResult> }

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/utils/activity-log', () => ({
  logActivity: jest.fn(),
}))

type Token = Record<string, unknown>
type AuthorizeFn = (
  credentials: Record<string, unknown>,
  request: { headers: { get: (name: string) => string | null } }
) => Promise<Record<string, unknown> | null>
type JwtCallback = (params: {
  token: Token
  user?: Record<string, unknown>
  trigger?: string
  session?: Record<string, unknown>
}) => Promise<Token>

let capturedJwtCallback: JwtCallback | undefined
let capturedAuthorize: AuthorizeFn | undefined
const mockAuthFn = jest.fn()

// Mock the third-party next-auth SDK boundary (ESM in node_modules) to capture
// the callbacks and the credentials provider of the real configuration.
jest.mock('next-auth', () => ({
  __esModule: true,
  default: (config: {
    callbacks?: { jwt?: JwtCallback }
    providers?: Array<{ authorize?: AuthorizeFn }>
  }) => {
    capturedJwtCallback = config.callbacks?.jwt
    capturedAuthorize = config.providers?.[0]?.authorize
    return {
      handlers: {},
      signIn: jest.fn(),
      signOut: jest.fn(),
      auth: (...args: unknown[]) => mockAuthFn(...args),
    }
  },
}))

jest.mock('next-auth/providers/credentials', () => ({
  __esModule: true,
  default: (config: unknown) => config,
}))

import '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import * as rateLimit from '@/lib/auth/rate-limit'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { POST as logoutAll } from '@/app/api/auth/logout-all/route'
import { POST as revokeSessions } from '@/app/api/users/[id]/revoke-sessions/route'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-222222222222'
const SLUG_A = 'endpoints-a'
const SLUG_B = 'endpoints-b'
const OWNER_A = '22222222-2222-4222-8222-111111111111'
const MANAGER_A = '22222222-2222-4222-8222-222222222222'
const CASHIER_A = '22222222-2222-4222-8222-333333333333'
const SCOPED_A = '22222222-2222-4222-8222-444444444444'
const OWNER_B = '22222222-2222-4222-8222-555555555555'
const SYS_MANAGER_A = '22222222-2222-4222-8222-666666666666'
const RATE_A = '22222222-2222-4222-8222-777777777777'
const NOTICE_A = '22222222-2222-4222-8222-888888888888'
const LOCK_ACTOR = '22222222-2222-4222-8222-999999999999'
const LOCK_TARGET = '22222222-2222-4222-8222-aaaaaaaaaaaa'
const LOCK_ACTOR_2 = '22222222-2222-4222-8222-bbbbbbbbbbbb'
const LOCK_TARGET_2 = '22222222-2222-4222-8222-cccccccccccc'

const PASSWORD = 'OldPass123!'
const REQUEST_HEADERS = { 'Content-Type': 'application/json' }
const AUTHORIZE_REQUEST = { headers: { get: () => null } }

function sessionOf(userId: string, role: string, email: string, tenantId = TENANT_A, tenantSlug = SLUG_A) {
  return {
    user: {
      id: userId,
      accountId: null,
      email,
      name: email,
      role,
      tenantId,
      tenantSlug,
      tenantName: 'Endpoints Co',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

/** A sign-in: the provider answers, then the jwt callback signs the token. */
async function signIn(email: string, password: string, tenantSlug = SLUG_A): Promise<Token> {
  const user = await capturedAuthorize!({ email, password, tenantSlug }, AUTHORIZE_REQUEST)
  expect(user).not.toBeNull()
  return capturedJwtCallback!({
    token: { iat: Math.floor(Date.now() / 1000) },
    user: user as Record<string, unknown>,
  })
}

/** A refresh of an open session, re-signed with a fresh `iat`. */
async function refresh(token: Token): Promise<Token> {
  return capturedJwtCallback!({ token: { ...token, iat: Math.floor(Date.now() / 1000) + 10 } })
}

function logoutAllRequest() {
  return new NextRequest('http://localhost/api/auth/logout-all', {
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: '{}',
  })
}

function revokeRequest(userId: string) {
  return new NextRequest(`http://localhost/api/users/${userId}/revoke-sessions`, {
    method: 'POST',
    headers: REQUEST_HEADERS,
    body: '{}',
  })
}

/** The version of the sessions of a person, read outside any transaction. */
async function versionOf(userId: string): Promise<number> {
  const result = (await testPool.query(
    'SELECT session_version FROM users WHERE id = $1',
    [userId],
  )) as { rows: Array<{ session_version: number }> }
  return Number(result.rows[0].session_version)
}

describe('the endpoints that end the sessions of a person (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let errorSpy: jest.SpyInstance
  let warnSpy: jest.SpyInstance

  beforeAll(async () => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    rawClient = await basePool.connect()
    const trackedClient = {
      async query(queryOrText: Query, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        if (/^\s*begin\b/i.test(text)) dbState.open = true
        if (dbState.before) await dbState.before(text, params)
        const result = await rawClient.query(queryOrText, values)
        if (dbState.after) await dbState.after(text, params)
        if (/^\s*(commit|rollback)\b/i.test(text)) dbState.open = false
        return result
      },
      release: () => {},
    }
    testPool = {
      connect: async () => trackedClient,
      async query(queryOrText: Query, values?: unknown[]) {
        return trackedClient.query(queryOrText, values)
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    const hash = await bcrypt.hash(PASSWORD, 4)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Endpoints Co',
          slug: SLUG_A,
          email: 'owner@endpoints.test',
          businessType: 'retail',
          status: 'active',
        },
        {
          id: TENANT_B,
          name: 'Other Co',
          slug: SLUG_B,
          email: 'owner@other.test',
          businessType: 'retail',
          status: 'active',
        },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_A, tenantId: TENANT_A, email: 'owner@endpoints.test', passwordHash: hash, fullName: 'Owner A', role: 'owner', isActive: true },
        { id: MANAGER_A, tenantId: TENANT_A, email: 'manager@endpoints.test', passwordHash: hash, fullName: 'Manager A', role: 'manager', isActive: true },
        { id: CASHIER_A, tenantId: TENANT_A, email: 'cashier@endpoints.test', passwordHash: hash, fullName: 'Cashier A', role: 'cashier', isActive: true },
        { id: SCOPED_A, tenantId: TENANT_A, email: 'scoped@endpoints.test', passwordHash: hash, fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: OWNER_B, tenantId: TENANT_B, email: 'owner@other.test', passwordHash: hash, fullName: 'Owner B', role: 'owner', isActive: true },
        { id: SYS_MANAGER_A, tenantId: TENANT_A, email: 'system@endpoints.test', passwordHash: hash, fullName: 'System A', role: 'system_manager', isActive: true },
        { id: RATE_A, tenantId: TENANT_A, email: 'rate@endpoints.test', passwordHash: hash, fullName: 'Rate A', role: 'manager', isActive: true },
        { id: NOTICE_A, tenantId: TENANT_A, email: 'notice@endpoints.test', passwordHash: hash, fullName: 'Notice A', role: 'manager', isActive: true },
        { id: LOCK_ACTOR, tenantId: TENANT_A, email: 'lock-actor@endpoints.test', passwordHash: hash, fullName: 'Lock Actor', role: 'manager', isActive: true },
        { id: LOCK_TARGET, tenantId: TENANT_A, email: 'lock-target@endpoints.test', passwordHash: hash, fullName: 'Lock Target', role: 'cashier', isActive: true },
        { id: LOCK_ACTOR_2, tenantId: TENANT_A, email: 'lock-actor-2@endpoints.test', passwordHash: hash, fullName: 'Lock Actor 2', role: 'manager', isActive: true },
        { id: LOCK_TARGET_2, tenantId: TENANT_A, email: 'lock-target-2@endpoints.test', passwordHash: hash, fullName: 'Lock Target 2', role: 'cashier', isActive: true },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    errorSpy.mockRestore()
    warnSpy.mockRestore()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('logout-all ends every session of the caller and leaves the other people alone', async () => {
    expect(capturedJwtCallback).toBeDefined()
    expect(capturedAuthorize).toBeDefined()

    // Two devices of the same person, and one device of a colleague.
    const firstDevice = await signIn('owner@endpoints.test', PASSWORD)
    const secondDevice = await signIn('owner@endpoints.test', PASSWORD)
    const colleague = await signIn('manager@endpoints.test', PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@endpoints.test'))
    const res = await logoutAll(logoutAllRequest())
    expect(res.status).toBe(200)

    expect((await refresh(firstDevice)).invalid).toBe(true)
    expect((await refresh(secondDevice)).invalid).toBe(true)
    expect((await refresh(colleague)).invalid).toBeFalsy()
  })

  it('an admin ends the sessions of a person of the same company and keeps their own', async () => {
    const managerToken = await signIn('manager@endpoints.test', PASSWORD)
    const ownerToken = await signIn('owner@endpoints.test', PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@endpoints.test'))
    const res = await revokeSessions(revokeRequest(MANAGER_A), {
      params: Promise.resolve({ id: MANAGER_A }),
    })
    expect(res.status).toBe(200)

    expect((await refresh(managerToken)).invalid).toBe(true)
    expect((await refresh(ownerToken)).invalid).toBeFalsy()
  })

  it('an admin revoke is refused for a person of another company', async () => {
    const foreignToken = await signIn('owner@other.test', PASSWORD, SLUG_B)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@endpoints.test'))
    const res = await revokeSessions(revokeRequest(OWNER_B), {
      params: Promise.resolve({ id: OWNER_B }),
    })
    expect(res.status).toBe(404)

    expect((await refresh(foreignToken)).invalid).toBeFalsy()
  })

  it('an admin revoke is refused without the permission', async () => {
    const managerToken = await signIn('manager@endpoints.test', PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(CASHIER_A, 'cashier', 'cashier@endpoints.test'))
    const res = await revokeSessions(revokeRequest(MANAGER_A), {
      params: Promise.resolve({ id: MANAGER_A }),
    })
    expect(res.status).toBe(403)

    expect((await refresh(managerToken)).invalid).toBeFalsy()
  })

  it('an admin revoke is refused to a branch-scoped person', async () => {
    const managerToken = await signIn('manager@endpoints.test', PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(SCOPED_A, 'manager', 'scoped@endpoints.test'))
    const res = await revokeSessions(revokeRequest(MANAGER_A), {
      params: Promise.resolve({ id: MANAGER_A }),
    })
    expect(res.status).toBe(403)
    expect((await res.json()).reason).toBe('COMPANY_SCOPE_REQUIRED')

    expect((await refresh(managerToken)).invalid).toBeFalsy()
  })

  afterEach(() => {
    dbState.before = null
    dbState.after = null
  })

  it('a revoke is refused for an owner by a manager, and the refusal names no role (T-01)', async () => {
    const ownerToken = await signIn('owner@endpoints.test', PASSWORD)
    const before = await versionOf(OWNER_A)

    mockAuthFn.mockResolvedValue(sessionOf(MANAGER_A, 'manager', 'manager@endpoints.test'))
    const res = await revokeSessions(revokeRequest(OWNER_A), {
      params: Promise.resolve({ id: OWNER_A }),
    })
    expect(res.status).toBe(403)

    const body = await res.json()
    expect(JSON.stringify(body)).not.toMatch(/owner/i)

    expect(await versionOf(OWNER_A)).toBe(before)
    expect((await refresh(ownerToken)).invalid).toBeFalsy()
  })

  it('a role grant refusal answers a generic 403 that names no role and no permission (S-09)', async () => {
    const targetToken = await signIn('system@endpoints.test', PASSWORD)
    const before = await versionOf(SYS_MANAGER_A)

    mockAuthFn.mockResolvedValue(sessionOf(MANAGER_A, 'manager', 'manager@endpoints.test'))
    const res = await revokeSessions(revokeRequest(SYS_MANAGER_A), {
      params: Promise.resolve({ id: SYS_MANAGER_A }),
    })
    expect(res.status).toBe(403)

    const body = await res.json()
    expect(body.code).toBe('ROLE_ESCALATION_DENIED')
    expect(body.error).toBe('You do not have permission to revoke the sessions of this user')
    expect(JSON.stringify(body)).not.toMatch(/system manager|system_manager|Manage |owner/i)

    expect(await versionOf(SYS_MANAGER_A)).toBe(before)
    expect((await refresh(targetToken)).invalid).toBeFalsy()
  })

  it('a revoke is refused when the target became an owner between the check and the write (S-07)', async () => {
    const targetToken = await signIn('lock-target@endpoints.test', PASSWORD)
    const before = await versionOf(LOCK_TARGET)

    // The role of the target changes after the route read it, and before the
    // statement that revokes the sessions.
    let fired = false
    dbState.before = async (text) => {
      if (fired || !/^\s*update\s+"?users"?/i.test(text)) return
      fired = true
      await rawClient.query('UPDATE users SET role = $1 WHERE id = $2', ['owner', LOCK_TARGET])
    }

    mockAuthFn.mockResolvedValue(sessionOf(LOCK_ACTOR, 'manager', 'lock-actor@endpoints.test'))
    const res = await revokeSessions(revokeRequest(LOCK_TARGET), {
      params: Promise.resolve({ id: LOCK_TARGET }),
    })
    expect(fired).toBe(true)
    expect(res.status).toBe(403)

    expect(await versionOf(LOCK_TARGET)).toBe(before)
    expect((await refresh(targetToken)).invalid).toBeFalsy()
  })

  it('a revoke is refused when the actor lost the permission between the check and the write (S-07)', async () => {
    const targetToken = await signIn('lock-target-2@endpoints.test', PASSWORD)
    const before = await versionOf(LOCK_TARGET_2)

    // The actor is deactivated after the route read it, and before the statement
    // that revokes the sessions.
    let fired = false
    dbState.before = async (text) => {
      if (fired || !/^\s*update\s+"?users"?/i.test(text)) return
      fired = true
      await rawClient.query('UPDATE users SET is_active = false WHERE id = $1', [LOCK_ACTOR_2])
    }

    mockAuthFn.mockResolvedValue(sessionOf(LOCK_ACTOR_2, 'manager', 'lock-actor-2@endpoints.test'))
    const res = await revokeSessions(revokeRequest(LOCK_TARGET_2), {
      params: Promise.resolve({ id: LOCK_TARGET_2 }),
    })
    expect(fired).toBe(true)
    expect(res.status).toBe(403)

    expect(await versionOf(LOCK_TARGET_2)).toBe(before)
    expect((await refresh(targetToken)).invalid).toBeFalsy()
  })

  it('the disconnect notice goes out after the commit of the revoke and of logout-all (S-03)', async () => {
    const duringRevoke: boolean[] = []
    ;(notifyUserScopeChanged as jest.Mock).mockImplementation(() => {
      duringRevoke.push(dbState.open)
    })

    mockAuthFn.mockResolvedValue(sessionOf(NOTICE_A, 'manager', 'notice@endpoints.test'))
    const revoked = await revokeSessions(revokeRequest(CASHIER_A), {
      params: Promise.resolve({ id: CASHIER_A }),
    })
    expect(revoked.status).toBe(200)
    expect(duringRevoke).toEqual([false])

    const duringLogout: boolean[] = []
    ;(notifyUserScopeChanged as jest.Mock).mockImplementation(() => {
      duringLogout.push(dbState.open)
    })

    const loggedOut = await logoutAll(logoutAllRequest())
    expect(loggedOut.status).toBe(200)
    expect(duringLogout).toEqual([false])
  })

  it('the admin revoke is limited per actor: the sixth call is refused (S-06)', async () => {
    mockAuthFn.mockResolvedValue(sessionOf(RATE_A, 'manager', 'rate@endpoints.test'))

    for (let attempt = 1; attempt <= 5; attempt++) {
      const res = await revokeSessions(revokeRequest(CASHIER_A), {
        params: Promise.resolve({ id: CASHIER_A }),
      })
      expect(res.status).toBe(200)
    }

    const sixth = await revokeSessions(revokeRequest(CASHIER_A), {
      params: Promise.resolve({ id: CASHIER_A }),
    })
    expect(sixth.status).toBe(429)
  })

  it('the rate limit consumes the attempt atomically: concurrent calls cannot exceed the cap (S-06)', async () => {
    type Consume = (
      key: string,
      config: { maxAttempts: number; windowMs: number; category: string }
    ) => Promise<{ limited: boolean; attempts: number }>
    const consume = (rateLimit as unknown as { consumeRateLimitAttempt?: Consume })
      .consumeRateLimitAttempt
    expect(typeof consume).toBe('function')

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        consume!('concurrent-actor', {
          maxAttempts: 5,
          windowMs: 60_000,
          category: 'concurrent_test',
        }),
      ),
    )

    expect(results.filter((result) => !result.limited)).toHaveLength(5)
    expect(results.filter((result) => result.limited)).toHaveLength(3)

    const counted = (await testPool.query(
      'SELECT attempts FROM rate_limit_attempts WHERE key = $1 AND category = $2',
      ['concurrent-actor', 'concurrent_test'],
    )) as { rows: Array<{ attempts: number }> }
    expect(Number(counted.rows[0].attempts)).toBe(8)
  })
})
