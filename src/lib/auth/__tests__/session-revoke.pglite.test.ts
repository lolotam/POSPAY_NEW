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
import { eq } from 'drizzle-orm'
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
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { PUT as updateUser } from '@/app/api/users/[id]/route'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-222222222222'
const TENANT_SLUG = 'revoke-a'
const TENANT_B_SLUG = 'revoke-b'
const OWNER_A = '22222222-2222-4222-8222-111111111111'
const MANAGER_A = '22222222-2222-4222-8222-222222222222'
const LINKED_A = '22222222-2222-4222-8222-333333333333'
const LINKED_B = '22222222-2222-4222-8222-444444444444'
const LINKED_C = '22222222-2222-4222-8222-555555555555'
const USER_D = '22222222-2222-4222-8222-666666666666'
const USER_E = '22222222-2222-4222-8222-777777777777'
const USER_F = '22222222-2222-4222-8222-888888888888'
const STAFF_G = '22222222-2222-4222-8222-999999999999'
const LINKED_A2 = '22222222-2222-4222-8222-aaaaaaaaaaaa'
const USER_H = '22222222-2222-4222-8222-bbbbbbbbbbbb'
const USER_I = '22222222-2222-4222-8222-cccccccccccc'
const USER_J = '22222222-2222-4222-8222-dddddddddddd'
const USER_K = '22222222-2222-4222-8222-eeeeeeeeeeee'
const USER_L = '22222222-2222-4222-8222-ffffffffffff'
const USER_M = '22222222-2222-4222-8222-121212121212'
const ACCOUNT_A = '33333333-3333-4333-8333-111111111111'
const ACCOUNT_B = '33333333-3333-4333-8333-222222222222'
const ACCOUNT_C = '33333333-3333-4333-8333-333333333333'

const OLD_PASSWORD = 'OldPass123!'
const NEW_PASSWORD = 'NewPass456!'
const THIRD_PASSWORD = 'ThirdPass789!'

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
async function authorizeOnly(email: string, password: string, tenantSlug = TENANT_SLUG) {
  return capturedAuthorize!({ email, password, tenantSlug }, AUTHORIZE_REQUEST)
}

/** A sign-in: the provider answers, then the jwt callback signs the token. */
async function signIn(email: string, password: string, tenantSlug = TENANT_SLUG): Promise<Token> {
  const user = await authorizeOnly(email, password, tenantSlug)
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

/** The version of the sessions of a person, read outside any transaction. */
async function versionOf(userId: string): Promise<number> {
  const result = (await testPool.query(
    'SELECT session_version FROM users WHERE id = $1',
    [userId],
  )) as { rows: Array<{ session_version: number }> }
  return Number(result.rows[0].session_version)
}

function changePasswordRequest(userId: string, password: string) {
  return new NextRequest(`http://localhost/api/users/${userId}`, {
    method: 'PUT',
    headers: REQUEST_HEADERS,
    body: JSON.stringify({ password }),
  })
}

function statusRequest(userId: string, isActive: boolean) {
  return new NextRequest(`http://localhost/api/users/${userId}`, {
    method: 'PUT',
    headers: REQUEST_HEADERS,
    body: JSON.stringify({ isActive }),
  })
}

function updateRequest(userId: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/users/${userId}`, {
    method: 'PUT',
    headers: REQUEST_HEADERS,
    body: JSON.stringify(body),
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
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Revoke Co',
          slug: TENANT_SLUG,
          email: 'owner@revoke.test',
          businessType: 'retail',
          status: 'active',
        },
        {
          id: TENANT_B,
          name: 'Revoke Co B',
          slug: TENANT_B_SLUG,
          email: 'owner-b@revoke.test',
          businessType: 'retail',
          status: 'active',
        },
      ])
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
        // The same account in a second company (T-01).
        { id: LINKED_A2, tenantId: TENANT_B, accountId: ACCOUNT_A, email: 'linked-a2@revoke.test', passwordHash: oldHash, fullName: 'Linked A2', role: 'cashier', isActive: true },
        { id: USER_H, tenantId: TENANT_A, email: 'same-second@revoke.test', passwordHash: oldHash, fullName: 'User H', role: 'cashier', isActive: true },
        { id: USER_I, tenantId: TENANT_A, email: 'status@revoke.test', passwordHash: oldHash, fullName: 'User I', role: 'cashier', isActive: true },
        { id: USER_J, tenantId: TENANT_A, email: 'legacy@revoke.test', passwordHash: oldHash, fullName: 'User J', role: 'cashier', isActive: true },
        { id: USER_K, tenantId: TENANT_A, email: 'legacy-pw@revoke.test', passwordHash: oldHash, fullName: 'User K', role: 'cashier', isActive: true },
        { id: USER_L, tenantId: TENANT_A, email: 'role-change@revoke.test', passwordHash: oldHash, fullName: 'User L', role: 'manager', isActive: true },
        { id: USER_M, tenantId: TENANT_A, email: 'email-change@revoke.test', passwordHash: oldHash, fullName: 'User M', role: 'cashier', isActive: true },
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

  it('binds a register to the initial password sign-in and preserves the original proof age on refresh', async () => {
    const deviceId = crypto.randomUUID()
    const user = await capturedAuthorize!({
      email: 'owner@revoke.test', password: OLD_PASSWORD, tenantSlug: TENANT_SLUG, offlineDeviceId: deviceId,
    }, AUTHORIZE_REQUEST)
    const token = await capturedJwtCallback!({ token: {}, user: user as Record<string, unknown> })
    expect(token.offlineSignIn).toMatchObject({deviceId,issuedAt:expect.any(Number),proof:expect.any(String)})
    expect((await refresh(token)).offlineSignIn).toEqual(token.offlineSignIn)
    const ordinary = await signIn('owner@revoke.test', OLD_PASSWORD)
    expect((await refresh(ordinary)).offlineSignIn).toBeUndefined()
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

  it('a linked row whose copy of the password was dropped signs in with the account password (S-14, AC6)', async () => {
    // The link (the multi-company migration, resolve-user) clears the copy
    // the row carried: the account holds the one password.
    await withoutTenant((tx) => tx.update(schema.users).set({ passwordHash: '' }).where(eq(schema.users.id, LINKED_B)))

    expect(await authorizeOnly('linked-b@revoke.test', OLD_PASSWORD)).not.toBeNull()
    expect(await authorizeOnly('linked-b@revoke.test', 'wrong-password')).toBeNull()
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

  it('a failed database read ends the session and never revives an invalid token (S-17)', async () => {
    const tokenD = await signIn('user-d@revoke.test', OLD_PASSWORD)
    const tokenE = await signIn('user-e@revoke.test', OLD_PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const res = await updateUser(changePasswordRequest(USER_D, NEW_PASSWORD), {
      params: Promise.resolve({ id: USER_D }),
    })
    expect(res.status).toBe(200)

    const invalidToken = await refresh(tokenD)
    expect(invalidToken.invalid).toBe(true)

    // The database is unreachable for the next refreshes. A session that cannot
    // be checked is not a session any more: the version of the sessions is what
    // ends a session, so a read that fails ends it too (fail closed).
    const savedConnect = testPool.connect
    const savedQuery = testPool.query
    testPool.connect = async () => {
      throw new Error('database is unreachable')
    }
    testPool.query = async () => {
      throw new Error('database is unreachable')
    }
    let endedE: Token
    try {
      expect((await refresh(invalidToken)).invalid).toBe(true)
      endedE = await refresh(tokenE)
      expect(endedE.invalid).toBe(true)
    } finally {
      testPool.connect = savedConnect
      testPool.query = savedQuery
    }

    // The database is back: the token that was ended stays ended (the cookie
    // carries the answer of the refresh that failed), and a new sign-in opens a
    // session again.
    expect((await refresh(endedE)).invalid).toBe(true)
    const fresh = await signIn('user-e@revoke.test', OLD_PASSWORD)
    expect((await refresh(fresh)).invalid).toBeFalsy()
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

  it('a legacy token is re-signed with version 0 (S-09)', async () => {
    const token = await signIn('legacy@revoke.test', OLD_PASSWORD)
    const legacyToken: Token = { ...token }
    delete legacyToken.sv

    // The row is still at version 0, so the token stays valid, and the token it
    // is re-signed with carries the version it was checked against.
    const refreshed = await capturedJwtCallback!({
      token: { ...legacyToken, iat: Math.floor(Date.now() / 1000) + 10 },
    })
    expect(refreshed.invalid).toBeFalsy()
    expect(refreshed.sv).toBe(0)
  })

  it('a sign-in in the same second as the password change stays valid (S-04)', async () => {
    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const res = await updateUser(changePasswordRequest(USER_H, NEW_PASSWORD), {
      params: Promise.resolve({ id: USER_H }),
    })
    expect(res.status).toBe(200)

    const changedAt = await withoutTenant(async (tx) => {
      const [row] = await tx
        .select({ passwordChangedAt: schema.users.passwordChangedAt })
        .from(schema.users)
        .where(eq(schema.users.id, USER_H))
      return row.passwordChangedAt
    })
    if (!changedAt) throw new Error('the password change wrote no password_changed_at')
    const changedSecond = Math.floor(new Date(changedAt).getTime() / 1000)

    // The person signs in again with the new password inside the very second of the
    // change: the cookie carries an `iat` equal to the second of the change.
    const fresh = await signIn('same-second@revoke.test', NEW_PASSWORD)
    const sameSecondToken: Token = { ...fresh, iat: changedSecond }

    expect((await capturedJwtCallback!({ token: sameSecondToken })).invalid).toBeFalsy()
    expect((await refresh(sameSecondToken)).invalid).toBeFalsy()
  })

  it('a deactivation ends the sessions of the person, and a reactivation does not revive them (S-01)', async () => {
    const token = await signIn('status@revoke.test', OLD_PASSWORD)
    expect((await refresh(token)).invalid).toBeFalsy()
    expect(await versionOf(USER_I)).toBe(0)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const off = await updateUser(statusRequest(USER_I, false), {
      params: Promise.resolve({ id: USER_I }),
    })
    expect(off.status).toBe(200)
    expect(await versionOf(USER_I)).toBe(1)
    expect((await refresh(token)).invalid).toBe(true)

    const on = await updateUser(statusRequest(USER_I, true), {
      params: Promise.resolve({ id: USER_I }),
    })
    expect(on.status).toBe(200)
    // A reactivation changes the state as well: the version rises again, so the
    // sessions opened before it stay dead whatever the row says now.
    expect(await versionOf(USER_I)).toBe(2)
    expect((await refresh(token)).invalid).toBe(true)

    const fresh = await signIn('status@revoke.test', OLD_PASSWORD)
    expect((await refresh(fresh)).invalid).toBeFalsy()

    // The same state again is not a change: nothing ends.
    const again = await updateUser(statusRequest(USER_I, true), {
      params: Promise.resolve({ id: USER_I }),
    })
    expect(again.status).toBe(200)
    expect(await versionOf(USER_I)).toBe(2)
    expect((await refresh(fresh)).invalid).toBeFalsy()
  })

  it('the account password sync ends the sessions of an account linked to two companies (T-01)', async () => {
    const firstCompany = await signIn('linked-a@revoke.test', NEW_PASSWORD)
    const secondCompany = await signIn('linked-a2@revoke.test', NEW_PASSWORD, TENANT_B_SLUG)

    await setAccountPassword(ACCOUNT_A, await bcrypt.hash(THIRD_PASSWORD, 4), new Date())

    expect((await refresh(firstCompany)).invalid).toBe(true)
    expect((await refresh(secondCompany)).invalid).toBe(true)

    const freshFirst = await signIn('linked-a@revoke.test', THIRD_PASSWORD)
    const freshSecond = await signIn('linked-a2@revoke.test', THIRD_PASSWORD, TENANT_B_SLUG)
    expect((await refresh(freshFirst)).invalid).toBeFalsy()
    expect((await refresh(freshSecond)).invalid).toBeFalsy()
  })

  it('a token signed before a past password change is refused after the upgrade, a later one is not (S-12)', async () => {
    // The password of the person changed BEFORE the version column existed: the
    // row is still at version 0, so the equality check alone would accept a
    // token the change should have ended.
    const changedAt = new Date(Date.now() - 120_000)
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ passwordChangedAt: changedAt })
        .where(eq(schema.users.id, USER_K))
    })
    expect(await versionOf(USER_K)).toBe(0)

    const token = await signIn('legacy-pw@revoke.test', OLD_PASSWORD)

    // The instant the row carries, read the way the callback reads it: the driver
    // of the test database hands a naive timestamp back in the local zone, so the
    // instant of the write is not the instant of the read.
    const storedRows = await withoutTenant(async (tx) =>
      tx
        .select({ passwordChangedAt: schema.users.passwordChangedAt })
        .from(schema.users)
        .where(eq(schema.users.id, USER_K)),
    )
    const storedAt = storedRows[0]?.passwordChangedAt
    // A date of another realm is not an instance of the Date of this one.
    expect(typeof storedAt?.getTime).toBe('function')
    const changedSec = Math.floor((storedAt as Date).getTime() / 1000)

    const before: Token = { ...token, iat: changedSec - 5 }
    delete before.sv
    expect((await capturedJwtCallback!({ token: before })).invalid).toBe(true)

    const after: Token = { ...token, iat: changedSec + 5 }
    delete after.sv
    const refreshed = await capturedJwtCallback!({ token: after })
    expect(refreshed.invalid).toBeFalsy()
    // The token that passed the check is no longer a token without a version.
    expect(refreshed.sv).toBe(0)
  })

  it('a role change ends the sessions of the person, the same role again does not (S-11)', async () => {
    const token = await signIn('role-change@revoke.test', OLD_PASSWORD)
    expect((await refresh(token)).invalid).toBeFalsy()

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const demoted = await updateUser(updateRequest(USER_L, { role: 'cashier' }), {
      params: Promise.resolve({ id: USER_L }),
    })
    expect(demoted.status).toBe(200)
    expect(await versionOf(USER_L)).toBe(1)
    // The token still carries the role of a manager: it must not outlive the change.
    expect((await refresh(token)).invalid).toBe(true)

    const fresh = await signIn('role-change@revoke.test', OLD_PASSWORD)
    const again = await updateUser(updateRequest(USER_L, { role: 'cashier' }), {
      params: Promise.resolve({ id: USER_L }),
    })
    expect(again.status).toBe(200)
    expect(await versionOf(USER_L)).toBe(1)
    expect((await refresh(fresh)).invalid).toBeFalsy()
  })

  it('an email change ends the sessions of the person, the same email again does not (S-11)', async () => {
    const token = await signIn('email-change@revoke.test', OLD_PASSWORD)

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const changed = await updateUser(updateRequest(USER_M, { email: 'email-change-2@revoke.test' }), {
      params: Promise.resolve({ id: USER_M }),
    })
    expect(changed.status).toBe(200)
    expect(await versionOf(USER_M)).toBe(1)
    expect((await refresh(token)).invalid).toBe(true)

    const again = await updateUser(updateRequest(USER_M, { email: 'email-change-2@revoke.test' }), {
      params: Promise.resolve({ id: USER_M }),
    })
    expect(again.status).toBe(200)
    expect(await versionOf(USER_M)).toBe(1)
  })

  it('every path that raises the version closes the live connections of the person (S-03)', async () => {
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()

    mockAuthFn.mockResolvedValue(sessionOf(OWNER_A, 'owner', 'owner@revoke.test'))
    const changed = await updateUser(changePasswordRequest(MANAGER_A, THIRD_PASSWORD), {
      params: Promise.resolve({ id: MANAGER_A }),
    })
    expect(changed.status).toBe(200)
    expect(notified).toHaveBeenCalledWith(TENANT_A, MANAGER_A, 'disconnect')

    notified.mockClear()
    await setAccountPassword(ACCOUNT_A, await bcrypt.hash(THIRD_PASSWORD, 4), new Date())
    expect(notified).toHaveBeenCalledWith(TENANT_A, LINKED_A, 'disconnect')
    expect(notified).toHaveBeenCalledWith(TENANT_B, LINKED_A2, 'disconnect')

    notified.mockClear()
    await linkGoogleAndClearPassword(ACCOUNT_C, 'google-sub-s03', new Date())
    expect(notified).toHaveBeenCalledWith(TENANT_A, LINKED_C, 'disconnect')
  })
})
