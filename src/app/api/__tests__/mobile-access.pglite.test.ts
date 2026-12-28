/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  ALPHA, BETA, LEGACY_EMAIL, MOBILE_HOST, OWNER, PASSWORD, STAFF, seedMobileFoundation,
} from '@/lib/db/test-support/mobile-foundation'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { PASSWORD_RESET_AUDIENCE, STAFF_PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const ACCOUNT = '/api/mobile/account'
const GAMMA = { id: '37000000-0000-4000-8000-000000000023', slug: 'gamma-fixture' }
const NEW_PASSWORD = 'Invitee-pass-037A'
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

// The global Jest mock has no NextAuth factory. Stub only the browser SDK,
// keeping mobile auth, web session persistence and tenant authorization real.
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

// jose ships ESM only; verify through jsonwebtoken with the same HS256 audience check.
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
let accountPost: (request: NextRequest, ctx: { params: Promise<{ action: string }> }) => Promise<Response>

function request(
  url: string,
  options: { method?: string; host?: string; token?: string; body?: unknown } = {},
): NextRequest {
  const headers = new Headers()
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

function account(action: string, token?: string, body?: unknown, host?: string) {
  return accountPost(
    request(`${ACCOUNT}/${action}`, { method: 'POST', token, body, host }),
    { params: Promise.resolve({ action }) },
  )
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

async function readContext(token: string): Promise<Response> {
  return contextHandlers.GET(request(CONTEXT, { token }))
}

async function selectContext(token: string, body: unknown): Promise<Response> {
  return contextHandlers.POST(request(CONTEXT, { method: 'POST', token, body }))
}

async function boundContext(token: string, body?: unknown) {
  const response = body === undefined ? await readContext(token) : await selectContext(token, body)
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json()
}

async function seedAccount(email: string, password = PASSWORD) {
  const id = randomUUID()
  const hash = await bcrypt.hash(password, 4)
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, $4, 'en')`,
    [id, email, hash, 'Fixture Account'],
  )
  return { id, email }
}

async function seedLinkedUser(options: {
  email: string; tenantId: string; role: string; accessMode?: 'company' | 'scoped'; branchIds?: string[]; isOwner?: boolean
}) {
  const account = await seedAccount(options.email)
  const userId = randomUUID()
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, $4, now())`,
    [account.id, options.tenantId, options.role, options.isOwner ?? false],
  )
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', 'Fixture Member', $5, $6)`,
    [userId, account.id, options.tenantId, options.email, options.role, options.accessMode ?? 'company'],
  )
  for (const branchId of options.branchIds ?? []) {
    await database.query(
      'INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [options.tenantId, userId, branchId],
    )
  }
  return { ...account, userId }
}

function uniqueEmail(label: string) {
  return `${label}.${randomUUID().slice(0, 8)}@mobile-fixture.test`
}

async function inviteByOwner(email: string, role = 'cashier') {
  const token = await login(OWNER.email)
  await boundContext(token)
  const response = await account('invite', token, {
    tenantId: BETA.id, email, role, branchIds: [BETA.branchId],
  })
  expect(response.status).toBe(200)
  expectPrivate(response)
  const body = await response.json()
  expect(body).toEqual({ success: true, inviteUrl: expect.stringMatching(/^https:\/\/api\.pospay\.test\/invite\/[A-Za-z0-9_-]{43}$/) })
  return { inviteUrl: body.inviteUrl as string, token: body.inviteUrl.split('/invite/')[1] as string, inviterToken: token }
}

async function signResetToken(claims: Record<string, unknown>, audience: string) {
  return jwt.sign(claims, process.env.NEXTAUTH_SECRET as string, { algorithm: 'HS256', audience, expiresIn: '1h' })
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-access-secret-037'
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
  await database.query(
    `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, plan_expires_at)
     VALUES ($1, 'Gamma Fixture', $2, 'gamma@mobile-fixture.test', 'KW', 'KWD', 'retail', now() + interval '30 days')`,
    [GAMMA.id, GAMMA.slug],
  )

  const sessionModule = '@/app/api/mobile/session/route'
  const contextModule = '@/app/api/mobile/context/route'
  const accountModule = '@/app/api/mobile/account/[action]/route'
  sessionHandlers = await import(sessionModule)
  contextHandlers = await import(contextModule)
  accountPost = (await import(accountModule)).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts')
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

describe('037-B role landing and context', () => {
  it('lands each role on the server-resolved destination and exposes only eligible choices', async () => {
    const technician = await seedLinkedUser({
      email: uniqueEmail('technician'), tenantId: ALPHA.id, role: 'technician', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const branchless = await seedLinkedUser({
      email: uniqueEmail('branchless'), tenantId: GAMMA.id, role: 'owner', accessMode: 'company', isOwner: true,
    })

    const cashierContext = await boundContext(await login(STAFF.email))
    expect(cashierContext).toEqual({
      language: 'ar',
      companies: [{ id: ALPHA.id, name: 'Alpha Fixture', role: 'cashier', branches: [{ id: ALPHA.branchId, name: ALPHA.branchName }] }],
      tenantId: ALPHA.id, branchId: ALPHA.branchId, landing: 'pos', canManageUsers: false,
    })

    const ownerContext = await boundContext(await login(OWNER.email))
    expect(ownerContext).toEqual({
      language: 'en',
      companies: [{ id: BETA.id, name: 'Beta Fixture', role: 'owner', branches: [{ id: BETA.branchId, name: BETA.branchName }] }],
      tenantId: BETA.id, branchId: BETA.branchId, landing: 'summary', canManageUsers: true,
    })

    const technicianContext = await boundContext(await login(technician.email))
    expect(technicianContext).toMatchObject({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, landing: 'workspace', canManageUsers: false,
    })

    const branchlessContext = await boundContext(await login(branchless.email))
    expect(branchlessContext).toEqual({
      language: 'en',
      companies: [{ id: GAMMA.id, name: 'Gamma Fixture', role: 'owner', branches: [] }],
      tenantId: GAMMA.id, branchId: null, landing: 'account', canManageUsers: false,
    })
  })

  it('keeps a cashier out of management actions and of another tenant', async () => {
    const token = await login(STAFF.email)
    await boundContext(token)

    await expectError(await account('roles', token, { tenantId: ALPHA.id }), 403, 'BRANCH_DENIED')
    await expectError(await account('invite', token, {
      tenantId: ALPHA.id, email: uniqueEmail('blocked'), role: 'cashier', branchIds: [ALPHA.branchId],
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: STAFF.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('roles', token, { tenantId: BETA.id }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: BETA.id, userId: OWNER.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await selectContext(token, { tenantId: BETA.id, branchId: BETA.branchId }), 403, 'BRANCH_DENIED')
    await expectError(await selectContext(token, { tenantId: ALPHA.id, branchId: ALPHA.otherBranchId }), 403, 'BRANCH_DENIED')
  })

  it('keeps the owner of one tenant out of the direct actions of the other tenant', async () => {
    const token = await login(OWNER.email)
    await boundContext(token)

    await expectError(await account('roles', token, { tenantId: ALPHA.id }), 403, 'BRANCH_DENIED')
    await expectError(await account('invite', token, {
      tenantId: ALPHA.id, email: uniqueEmail('foreign-owner-invite'), role: 'cashier', branchIds: [ALPHA.branchId],
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: STAFF.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await selectContext(token, { tenantId: ALPHA.id, branchId: ALPHA.branchId }), 403, 'BRANCH_DENIED')
    const untouched = await database.query<{ contact_phone: string | null }>(
      'SELECT contact_phone FROM users WHERE id = $1 AND tenant_id = $2', [STAFF.userId, ALPHA.id])
    expect(untouched.rows).toEqual([{ contact_phone: null }])
  })

  it('switches scope between the two tenants of one account and rejects foreign branches', async () => {
    const existing = await seedLinkedUser({
      email: uniqueEmail('existing'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const { token: inviteToken } = await inviteByOwner(existing.email)
    await expect(account('accept-invite', undefined, { token: inviteToken, password: PASSWORD })).resolves.toHaveProperty('status', 200)

    const token = await login(existing.email)
    const unselected = await boundContext(token)
    expect(unselected).toMatchObject({
      tenantId: null, branchId: null, landing: 'account', canManageUsers: false,
      companies: [
        { id: ALPHA.id, role: 'cashier', branches: [{ id: ALPHA.branchId, name: ALPHA.branchName }] },
        { id: BETA.id, role: 'cashier', branches: [{ id: BETA.branchId, name: BETA.branchName }] },
      ],
    })

    expect(await boundContext(token, { tenantId: ALPHA.id })).toMatchObject({
      tenantId: ALPHA.id, branchId: ALPHA.branchId, landing: 'pos',
    })
    expect(await boundContext(token, { tenantId: BETA.id, branchId: BETA.branchId })).toMatchObject({
      tenantId: BETA.id, branchId: BETA.branchId, landing: 'pos',
    })
    await expectError(await selectContext(token, { tenantId: BETA.id, branchId: ALPHA.branchId }), 403, 'BRANCH_DENIED')
    // A failed switch clears the previous binding; the sole remaining choice is resolved fresh.
    await expectError(await selectContext(token, { tenantId: ALPHA.id, branchId: BETA.branchId }), 403, 'BRANCH_DENIED')
    expect(await boundContext(token)).toMatchObject({ tenantId: null, branchId: null, landing: 'account' })
  })
})

describe('037-B invitation authorization', () => {
  it('accepts a new invitee with matching passwords and grants only the invited branch', async () => {
    const email = uniqueEmail('new-invitee')
    const { inviteUrl, token: inviteToken } = await inviteByOwner(email)
    expect(inviteUrl).toContain('/invite/')

    const stored = await database.query<{ token: string }>('SELECT token FROM staff_invites WHERE email = $1', [email])
    expect(stored.rows).toHaveLength(1)
    expect(stored.rows[0].token).toMatch(/^mob:v1:[0-9a-f]{64}$/)
    expect(stored.rows[0].token).not.toContain(inviteToken)

    await expectError(await account('accept-invite', undefined, {
      token: inviteToken, fullName: 'New Invitee', password: NEW_PASSWORD, confirmPassword: 'Different-pass-037B',
    }), 400, 'INVALID_REQUEST')
    const before = await database.query('SELECT id FROM account_tenants WHERE account_id IN (SELECT id FROM accounts WHERE email = $1)', [email])
    expect(before.rows).toHaveLength(0)

    const accepted = await account('accept-invite', undefined, {
      token: inviteToken, fullName: 'New Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
    })
    expect(accepted.status).toBe(200)
    expectPrivate(accepted)
    expect(await accepted.json()).toEqual({ success: true })

    const membership = await database.query<{ role: string; is_owner: boolean; accepted: boolean }>(
      `SELECT at.role, at.is_owner, (at.accepted_at IS NOT NULL) AS accepted FROM account_tenants at
         JOIN accounts a ON a.id = at.account_id WHERE a.email = $1`, [email])
    expect(membership.rows).toEqual([{ role: 'cashier', is_owner: false, accepted: true }])
    const linked = await database.query<{ role: string; access_mode: string }>(
      `SELECT u.role, u.access_mode FROM users u JOIN accounts a ON a.id = u.account_id WHERE a.email = $1 AND u.tenant_id = $2`,
      [email, BETA.id])
    expect(linked.rows).toEqual([{ role: 'cashier', access_mode: 'scoped' }])
    const scopes = await database.query<{ branch_id: string }>(
      `SELECT us.branch_id FROM user_scopes us
         JOIN users u ON u.id = us.user_id
         JOIN accounts a ON a.id = u.account_id
        WHERE a.email = $1 AND us.tenant_id = $2`, [email, BETA.id])
    expect(scopes.rows.map((row) => row.branch_id)).toEqual([BETA.branchId])

    const token = await login(email, NEW_PASSWORD)
    expect(await boundContext(token)).toEqual({
      language: 'ar',
      companies: [{ id: BETA.id, name: 'Beta Fixture', role: 'cashier', branches: [{ id: BETA.branchId, name: BETA.branchName }] }],
      tenantId: BETA.id, branchId: BETA.branchId, landing: 'pos', canManageUsers: false,
    })
    await expectError(await account('roles', token, { tenantId: BETA.id }), 403, 'BRANCH_DENIED')

    await expectError(await account('accept-invite', undefined, {
      token: inviteToken, fullName: 'New Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
    }), 400, 'INVITE_INVALID')
  })

  it('accepts an existing invitee only with the current password and keeps that password', async () => {
    const existing = await seedLinkedUser({
      email: uniqueEmail('existing-invitee'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const { token: inviteToken } = await inviteByOwner(existing.email)

    await expectError(await account('accept-invite', undefined, { token: inviteToken, password: 'wrong-current-password' }),
      400, 'INVITE_ACCEPT_FAILED')
    expect((await database.query('SELECT id FROM account_tenants WHERE account_id = $1 AND tenant_id = $2',
      [existing.id, BETA.id])).rows).toHaveLength(0)

    const accepted = await account('accept-invite', undefined, { token: inviteToken, password: PASSWORD })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ success: true })

    const password = await login(existing.email, PASSWORD)
    expect(await boundContext(password)).toMatchObject({
      tenantId: null, landing: 'account',
      companies: [{ id: ALPHA.id }, { id: BETA.id }],
    })
  })

  it('grants no membership for a wrong account, an expired link or an unknown token', async () => {
    const taken = uniqueEmail('taken')
    const { token: takenToken } = await inviteByOwner(taken)
    const register = await account('register', undefined, {
      fullName: 'Other Person', email: taken, password: NEW_PASSWORD, country: 'KW', tosAcceptedAt: new Date().toISOString(),
    })
    expect(register.status).toBe(200)
    await expectError(await account('accept-invite', undefined, {
      token: takenToken, fullName: 'Invitee Name', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
    }), 400, 'INVITE_ACCEPT_FAILED')
    expect((await database.query('SELECT id FROM account_tenants WHERE account_id IN (SELECT id FROM accounts WHERE email = $1)',
      [taken])).rows).toHaveLength(0)

    const expiredEmail = uniqueEmail('expired')
    const { token: expiredToken } = await inviteByOwner(expiredEmail)
    await database.query("UPDATE staff_invites SET expires_at = now() - interval '1 minute' WHERE email = $1", [expiredEmail])
    await expectError(await account('accept-invite', undefined, {
      token: expiredToken, fullName: 'Late Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
    }), 400, 'INVITE_INVALID')

    await expectError(await account('accept-invite', undefined, {
      token: 'A'.repeat(43), fullName: 'Forged Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
    }), 400, 'INVITE_INVALID')
  })

  it('refuses acceptance after the inviter lost the authority or scope that issued it', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const managerToken = await login(manager.email)
    expect(await boundContext(managerToken)).toMatchObject({ tenantId: ALPHA.id, branchId: ALPHA.branchId, landing: 'summary', canManageUsers: true })

    const email = uniqueEmail('revoked-invite')
    const issued = await account('invite', managerToken, {
      tenantId: ALPHA.id, email, role: 'cashier', branchIds: [ALPHA.branchId],
    })
    expect(issued.status).toBe(200)
    const inviteToken = (await issued.json()).inviteUrl.split('/invite/')[1]

    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'manager', 'manageUsers', false)`, [ALPHA.id])
    try {
      await expectError(await account('accept-invite', undefined, {
        token: inviteToken, fullName: 'Revoked Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
      }), 400, 'INVITE_ACCEPT_FAILED')
      expect((await database.query('SELECT id FROM accounts WHERE email = $1', [email])).rows).toHaveLength(0)
      expect((await database.query('SELECT accepted_at FROM staff_invites WHERE email = $1', [email])).rows)
        .toEqual([{ accepted_at: null }])
    } finally {
      await database.query(`DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = 'manager' AND permission_key = 'manageUsers'`,
        [ALPHA.id])
    }

    // The inviter keeps the permission but loses the branch the invitation names.
    await database.query('DELETE FROM user_scopes WHERE tenant_id = $1 AND user_id = $2', [ALPHA.id, manager.userId])
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [ALPHA.id, manager.userId, ALPHA.otherBranchId])
    try {
      await expectError(await account('accept-invite', undefined, {
        token: inviteToken, fullName: 'Revoked Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
      }), 400, 'INVITE_ACCEPT_FAILED')
      expect((await database.query('SELECT id FROM accounts WHERE email = $1', [email])).rows).toHaveLength(0)
    } finally {
      await database.query('DELETE FROM user_scopes WHERE tenant_id = $1 AND user_id = $2', [ALPHA.id, manager.userId])
      await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
        [ALPHA.id, manager.userId, ALPHA.branchId])
    }

    const retried = await account('accept-invite', undefined, {
      token: inviteToken, fullName: 'Revoked Invitee', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD,
    })
    expect(retried.status).toBe(200)
  })

  it('binds the manager invite to the manager branch, rank and tenant', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('scoped-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const token = await login(manager.email)
    await boundContext(token)

    await expectError(await account('invite', token, {
      tenantId: ALPHA.id, email: uniqueEmail('out-of-branch'), role: 'cashier', branchIds: [ALPHA.otherBranchId],
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('invite', token, {
      tenantId: ALPHA.id, email: uniqueEmail('owner-role'), role: 'owner', branchIds: [ALPHA.branchId],
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('invite', token, {
      tenantId: ALPHA.id, email: uniqueEmail('system-manager'), role: 'system_manager', branchIds: [ALPHA.branchId],
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('invite', token, {
      tenantId: BETA.id, email: uniqueEmail('other-tenant'), role: 'cashier', branchIds: [BETA.branchId],
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('roles', token, { tenantId: BETA.id }), 403, 'BRANCH_DENIED')

    const allowed = await account('invite', token, {
      tenantId: ALPHA.id, email: uniqueEmail('allowed'), role: 'cashier', branchIds: [ALPHA.branchId],
    })
    expect(allowed.status).toBe(200)
    const team = await account('roles', token, { tenantId: ALPHA.id })
    expect(team.status).toBe(200)
    const roles = (await team.json()).roles as Array<{ role: string; permissions: string[] }>
    expect(roles.some((role) => role.role === 'cashier' && role.permissions.includes('createSales'))).toBe(true)
    expect(roles.some((role) => role.role === 'owner')).toBe(false)
  })
})

describe('037-B tenant-local contact phone', () => {
  it('sets, reads back, normalizes and clears a staff contact within the manager branch', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('contact-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const token = await login(manager.email)
    await boundContext(token)

    const staff = await seedLinkedUser({
      email: uniqueEmail('contact-staff'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })

    const set = await account('contact', token, { tenantId: ALPHA.id, userId: staff.userId, phone: '+965 5000 1234' })
    expect(set.status).toBe(200)
    expectPrivate(set)
    expect(await set.json()).toEqual({ success: true })

    // A manager may set their own contact as well.
    const own = await account('contact', token, { tenantId: ALPHA.id, userId: manager.userId, phone: '+965 5000 0001' })
    expect(own.status).toBe(200)
    expect(await own.json()).toEqual({ success: true })

    const team = await account('roles', token, { tenantId: ALPHA.id })
    expect(team.status).toBe(200)
    const listed = (await team.json()).staff as Array<{ id: string; phone: string | null }>
    expect(listed.find((member) => member.id === staff.userId)?.phone).toBe('+96550001234')

    // The number is tenant-local profile data, never the global account phone and never a credential.
    const accountPhone = await database.query<{ phone: string | null }>(
      'SELECT phone FROM accounts WHERE id = $1', [staff.id])
    expect(accountPhone.rows).toEqual([{ phone: null }])
    await expectError(await sessionHandlers.POST(request(SESSION, {
      method: 'POST', body: { email: '+96550001234', password: PASSWORD },
    })), 400, 'INVALID_REQUEST')

    await expectError(await account('contact', token, { tenantId: ALPHA.id, userId: staff.userId, phone: '123' }),
      400, 'INVALID_REQUEST')
    await expectError(await account('contact', token, { tenantId: ALPHA.id, userId: staff.userId, phone: '+9655000123456789' }),
      400, 'INVALID_REQUEST')

    const cleared = await account('contact', token, { tenantId: ALPHA.id, userId: staff.userId, phone: null })
    expect(cleared.status).toBe(200)
    expect(await cleared.json()).toEqual({ success: true })
    const after = await account('roles', token, { tenantId: ALPHA.id })
    expect(((await after.json()).staff as Array<{ id: string; phone: string | null }>)
      .find((member) => member.id === staff.userId)?.phone).toBeNull()
  })

  it('refuses a contact edit outside the manager branch, rank or tenant', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('scoped-contact-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const token = await login(manager.email)
    await boundContext(token)

    const otherBranchStaff = await seedLinkedUser({
      email: uniqueEmail('other-branch-staff'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped', branchIds: [ALPHA.otherBranchId],
    })
    const owner = await seedLinkedUser({
      email: uniqueEmail('same-tenant-owner'), tenantId: ALPHA.id, role: 'owner', accessMode: 'company', isOwner: true,
    })
    const foreign = await seedLinkedUser({
      email: uniqueEmail('foreign-staff'), tenantId: BETA.id, role: 'cashier', accessMode: 'scoped', branchIds: [BETA.branchId],
    })

    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: otherBranchStaff.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: owner.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: foreign.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: BETA.id, userId: foreign.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: randomUUID(), phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')

    const rows = await database.query<{ id: string; contact_phone: string | null }>(
      'SELECT id, contact_phone FROM users WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[otherBranchStaff.userId, owner.userId, foreign.userId]])
    expect(rows.rows.every((row) => row.contact_phone === null)).toBe(true)
  })

  it('stores a contact for an account-less staff member in the branch without linking an account', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('legacy-contact-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'company',
    })
    const token = await login(manager.email)
    await boundContext(token, { tenantId: ALPHA.id, branchId: ALPHA.branchId })

    const [legacy] = (await database.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1 AND tenant_id = $2', [LEGACY_EMAIL, ALPHA.id])).rows
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [ALPHA.id, legacy.id, ALPHA.branchId])

    const set = await account('contact', token, { tenantId: ALPHA.id, userId: legacy.id, phone: '+965 5000 9876' })
    expect(set.status).toBe(200)
    expect(await set.json()).toEqual({ success: true })

    const stored = await database.query<{ account_id: string | null; contact_phone: string | null }>(
      'SELECT account_id, contact_phone FROM users WHERE id = $1', [legacy.id])
    expect(stored.rows).toEqual([{ account_id: null, contact_phone: '+96550009876' }])

    const team = await account('roles', token, { tenantId: ALPHA.id })
    expect(team.status).toBe(200)
    expect(((await team.json()).staff as Array<{ id: string; phone: string | null }>)
      .find((member) => member.id === legacy.id)?.phone).toBe('+96550009876')
  })

  it('refuses a scoped manager the contact of company-wide and overlapping multi-branch staff', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('containment-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'scoped', branchIds: [ALPHA.branchId],
    })
    const token = await login(manager.email)
    await boundContext(token)

    // A company-wide cashier is visible in the manager branch but outside a scoped manager's containment.
    const companyWide = await seedLinkedUser({
      email: uniqueEmail('company-wide-cashier'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'company',
    })
    // A cashier with grants in the manager branch AND another branch reaches past the manager's scope.
    const overlapping = await seedLinkedUser({
      email: uniqueEmail('overlapping-cashier'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped',
      branchIds: [ALPHA.branchId, ALPHA.otherBranchId],
    })
    // A cashier confined to the manager's branch stays editable as the control.
    const contained = await seedLinkedUser({
      email: uniqueEmail('contained-cashier'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped',
      branchIds: [ALPHA.branchId],
    })

    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: companyWide.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: overlapping.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')

    const rows = await database.query<{ id: string; contact_phone: string | null }>(
      'SELECT id, contact_phone FROM users WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[companyWide.userId, overlapping.userId]])
    expect(rows.rows.every((row) => row.contact_phone === null)).toBe(true)

    // The contained staff member is still editable.
    const allowed = await account('contact', token, {
      tenantId: ALPHA.id, userId: contained.userId, phone: '+96550001234',
    })
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toEqual({ success: true })

    // Seed real contact numbers on the hidden people so the absence assertion
    // proves the roles read withholds stored data, not merely absent data.
    await database.query(
      'UPDATE users SET contact_phone = $1 WHERE id = $2', ['+96550007777', companyWide.userId])
    await database.query(
      'UPDATE users SET contact_phone = $1 WHERE id = $2', ['+96550008888', overlapping.userId])
    const stored = await database.query<{ id: string; contact_phone: string | null }>(
      'SELECT id, contact_phone FROM users WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[companyWide.userId, overlapping.userId]])
    expect(stored.rows.map((row) => row.contact_phone).sort()).toEqual(['+96550007777', '+96550008888'])

    // The roles read carries ONLY eligible contacts: an out-of-scope person is
    // absent from the staff list, never present with a nulled number.
    const team = await account('roles', token, { tenantId: ALPHA.id })
    expect(team.status).toBe(200)
    const listed = (await team.json()).staff as Array<{ id: string; phone: string | null }>
    expect(listed.find((member) => member.id === contained.userId)?.phone).toBe('+96550001234')
    const listedIds = listed.map((member) => member.id)
    expect(listedIds).not.toContain(companyWide.userId)
    expect(listedIds).not.toContain(overlapping.userId)
  })

  it('hides the owner and higher effective custom roles from a company manager', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('company-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'company',
    })
    const token = await login(manager.email)
    await boundContext(token, { tenantId: ALPHA.id, branchId: ALPHA.branchId })

    const owner = await seedLinkedUser({
      email: uniqueEmail('company-owner'), tenantId: ALPHA.id, role: 'owner', accessMode: 'company', isOwner: true,
    })
    // A custom role whose effective base role outranks the acting manager.
    const customRoleId = randomUUID()
    await database.query(
      `INSERT INTO custom_roles (id, tenant_id, name, slug, base_role, is_active)
       VALUES ($1, $2, 'Higher Role', $3, 'owner', true)`,
      [customRoleId, ALPHA.id, `higher-${customRoleId.slice(0, 8)}`])
    const higherCustom = await seedLinkedUser({
      email: uniqueEmail('higher-custom-role'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped',
      branchIds: [ALPHA.branchId],
    })
    await database.query(
      'UPDATE users SET custom_role_id = $1 WHERE id = $2', [customRoleId, higherCustom.userId])
    const plainCashier = await seedLinkedUser({
      email: uniqueEmail('plain-cashier'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped',
      branchIds: [ALPHA.branchId],
    })

    await database.query('UPDATE users SET contact_phone = $1 WHERE id = $2', ['+96550001111', owner.userId])
    await database.query('UPDATE users SET contact_phone = $1 WHERE id = $2', ['+96550002222', higherCustom.userId])

    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: owner.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: higherCustom.userId, phone: '+96550001234',
    }), 403, 'BRANCH_DENIED')
    const untouched = await database.query<{ id: string; contact_phone: string | null }>(
      'SELECT id, contact_phone FROM users WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[owner.userId, higherCustom.userId]])
    expect(untouched.rows.map((row) => row.contact_phone).sort()).toEqual(['+96550001111', '+96550002222'])

    const team = await account('roles', token, { tenantId: ALPHA.id })
    expect(team.status).toBe(200)
    const listed = (await team.json()).staff as Array<{ id: string; phone: string | null }>
    const listedIds = listed.map((member) => member.id)
    expect(listedIds).toContain(plainCashier.userId)
    expect(listedIds).not.toContain(owner.userId)
    expect(listedIds).not.toContain(higherCustom.userId)

    // The plain cashier stays editable as the control.
    const allowed = await account('contact', token, {
      tenantId: ALPHA.id, userId: plainCashier.userId, phone: '+96550001234',
    })
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toEqual({ success: true })
  })

  it('refuses a phone with disallowed characters before normalization', async () => {
    const manager = await seedLinkedUser({
      email: uniqueEmail('normalize-manager'), tenantId: ALPHA.id, role: 'manager', accessMode: 'company',
    })
    const token = await login(manager.email)
    await boundContext(token, { tenantId: ALPHA.id, branchId: ALPHA.branchId })
    const staff = await seedLinkedUser({
      email: uniqueEmail('normalize-staff'), tenantId: ALPHA.id, role: 'cashier', accessMode: 'scoped',
      branchIds: [ALPHA.branchId],
    })

    await expectError(await account('contact', token, {
      tenantId: ALPHA.id, userId: staff.userId, phone: '50001234x99',
    }), 400, 'INVALID_REQUEST')
    const stored = await database.query<{ contact_phone: string | null }>(
      'SELECT contact_phone FROM users WHERE id = $1', [staff.userId])
    expect(stored.rows).toEqual([{ contact_phone: null }])
  })
})

describe('037-B registration, company eligibility and recovery', () => {
  it('registers an email-only account, then allows one eligible company and refuses the next', async () => {
    const email = uniqueEmail('owner')
    const registered = await account('register', undefined, {
      fullName: 'New Owner', email, password: NEW_PASSWORD, country: 'KW', tosAcceptedAt: new Date().toISOString(),
    })
    expect(registered.status).toBe(200)
    expectPrivate(registered)
    expect(await registered.json()).toEqual({ success: true })

    await expectError(await account('register', undefined, {
      fullName: 'Duplicate', email, password: NEW_PASSWORD, country: 'KW', tosAcceptedAt: new Date().toISOString(),
    }), 400, 'EMAIL_ALREADY_REGISTERED')
    await expectError(await account('register', undefined, {
      fullName: 'Foreign', email: uniqueEmail('foreign'), password: NEW_PASSWORD, country: 'US', tosAcceptedAt: new Date().toISOString(),
    }), 400, 'COUNTRY_NOT_SUPPORTED')

    // A phone-shaped identifier is never a sign-in credential; email is the only identifier.
    await expectError(await sessionHandlers.POST(request(SESSION, {
      method: 'POST', body: { email: '+96550001234', password: NEW_PASSWORD },
    })), 400, 'INVALID_REQUEST')

    const token = await login(email, NEW_PASSWORD)
    expect(await boundContext(token)).toEqual({
      language: 'ar', companies: [], tenantId: null, branchId: null, landing: 'account', canManageUsers: false,
    })
    await expectError(await account('roles', token, { tenantId: ALPHA.id }), 403, 'BRANCH_DENIED')

    const eligibility = await account('eligibility', token, {})
    expect(eligibility.status).toBe(200)
    expect(await eligibility.json()).toEqual({ canCreateCompany: true, reason: 'none', nextCompanyFlow: 'trial' })

    const slug = `mobile-${randomUUID().slice(0, 8)}`
    const created = await account('create-company', token, {
      name: 'Mobile Fixture Company', slug, businessType: 'retail', country: 'KW', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
    })
    expect(created.status).toBe(200)
    expect(await created.json()).toEqual({ success: true, pending: false })
    const tenant = await database.query<{ id: string }>('SELECT id FROM tenants WHERE slug = $1', [slug])
    expect(tenant.rows).toHaveLength(1)

    const owned = await boundContext(token)
    expect(owned).toMatchObject({
      tenantId: tenant.rows[0].id, landing: 'summary', canManageUsers: true,
      companies: [{ id: tenant.rows[0].id, name: 'Mobile Fixture Company', role: 'owner', branches: [{ name: expect.any(String) }] }],
    })
    expect(owned.branchId).toEqual(owned.companies[0].branches[0].id)

    const after = await account('eligibility', token, {})
    expect(after.status).toBe(200)
    expect(await after.json()).toEqual({ canCreateCompany: false, reason: 'upgrade_required', nextCompanyFlow: null })
    await expectError(await account('create-company', token, {
      name: 'Second Company', slug: `second-${randomUUID().slice(0, 8)}`, businessType: 'retail', country: 'KW',
      dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
    }), 403, 'COMPANY_CREATION_DENIED')
  })

  it('resets an owner password by email link once and revokes prior mobile sessions', async () => {
    const owner = await seedAccount(uniqueEmail('reset-owner'))
    const sessionToken = await login(owner.email)
    expect((await readContext(sessionToken)).status).toBe(200)

    const resetToken = await signResetToken({
      accountId: owner.id, email: owner.email, purpose: 'password-reset',
    }, PASSWORD_RESET_AUDIENCE)
    const reset = await account('reset-password', undefined, { token: resetToken, newPassword: 'Owner-new-pass-037C' })
    expect(reset.status).toBe(200)
    expect(await reset.json()).toEqual({ success: true })

    await expectError(await sessionHandlers.GET(request(SESSION, { token: sessionToken })), 401, 'UNAUTHENTICATED')
    await expectError(await sessionHandlers.POST(request(SESSION, {
      method: 'POST', body: { email: owner.email, password: PASSWORD },
    })), 401, 'INVALID_CREDENTIALS')
    await expect(await login(owner.email, 'Owner-new-pass-037C')).toEqual(expect.any(String))

    await expectError(await account('reset-password', undefined, { token: resetToken, newPassword: 'Owner-new-pass-037D' }),
      400, 'RESET_LINK_INVALID')
    await expectError(await account('reset-password', undefined, { token: 'not.a.jwt', newPassword: 'Owner-new-pass-037D' }),
      400, 'RESET_LINK_INVALID')
  })

  it('resets an unlinked staff password only with the matching tenant slug', async () => {
    const legacy = await database.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1 AND tenant_id = $2', [LEGACY_EMAIL, ALPHA.id])
    expect(legacy.rows).toHaveLength(1)
    const staffToken = () => signResetToken({
      userId: legacy.rows[0].id, email: LEGACY_EMAIL, tenantId: ALPHA.id, tenantSlug: 'alpha-fixture', purpose: 'staff-password-reset',
    }, STAFF_PASSWORD_RESET_AUDIENCE)

    await expectError(await account('reset-password', undefined, {
      token: await staffToken(), newPassword: 'Staff-new-pass-037C', tenantSlug: 'beta-fixture',
    }), 400, 'RESET_LINK_INVALID')

    const token = await staffToken()
    const reset = await account('reset-password', undefined, { token, newPassword: 'Staff-new-pass-037C', tenantSlug: 'alpha-fixture' })
    expect(reset.status).toBe(200)
    expect(await reset.json()).toEqual({ success: true })

    const [row] = (await database.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [legacy.rows[0].id])).rows
    expect(await bcrypt.compare('Staff-new-pass-037C', row.password_hash)).toBe(true)
    await expectError(await account('reset-password', undefined, {
      token, newPassword: 'Staff-new-pass-037D', tenantSlug: 'alpha-fixture',
    }), 400, 'RESET_LINK_INVALID')
  })

  it('answers the same success to an owner or staff recovery request without disclosing a token', async () => {
    for (const input of [
      { email: uniqueEmail('recover'), locale: 'en' },
      { email: STAFF.email, locale: 'ar', tenantSlug: 'alpha-fixture' },
    ]) {
      const response = await account('forgot-password', undefined, input)
      expect(response.status).toBe(200)
      expectPrivate(response)
      expect(await response.json()).toEqual({ success: true })
    }
    await expectError(await account('forgot-password', undefined, { email: 'not-an-email', locale: 'en' }), 400, 'INVALID_REQUEST')
    await expectError(await account('unknown-action', undefined, {}), 404, 'NOT_FOUND')
    await expectError(await account('register', undefined, {
      fullName: 'Wrong Host', email: uniqueEmail('wrong-host'), password: NEW_PASSWORD, country: 'KW', tosAcceptedAt: new Date().toISOString(),
    }, 'alpha.pospay.test'), 404, 'NOT_FOUND')
  })
})
