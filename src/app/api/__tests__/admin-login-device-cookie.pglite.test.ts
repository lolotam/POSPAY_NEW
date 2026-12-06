/** @jest-environment node */
process.env.TZ = 'UTC'
process.env.NEXTAUTH_SECRET = 'test-only-device-cookie-secret'

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

// PGlite's CJS bundle uses dynamic import(), which Jest's VM rejects without
// --experimental-vm-modules, so it is loaded through Node's own loader.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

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

    const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)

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

// The client IP the current test selects (the rightmost XFF entry is the trusted proxy).
let mockClientIp = '203.0.113.1'
jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': `192.0.2.1, ${mockClientIp}`,
      'user-agent': 'jest-admin-login-device-cookie',
    }),
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  }),
}))

import { POST as loginPost } from '@/app/api/sys-control/auth/login/route'
import {
  ADMIN_DEVICE_COOKIE_NAME,
  signAdminDeviceCookie,
} from '@/lib/admin/device-cookie'

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const OTHER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const ADMIN_EMAIL = 'root@platform.test'
const OTHER_EMAIL = 'other@platform.test'
const LOGIN_ENDPOINT = '/api/sys-control/auth/login'
const TEST_PASSWORD = 'correct-horse-battery-staple'
const TEST_PASSWORD_HASH = bcrypt.hashSync(TEST_PASSWORD, 4)
const EMAIL_LIMIT = 20
const LOGIN_LIMIT = 5

function login(email: string, ip: string, password = 'wrong-password-attempt', deviceCookie?: string) {
  mockClientIp = ip
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (deviceCookie) headers.cookie = `${ADMIN_DEVICE_COOKIE_NAME}=${deviceCookie}`
  return loginPost(
    new NextRequest(`http://localhost${LOGIN_ENDPOINT}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password }),
    })
  )
}

/** Fills the per-email bucket (20 per hour) with failed logins, each from its own IP. */
async function exhaustEmailLimit(email: string) {
  for (let i = 1; i <= EMAIL_LIMIT; i++) {
    const res = await login(email, `198.51.100.${i}`)
    expect(res.status).toBe(401)
  }
}

/** Reads the device cookie the login route put in the Set-Cookie header. */
function readDeviceCookie(response: Response): string | null {
  const setCookie = response.headers.get('set-cookie') ?? ''
  const match = setCookie.match(new RegExp(`${ADMIN_DEVICE_COOKIE_NAME}=([^;]+)`))
  return match ? match[1] : null
}

describe('admin login with a trusted device cookie (PGlite)', () => {
  const originalHops = process.env.TRUSTED_PROXY_HOPS

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    await pglite.exec('BEGIN')
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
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
       VALUES ($1, $2, $3, 'Platform Root'),
              ($4, $5, $3, 'Second Admin')`,
      [SUPER_ADMIN_ID, ADMIN_EMAIL, TEST_PASSWORD_HASH, OTHER_ADMIN_ID, OTHER_EMAIL]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    delete process.env.TRUSTED_PROXY_HOPS
    mockClientIp = '203.0.113.1'
    await pglite.query('DELETE FROM admin_rate_limits')
    await pglite.query('DELETE FROM admin_sessions')
    await pglite.query(
      'UPDATE super_admins SET failed_login_attempts = 0, locked_until = NULL, is_active = true'
    )
  })

  afterEach(() => {
    if (originalHops === undefined) delete process.env.TRUSTED_PROXY_HOPS
    else process.env.TRUSTED_PROXY_HOPS = originalHops
  })

  it('a login with a valid device cookie still works after the per-email limit is used up', async () => {
    await exhaustEmailLimit(ADMIN_EMAIL)

    const cookie = signAdminDeviceCookie({ superAdminId: SUPER_ADMIN_ID, email: ADMIN_EMAIL })
    expect(cookie).not.toBeNull()

    const res = await login(ADMIN_EMAIL, '203.0.113.77', TEST_PASSWORD, cookie ?? undefined)

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true })
  })

  it('the same login without the device cookie is blocked with 429', async () => {
    await exhaustEmailLimit(ADMIN_EMAIL)

    const res = await login(ADMIN_EMAIL, '203.0.113.78', TEST_PASSWORD)

    expect(res.status).toBe(429)
  })

  it.each([
    {
      label: 'a cookie for another email',
      cookie: () => signAdminDeviceCookie({ superAdminId: OTHER_ADMIN_ID, email: OTHER_EMAIL }),
    },
    {
      label: 'a tampered cookie',
      cookie: () => {
        const value = signAdminDeviceCookie({ superAdminId: SUPER_ADMIN_ID, email: ADMIN_EMAIL })
        if (!value) return null
        return value.slice(0, -1) + (value.endsWith('a') ? 'b' : 'a')
      },
    },
    {
      label: 'an expired cookie',
      cookie: () =>
        signAdminDeviceCookie({
          superAdminId: SUPER_ADMIN_ID,
          email: ADMIN_EMAIL,
          expiresAt: Date.now() - 1000,
        }),
    },
  ])('$label does not bypass the per-email limit', async ({ cookie }) => {
    await exhaustEmailLimit(ADMIN_EMAIL)

    const res = await login(ADMIN_EMAIL, '203.0.113.79', TEST_PASSWORD, cookie() ?? undefined)

    expect(res.status).toBe(429)
  })

  it('a successful login sets the device cookie with httpOnly, strict same-site and the auth path', async () => {
    const res = await login(ADMIN_EMAIL, '203.0.113.82', TEST_PASSWORD)

    expect(res.status).toBe(200)
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain(`${ADMIN_DEVICE_COOKIE_NAME}=`)
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie.toLowerCase()).toContain('samesite=strict')
    expect(setCookie).toContain('Path=/api/sys-control/auth')
  })

  it('the cookie from a real login keeps working after the per-email limit is used up, but the per email+IP limit still applies', async () => {
    const first = await login(ADMIN_EMAIL, '203.0.113.90', TEST_PASSWORD)
    expect(first.status).toBe(200)

    const cookie = readDeviceCookie(first)
    expect(cookie).not.toBeNull()

    // Use up the per-email bucket (20 per hour) from 20 other IPs.
    for (let i = 1; i <= EMAIL_LIMIT; i++) {
      const res = await login(ADMIN_EMAIL, `198.51.100.${i}`)
      expect([401, 429]).toContain(res.status)
    }

    // Without the cookie the per-email limit now blocks the login.
    const withoutCookie = await login(ADMIN_EMAIL, '203.0.113.91', TEST_PASSWORD)
    expect(withoutCookie.status).toBe(429)

    // The cookie the login route issued skips the per-email limit.
    const withCookie = await login(ADMIN_EMAIL, '203.0.113.92', TEST_PASSWORD, cookie ?? undefined)
    expect(withCookie.status).toBe(200)

    // The per email+IP limit still applies to the trusted device.
    for (let i = 0; i < LOGIN_LIMIT; i++) {
      const res = await login(ADMIN_EMAIL, '203.0.113.93', 'wrong-password-attempt', cookie ?? undefined)
      expect(res.status).toBe(401)
    }

    const blocked = await login(ADMIN_EMAIL, '203.0.113.93', 'wrong-password-attempt', cookie ?? undefined)
    expect(blocked.status).toBe(429)
  })
})
