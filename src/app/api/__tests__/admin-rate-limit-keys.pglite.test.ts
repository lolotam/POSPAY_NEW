/** @jest-environment node */
process.env.TZ = 'UTC'

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
    const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
    const rawParams =
      values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
    const params = rawParams.map((p) =>
      Object.prototype.toString.call(p) === '[object Date]' ? (p as Date).toISOString() : p
    )
    const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

    const res = await pglite.query(text, params, {
      ...(rowMode === 'array' ? { rowMode: 'array' } : {}),
      parsers: {
        1114: (val: string) => new Date(val.replace(' ', 'T') + 'Z'),
      },
    })

    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
      fields: res.fields,
      command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
    }
  },
  release: () => {},
}

const fakePool = {
  connect: async () => fakeClient,
  query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
    fakeClient.query(queryOrText, values),
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => fakePool,
  getTenantPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
}))

// The mocked headers() returns the client IP the current test selected. The leftmost entry is
// forged; the trusted proxy appended the real client IP on the right (TRUSTED_PROXY_HOPS
// defaults to 1).
let mockClientIp = '203.0.113.1'
// Raw admin_session cookie value the mocked cookies() returns; undefined means no cookie
let mockSessionCookie: string | undefined
jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': `192.0.2.1, ${mockClientIp}`,
      'user-agent': 'jest-admin-rate-limit-keys',
    }),
  cookies: async () => ({
    get: (name: string) =>
      name === 'admin_session' && mockSessionCookie ? { value: mockSessionCookie } : undefined,
    set: () => undefined,
    delete: () => undefined,
  }),
}))

// System boundary: admin session validation.
jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
  validateAdminSessionWithRefresh: jest.fn(),
}))

import { validateAdminSession, validateAdminSessionWithRefresh } from '@/lib/admin/session'
import { POST as loginPost } from '@/app/api/sys-control/auth/login/route'
import { GET as auditLogsGet } from '@/app/api/sys-control/audit-logs/route'

const mockValidateSession = validateAdminSession as jest.Mock
const mockValidateSessionWithRefresh = validateAdminSessionWithRefresh as jest.Mock

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const SECOND_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const ADMIN_EMAIL = 'root@platform.test'
const OTHER_EMAIL = 'other@platform.test'
const IP_X = '203.0.113.10'
const IP_Y = '203.0.113.11'
const LOGIN_ENDPOINT = '/api/sys-control/auth/login'
const AUDIT_ENDPOINT = '/api/sys-control/audit-logs'
const LOGIN_LIMIT = 5
const LOGIN_EMAIL_LIMIT = 20
const TEST_PASSWORD = 'correct-horse-battery-staple'
const UNIFORM_LOGIN_ERROR = 'Invalid email or password'
// Real bcrypt hash (cost 4 keeps the suite fast) so a correct login can succeed
const TEST_PASSWORD_HASH = bcrypt.hashSync(TEST_PASSWORD, 4)
const DEFAULT_LIMIT = 30

function sessionFor(superAdminId: string) {
  return {
    id: `session-${superAdminId}`,
    superAdminId,
    sessionToken: 'token',
    lastActivityAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  }
}

function setSession(session: ReturnType<typeof sessionFor> | null) {
  mockValidateSession.mockResolvedValue(session)
  mockValidateSessionWithRefresh.mockResolvedValue(session)
}

function login(email: string, ip: string, password = 'wrong-password-attempt') {
  mockClientIp = ip
  return loginPost(
    new NextRequest(`http://localhost${LOGIN_ENDPOINT}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
  )
}

function getAuditLogs(ip: string) {
  mockClientIp = ip
  return auditLogsGet(new NextRequest(`http://localhost${AUDIT_ENDPOINT}`, { method: 'GET' }))
}

async function exhaustLogin(email: string, ip: string) {
  for (let i = 1; i <= LOGIN_LIMIT; i++) {
    const res = await login(email, ip)
    expect(res.status).toBe(401)
  }
  expect((await login(email, ip)).status).toBe(429)
}

// SC8 (owner decision 2026-12-02): per-account and per-IP limit
describe('admin rate limit keys per account and per IP (PGlite)', () => {
  const originalHops = process.env.TRUSTED_PROXY_HOPS
  let consoleErrorSpy: jest.SpyInstance

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    await pglite.exec('BEGIN')
    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }
    await pglite.exec('COMMIT')

    await pglite.query(
      `INSERT INTO super_admins (id, email, password_hash, full_name)
       VALUES ($1, $2, $4, 'Platform Root'),
              ($3, 'second@platform.test', $4, 'Second Admin')`,
      [SUPER_ADMIN_ID, ADMIN_EMAIL, SECOND_ADMIN_ID, TEST_PASSWORD_HASH]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    delete process.env.TRUSTED_PROXY_HOPS
    jest.clearAllMocks()
    setSession(null)
    mockSessionCookie = undefined
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await pglite.query('DELETE FROM admin_rate_limits')
    await pglite.query('DELETE FROM admin_sessions')
    await pglite.query(
      'UPDATE super_admins SET failed_login_attempts = 0, locked_until = NULL, is_active = true'
    )
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
    if (originalHops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = originalHops
    }
  })

  it('login_sixth_attempt_for_the_same_email_from_the_same_ip_is_429', async () => {
    for (let i = 1; i <= LOGIN_LIMIT; i++) {
      const res = await login(ADMIN_EMAIL, IP_X)
      expect(res.status).toBe(401)
    }

    const sixth = await login(ADMIN_EMAIL, IP_X)
    expect(sixth.status).toBe(429)
  })

  it.each([
    ['a_different_email_from_the_same_ip', OTHER_EMAIL, IP_X],
    ['the_same_email_from_a_different_ip', ADMIN_EMAIL, IP_Y],
  ])('login_after_one_pair_is_exhausted_%s_is_not_429', async (_name, email, ip) => {
    await exhaustLogin(ADMIN_EMAIL, IP_X)

    const res = await login(email, ip)

    // Wrong password (or the separate super_admins lockout) is 401; only the limiter answers 429.
    expect(res.status).toBe(401)
  })

  it('login_bucket_keys_never_contain_the_plain_email', async () => {
    await login(ADMIN_EMAIL, IP_X)
    await login(OTHER_EMAIL, IP_X)

    const rows = await pglite.query<{ bucket_key: string }>(
      `SELECT bucket_key FROM admin_rate_limits WHERE endpoint = $1`,
      [LOGIN_ENDPOINT]
    )

    // Two emails, each with a per email+IP bucket and a per email bucket
    expect(rows.rows).toHaveLength(4)
    expect(rows.rows.filter((r) => r.bucket_key.startsWith('login-email:'))).toHaveLength(2)
    for (const { bucket_key } of rows.rows) {
      const key = bucket_key.toLowerCase()
      expect(key).not.toContain(ADMIN_EMAIL)
      expect(key).not.toContain(OTHER_EMAIL)
      expect(key).not.toContain('@')
    }
  })

  it('login_many_wrong_passwords_from_different_ips_never_lock_the_admin_and_the_right_password_still_works', async () => {
    for (let i = 1; i <= 8; i++) {
      const res = await login(ADMIN_EMAIL, `198.51.100.${i}`)
      expect(res.status).toBe(401)
    }

    const row = await pglite.query<{ locked_until: Date | null; failed_login_attempts: number }>(
      'SELECT locked_until, failed_login_attempts FROM super_admins WHERE id = $1',
      [SUPER_ADMIN_ID]
    )
    expect(row.rows[0].locked_until).toBeNull()
    expect(row.rows[0].failed_login_attempts).toBe(8)

    const correct = await login(ADMIN_EMAIL, '198.51.100.200', TEST_PASSWORD)
    expect(correct.status).toBe(200)
  })

  // Before the 2026-12-02 decision, 5 wrong passwords set locked_until and the SC7 check then
  // ended the admin's open session, so anyone knowing the email could kick the admin out.
  it('login_wrong_passwords_from_anyone_do_not_end_the_admins_open_session', async () => {
    const { validateAdminSession: realValidateAdminSession, hashAdminSessionToken } =
      jest.requireActual<typeof import('@/lib/admin/session')>('@/lib/admin/session')
    const rawToken = 'open-session-token'
    await pglite.query(
      `INSERT INTO admin_sessions (super_admin_id, session_token, ip_address, last_activity_at, expires_at)
       VALUES ($1, $2, '203.0.113.9', now(), now() + interval '10 minutes')`,
      [SUPER_ADMIN_ID, hashAdminSessionToken(rawToken)]
    )

    for (let i = 1; i <= 8; i++) {
      expect((await login(ADMIN_EMAIL, `198.51.100.${i}`)).status).toBe(401)
    }

    mockSessionCookie = rawToken
    const session = await realValidateAdminSession()
    expect(session?.superAdminId).toBe(SUPER_ADMIN_ID)
  })

  it('login_email_limit_21st_attempt_for_one_email_from_a_fresh_ip_is_429_but_another_email_is_not', async () => {
    for (let i = 1; i <= LOGIN_EMAIL_LIMIT; i++) {
      const res = await login(ADMIN_EMAIL, `198.51.100.${i}`)
      expect(res.status).toBe(401)
    }

    const blocked = await login(ADMIN_EMAIL, '198.51.100.250')
    expect(blocked.status).toBe(429)

    const otherEmail = await login(OTHER_EMAIL, '198.51.100.250')
    expect(otherEmail.status).toBe(401)
  })

  it.each([
    ['unknown_email', 'nobody@platform.test', TEST_PASSWORD, ''],
    ['wrong_password', ADMIN_EMAIL, 'wrong-password-attempt', ''],
    ['deactivated', ADMIN_EMAIL, TEST_PASSWORD, 'UPDATE super_admins SET is_active = false'],
    [
      'locked',
      ADMIN_EMAIL,
      TEST_PASSWORD,
      "UPDATE super_admins SET locked_until = now() + interval '30 minutes'",
    ],
  ])('login_failure_%s_returns_the_uniform_error_and_logs_the_real_reason', async (reason, email, password, setupSql) => {
    if (setupSql) {
      await pglite.query(`${setupSql} WHERE id = $1`, [SUPER_ADMIN_ID])
    }
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined)

    const res = await login(email, IP_X, password)

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: UNIFORM_LOGIN_ERROR })
    expect(warnSpy).toHaveBeenCalledWith(
      '[sys-control login] refused',
      expect.objectContaining({ reason })
    )
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(password)
    warnSpy.mockRestore()
  })

  it('login_failure_on_a_locked_admin_does_not_increment_failed_attempts', async () => {
    await pglite.query(
      "UPDATE super_admins SET locked_until = now() + interval '30 minutes' WHERE id = $1",
      [SUPER_ADMIN_ID]
    )
    await login(ADMIN_EMAIL, IP_X, 'wrong-password-attempt')

    const row = await pglite.query<{ failed_login_attempts: number }>(
      'SELECT failed_login_attempts FROM super_admins WHERE id = $1',
      [SUPER_ADMIN_ID]
    )
    expect(row.rows[0].failed_login_attempts).toBe(0)
  })

  it('unauthenticated_sys_control_requests_get_401_and_write_no_rate_limit_row', async () => {
    setSession(null)

    for (let i = 0; i < 5; i++) {
      const res = await getAuditLogs(IP_X)
      expect(res.status).toBe(401)
    }

    const rows = await pglite.query(
      `SELECT 1 FROM admin_rate_limits WHERE endpoint = $1`,
      [AUDIT_ENDPOINT]
    )
    expect(rows.rows).toHaveLength(0)
  })

  it('second_admin_from_the_same_ip_is_not_blocked_when_the_first_admin_used_up_the_limit', async () => {
    setSession(sessionFor(SUPER_ADMIN_ID))
    for (let i = 1; i <= DEFAULT_LIMIT; i++) {
      const res = await getAuditLogs(IP_X)
      expect(res.status).toBe(200)
    }
    expect((await getAuditLogs(IP_X)).status).toBe(429)

    setSession(sessionFor(SECOND_ADMIN_ID))
    const secondAdmin = await getAuditLogs(IP_X)

    expect(secondAdmin.status).toBe(200)
  })
})
