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

describe('the endpoints that end the sessions of a person (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let errorSpy: jest.SpyInstance
  let warnSpy: jest.SpyInstance

  beforeAll(async () => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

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
})
