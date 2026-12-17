/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'
// AC7 sibling regression tests (F8B route audit 2026-12-01)
process.env.TZ = 'UTC'
process.env.NEXTAUTH_SECRET = 'test-only-nextauth-secret-for-jest'
process.env.NEXTAUTH_URL = 'https://app.example.com'

import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

jest.mock('jose', () => {
  const nodeCrypto = jest.requireActual<typeof import('node:crypto')>('node:crypto')

  class MockSignJWT {
    private payload: Record<string, unknown>
    private header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }

    constructor(payload: Record<string, unknown>) {
      this.payload = { ...payload }
    }

    setProtectedHeader(header: Record<string, unknown>) {
      this.header = { ...this.header, ...header }
      return this
    }

    setAudience(audience: string) {
      this.payload.aud = audience
      return this
    }

    setIssuedAt(iat?: number) {
      this.payload.iat = iat ?? Math.floor(Date.now() / 1000)
      return this
    }

    setExpirationTime(exp: string | number) {
      const now = typeof this.payload.iat === 'number' ? this.payload.iat : Math.floor(Date.now() / 1000)
      if (typeof exp === 'number') {
        this.payload.exp = exp
      } else if (exp.endsWith('h')) {
        this.payload.exp = now + Number(exp.slice(0, -1)) * 3600
      } else {
        this.payload.exp = now + 3600
      }
      return this
    }

    async sign(key: Uint8Array) {
      const headerB64 = Buffer.from(JSON.stringify(this.header)).toString('base64url')
      const payloadB64 = Buffer.from(JSON.stringify(this.payload)).toString('base64url')
      const signingInput = `${headerB64}.${payloadB64}`
      const sigB64 = nodeCrypto
        .createHmac('sha256', Buffer.from(key))
        .update(signingInput)
        .digest('base64url')
      return `${signingInput}.${sigB64}`
    }
  }

  async function jwtVerify(token: string, key: Uint8Array, options?: { audience?: string }) {
    const parts = token.split('.')
    if (parts.length !== 3) {
      throw new Error('Invalid JWT format')
    }
    const [headerB64, payloadB64, sigB64] = parts
    const expectedSig = nodeCrypto
      .createHmac('sha256', Buffer.from(key))
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url')

    const actualBuf = Buffer.from(sigB64)
    const expectedBuf = Buffer.from(expectedSig)
    if (actualBuf.length !== expectedBuf.length || !nodeCrypto.timingSafeEqual(actualBuf, expectedBuf)) {
      throw new Error('JWT signature verification failed')
    }

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>
    const now = Math.floor(Date.now() / 1000)
    if (typeof payload.exp === 'number' && now >= payload.exp) {
      throw new Error('JWT expired')
    }
    if (options?.audience && payload.aud !== options.audience) {
      throw new Error('unexpected "aud" claim value')
    }
    return { payload }
  }

  return { SignJWT: MockSignJWT, jwtVerify }
})

import { SignJWT, jwtVerify } from 'jose'
import {
  EMAIL_VERIFICATION_AUDIENCE,
  PASSWORD_RESET_AUDIENCE,
  STAFF_PASSWORD_RESET_AUDIENCE,
} from '@/lib/auth/token-audience'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

type AfterTask = () => Promise<void> | void

/**
 * The deferred work of the recovery route.
 *
 * The route writes its answer before it looks for the member, so the
 * message is only sent when the deferred work runs. `after` is captured
 * here and run by the test, never by the route.
 */
const deferredTasks: AfterTask[] = []

jest.mock('next/server', () => {
  const actual = jest.requireActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: jest.fn((task: AfterTask) => {
      deferredTasks.push(task)
    }),
  }
})

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

const mockSendSystemEmail = jest.fn()
// The composition of the message is real, so the assertions read the text and
// the document of the product; only the transport is a double.
jest.mock('@/lib/email/system-email', () => {
  const actual = jest.requireActual('@/lib/email/system-email')
  return {
    ...actual,
    sendSystemEmail: (...args: unknown[]) => mockSendSystemEmail(...args),
  }
})

import { POST as staffResetPasswordPost } from '@/app/api/auth/staff-reset-password/route'
import { POST as staffForgotPasswordPost } from '@/app/api/auth/staff-forgot-password/route'

const OWNER_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const LINKED_ACCOUNT_ID = '11111111-1111-4111-8111-333333333333'
const TENANT_1_ID = '22222222-2222-4222-8222-111111111111'
const TENANT_SLUG = 'acme'
const LINKED_USER_ID = '33333333-3333-4333-8333-111111111111'
const STAFF_USER_ID = '33333333-3333-4333-8333-222222222222'
const LINKED_EMAIL = 'linked-admin@example.com'
const STAFF_EMAIL = 'staff-cashier@example.com'
const UNKNOWN_EMAIL = 'unknown-user@example.com'
const TENANT_2_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_2_SLUG = 'second-company'
const TENANT_2_USER_ID = '33333333-3333-4333-8333-333333333333'
const SHARED_USER_ID = '33333333-3333-4333-8333-555555555555'
const INACTIVE_USER_ID = '33333333-3333-4333-8333-444444444444'
const SHARED_EMAIL = 'shared-staff@example.com'
const INACTIVE_EMAIL = 'inactive-staff@example.com'
const INITIAL_PASSWORD_CHANGED_AT = new Date('2025-01-01T00:00:00.000Z')

/** Run the deferred work of the routes, the way the runtime runs it. */
async function runDeferredWork(): Promise<void> {
  const tasks = deferredTasks.splice(0, deferredTasks.length)
  for (const task of tasks) {
    await task()
  }
}

function staffRecoveryRequest(email: string, tenantSlug: string): NextRequest {
  return new NextRequest('http://localhost/api/auth/staff-forgot-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, tenantSlug }),
  })
}

/**
 * The token the message of the recovery carries.
 *
 * @param message The text of the message.
 * @returns The token of the reset link.
 */
function tokenOf(message: string): string {
  const match = /forgot-password\?token=([^\s"'<>]+)/.exec(message)
  if (!match) {
    throw new Error('the message carries no reset token')
  }
  return match[1]
}

/** The key the tokens of the recovery are signed with. */
function signingKey(): Uint8Array {
  return new TextEncoder().encode(process.env.NEXTAUTH_SECRET!)
}

async function signStaffResetToken(userId: string, email: string): Promise<string> {
  return new SignJWT({
    userId,
    email,
    tenantId: TENANT_1_ID,
    tenantSlug: TENANT_SLUG,
    purpose: 'staff-password-reset',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(STAFF_PASSWORD_RESET_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET!))
}

describe('Staff password reset & forgot-password linked account guard (PGlite)', () => {
  let initialLinkedHash: string
  let initialStaffHash: string

  beforeAll(async () => {
    pglite = createReplayPglite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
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

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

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

    testDb = drizzle(fakeClient as never, { schema })

    initialLinkedHash = await bcrypt.hash('LinkedOldPass1', 4)
    initialStaffHash = await bcrypt.hash('StaffOldPass1', 4)

    await testDb.insert(schema.accounts).values([
      {
        id: OWNER_ACCOUNT_ID,
        email: 'owner@example.com',
        passwordHash: initialLinkedHash,
        fullName: 'Company Owner',
        phone: '+94771111111',
        isActive: true,
      },
      {
        id: LINKED_ACCOUNT_ID,
        email: LINKED_EMAIL,
        passwordHash: initialLinkedHash,
        fullName: 'Linked Admin',
        phone: '+94773333333',
        isActive: true,
      },
    ])

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_1_ID,
        name: 'Owner Company',
        slug: TENANT_SLUG,
        email: 't1@example.com',
        primaryOwnerId: OWNER_ACCOUNT_ID,
        status: 'active',
      },
      {
        id: TENANT_2_ID,
        name: 'Second Company',
        slug: TENANT_2_SLUG,
        email: 't2@example.com',
        primaryOwnerId: OWNER_ACCOUNT_ID,
        status: 'active',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    deferredTasks.length = 0
    await pglite.exec('DELETE FROM rate_limit_attempts')
    await testDb.delete(schema.users)

    await testDb.insert(schema.users).values([
      {
        id: LINKED_USER_ID,
        tenantId: TENANT_1_ID,
        accountId: LINKED_ACCOUNT_ID,
        email: LINKED_EMAIL,
        passwordHash: initialLinkedHash,
        passwordChangedAt: INITIAL_PASSWORD_CHANGED_AT,
        fullName: 'Linked Original',
        role: 'manager',
        isActive: true,
      },
      {
        id: STAFF_USER_ID,
        tenantId: TENANT_1_ID,
        accountId: null,
        email: STAFF_EMAIL,
        passwordHash: initialStaffHash,
        passwordChangedAt: INITIAL_PASSWORD_CHANGED_AT,
        fullName: 'Staff Original',
        role: 'cashier',
        isActive: true,
      },
    ])
  })

  describe('POST /api/auth/staff-reset-password', () => {
    test.each([
      {
        scenario: 'linked user returns 400 and leaves passwordHash and passwordChangedAt unchanged',
        userId: LINKED_USER_ID,
        email: LINKED_EMAIL,
        newPassword: 'NewPassword123',
        expectedStatus: 400,
        expectChanged: false,
        useCookie: false,
        origin: 'http://localhost',
        cookieName: 'pospay_reset_token',
      },
      {
        scenario: 'staff-only user returns 200 and updates passwordHash to verifiable hash',
        userId: STAFF_USER_ID,
        email: STAFF_EMAIL,
        newPassword: 'NewPassword123',
        expectedStatus: 200,
        expectChanged: true,
        useCookie: false,
        origin: 'http://localhost',
        cookieName: 'pospay_reset_token',
      },
      {
        scenario: 'staff-only user can reset with the cookie and the response clears it',
        userId: STAFF_USER_ID,
        email: STAFF_EMAIL,
        newPassword: 'NewPassword123',
        expectedStatus: 200,
        expectChanged: true,
        useCookie: true,
        origin: 'http://127.0.0.1:3000',
        cookieName: 'pospay_reset_token',
      },
      {
        scenario: 'public tenant accepts only its host cookie',
        userId: STAFF_USER_ID,
        email: STAFF_EMAIL,
        newPassword: 'NewPassword123',
        expectedStatus: 200,
        expectChanged: true,
        useCookie: true,
        origin: 'https://acme.pospay.test',
        cookieName: '__Host-pospay_reset_token',
      },
      {
        scenario: 'Railway dev host binds the tenant through the page slug',
        userId: STAFF_USER_ID,
        email: STAFF_EMAIL,
        newPassword: 'NewPassword123',
        expectedStatus: 200,
        expectChanged: true,
        useCookie: true,
        origin: 'https://pospay-dev.up.railway.app',
        cookieName: '__Host-pospay_reset_token',
      },
    ])(
      '$scenario',
      async ({ userId, email, newPassword, expectedStatus, expectChanged, useCookie, origin, cookieName }) => {
        const token = await signStaffResetToken(userId, email)

        const request = new NextRequest(origin + '/api/auth/staff-reset-password', {
          method: 'POST',
          headers: {
            origin,
            host: new URL(origin).host,
            'content-type': 'application/json',
            'x-forwarded-for': '127.0.0.1',
            ...(useCookie && { cookie: cookieName + '=' + token }),
          },
          body: JSON.stringify({ ...(useCookie ? {} : { token }), ...((origin.startsWith('http:') || origin.endsWith('.up.railway.app')) && { tenantSlug: TENANT_SLUG }), newPassword }),
        })

        const env = jest.replaceProperty(process, 'env', { ...process.env, NEXT_PUBLIC_BASE_DOMAIN: /\.up\.railway\.app$|^http:\/\/(localhost|127\.0\.0\.1)/.test(origin) ? 'localhost' : 'pospay.test' })
        const response = await staffResetPasswordPost(request).finally(() => env.restore())
        expect(response.status).toBe(expectedStatus)

        const [userRow] = await testDb
          .select()
          .from(schema.users)
          .where(eq(schema.users.id, userId))

        expect(response.cookies.getAll()).toEqual([
          expect.objectContaining({ name: cookieName, value: '', path: '/', maxAge: 0 }),
        ])

        if (expectChanged) {
          expect(await bcrypt.compare(newPassword, userRow.passwordHash)).toBe(true)
          expect(userRow.passwordChangedAt?.getTime()).toBeGreaterThan(
            INITIAL_PASSWORD_CHANGED_AT.getTime()
          )
        } else {
          expect(userRow.passwordHash).toBe(initialLinkedHash)
          expect(userRow.passwordChangedAt?.toISOString()).toBe(
            INITIAL_PASSWORD_CHANGED_AT.toISOString()
          )
        }
      }
    )

    it('never treats a Railway host as path-scoped when the server has a real base domain', async () => {
      const token = await signStaffResetToken(STAFF_USER_ID, STAFF_EMAIL)
      const origin = 'https://pospay-dev.up.railway.app'
      const request = new NextRequest(origin + '/api/auth/staff-reset-password', {
        method: 'POST',
        headers: {
          origin,
          host: new URL(origin).host,
          'content-type': 'application/json',
          'x-pospay-error-contract': '1',
          cookie: '__Host-pospay_reset_token=' + token,
        },
        body: JSON.stringify({ newPassword: 'NewPassword123', tenantSlug: TENANT_SLUG }),
      })

      const env = jest.replaceProperty(process, 'env', { ...process.env, NEXT_PUBLIC_BASE_DOMAIN: 'pospay.test' })
      const response = await staffResetPasswordPost(request).finally(() => env.restore())
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ issue: { code: 'RESET_LINK_INVALID' } })
    })

    it('takes the strict host path for a localhost host when the server has a real base domain', async () => {
      const token = await signStaffResetToken(STAFF_USER_ID, STAFF_EMAIL)
      const request = new NextRequest('http://localhost/api/auth/staff-reset-password', {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          host: 'localhost',
          'content-type': 'application/json',
          'x-pospay-error-contract': '1',
          cookie: 'pospay_reset_token=' + token,
        },
        body: JSON.stringify({ newPassword: 'NewPassword123', tenantSlug: TENANT_SLUG }),
      })

      const env = jest.replaceProperty(process, 'env', { ...process.env, NEXT_PUBLIC_BASE_DOMAIN: 'pospay.test' })
      const response = await staffResetPasswordPost(request).finally(() => env.restore())
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ issue: { code: 'RESET_LINK_INVALID' } })
    })

    it('rejects a request without a token', async () => {
      const request = new NextRequest('http://localhost/api/auth/staff-reset-password', {
        method: 'POST',
        headers: { origin: 'http://localhost', 'content-type': 'application/json' },
        body: JSON.stringify({ newPassword: 'NewPassword123' }),
      })

      const response = await staffResetPasswordPost(request)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'Invalid or expired reset link. Please request a new one.',
      })
    })

    it.each([
      ['wrong tenant on localhost', 'http://localhost', 'pospay_reset_token', 'different-company'],
      ['missing tenant on localhost', 'http://localhost', 'pospay_reset_token', undefined],
      ['another public tenant host', 'https://evil.pospay.test', '__Host-pospay_reset_token', TENANT_SLUG],
      ['plain cookie on the public tenant host', 'https://acme.pospay.test', 'pospay_reset_token', TENANT_SLUG],
      ['wrong tenant on a Railway dev host', 'https://pospay-dev.up.railway.app', '__Host-pospay_reset_token', 'different-company'],
    ])('rejects %s and clears only the context cookie', async (_label, origin, cookieName, tenantSlug) => {
      const token = await signStaffResetToken(STAFF_USER_ID, STAFF_EMAIL)
      const request = new NextRequest(origin + '/api/auth/staff-reset-password', {
        method: 'POST',
        headers: {
          origin,
          host: new URL(origin).host,
          'content-type': 'application/json',
          'x-pospay-error-contract': '1',
          cookie: cookieName + '=' + token,
        },
        body: JSON.stringify({ newPassword: 'NewPassword123', tenantSlug }),
      })

      const env = jest.replaceProperty(process, 'env', { ...process.env, NEXT_PUBLIC_BASE_DOMAIN: /\.up\.railway\.app$|^http:\/\/(localhost|127\.0\.0\.1)/.test(origin) ? 'localhost' : 'pospay.test' })
      const response = await staffResetPasswordPost(request).finally(() => env.restore())
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ issue: { code: 'RESET_LINK_INVALID' } })
      expect(response.cookies.getAll()).toEqual([
        expect.objectContaining({
          name: origin.startsWith('https:') ? '__Host-pospay_reset_token' : 'pospay_reset_token',
          value: '', maxAge: 0,
        }),
      ])
    })

    it.each([
      ['sibling origin even with a matching referer', 'https://evil.pospay.test', 'https://acme.pospay.test/forgot-password', 'NewPassword123', 403],
      ['missing origin and referer', '', '', 'NewPassword123', 403],
      ['same public origin with a weak password', 'https://acme.pospay.test', '', 'weak', 400],
      ['same public referer with a weak password', '', 'https://acme.pospay.test/forgot-password', 'weak', 400],
    ])('protects the cookie for %s', async (_case, origin, referer, newPassword, status) => {
      const request = new NextRequest('http://0.0.0.0:3000/api/auth/staff-reset-password', {
        method: 'POST',
        headers: {
          host: 'acme.pospay.test',
          'content-type': 'application/json',
          cookie: '__Host-pospay_reset_token=invalid-cookie',
          ...(origin && { origin }),
          ...(referer && { referer }),
        },
        body: JSON.stringify({ newPassword }),
      })
      const previousBase = process.env.NEXT_PUBLIC_BASE_DOMAIN
      process.env.NEXT_PUBLIC_BASE_DOMAIN = 'pospay.test'
      try {
        const response = await staffResetPasswordPost(request)
        expect(response.status).toBe(status)
        expect(response.headers.get('set-cookie')).toBeNull()
      } finally {
        if (previousBase === undefined) delete process.env.NEXT_PUBLIC_BASE_DOMAIN
        else process.env.NEXT_PUBLIC_BASE_DOMAIN = previousBase
      }
    })

    test.each([
      { scenario: 'account password reset audience', audience: PASSWORD_RESET_AUDIENCE },
      { scenario: 'email verification audience', audience: EMAIL_VERIFICATION_AUDIENCE },
      { scenario: 'missing audience', audience: undefined },
    ])(
      'rejects token with $scenario with same status and body as invalid token without changing password',
      async ({ audience }) => {
        const invalidReq = new NextRequest('http://localhost/api/auth/staff-reset-password', {
          method: 'POST',
          headers: {
            origin: 'http://localhost',
            'content-type': 'application/json',
            'x-forwarded-for': '127.0.0.2',
            cookie: 'pospay_reset_token=not-a-valid-jwt',
          },
          body: JSON.stringify({ newPassword: 'NewPassword123' }),
        })
        const invalidRes = await staffResetPasswordPost(invalidReq)
        const invalidBody = await invalidRes.json()
        expect(invalidRes.cookies.get('pospay_reset_token')).toMatchObject({ value: '', path: '/', maxAge: 0 })

        const builder = new SignJWT({
          userId: STAFF_USER_ID,
          email: STAFF_EMAIL,
          tenantId: TENANT_1_ID,
          tenantSlug: TENANT_SLUG,
          purpose: 'staff-password-reset',
        }).setProtectedHeader({ alg: 'HS256' })

        if (audience) {
          builder.setAudience(audience)
        }

        const token = await builder
          .setIssuedAt()
          .setExpirationTime('1h')
          .sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET!))

        const req = new NextRequest('http://localhost/api/auth/staff-reset-password', {
          method: 'POST',
          headers: {
            origin: 'http://localhost',
            'content-type': 'application/json',
            'x-forwarded-for': '127.0.0.3',
          },
          body: JSON.stringify({ token, newPassword: 'NewPassword123' }),
        })

        const res = await staffResetPasswordPost(req)
        const body = await res.json()

        expect(res.status).toBe(invalidRes.status)
        expect(body).toEqual(invalidBody)

        const [userRow] = await testDb
          .select()
          .from(schema.users)
          .where(eq(schema.users.id, STAFF_USER_ID))

        expect(userRow.passwordHash).toBe(initialStaffHash)
        expect(userRow.passwordChangedAt?.toISOString()).toBe(
          INITIAL_PASSWORD_CHANGED_AT.toISOString()
        )
      }
    )
  })

  describe('POST /api/auth/staff-forgot-password', () => {
    const expectedUniformBody = {
      success: true,
      message: "If a staff account exists with that email, we've sent password reset instructions.",
    }

    test.each([
      {
        scenario: 'linked user returns uniform 200 response and sends account pointer email without staff token',
        email: LINKED_EMAIL,
        kind: 'linked' as const,
      },
      {
        scenario: 'staff-only user returns uniform 200 response and sends staff reset link email',
        email: STAFF_EMAIL,
        kind: 'staff' as const,
      },
      {
        scenario: 'unknown email returns uniform 200 response and sends no email',
        email: UNKNOWN_EMAIL,
        kind: 'unknown' as const,
      },
    ])('$scenario', async ({ email, kind }) => {
      const request = new NextRequest('http://localhost/api/auth/staff-forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: 'pospay_reset_token=old-link' },
        body: JSON.stringify({ email, tenantSlug: TENANT_SLUG }),
      })

      const response = await staffForgotPasswordPost(request)
      expect(response.cookies.get('pospay_reset_token')).toMatchObject({ value: '', maxAge: 0 })
      const json = await response.json()

      await runDeferredWork()

      expect(response.status).toBe(200)
      expect(json).toEqual(expectedUniformBody)

      if (kind === 'unknown') {
        expect(mockSendSystemEmail).not.toHaveBeenCalled()
        return
      }

      expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      const [emailPayload] = mockSendSystemEmail.mock.calls[0] as [
        { to: string; subject: string; text: string; html: string }
      ]

      expect(emailPayload.to).toBe(email)

      if (kind === 'linked') {
        expect(emailPayload.text).toContain('https://app.example.com/forgot-password')
        expect(emailPayload.html).toContain('https://app.example.com/forgot-password')
        expect(emailPayload.text).not.toContain(`/c/${TENANT_SLUG}/forgot-password`)
        expect(emailPayload.html).not.toContain(`/c/${TENANT_SLUG}/forgot-password`)
        expect(emailPayload.text).not.toContain('token=')
        expect(emailPayload.html).not.toContain('token=')
      } else {
        expect(emailPayload.text).toContain(
          `https://app.example.com/c/${TENANT_SLUG}/forgot-password?token=`
        )
        expect(emailPayload.html).toContain(
          `https://app.example.com/c/${TENANT_SLUG}/forgot-password?token=`
        )
      }
    })
  })

  describe('POST /api/auth/staff-forgot-password with two companies', () => {
    const expectedUniformBody = {
      success: true,
      message: "If a staff account exists with that email, we've sent password reset instructions.",
    }

    beforeEach(async () => {
      // Every case starts with an active second company.
      await testDb
        .update(schema.tenants)
        .set({ status: 'active' })
        .where(eq(schema.tenants.id, TENANT_2_ID))
    })

    test('the same address in two companies receives the instructions of its own company only', async () => {
      await testDb.insert(schema.users).values([
        {
          id: SHARED_USER_ID,
          tenantId: TENANT_1_ID,
          accountId: null,
          email: SHARED_EMAIL,
          passwordHash: initialStaffHash,
          passwordChangedAt: INITIAL_PASSWORD_CHANGED_AT,
          fullName: 'First Cashier',
          role: 'cashier',
          isActive: true,
        },
        {
          id: TENANT_2_USER_ID,
          tenantId: TENANT_2_ID,
          accountId: null,
          email: SHARED_EMAIL,
          passwordHash: initialStaffHash,
          passwordChangedAt: INITIAL_PASSWORD_CHANGED_AT,
          fullName: 'Second Cashier',
          role: 'cashier',
          isActive: true,
        },
      ])

      const first = await staffForgotPasswordPost(
        staffRecoveryRequest(SHARED_EMAIL, TENANT_SLUG)
      )
      const second = await staffForgotPasswordPost(
        staffRecoveryRequest(SHARED_EMAIL, TENANT_2_SLUG)
      )

      await runDeferredWork()

      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      expect(await first.json()).toEqual(expectedUniformBody)
      expect(await second.json()).toEqual(expectedUniformBody)

      expect(mockSendSystemEmail).toHaveBeenCalledTimes(2)

      const [firstPayload] = mockSendSystemEmail.mock.calls[0] as [
        { to: string; text: string; html: string }
      ]
      const [secondPayload] = mockSendSystemEmail.mock.calls[1] as [
        { to: string; text: string; html: string }
      ]

      expect(firstPayload.to).toBe(SHARED_EMAIL)
      expect(secondPayload.to).toBe(SHARED_EMAIL)

      expect(firstPayload.text).toContain(
        `https://app.example.com/c/${TENANT_SLUG}/forgot-password?token=`
      )
      expect(firstPayload.text).not.toContain(`/c/${TENANT_2_SLUG}/`)

      expect(secondPayload.text).toContain(
        `https://app.example.com/c/${TENANT_2_SLUG}/forgot-password?token=`
      )
      expect(secondPayload.text).not.toContain(`/c/${TENANT_SLUG}/`)

      // The token of each link names the member and the company of that
      // company, and it is only good for the recovery of a staff member.
      const firstClaims = await jwtVerify(tokenOf(firstPayload.text), signingKey(), {
        audience: STAFF_PASSWORD_RESET_AUDIENCE,
      })
      const secondClaims = await jwtVerify(tokenOf(secondPayload.text), signingKey(), {
        audience: STAFF_PASSWORD_RESET_AUDIENCE,
      })

      expect(firstClaims.payload.tenantId).toBe(TENANT_1_ID)
      expect(firstClaims.payload.userId).toBe(SHARED_USER_ID)
      expect(firstClaims.payload.aud).toBe(STAFF_PASSWORD_RESET_AUDIENCE)
      expect(firstClaims.payload.tenantId).not.toBe(TENANT_2_ID)
      expect(firstClaims.payload.userId).not.toBe(TENANT_2_USER_ID)

      expect(secondClaims.payload.tenantId).toBe(TENANT_2_ID)
      expect(secondClaims.payload.userId).toBe(TENANT_2_USER_ID)
      expect(secondClaims.payload.aud).toBe(STAFF_PASSWORD_RESET_AUDIENCE)
      expect(secondClaims.payload.tenantId).not.toBe(TENANT_1_ID)
      expect(secondClaims.payload.userId).not.toBe(SHARED_USER_ID)

      // The token of a company lives about one hour.
      expect(Number(firstClaims.payload.exp) - Number(firstClaims.payload.iat)).toBeCloseTo(
        3600,
        0,
      )
      expect(Number(secondClaims.payload.exp) - Number(secondClaims.payload.iat)).toBeCloseTo(
        3600,
        0,
      )
    })

    test('a member that is not active receives nothing', async () => {
      await testDb.insert(schema.users).values({
        id: INACTIVE_USER_ID,
        tenantId: TENANT_2_ID,
        accountId: null,
        email: INACTIVE_EMAIL,
        passwordHash: initialStaffHash,
        passwordChangedAt: INITIAL_PASSWORD_CHANGED_AT,
        fullName: 'Inactive Cashier',
        role: 'cashier',
        isActive: false,
      })

      const response = await staffForgotPasswordPost(
        staffRecoveryRequest(INACTIVE_EMAIL, TENANT_2_SLUG)
      )

      await runDeferredWork()

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(expectedUniformBody)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a company that is not active receives nothing', async () => {
      await testDb.insert(schema.users).values({
        id: TENANT_2_USER_ID,
        tenantId: TENANT_2_ID,
        accountId: null,
        email: SHARED_EMAIL,
        passwordHash: initialStaffHash,
        passwordChangedAt: INITIAL_PASSWORD_CHANGED_AT,
        fullName: 'Second Cashier',
        role: 'cashier',
        isActive: true,
      })

      await testDb
        .update(schema.tenants)
        .set({ status: 'suspended' })
        .where(eq(schema.tenants.id, TENANT_2_ID))

      const response = await staffForgotPasswordPost(
        staffRecoveryRequest(SHARED_EMAIL, TENANT_2_SLUG)
      )

      await runDeferredWork()

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(expectedUniformBody)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })
  })
})
