/** @jest-environment node */

/**
 * POSPAY #6b, round 3 (item B, Codex S-11 / Carbon S-18): the role of a person
 * linked to an account is ONE role.
 *
 * Every role change of such a person writes the membership of the account in
 * the company (`account_tenants.role`, `account_tenants.is_owner`) in the SAME
 * transaction as the row of the person, and a transfer sign-in is signed with
 * the role of the row. A person who was demoted from owner to manager must
 * never get `owner` back by signing in through the account portal.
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
  broadcastAccountChange: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/utils/activity-log', () => ({
  logActivity: jest.fn(),
}))

// The session of the account portal: the routes of the account portal read it
// through `accountAuth`.
let mockAccountSession: unknown = null
jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => mockAccountSession),
}))

type AuthorizeFn = (
  credentials: Record<string, unknown>,
  request: { headers: { get: (name: string) => string | null } }
) => Promise<Record<string, unknown> | null>

let capturedTransferAuthorize: AuthorizeFn | undefined
const mockAuthFn = jest.fn()

// Mock the third-party next-auth SDK boundary (ESM in node_modules) to capture
// the transfer provider of the company configuration.
jest.mock('next-auth', () => ({
  __esModule: true,
  default: (config: { providers?: Array<{ id?: string; authorize?: AuthorizeFn }> }) => {
    const providers = config.providers ?? []
    if (providers.some((provider) => provider?.id === 'transfer')) {
      capturedTransferAuthorize = providers.find((provider) => provider.id === 'transfer')?.authorize
    }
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
import { PUT as updateUser } from '@/app/api/users/[id]/route'
import { PUT as updateAdmin } from '@/app/api/account/companies/[id]/admins/[userId]/route'
import { POST as issueTransfer } from '@/app/api/account-auth/transfer/route'

const TENANT = '11111111-1111-4111-8111-111111111111'
const SLUG = 'role-sync'
const ACTOR = '22222222-2222-4222-8222-111111111111'
const TARGET = '22222222-2222-4222-8222-222222222222'
const ADMIN_TARGET = '22222222-2222-4222-8222-333333333333'
const ACCOUNT_ACTOR = '33333333-3333-4333-8333-111111111111'
const ACCOUNT_TARGET = '33333333-3333-4333-8333-222222222222'
const ACCOUNT_ADMIN_TARGET = '33333333-3333-4333-8333-333333333333'

const PASSWORD = 'OldPass123!'
const AUTHORIZE_REQUEST = { headers: { get: () => null } }
const REQUEST_HEADERS = { 'Content-Type': 'application/json' }

function jsonRequest(method: 'PUT' | 'POST', path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: REQUEST_HEADERS,
    body: JSON.stringify(body),
  })
}

function sessionOf(userId: string, role: string, email: string) {
  return {
    user: {
      id: userId,
      accountId: null,
      email,
      name: email,
      role,
      tenantId: TENANT,
      tenantSlug: SLUG,
      tenantName: 'Role Sync Co',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
      sessionVersion: 0,
    },
  }
}

async function rowOf(userId: string): Promise<{ role: string; version: number }> {
  const result = (await testPool.query(
    'SELECT role::text AS role, session_version FROM users WHERE id = $1',
    [userId],
  )) as { rows: Array<{ role: string; session_version: number }> }
  return { role: result.rows[0].role, version: Number(result.rows[0].session_version) }
}

async function membershipOf(accountId: string): Promise<{ role: string; isOwner: boolean }> {
  const result = (await testPool.query(
    'SELECT role::text AS role, is_owner FROM account_tenants WHERE account_id = $1 AND tenant_id = $2',
    [accountId, TENANT],
  )) as { rows: Array<{ role: string; is_owner: boolean }> }
  return { role: result.rows[0].role, isOwner: result.rows[0].is_owner === true }
}

/** A transfer token of the account portal, issued for this company. */
async function transferTokenFor(accountId: string): Promise<string> {
  mockAccountSession = {
    user: { id: accountId, accountId, email: `${accountId}@role-sync.test` },
  }
  const issued = await issueTransfer(
    jsonRequest('POST', '/api/account-auth/transfer', { tenantSlug: SLUG }),
  )
  expect(issued.status).toBe(200)
  const { transferToken } = (await issued.json()) as { transferToken: string }
  return transferToken
}

describe('the role of a linked person is one role (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const originalSecret = process.env.NEXTAUTH_SECRET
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
    process.env.NEXTAUTH_SECRET = 'test-only-nextauth-secret-role-sync'
    __resetAppRoleCheckForTests()

    const hash = await bcrypt.hash(PASSWORD, 4)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT,
        name: 'Role Sync Co',
        slug: SLUG,
        email: 'actor@role-sync.test',
        businessType: 'retail',
        status: 'active',
        primaryOwnerId: ACCOUNT_ACTOR,
      })
      await tx.insert(schema.accounts).values([
        {
          id: ACCOUNT_ACTOR,
          email: 'actor@role-sync.test',
          passwordHash: hash,
          fullName: 'Actor',
          isActive: true,
        },
        {
          id: ACCOUNT_TARGET,
          email: 'target@role-sync.test',
          passwordHash: hash,
          fullName: 'Target',
          isActive: true,
        },
        {
          id: ACCOUNT_ADMIN_TARGET,
          email: 'admin-target@role-sync.test',
          passwordHash: hash,
          fullName: 'Admin Target',
          isActive: true,
        },
      ])
      await tx.insert(schema.users).values([
        {
          id: ACTOR,
          tenantId: TENANT,
          email: 'actor@role-sync.test',
          passwordHash: hash,
          fullName: 'Actor',
          role: 'owner',
          isActive: true,
        },
        {
          id: TARGET,
          tenantId: TENANT,
          accountId: ACCOUNT_TARGET,
          email: 'target@role-sync.test',
          passwordHash: hash,
          fullName: 'Target',
          role: 'owner',
          isActive: true,
        },
        {
          id: ADMIN_TARGET,
          tenantId: TENANT,
          accountId: ACCOUNT_ADMIN_TARGET,
          email: 'admin-target@role-sync.test',
          passwordHash: hash,
          fullName: 'Admin Target',
          role: 'owner',
          isActive: true,
        },
      ])
      await tx.insert(schema.accountTenants).values([
        {
          accountId: ACCOUNT_ACTOR,
          tenantId: TENANT,
          role: 'owner',
          isOwner: true,
          isActive: true,
        },
        {
          accountId: ACCOUNT_TARGET,
          tenantId: TENANT,
          role: 'owner',
          isOwner: true,
          isActive: true,
        },
        {
          accountId: ACCOUNT_ADMIN_TARGET,
          tenantId: TENANT,
          role: 'owner',
          isOwner: true,
          isActive: true,
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    errorSpy.mockRestore()
    warnSpy.mockRestore()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('a transfer sign-in carries the role of the row before any change', async () => {
    const user = await capturedTransferAuthorize!(
      { transferToken: await transferTokenFor(ACCOUNT_TARGET) },
      AUTHORIZE_REQUEST,
    )
    expect(user).not.toBeNull()
    expect(user!.role).toBe('owner')
    expect(user!.isOwner).toBe(true)
  })

  it('a demotion from the company writes the membership and the next transfer sign-in carries the new role (S-11)', async () => {
    const before = await rowOf(TARGET)

    mockAuthFn.mockResolvedValue(sessionOf(ACTOR, 'owner', 'actor@role-sync.test'))
    const demoted = await updateUser(
      jsonRequest('PUT', `/api/users/${TARGET}`, { role: 'manager' }),
      { params: Promise.resolve({ id: TARGET }) },
    )
    expect(demoted.status).toBe(200)

    // The row changed, its sessions ended, and the membership followed in the
    // SAME transaction.
    expect(await rowOf(TARGET)).toEqual({ role: 'manager', version: before.version + 1 })
    expect(await membershipOf(ACCOUNT_TARGET)).toEqual({ role: 'manager', isOwner: false })

    const user = await capturedTransferAuthorize!(
      { transferToken: await transferTokenFor(ACCOUNT_TARGET) },
      AUTHORIZE_REQUEST,
    )
    expect(user).not.toBeNull()
    expect(user!.role).toBe('manager')
    expect(user!.isOwner).toBe(false)
  })

  it('a demotion from the account portal writes the membership and the next transfer sign-in carries the new role (S-11)', async () => {
    const before = await rowOf(ADMIN_TARGET)

    mockAccountSession = {
      user: { id: ACCOUNT_ACTOR, accountId: ACCOUNT_ACTOR, email: 'actor@role-sync.test' },
    }
    const demoted = await updateAdmin(
      jsonRequest('PUT', `/api/account/companies/${TENANT}/admins/${ADMIN_TARGET}`, {
        role: 'manager',
      }),
      { params: Promise.resolve({ id: TENANT, userId: ADMIN_TARGET }) },
    )
    expect(demoted.status).toBe(200)

    expect(await rowOf(ADMIN_TARGET)).toEqual({ role: 'manager', version: before.version + 1 })
    expect(await membershipOf(ACCOUNT_ADMIN_TARGET)).toEqual({ role: 'manager', isOwner: false })

    const user = await capturedTransferAuthorize!(
      { transferToken: await transferTokenFor(ACCOUNT_ADMIN_TARGET) },
      AUTHORIZE_REQUEST,
    )
    expect(user).not.toBeNull()
    expect(user!.role).toBe('manager')
    expect(user!.isOwner).toBe(false)
  })
})
