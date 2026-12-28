/** @jest-environment node */

import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  ALPHA, BETA, LEGACY_EMAIL, MOBILE_HOST, OWNER, PASSWORD, PLATFORM_EMAIL, STAFF, WEB_HOST,
  seedMobileFoundation,
} from '@/lib/db/test-support/mobile-foundation'
import { createSession, touchSession, validateSession } from '@/lib/auth/session-manager'
import { __resetAppRoleCheckForTests, withTenant } from '@/lib/db/tenant-context'
import { branches } from '@/lib/db/schema'

const SESSION = '/api/mobile/session'
const BRANCH = '/api/mobile/branch'
const VERSION = 'X-PosPay-Mobile-Version'
const DB_FAILURE = 'Synthetic mobile validation database outage'
const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE

let database: PGlite
let mockPool: ReturnType<typeof pgliteAsPool> & {
  query: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']
}
let failCheckout = false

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

type Handler = (request: NextRequest) => Promise<Response>
let sessionHandlers: Record<'POST' | 'GET' | 'DELETE', Handler>
let branchHandlers: { GET: Handler }

function request(
  url: string,
  options: { method?: string; host?: string | null; token?: string; version?: string | null;
    body?: unknown; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(options.headers)
  const host = options.host === undefined ? MOBILE_HOST : options.host
  if (host !== null) headers.set('Host', host)
  if (options.version !== null) headers.set(VERSION, options.version ?? '1')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')

  return new NextRequest(`https://${MOBILE_HOST}${url}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function postLogin(email = STAFF.email, password = PASSWORD) {
  return sessionHandlers.POST(request(SESSION, { method: 'POST', body: { email, password } }))
}

function status(token: string) {
  return sessionHandlers.GET(request(SESSION, { token }))
}

function readBranch(token: string, tenantId = ALPHA.id, branchId = ALPHA.branchId) {
  const query = new URLSearchParams({ tenantId, branchId })
  return branchHandlers.GET(request(`${BRANCH}?${query}`, { token }))
}

function expectPrivateResponse(response: Response) {
  expect(response.headers.get('Cache-Control')).toMatch(/\bno-store\b/i)
  expect(response.headers.has('Set-Cookie')).toBe(false)
}

async function expectError(response: Response, ...statuses: number[]) {
  expect(statuses).toContain(response.status)
  expectPrivateResponse(response)
  const body = await response.json()
  expect(body.code ?? body.error?.code ?? body.error).toMatch(/^[a-z][a-z0-9_-]*$/i)
  expect(JSON.stringify(body)).not.toContain(DB_FAILURE)
  expect(body).not.toHaveProperty('token')
}

async function login(email = STAFF.email): Promise<{ token: string; expiresAt: string }> {
  const response = await postLogin(email)
  expect(response.status).toBe(200)
  expectPrivateResponse(response)
  const body = await response.json()
  expect(body).toEqual({ token: expect.any(String), expiresAt: expect.any(String) })
  expect(body.token.length).toBeGreaterThan(32)
  return body
}

type StoredSession = {
  id: string
  account_id: string
  scope: string
  session_token: string
  expires_at: Date
  last_activity_at: Date
  is_revoked: boolean
}

async function storedSessions() {
  return (await database.query<StoredSession>(
    `SELECT id, account_id, scope, session_token,
            (expires_at AT TIME ZONE 'UTC') AS expires_at,
            (last_activity_at AT TIME ZONE 'UTC') AS last_activity_at,
            is_revoked
       FROM account_sessions`,
  )).rows
}

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()

  database = await createMigratedPglite()
  const pool = pgliteAsPool(database, async () => {
    if (failCheckout) throw new Error(DB_FAILURE)
  })
  mockPool = {
    ...pool,
    async query(query, values) {
      const client = await pool.connect()
      try {
        return await client.query(query, values)
      } finally {
        client.release()
      }
    },
  }
  await seedMobileFoundation(database)
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts')
})

afterEach(() => {
  failCheckout = false
})

afterAll(async () => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  __resetAppRoleCheckForTests()
  if (database) await database.close()
})

it('seeds a real scoped cashier and a second tenant under the existing application role', async () => {
  const scope = { user: { id: STAFF.userId, tenantId: ALPHA.id, accountId: STAFF.id } }
  await withTenant(scope, async (tx) => {
    const visible = await tx.select({ id: branches.id }).from(branches)
    expect(visible.map(({ id }) => id)).toContain(ALPHA.branchId)
    expect(visible.map(({ id }) => id)).not.toContain(BETA.branchId)
    const result = await tx.execute(sql`SELECT current_user AS role, current_setting('app.branch_ids') AS scope`)
    expect(result.rows).toEqual([{ role: 'app_user', scope: ALPHA.branchId }])
  })
})

it.each(['account', 'company'] as const)('keeps %s web session lookup and heartbeat working', async (scope) => {
  const token = await createSession(STAFF.id, scope, { tenantId: scope === 'company' ? ALPHA.id : undefined })
  await database.query("UPDATE account_sessions SET expires_at = now() + interval '1 minute' WHERE session_token = $1", [token])

  expect(await validateSession(token)).toMatchObject({ accountId: STAFF.id, scope })
  await touchSession(token)
  const [stored] = await storedSessions()
  expect(stored.expires_at.getTime()).toBeGreaterThan(Date.now() + 60 * 60_000)
})

describe('037-A1 mobile Foundation routes', () => {
  beforeAll(async () => {
    // Run the fixture and web controls even while the production modules are pending.
    const sessionModule = '@/app/api/mobile/session/route'
    const branchModule = '@/app/api/mobile/branch/route'
    sessionHandlers = await import(sessionModule)
    branchHandlers = await import(branchModule)
  })

  it('persists a mobile-only verifier with a fixed 15-minute expiry and validates it online', async () => {
    const start = Date.now()
    const { token, expiresAt } = await login()
    const finish = Date.now()
    const rows = await storedSessions()
    expect(rows).toHaveLength(1)
    const [stored] = rows
    expect(stored).toMatchObject({ account_id: STAFF.id, scope: 'mobile', is_revoked: false })
    expect(token).toContain(stored.id)
    expect(stored.session_token).toMatch(/^mob:v1:/)
    expect(stored.session_token).not.toContain(token)
    const hash = createHash('sha256').update(token).digest()
    expect([hash.toString('hex'), hash.toString('base64url'), hash.toString('base64')]
      .some((value) => stored.session_token.includes(value))).toBe(true)
    expect(Date.parse(expiresAt)).toBeGreaterThanOrEqual(start + 15 * 60_000 - 1_000)
    expect(Date.parse(expiresAt)).toBeLessThanOrEqual(finish + 15 * 60_000)
    expect(stored.expires_at.getTime()).toBe(Date.parse(expiresAt))

    const response = await status(token)
    expect(response.status).toBe(200)
    expectPrivateResponse(response)
    expect(await response.json()).toEqual({ authenticated: true })
    expect((await storedSessions())[0].expires_at).toEqual(stored.expires_at)
  })

  it('reads only the projected active branch for each identity in two tenants', async () => {
    const { token: cashier } = await login()
    const { token: owner } = await login(OWNER.email)

    for (const [token, tenant] of [[cashier, ALPHA], [owner, BETA]] as const) {
      const response = await readBranch(token, tenant.id, tenant.branchId)
      expect(response.status).toBe(200)
      expectPrivateResponse(response)
      expect(await response.json()).toEqual({ id: tenant.branchId, name: tenant.branchName })
    }

    await expectError(await readBranch(cashier, ALPHA.id, ALPHA.otherBranchId), 403)
    await expectError(await readBranch(cashier, BETA.id, BETA.branchId), 403)
    await expectError(await readBranch(cashier, ALPHA.id, BETA.branchId), 403)
    await expectError(await readBranch(owner, ALPHA.id, ALPHA.branchId), 403)
  })

  it('denies an inactive branch even when the cashier is still granted that branch', async () => {
    const { token } = await login()
    await database.query('UPDATE user_scopes SET branch_id = $1 WHERE user_id = $2', [ALPHA.inactiveBranchId, STAFF.userId])
    try {
      await expectError(await readBranch(token, ALPHA.id, ALPHA.inactiveBranchId), 403)
    } finally {
      await database.query('UPDATE user_scopes SET branch_id = $1 WHERE user_id = $2', [ALPHA.branchId, STAFF.userId])
    }
  })

  it.each([
    ['inactive membership', 'UPDATE account_tenants SET is_active = false WHERE account_id = $1',
      'UPDATE account_tenants SET is_active = true WHERE account_id = $1', STAFF.id],
    ['disabled staff', 'UPDATE users SET is_active = false WHERE id = $1',
      'UPDATE users SET is_active = true WHERE id = $1', STAFF.userId],
    ['suspended company', "UPDATE tenants SET status = 'suspended' WHERE id = $1",
      "UPDATE tenants SET status = 'active' WHERE id = $1", ALPHA.id],
    ['plan beyond grace', "UPDATE tenants SET plan_expires_at = now() - interval '90 days' WHERE id = $1",
      "UPDATE tenants SET plan_expires_at = now() + interval '30 days' WHERE id = $1", ALPHA.id],
  ])('denies the existing session a branch read after %s', async (_name, change, restore, id) => {
    const { token } = await login()
    expect((await readBranch(token)).status).toBe(200)
    await database.query(change, [id])
    try {
      await expectError(await readBranch(token), 403)
    } finally {
      await database.query(restore, [id])
    }
  })

  it('rechecks the current branch grant on every read', async () => {
    const { token } = await login()
    expect((await readBranch(token)).status).toBe(200)
    await database.query('UPDATE user_scopes SET branch_id = $1 WHERE user_id = $2', [ALPHA.otherBranchId, STAFF.userId])
    try {
      await expectError(await readBranch(token), 403)
      const response = await readBranch(token, ALPHA.id, ALPHA.otherBranchId)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ id: ALPHA.otherBranchId, name: 'Alpha Other' })
    } finally {
      await database.query('UPDATE user_scopes SET branch_id = $1 WHERE user_id = $2', [ALPHA.branchId, STAFF.userId])
    }
  })

  it('does not infer tenant linkage from a matching staff email and active membership', async () => {
    await database.query('UPDATE users SET account_id = NULL WHERE id = $1', [STAFF.userId])
    try {
      const { token } = await login()
      expect((await status(token)).status).toBe(200)
      await expectError(await readBranch(token), 403)
    } finally {
      await database.query('UPDATE users SET account_id = $1 WHERE id = $2', [STAFF.id, STAFF.userId])
    }
  })

  it('denies a branch when more than one active tenant user links to the account', async () => {
    const duplicateId = '37000000-0000-4000-8000-000000000013'
    await database.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
       VALUES ($1, $2, $3, 'duplicate@mobile-fixture.test', '', 'Duplicate Link', 'cashier', 'company')`,
      [duplicateId, STAFF.id, ALPHA.id],
    )
    try {
      const { token } = await login()
      await expectError(await readBranch(token), 403)
    } finally {
      await database.query('DELETE FROM users WHERE id = $1', [duplicateId])
    }
  })

  it('revokes only the authenticated mobile session on logout', async () => {
    const { token } = await login()
    const [stored] = await storedSessions()
    const { token: sibling } = await login()
    expect(sibling).not.toBe(token)
    const response = await sessionHandlers.DELETE(request(SESSION, { method: 'DELETE', token }))
    expect(response.status).toBe(200)
    expectPrivateResponse(response)
    expect(await response.json()).toEqual({ authenticated: false })

    expect((await storedSessions()).find((row) => row.id === stored.id)?.is_revoked).toBe(true)
    await expectError(await status(token), 401)
    await expectError(await readBranch(token), 401)
    expect((await status(sibling)).status).toBe(200)
  })

  it('rejects expired credentials without extending the persisted expiry', async () => {
    const { token } = await login()
    const { rows: [expired] } = await database.query<{ expires_at: Date }>(
      "UPDATE account_sessions SET expires_at = (now() AT TIME ZONE 'UTC') - interval '1 minute' RETURNING (expires_at AT TIME ZONE 'UTC') AS expires_at",
    )

    await expectError(await status(token), 401)
    await expectError(await readBranch(token), 401)
    expect((await storedSessions())[0].expires_at).toEqual(expired.expires_at)
  })

  it('persists and enforces mobile session expiry strictly in UTC regardless of host timezone', async () => {
    const { token, expiresAt } = await login()
    const { rows: [raw] } = await database.query<{ stored_utc_iso: string }>(
      `SELECT to_char(expires_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS stored_utc_iso
         FROM account_sessions`,
    )
    expect(raw.stored_utc_iso).toBe(expiresAt)

    await database.query(
      "UPDATE account_sessions SET expires_at = (now() AT TIME ZONE 'UTC') + interval '5 seconds'",
    )
    expect((await status(token)).status).toBe(200)

    await database.query(
      "UPDATE account_sessions SET expires_at = (now() AT TIME ZONE 'UTC') - interval '5 seconds'",
    )
    await expectError(await status(token), 401)
    await expectError(await readBranch(token), 401)
  })

  it('requires the bearer secret even when the session row exists', async () => {
    const { token } = await login()
    await expectError(await status(`${token}a`), 401)
    expect((await status(token)).status).toBe(200)
  })

  it.each([
    ['a linked user version change', 'UPDATE users SET session_version = session_version + 1 WHERE id = $1',
      'UPDATE users SET session_version = 4 WHERE id = $1', STAFF.userId],
    ['a password change', 'UPDATE accounts SET password_changed_at = now() WHERE id = $1',
      'UPDATE accounts SET password_changed_at = NULL WHERE id = $1', STAFF.id],
    ['account deactivation', 'UPDATE accounts SET is_active = false WHERE id = $1',
      'UPDATE accounts SET is_active = true WHERE id = $1', STAFF.id],
  ])('fails live validation after %s', async (_name, change, restore, id) => {
    const { token } = await login()
    await database.query(change, [id])
    try {
      await expectError(await status(token), 401)
      await expectError(await readBranch(token), 401)
    } finally {
      await database.query(restore, [id])
    }
  })

  it('does not issue a session for an incorrect password or a legacy-only tenant login', async () => {
    await expectError(await postLogin(STAFF.email, 'wrong-fixture-password'), 401)
    await expectError(await postLogin(LEGACY_EMAIL), 401)
    expect(await storedSessions()).toHaveLength(0)
  })

  it('refuses to issue a session during a persisted login lockout', async () => {
    await expectError(await postLogin(STAFF.email, 'wrong-fixture-password'), 401)
    await database.exec("UPDATE rate_limit_attempts SET locked_until = now() + interval '1 minute'")

    await expectError(await postLogin(), 429)
    expect(await storedSessions()).toHaveLength(0)
  })

  it('does not issue a session for an inactive or platform account', async () => {
    await expectError(await postLogin(PLATFORM_EMAIL), 401, 403)
    await database.query('UPDATE accounts SET is_active = false WHERE id = $1', [STAFF.id])
    try {
      await expectError(await postLogin(STAFF.email), 401)
      expect(await storedSessions()).toHaveLength(0)
    } finally {
      await database.query('UPDATE accounts SET is_active = true WHERE id = $1', [STAFF.id])
    }
  })

  it.each(['account', 'company'] as const)('rejects a stored web %s credential as a cookie or bearer', async (scope) => {
    const token = await createSession(STAFF.id, scope, { tenantId: scope === 'company' ? ALPHA.id : undefined })
    expect(await validateSession(token)).toMatchObject({ accountId: STAFF.id, scope })
    const headers = { Cookie: `${scope}-session=${token}` }
    const query = new URLSearchParams({ tenantId: ALPHA.id, branchId: ALPHA.branchId })

    await expectError(await sessionHandlers.GET(request(SESSION, { headers })), 401)
    await expectError(await branchHandlers.GET(request(`${BRANCH}?${query}`, { headers })), 401)
    await expectError(await status(token), 401)
    await expectError(await readBranch(token), 401)
    await expectError(await sessionHandlers.DELETE(request(SESSION, { method: 'DELETE', token })), 401)
    expect(await validateSession(token)).toMatchObject({ accountId: STAFF.id, scope })
  })

  it('excludes mobile credentials and stored verifiers from web validation and heartbeat', async () => {
    const { token } = await login()
    const [before] = await storedSessions()

    for (const value of [token, before.session_token]) {
      expect(await validateSession(value)).toBeNull()
      await touchSession(value)
    }
    expect((await storedSessions())[0]).toEqual(before)
  })

  it('fails closed when the auth database is unavailable after a successful validation', async () => {
    const { token } = await login()
    expect((await status(token)).status).toBe(200)
    failCheckout = true

    await expectError(await status(token), 503)
    await expectError(await readBranch(token), 503)
  })

  it.each([WEB_HOST, null, 'api.pospay.test:443', 'api.pospay.test, alpha.pospay.test'])(
    'rejects direct handler calls for host %s regardless of forwarding headers', async (host) => {
      const headers = { 'X-Forwarded-Host': MOBILE_HOST, Forwarded: `host=${MOBILE_HOST};proto=https` }
      const options = { host, headers }
      await expectError(await sessionHandlers.POST(request(SESSION, {
        ...options, method: 'POST', body: { email: STAFF.email, password: PASSWORD },
      })), 404)
      await expectError(await sessionHandlers.GET(request(SESSION, options)), 404)
      await expectError(await sessionHandlers.DELETE(request(SESSION, { ...options, method: 'DELETE' })), 404)
      await expectError(await branchHandlers.GET(request(BRANCH, options)), 404)
      expect(await storedSessions()).toHaveLength(0)
    },
  )

  it('disables both direct routes when MOBILE_API_HOST is unset', async () => {
    delete process.env.MOBILE_API_HOST

    await expectError(await postLogin(), 404)
    await expectError(await sessionHandlers.GET(request(SESSION)), 404)
    await expectError(await sessionHandlers.DELETE(request(SESSION, { method: 'DELETE' })), 404)
    await expectError(await branchHandlers.GET(request(BRANCH)), 404)
    expect(await storedSessions()).toHaveLength(0)
  })

  it.each([null, '2'])('rejects contract version %s before authentication or writes', async (version) => {
    const options = { version }
    await expectError(await sessionHandlers.POST(request(SESSION, {
      ...options, method: 'POST', body: { email: STAFF.email, password: PASSWORD },
    })), 400)
    await expectError(await sessionHandlers.GET(request(SESSION, options)), 400)
    await expectError(await sessionHandlers.DELETE(request(SESSION, { ...options, method: 'DELETE' })), 400)
    await expectError(await branchHandlers.GET(request(BRANCH, options)), 400)
    expect(await storedSessions()).toHaveLength(0)
  })

  it('rejects malformed login and branch identifiers', async () => {
    await expectError(await sessionHandlers.POST(request(SESSION, { method: 'POST', body: { email: STAFF.email } })), 400)
    const { token } = await login()
    await expectError(await readBranch(token, 'bad-tenant', ALPHA.branchId), 400)
    await expectError(await readBranch(token, ALPHA.id, 'bad-branch'), 400)
  })
})
