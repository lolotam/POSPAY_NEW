/** @jest-environment node */

/**
 * POSPAY #6b part 1: a company session ends for good when the version of the
 * sessions of the person rises (users.session_version).
 *
 * Auth.js re-signs the cookie with a fresh `iat` on every refresh, so the
 * timestamp of the password alone cannot end a session that keeps refreshing.
 * Every refresh below carries an `iat` LATER than the change, which is the
 * shape of a tab that keeps calling GET /api/auth/session.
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
import { setAccountPassword, linkGoogleAndClearPassword } from '@/lib/auth/sync-account-password'
import { PUT as updateUser } from '@/app/api/users/[id]/route'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_SLUG = 'revoke-a'
const OWNER_A = '22222222-2222-4222-8222-111111111111'
const MANAGER_A = '22222222-2222-4222-8222-222222222222'
const LINKED_A = '22222222-2222-4222-8222-333333333333'
const LINKED_B = '22222222-2222-4222-8222-444444444444'
const LINKED_C = '22222222-2222-4222-8222-555555555555'
const USER_D = '22222222-2222-4222-8222-666666666666'
const USER_E = '22222222-2222-4222-8222-777777777777'
const USER_F = '22222222-2222-4222-8222-888888888888'
const STAFF_G = '22222222-2222-4222-8222-999999999999'
const ACCOUNT_A = '33333333-3333-4333-8333-111111111111'
const ACCOUNT_B = '33333333-3333-4333-8333-222222222222'
const ACCOUNT_C = '33333333-3333-4333-8333-333333333333'

const OLD_PASSWORD = 'OldPass123!'
const NEW_PASSWORD = 'NewPass456!'

const REQUEST_HEADERS = { 'Content-Type': 'application/json' }
const AUTHORIZE_REQUEST = { headers: { get: () => null } }

function sessionOf(userId: string, role: string, email: string) {
  return {
    user: {
      id: userId,
      accountId: null,
      email,
      name: email,
      role,
      tenantId: TENANT_A,
      tenantSlug: TENANT_SLUG,
      tenantName: 'Revoke Co',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

/** The answer of the credentials provider, as the sign-in form gets it. */
async function authorizeOnly(email: string, password: string) {
  return capturedAuthorize!({ email, password, tenantSlug: TENANT_SLUG }, AUTHORIZE_REQUEST)
}

/** A sign-in: the provider answers, then the jwt callback signs the token. */
async function signIn(email: string, password: string): Promise<Token> {
  const user = await authorizeOnly(email, password)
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

function changePasswordRequest(userId: string, password: string) {
  return new NextRequest(`http://localhost/api/users/${userId}`, {
    method: 'PUT',
    headers: REQUEST_HEADERS,
    body: JSON.stringify({ password }),
  })
}

describe('the company session ends with the version of the sessions (PGlite)', () => {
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

    const oldHash = await bcrypt.hash(OLD_PASSWORD, 4)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_A,
        name: 'Revoke Co',
        slug: TENANT_SLUG,
        email: 'owner@revoke.test',
        businessType: 'retail',
        status: 'active',
      })
      await tx.insert(schema.accounts).values([
        { id: ACCOUNT_A, email: 'account-a@revoke.test', passwordHash: oldHash, fullName: 'Account A' },
        { id: ACCOUNT_B, email: 'account-b@revoke.test', passwordHash: oldHash, fullName: 'Account B' },
        { id: ACCOUNT_C, email: 'account-c@revoke.test', passwordHash: oldHash, fullName: 'Account C' },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_A, tenantId: TENANT_A, email: 'owner@revoke.test', passwordHash: oldHash, fullName: 'Owner A', role: 'owner', isActive: true },
        { id: MANAGER_A, tenantId: TENANT_A, email: 'manager@revoke.test', passwordHash: oldHash, fullName: 'Manager A', role: 'manager', isActive: true },
        { id: LINKED_A, tenantId: TENANT_A, accountId: ACCOUNT_A, email: 'linked-a@revoke.test', passwordHash: oldHash, fullName: 'Linked A', role: 'cashier', isActive: true },
        { id: LINKED_B, tenantId: TENANT_A, accountId: ACCOUNT_B, email: 'linked-b@revoke.test', passwordHash: oldHash, fullName: 'Linked B', role: 'cashier', isActive: true },
        { id: LINKED_C, tenantId: TENANT_A, accountId: ACCOUNT_C, email: 'linked-c@revoke.test', passwordHash: oldHash, fullName: 'Linked C', role: 'cashier', isActive: true },
        { id: USER_D, tenantId: TENANT_A, email: 'user-d@revoke.test', passwordHash: oldHash, fullName: 'User D', role: 'manager', isActive: true },
        { id: USER_E, tenantId: TENANT_A, email: 'user-e@revoke.test', passwordHash: oldHash, fullName: 'User E', role: 'cashier', isActive: true },
        { id: USER_F, tenantId: TENANT_A, email: 'user-f@revoke.test', passwordHash: oldHash, fullName: 'User F', role: 'cashier', isActive: true },
        { id: STAFF_G, tenantId: TENANT_A, email: 'staff-g@revoke.test', passwordHash: oldHash, fullName: 'Staff G', role: 'cashier', isActive: true },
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

  it('a company password change ends the session that keeps refreshing, and only a new sign-in reopens it', async () => {
    expect(capturedJwtCallback).toBeDefined()
    expect(capturedAuthorize).toBeDefined()

    const ownerToken = await signIn('owner@revoke.test', OLD_PASSWORD)
    const managerToken = await signIn('manager@revoke.test', OLD_PASSWORD)
    expect((await refresh(managerToken)).invalid).toBeFalsy()

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const res = await updateUser(changePasswordRequest(MANAGER_A, NEW_PASSWORD), {
      params: Promise.resolve({ id: MANAGER_A }),
    })
    expect(res.status).toBe(200)

    // Several refreshes, each one re-signed with a fresh `iat`.
    const firstRefresh = await refresh(managerToken)
    expect(firstRefresh.invalid).toBe(true)
    const secondRefresh = await refresh(firstRefresh)
    expect(secondRefresh.invalid).toBe(true)
    expect((await refresh(secondRefresh)).invalid).toBe(true)

    // The person who made the change keeps their own session.
    expect((await refresh(ownerToken)).invalid).toBeFalsy()

    // The old password no longer opens a session; the new one does.
    expect(await authorizeOnly('manager@revoke.test', OLD_PASSWORD)).toBeNull()
    const freshToken = await signIn('manager@revoke.test', NEW_PASSWORD)
    expect((await refresh(freshToken)).invalid).toBeFalsy()
  })

  it('the AC6 account password sync ends the sessions of the linked rows and leaves the others alone', async () => {
    const linkedToken = await signIn('linked-a@revoke.test', OLD_PASSWORD)
    const otherAccountToken = await signIn('linked-b@revoke.test', OLD_PASSWORD)
    const staffToken = await signIn('staff-g@revoke.test', OLD_PASSWORD)

    await setAccountPassword(ACCOUNT_A, await bcrypt.hash(NEW_PASSWORD, 4), new Date())

    const refreshed = await refresh(linkedToken)
    expect(refreshed.invalid).toBe(true)
    expect((await refresh(refreshed)).invalid).toBe(true)

    // A person of another account and a staff-only person are not touched.
    expect((await refresh(otherAccountToken)).invalid).toBeFalsy()
    expect((await refresh(staffToken)).invalid).toBeFalsy()

    const freshToken = await signIn('linked-a@revoke.test', NEW_PASSWORD)
    expect((await refresh(freshToken)).invalid).toBeFalsy()
  })

  it('the Google link ends the sessions opened with the dropped password', async () => {
    const token = await signIn('linked-c@revoke.test', OLD_PASSWORD)

    await linkGoogleAndClearPassword(ACCOUNT_C, 'google-sub-6b', new Date())

    const refreshed = await refresh(token)
    expect(refreshed.invalid).toBe(true)
    expect((await refresh(refreshed)).invalid).toBe(true)

    // The password is gone, so there is no password sign-in any more.
    expect(await authorizeOnly('linked-c@revoke.test', OLD_PASSWORD)).toBeNull()
  })

  it('a failed database read never revives an invalid token and keeps a valid one', async () => {
    const tokenD = await signIn('user-d@revoke.test', OLD_PASSWORD)
    const tokenE = await signIn('user-e@revoke.test', OLD_PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const res = await updateUser(changePasswordRequest(USER_D, NEW_PASSWORD), {
      params: Promise.resolve({ id: USER_D }),
    })
    expect(res.status).toBe(200)

    const invalidToken = await refresh(tokenD)
    expect(invalidToken.invalid).toBe(true)

    // The database is unreachable for the next refreshes.
    const savedConnect = testPool.connect
    const savedQuery = testPool.query
    testPool.connect = async () => {
      throw new Error('database is unreachable')
    }
    testPool.query = async () => {
      throw new Error('database is unreachable')
    }
    try {
      expect((await refresh(invalidToken)).invalid).toBe(true)
      expect((await refresh(tokenE)).invalid).toBeFalsy()
    } finally {
      testPool.connect = savedConnect
      testPool.query = savedQuery
    }
  })

  it('a token signed before the version existed works until the first bump', async () => {
    const token = await signIn('user-f@revoke.test', OLD_PASSWORD)
    const legacyToken: Token = { ...token }
    delete legacyToken.sv

    expect((await refresh(legacyToken)).invalid).toBeFalsy()

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const res = await updateUser(changePasswordRequest(USER_F, NEW_PASSWORD), {
      params: Promise.resolve({ id: USER_F }),
    })
    expect(res.status).toBe(200)

    expect((await refresh(legacyToken)).invalid).toBe(true)
  })
})
