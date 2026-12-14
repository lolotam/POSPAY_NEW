/** @jest-environment node */

/**
 * POSPAY #6b, round 1: every place that writes the identity, the state or the
 * password copy of a person must end the sessions that were opened before the
 * write, and must read the hash of the account under a lock on the account row.
 *
 * The database of the tests is one session, so "a sync that commits between the
 * earlier read and the copy" is made by a hook that runs the sync right after
 * the first read of the account.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import jwt from 'jsonwebtoken'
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
type Hook = (text: string, values: unknown[]) => void | Promise<void>

/** One statement the code under test sent, with the values it carried. */
type Statement = { text: string; values: unknown[] }

/** The hook a test installs to run something between two statements of the code under test. */
const dbState: { after: Hook | null; statements: Statement[] } = { after: null, statements: [] }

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

jest.mock('@/lib/admin', () => ({
  adminAudit: { update: jest.fn() },
  withRateLimit: jest.fn(async () => null),
  adminRateLimitKey: jest.fn(() => 'admin-key'),
  STRICT_LIMIT: { maxAttempts: 5, windowMs: 60_000, category: 'admin' },
  validateAdminSession: jest.fn(async () => ({ superAdminId: '99999999-9999-4999-8999-999999999999' })),
}))

// The hierarchy of a new company and the activation of the salon commission are
// not what these tests read.
jest.mock('@/lib/branches', () => ({
  createCompanyHierarchy: jest.fn(),
}))

jest.mock('@/lib/commissions/activation', () => ({
  initializeSalonActivation: jest.fn(),
}))

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: jest.fn(),
  deleteTenantFileKeys: jest.fn(),
}))

// The session of the account portal: the routes of the account portal read it
// through `accountAuth`.
let mockAccountSession: unknown = null
jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => mockAccountSession),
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
let capturedTransferAuthorize: AuthorizeFn | undefined
const mockAuthFn = jest.fn()

// Mock the third-party next-auth SDK boundary (ESM in node_modules) to capture
// the callbacks and the transfer provider of the company configuration. The
// account configuration has no transfer provider and is left alone.
jest.mock('next-auth', () => ({
  __esModule: true,
  default: (config: {
    callbacks?: { jwt?: JwtCallback }
    providers?: Array<{ id?: string; authorize?: AuthorizeFn }>
  }) => {
    const providers = config.providers ?? []
    if (providers.some((provider) => provider?.id === 'transfer')) {
      capturedJwtCallback = config.callbacks?.jwt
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
import { COMPANY_TRANSFER_AUDIENCE } from '@/lib/auth/token-audience'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { setAccountPassword } from '@/lib/auth/sync-account-password'
import { resolveUserIdRequired } from '@/lib/auth/resolve-user'
import { PUT as updateAdmin } from '@/app/api/account/companies/[id]/admins/[userId]/route'
import { PUT as sysUpdateUser } from '@/app/api/sys-control/users/[id]/route'
import { POST as acceptInvite } from '@/app/api/invites/[token]/accept/route'
import { POST as createCompany } from '@/app/api/account/companies/route'
import { POST as issueTransfer } from '@/app/api/account-auth/transfer/route'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-222222222222'
const TENANT_M = '11111111-1111-4111-8111-333333333333'
const SLUG_A = 'routes-a'
const SLUG_B = 'routes-b'
const SLUG_M = 'routes-m'

const ACCOUNT_OWNER = '33333333-3333-4333-8333-111111111111'
const ACCOUNT_SYS = '33333333-3333-4333-8333-222222222222'
const ACCOUNT_INVITE = '33333333-3333-4333-8333-333333333333'
const ACCOUNT_INVITE_LOCK = '33333333-3333-4333-8333-444444444444'
const ACCOUNT_TRANSFER = '33333333-3333-4333-8333-555555555555'
const ACCOUNT_LINK = '33333333-3333-4333-8333-666666666666'
const ACCOUNT_NEW = '33333333-3333-4333-8333-777777777777'
const ACCOUNT_OFF = '33333333-3333-4333-8333-888888888888'
const ACCOUNT_MEMBER_OFF = '33333333-3333-4333-8333-999999999999'
const ACCOUNT_USER_OFF = '33333333-3333-4333-8333-aaaaaaaaaaaa'
const ACCOUNT_SYNC = '33333333-3333-4333-8333-bbbbbbbbbbbb'

const ADMIN_TARGET = '22222222-2222-4222-8222-111111111111'
const SYS_USER_A = '22222222-2222-4222-8222-222222222222'
const SYS_USER_B = '22222222-2222-4222-8222-333333333333'
const INVITE_ROW = '22222222-2222-4222-8222-444444444444'
const LINK_ROW = '22222222-2222-4222-8222-555555555555'
const MIGRATE_USER = '22222222-2222-4222-8222-666666666666'
const PASSWORD_TARGET = '22222222-2222-4222-8222-777777777777'
const ROLE_TARGET = '22222222-2222-4222-8222-888888888888'
const NOTIFY_TARGET = '22222222-2222-4222-8222-999999999999'
const USER_OFF = '22222222-2222-4222-8222-aaaaaaaaaaaa'
const SYNC_USER = '22222222-2222-4222-8222-bbbbbbbbbbbb'

const OLD_PASSWORD = 'OldPass123!'
const NEW_PASSWORD = 'NewPass456!'

const REQUEST_HEADERS = { 'Content-Type': 'application/json' }
const AUTHORIZE_REQUEST = { headers: { get: () => null } }

function transferTokenFor(
  accountId: string,
  tenantSlug: string,
  jti: string,
  claims: { sv?: number } = {},
): string {
  return jwt.sign(
    {
      accountId,
      tenantSlug,
      type: 'company-transfer',
      ...(claims.sv === undefined ? {} : { sv: claims.sv }),
      jti,
    },
    process.env.NEXTAUTH_SECRET as string,
    { audience: COMPANY_TRANSFER_AUDIENCE, expiresIn: '5m' },
  )
}

/** The row of a person of a company, with the version of its sessions. */
async function linkedRow(accountId: string, tenantId: string): Promise<{ id: string; version: number }> {
  const result = (await testPool.query(
    'SELECT id, session_version FROM users WHERE account_id = $1 AND tenant_id = $2',
    [accountId, tenantId],
  )) as { rows: Array<{ id: string; session_version: number }> }
  if (result.rows.length !== 1) throw new Error('the row of the account in the company is not there')
  return { id: result.rows[0].id, version: Number(result.rows[0].session_version) }
}

async function versionOf(userId: string): Promise<number> {
  const result = (await testPool.query('SELECT session_version FROM users WHERE id = $1', [
    userId,
  ])) as { rows: Array<{ session_version: number }> }
  return Number(result.rows[0].session_version)
}

/** A refresh of an open session, re-signed with a fresh `iat`. */
async function refresh(token: Token): Promise<Token> {
  return capturedJwtCallback!({ token: { ...token, iat: Math.floor(Date.now() / 1000) + 10 } })
}

describe('the routes that write a person end the sessions opened before the write (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let errorSpy: jest.SpyInstance
  let warnSpy: jest.SpyInstance

  beforeAll(async () => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    const client = await basePool.connect()
    const trackedClient = {
      async query(queryOrText: Query, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const result = await client.query(queryOrText, values)
        dbState.statements.push({ text, values: params })
        if (dbState.after) await dbState.after(text, params)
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

    const oldHash = await bcrypt.hash(OLD_PASSWORD, 4)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_A, name: 'Routes Co', slug: SLUG_A, email: 'owner@routes.test', businessType: 'retail', status: 'active', primaryOwnerId: ACCOUNT_OWNER },
        { id: TENANT_B, name: 'Routes Co B', slug: SLUG_B, email: 'owner-b@routes.test', businessType: 'retail', status: 'active' },
        { id: TENANT_M, name: 'Routes Co M', slug: SLUG_M, email: 'owner-m@routes.test', businessType: 'retail', status: 'active' },
      ])
      await tx.insert(schema.accounts).values([
        { id: ACCOUNT_OWNER, email: 'owner@routes.test', passwordHash: oldHash, fullName: 'Owner' },
        { id: ACCOUNT_SYS, email: 'sys@routes.test', passwordHash: oldHash, fullName: 'Sys' },
        { id: ACCOUNT_INVITE, email: 'invite@routes.test', passwordHash: oldHash, fullName: 'Invite' },
        { id: ACCOUNT_INVITE_LOCK, email: 'invite-lock@routes.test', passwordHash: oldHash, fullName: 'Invite Lock' },
        { id: ACCOUNT_TRANSFER, email: 'transfer@routes.test', passwordHash: oldHash, fullName: 'Transfer' },
        { id: ACCOUNT_LINK, email: 'link@routes.test', passwordHash: oldHash, fullName: 'Link' },
        { id: ACCOUNT_NEW, email: 'new@routes.test', passwordHash: oldHash, fullName: 'New' },
        { id: ACCOUNT_OFF, email: 'account-off@routes.test', passwordHash: oldHash, fullName: 'Account Off' },
        { id: ACCOUNT_MEMBER_OFF, email: 'member-off@routes.test', passwordHash: oldHash, fullName: 'Member Off' },
        { id: ACCOUNT_USER_OFF, email: 'user-off@routes.test', passwordHash: oldHash, fullName: 'User Off' },
        { id: ACCOUNT_SYNC, email: 'sync@routes.test', passwordHash: oldHash, fullName: 'Sync' },
      ])
      await tx.insert(schema.users).values([
        { id: ADMIN_TARGET, tenantId: TENANT_A, email: 'admin-target@routes.test', passwordHash: oldHash, fullName: 'Admin Target', role: 'cashier', isActive: true },
        { id: SYS_USER_A, tenantId: TENANT_A, accountId: ACCOUNT_SYS, email: 'sys-a@routes.test', passwordHash: oldHash, fullName: 'Sys A', role: 'cashier', isActive: true },
        { id: SYS_USER_B, tenantId: TENANT_B, accountId: ACCOUNT_SYS, email: 'sys-b@routes.test', passwordHash: oldHash, fullName: 'Sys B', role: 'cashier', isActive: true },
        { id: INVITE_ROW, tenantId: TENANT_A, accountId: ACCOUNT_INVITE, email: 'invite@routes.test', passwordHash: oldHash, fullName: 'Invite Row', role: 'cashier', isActive: false },
        { id: LINK_ROW, tenantId: TENANT_A, email: 'link@routes.test', passwordHash: oldHash, fullName: 'Link Row', role: 'cashier', isActive: true },
        { id: MIGRATE_USER, tenantId: TENANT_M, email: 'migrate@routes.test', passwordHash: oldHash, fullName: 'Migrate User', role: 'owner', isActive: true },
        { id: PASSWORD_TARGET, tenantId: TENANT_A, email: 'password-target@routes.test', passwordHash: oldHash, fullName: 'Password Target', role: 'cashier', isActive: true },
        { id: ROLE_TARGET, tenantId: TENANT_A, email: 'role-target@routes.test', passwordHash: oldHash, fullName: 'Role Target', role: 'cashier', isActive: true },
        { id: NOTIFY_TARGET, tenantId: TENANT_A, email: 'notify-target@routes.test', passwordHash: oldHash, fullName: 'Notify Target', role: 'cashier', isActive: true },
        { id: USER_OFF, tenantId: TENANT_A, accountId: ACCOUNT_USER_OFF, email: 'user-off@routes.test', passwordHash: oldHash, fullName: 'User Off', role: 'cashier', isActive: true },
        { id: SYNC_USER, tenantId: TENANT_A, accountId: ACCOUNT_SYNC, email: 'sync@routes.test', passwordHash: oldHash, fullName: 'Sync User', role: 'cashier', isActive: true },
      ])
      await tx.insert(schema.accountTenants).values([
        { accountId: ACCOUNT_SYS, tenantId: TENANT_A, role: 'cashier', isActive: true },
        { accountId: ACCOUNT_SYS, tenantId: TENANT_B, role: 'cashier', isActive: true },
        { accountId: ACCOUNT_TRANSFER, tenantId: TENANT_B, role: 'manager', isActive: true },
        { accountId: ACCOUNT_LINK, tenantId: TENANT_A, role: 'cashier', isActive: true },
        { accountId: ACCOUNT_OFF, tenantId: TENANT_B, role: 'manager', isActive: true },
        { accountId: ACCOUNT_MEMBER_OFF, tenantId: TENANT_A, role: 'cashier', isActive: true },
        { accountId: ACCOUNT_USER_OFF, tenantId: TENANT_A, role: 'cashier', isActive: true },
        { accountId: ACCOUNT_SYNC, tenantId: TENANT_A, role: 'cashier', isActive: true },
      ])
      await tx.insert(schema.staffInvites).values([
        {
          email: 'invite@routes.test',
          token: 'tok-reactivate',
          tenantAssignments: [{ tenantId: TENANT_A, role: 'cashier' }],
          invitedBy: ACCOUNT_OWNER,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
        {
          email: 'invite-lock@routes.test',
          token: 'tok-lock',
          tenantAssignments: [{ tenantId: TENANT_A, role: 'cashier' }],
          invitedBy: ACCOUNT_OWNER,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      ])
    })
  }, 240_000)

  afterEach(() => {
    dbState.after = null
  })

  afterAll(async () => {
    errorSpy.mockRestore()
    warnSpy.mockRestore()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('the account portal edit of an admin ends the sessions on a real change of the state (S-01)', async () => {
    mockAccountSession = { user: { id: ACCOUNT_OWNER, accountId: ACCOUNT_OWNER, email: 'owner@routes.test' } }

    const off = await updateAdmin(
      new NextRequest(`http://localhost/api/account/companies/${TENANT_A}/admins/${ADMIN_TARGET}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: TENANT_A, userId: ADMIN_TARGET }) },
    )
    expect(off.status).toBe(200)
    expect(await versionOf(ADMIN_TARGET)).toBe(1)

    const on = await updateAdmin(
      new NextRequest(`http://localhost/api/account/companies/${TENANT_A}/admins/${ADMIN_TARGET}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: TENANT_A, userId: ADMIN_TARGET }) },
    )
    expect(on.status).toBe(200)
    expect(await versionOf(ADMIN_TARGET)).toBe(2)

    // The same state again is not a transition: nothing ends.
    const again = await updateAdmin(
      new NextRequest(`http://localhost/api/account/companies/${TENANT_A}/admins/${ADMIN_TARGET}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: TENANT_A, userId: ADMIN_TARGET }) },
    )
    expect(again.status).toBe(200)
    expect(await versionOf(ADMIN_TARGET)).toBe(2)
  })

  it('deactivating an account from sys-control ends the sessions of every linked person (S-01)', async () => {
    // Every call runs before the versions are read, so the account is left in the
    // state the next test expects whatever the versions turn out to be.
    const off = await sysUpdateUser(
      new NextRequest(`http://localhost/api/sys-control/users/${ACCOUNT_SYS}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: false, deactivationReason: 'abuse' }),
      }),
      { params: Promise.resolve({ id: ACCOUNT_SYS }) },
    )
    expect(off.status).toBe(200)

    const on = await sysUpdateUser(
      new NextRequest(`http://localhost/api/sys-control/users/${ACCOUNT_SYS}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: ACCOUNT_SYS }) },
    )
    expect(on.status).toBe(200)

    // The same state again is not a transition: nothing ends.
    const again = await sysUpdateUser(
      new NextRequest(`http://localhost/api/sys-control/users/${ACCOUNT_SYS}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: ACCOUNT_SYS }) },
    )
    expect(again.status).toBe(200)

    // One bump per real transition: the deactivation, then the reactivation.
    expect(await versionOf(SYS_USER_A)).toBe(2)
    expect(await versionOf(SYS_USER_B)).toBe(2)
  })

  it('a reactivation through an invite ends the sessions of the linked person (S-01, S-05)', async () => {
    expect(await versionOf(INVITE_ROW)).toBe(0)

    const res = await acceptInvite(
      new NextRequest('http://localhost/api/invites/tok-reactivate/accept', {
        method: 'POST',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ password: OLD_PASSWORD }),
      }),
      { params: Promise.resolve({ token: 'tok-reactivate' }) },
    )
    expect(res.status).toBe(200)
    expect(await versionOf(INVITE_ROW)).toBe(1)
  })

  it('an invite is refused when the password of the account changed between the proof and the copy (S-02)', async () => {
    const newHash = await bcrypt.hash(NEW_PASSWORD, 4)
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/select\s+.*from\s+"?accounts"?/i.test(text)) return
      fired = true
      await setAccountPassword(ACCOUNT_INVITE_LOCK, newHash, new Date())
    }

    const res = await acceptInvite(
      new NextRequest('http://localhost/api/invites/tok-lock/accept', {
        method: 'POST',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ password: OLD_PASSWORD }),
      }),
      { params: Promise.resolve({ token: 'tok-lock' }) },
    )
    expect(fired).toBe(true)
    expect(res.status).toBe(400)

    // Nothing was written: no person of the company, and the invite is still open.
    const people = (await testPool.query('SELECT id FROM users WHERE email = $1', [
      'invite-lock@routes.test',
    ])) as { rows: unknown[] }
    expect(people.rows).toHaveLength(0)

    const invite = (await testPool.query('SELECT accepted_at FROM staff_invites WHERE token = $1', [
      'tok-lock',
    ])) as { rows: Array<{ accepted_at: Date | null }> }
    expect(invite.rows[0].accepted_at).toBeNull()
  })

  it('a transfer sign-in copies the hash of the account under the lock (S-02)', async () => {
    const newHash = await bcrypt.hash(NEW_PASSWORD, 4)
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/select\s+.*from\s+"?accounts"?/i.test(text)) return
      fired = true
      await setAccountPassword(ACCOUNT_TRANSFER, newHash, new Date())
    }

    const user = await capturedTransferAuthorize!(
      { transferToken: transferTokenFor(ACCOUNT_TRANSFER, SLUG_B, 'jti-transfer-race', { sv: 0 }) },
      AUTHORIZE_REQUEST,
    )
    expect(fired).toBe(true)
    expect(user).not.toBeNull()

    const created = (await testPool.query(
      'SELECT id, password_hash FROM users WHERE account_id = $1 AND tenant_id = $2',
      [ACCOUNT_TRANSFER, TENANT_B],
    )) as { rows: Array<{ id: string; password_hash: string }> }
    expect(created.rows).toHaveLength(1)
    expect(await bcrypt.compare(NEW_PASSWORD, created.rows[0].password_hash)).toBe(true)
    expect(await bcrypt.compare(OLD_PASSWORD, created.rows[0].password_hash)).toBe(false)
  })

  it('a transfer sign-in after the version was bumped opens a session at the new version (T-01)', async () => {
    const before = await versionOf(SYS_USER_A)
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ sessionVersion: sql`${schema.users.sessionVersion} + 1` })
        .where(eq(schema.users.id, SYS_USER_A))
    })

    const user = await capturedTransferAuthorize!(
      { transferToken: transferTokenFor(ACCOUNT_SYS, SLUG_A, 'jti-transfer-bump', { sv: before + 1 }) },
      AUTHORIZE_REQUEST,
    )
    expect(user).not.toBeNull()
    expect(user!.sessionVersion).toBe(before + 1)

    const token = await capturedJwtCallback!({
      token: { iat: Math.floor(Date.now() / 1000) },
      user: user as Record<string, unknown>,
    })
    expect((await refresh(token)).invalid).toBeFalsy()
  })

  it('a transfer token issued before the sessions were ended does not open a session after it (S-10)', async () => {
    mockAccountSession = {
      user: { id: ACCOUNT_TRANSFER, accountId: ACCOUNT_TRANSFER, email: 'transfer@routes.test' },
    }
    const issued = await issueTransfer(
      new NextRequest('http://localhost/api/account-auth/transfer', {
        method: 'POST',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ tenantSlug: SLUG_B }),
      }),
    )
    expect(issued.status).toBe(200)
    const { transferToken } = (await issued.json()) as { transferToken: string }

    const row = await linkedRow(ACCOUNT_TRANSFER, TENANT_B)
    const decoded = jwt.decode(transferToken) as { accountId?: string; sv?: number }
    expect(decoded.accountId).toBe(ACCOUNT_TRANSFER)
    // The token is bound to the version of the sessions of the person at the
    // moment it was issued.
    expect(decoded.sv).toBe(row.version)

    // The sessions of the person are ended after the token was issued.
    await withoutTenant(async (tx) => {
      await tx
        .update(schema.users)
        .set({ sessionVersion: sql`${schema.users.sessionVersion} + 1` })
        .where(eq(schema.users.id, row.id))
    })

    const user = await capturedTransferAuthorize!({ transferToken }, AUTHORIZE_REQUEST)
    expect(user).toBeNull()
  })

  async function issueFor(slug: string) {
    mockAccountSession = {
      user: { id: ACCOUNT_TRANSFER, accountId: ACCOUNT_TRANSFER, email: 'transfer@routes.test' },
    }
    return issueTransfer(
      new NextRequest('http://localhost/api/account-auth/transfer', {
        method: 'POST',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ tenantSlug: slug }),
      }),
    )
  }

  it('the transfer issuer refuses a company that is not active', async () => {
    await withoutTenant((tx) => tx.update(schema.tenants).set({ status: 'locked' }).where(eq(schema.tenants.id, TENANT_B)))
    try {
      expect((await issueFor(SLUG_B)).status).toBe(404)
    } finally {
      await withoutTenant((tx) => tx.update(schema.tenants).set({ status: 'active' }).where(eq(schema.tenants.id, TENANT_B)))
    }
  })

  it('the transfer issuer refuses a membership that is not active', async () => {
    const membership = and(eq(schema.accountTenants.accountId, ACCOUNT_TRANSFER), eq(schema.accountTenants.tenantId, TENANT_B))
    await withoutTenant((tx) => tx.update(schema.accountTenants).set({ isActive: false }).where(membership))
    try {
      expect((await issueFor(SLUG_B)).status).toBe(403)
    } finally {
      await withoutTenant((tx) => tx.update(schema.accountTenants).set({ isActive: true }).where(membership))
    }
  })

  it('a transfer token that carries no version is refused (S-10)', async () => {
    const user = await capturedTransferAuthorize!(
      { transferToken: transferTokenFor(ACCOUNT_TRANSFER, SLUG_B, 'jti-no-version') },
      AUTHORIZE_REQUEST,
    )
    expect(user).toBeNull()
  })

  it('a transfer sign-in is refused when the account is deactivated after the first read (S-13)', async () => {
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/select\s+.*from\s+"?accounts"?/i.test(text)) return
      fired = true
      await testPool.query('UPDATE accounts SET is_active = false WHERE id = $1', [ACCOUNT_OFF])
    }

    const user = await capturedTransferAuthorize!(
      { transferToken: transferTokenFor(ACCOUNT_OFF, SLUG_B, 'jti-account-off', { sv: 0 }) },
      AUTHORIZE_REQUEST,
    )
    expect(fired).toBe(true)
    expect(user).toBeNull()

    const created = (await testPool.query(
      'SELECT id FROM users WHERE account_id = $1 AND tenant_id = $2',
      [ACCOUNT_OFF, TENANT_B],
    )) as { rows: unknown[] }
    expect(created.rows).toHaveLength(0)
  })

  it('a transfer sign-in is refused when the membership is deactivated after it was read (S-13)', async () => {
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/select\s+.*from\s+"?account_tenants"?/i.test(text)) return
      fired = true
      await testPool.query(
        'UPDATE account_tenants SET is_active = false WHERE account_id = $1 AND tenant_id = $2',
        [ACCOUNT_MEMBER_OFF, TENANT_A],
      )
    }

    const user = await capturedTransferAuthorize!(
      { transferToken: transferTokenFor(ACCOUNT_MEMBER_OFF, SLUG_A, 'jti-member-off', { sv: 0 }) },
      AUTHORIZE_REQUEST,
    )
    expect(fired).toBe(true)
    expect(user).toBeNull()

    const created = (await testPool.query(
      'SELECT id FROM users WHERE account_id = $1 AND tenant_id = $2',
      [ACCOUNT_MEMBER_OFF, TENANT_A],
    )) as { rows: unknown[] }
    expect(created.rows).toHaveLength(0)
  })

  it('a transfer sign-in is refused when the row of the person is deactivated after the lock (S-13)', async () => {
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/for update/i.test(text)) return
      fired = true
      await testPool.query('UPDATE users SET is_active = false WHERE id = $1', [USER_OFF])
    }

    const user = await capturedTransferAuthorize!(
      { transferToken: transferTokenFor(ACCOUNT_USER_OFF, SLUG_A, 'jti-user-off', { sv: 0 }) },
      AUTHORIZE_REQUEST,
    )
    expect(fired).toBe(true)
    expect(user).toBeNull()
  })

  it('a password is not written when the row is linked to an account after the locked read (S-16)', async () => {
    mockAccountSession = {
      user: { id: ACCOUNT_OWNER, accountId: ACCOUNT_OWNER, email: 'owner@routes.test' },
    }
    const before = await versionOf(PASSWORD_TARGET)
    dbState.statements = []

    // The row is linked to an account right after the route read it under its
    // lock: the statement that writes the password must match it no more.
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/for update/i.test(text) || !/from\s+"?users"?/i.test(text)) return
      fired = true
      await testPool.query('UPDATE users SET account_id = $1 WHERE id = $2', [
        ACCOUNT_LINK,
        PASSWORD_TARGET,
      ])
    }

    const res = await updateAdmin(
      new NextRequest(
        `http://localhost/api/account/companies/${TENANT_A}/admins/${PASSWORD_TARGET}`,
        {
          method: 'PUT',
          headers: REQUEST_HEADERS,
          body: JSON.stringify({ password: NEW_PASSWORD }),
        },
      ),
      { params: Promise.resolve({ id: TENANT_A, userId: PASSWORD_TARGET }) },
    )
    expect(fired).toBe(true)
    expect(res.status).toBe(400)

    const writes = dbState.statements.filter((statement) =>
      /^\s*update\s+"?users"?/i.test(statement.text),
    )
    // The predicate of the statement, whatever the quoting of the identifier is.
    expect(writes.some((statement) => /account_id"?\s+is\s+null/i.test(statement.text))).toBe(true)

    const row = (await testPool.query(
      'SELECT account_id, password_hash, session_version FROM users WHERE id = $1',
      [PASSWORD_TARGET],
    )) as {
      rows: Array<{ account_id: string | null; password_hash: string; session_version: number }>
    }
    expect(row.rows[0].account_id).toBe(ACCOUNT_LINK)
    expect(await bcrypt.compare(OLD_PASSWORD, row.rows[0].password_hash)).toBe(true)
    expect(Number(row.rows[0].session_version)).toBe(before)

    // The link the hook wrote is undone: the account of the link has no row of
    // this company when the next test resolves it.
    await testPool.query('UPDATE users SET account_id = NULL WHERE id = $1', [PASSWORD_TARGET])
  })

  it('a role change from the account portal ends the sessions of the person (S-11)', async () => {
    mockAccountSession = {
      user: { id: ACCOUNT_OWNER, accountId: ACCOUNT_OWNER, email: 'owner@routes.test' },
    }
    const request = (role: string) =>
      new NextRequest(`http://localhost/api/account/companies/${TENANT_A}/admins/${ROLE_TARGET}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ role }),
      })

    const changed = await updateAdmin(request('manager'), {
      params: Promise.resolve({ id: TENANT_A, userId: ROLE_TARGET }),
    })
    expect(changed.status).toBe(200)
    expect(await versionOf(ROLE_TARGET)).toBe(1)

    // The same role again is not a change: nothing ends.
    const again = await updateAdmin(request('manager'), {
      params: Promise.resolve({ id: TENANT_A, userId: ROLE_TARGET }),
    })
    expect(again.status).toBe(200)
    expect(await versionOf(ROLE_TARGET)).toBe(1)
  })

  it('deactivating a linked admin from the account portal closes the membership of the account (S-12)', async () => {
    mockAccountSession = {
      user: { id: ACCOUNT_OWNER, accountId: ACCOUNT_OWNER, email: 'owner@routes.test' },
    }
    const res = await updateAdmin(
      new NextRequest(`http://localhost/api/account/companies/${TENANT_A}/admins/${SYNC_USER}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: TENANT_A, userId: SYNC_USER }) },
    )
    expect(res.status).toBe(200)
    expect(await versionOf(SYNC_USER)).toBe(1)

    const membership = (await testPool.query(
      'SELECT is_active FROM account_tenants WHERE account_id = $1 AND tenant_id = $2',
      [ACCOUNT_SYNC, TENANT_A],
    )) as { rows: Array<{ is_active: boolean }> }
    expect(membership.rows[0].is_active).toBe(false)
  })

  it('the account portal edit closes the live connections of the person (S-03)', async () => {
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()
    mockAccountSession = {
      user: { id: ACCOUNT_OWNER, accountId: ACCOUNT_OWNER, email: 'owner@routes.test' },
    }

    const res = await updateAdmin(
      new NextRequest(`http://localhost/api/account/companies/${TENANT_A}/admins/${NOTIFY_TARGET}`, {
        method: 'PUT',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: TENANT_A, userId: NOTIFY_TARGET }) },
    )
    expect(res.status).toBe(200)
    expect(notified).toHaveBeenCalledWith(TENANT_A, NOTIFY_TARGET, 'disconnect')
  })

  it('the creation of a company copies the hash of the account under the lock (S-02)', async () => {
    const newHash = await bcrypt.hash(NEW_PASSWORD, 4)
    let fired = false
    dbState.after = async (text) => {
      if (fired || !/select\s+.*from\s+"?accounts"?/i.test(text)) return
      fired = true
      await setAccountPassword(ACCOUNT_NEW, newHash, new Date())
    }

    mockAccountSession = { user: { id: ACCOUNT_NEW, accountId: ACCOUNT_NEW, email: 'new@routes.test' } }
    const res = await createCompany(
      new NextRequest('http://localhost/api/account/companies', {
        method: 'POST',
        headers: REQUEST_HEADERS,
        body: JSON.stringify({
          name: 'New Co',
          slug: 'new-co',
          businessType: 'retail',
          country: 'KW',
          dateFormat: 'DD/MM/YYYY',
          timeFormat: '12h',
        }),
      }),
    )
    expect(fired).toBe(true)
    expect(res.status).toBe(201)

    const created = (await testPool.query(
      'SELECT password_hash FROM users WHERE account_id = $1',
      [ACCOUNT_NEW],
    )) as { rows: Array<{ password_hash: string }> }
    expect(created.rows).toHaveLength(1)
    expect(await bcrypt.compare(NEW_PASSWORD, created.rows[0].password_hash)).toBe(true)
    expect(await bcrypt.compare(OLD_PASSWORD, created.rows[0].password_hash)).toBe(false)
  })

  it('linking a staff row to an account ends the sessions of that row (S-05)', async () => {
    const resolved = await resolveUserIdRequired(
      {
        user: {
          id: '44444444-4444-4444-8444-444444444444',
          accountId: ACCOUNT_LINK,
          email: 'link@routes.test',
          name: 'Link Row',
          role: 'cashier',
          tenantId: TENANT_A,
        },
      },
      TENANT_A,
    )

    expect(resolved).toBe(LINK_ROW)
    expect(await versionOf(LINK_ROW)).toBe(1)

    const linked = (await testPool.query('SELECT account_id, password_hash FROM users WHERE id = $1', [
      LINK_ROW,
    ])) as { rows: Array<{ account_id: string | null; password_hash: string }> }
    expect(linked.rows[0].account_id).toBe(ACCOUNT_LINK)
    // The row now signs in with the account, so the copy of the password it
    // carried is dropped in the same statement.
    expect(linked.rows[0].password_hash).toBe('')
  })

  it('the linking script ends the sessions of the rows it links (S-05)', async () => {
    const notified = notifyUserScopeChanged as jest.Mock
    notified.mockClear()
    // The script runs when it is imported, and it ends the process when it is done.
    let exitCode: number | undefined
    let finished: () => void = () => {}
    const done = new Promise<void>((resolve) => {
      finished = resolve
    })
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation(((code?: number) => {
        exitCode = code
        finished()
        return undefined
      }) as never)

    try {
      await import('../../../../scripts/migrate-to-multi-company')
      await done
    } finally {
      exitSpy.mockRestore()
    }

    expect(exitCode).toBe(0)

    const linked = (await testPool.query(
      'SELECT account_id, session_version, password_hash FROM users WHERE id = $1',
      [MIGRATE_USER],
    )) as {
      rows: Array<{ account_id: string | null; session_version: number; password_hash: string }>
    }
    expect(linked.rows[0].account_id).not.toBeNull()
    expect(Number(linked.rows[0].session_version)).toBe(1)
    expect(linked.rows[0].password_hash).toBe('')
    expect(notified).toHaveBeenCalledWith(TENANT_M, MIGRATE_USER, 'disconnect')
  })
})
