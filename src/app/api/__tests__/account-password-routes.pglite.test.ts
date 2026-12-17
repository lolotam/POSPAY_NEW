/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'
// AC6 route wiring regression tests (F8B route audit 2026-12-01)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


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
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

const mockAccountAuth = jest.fn()
jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: () => mockAccountAuth(),
}))

jest.mock('@/lib/auth/session-manager', () => ({
  revokeAllSessions: jest.fn().mockResolvedValue(0),
}))

jest.mock('jose', () => ({
  jwtVerify: jest.fn(async (token: string, _key: unknown, options?: { audience?: string; algorithms?: string[] }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jsonwebtoken = require('jsonwebtoken') as typeof import('jsonwebtoken')
    const payload = jsonwebtoken.verify(token, process.env.NEXTAUTH_SECRET || '', {
      audience: options?.audience,
      algorithms: ['HS256'],
    })
    return { payload }
  }),
}))

import { PUT as changePasswordPut } from '@/app/api/account/password/route'
import { POST as resetPasswordPost } from '@/app/api/auth/reset-password/route'
import {
  EMAIL_VERIFICATION_AUDIENCE,
  PASSWORD_RESET_AUDIENCE,
  STAFF_PASSWORD_RESET_AUDIENCE,
} from '@/lib/auth/token-audience'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const TEST_SECRET = 'test-only-nextauth-secret-ac6'

describe('account password routes sync to linked users (PGlite)', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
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

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Test Company',
      slug: 'test-company',
      email: 'company@example.com',
    })
  }, 240_000)

  afterAll(async () => {
    if (originalSecret === undefined) {
      delete process.env.NEXTAUTH_SECRET
    } else {
      process.env.NEXTAUTH_SECRET = originalSecret
    }
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.users)
    await testDb.delete(schema.accountTenants)
    await testDb.delete(schema.accounts)
    await pglite.exec('DELETE FROM rate_limit_attempts')

    const initialHash = await bcrypt.hash('CurrentPass1', 4)

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: initialHash,
      fullName: 'Test Owner',
      phone: '+94771234567',
      isActive: true,
      passwordChangedAt: null,
    })

    await testDb.insert(schema.accountTenants).values({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_ID,
      role: 'owner',
      isOwner: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      accountId: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: initialHash,
      fullName: 'Test Owner',
      role: 'owner',
      passwordChangedAt: null,
    })
  })

  it('PUT /api/account/password updates account and syncs new hash and passwordChangedAt to linked user', async () => {
    mockAccountAuth.mockResolvedValue({
      user: {
        id: ACCOUNT_ID,
        accountId: ACCOUNT_ID,
        sessionToken: undefined,
      },
    })

    const request = new Request('http://localhost/api/account/password', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        currentPassword: 'CurrentPass1',
        newPassword: 'UpdatedPass2',
      }),
    })

    const response = await changePasswordPut(request)
    expect(response.status).toBe(200)

    const [accountRow] = await testDb.select().from(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_ID))
    const [userRow] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_ID))

    expect(await bcrypt.compare('UpdatedPass2', userRow.passwordHash)).toBe(true)
    expect(accountRow.passwordChangedAt).not.toBeNull()
    expect(userRow.passwordChangedAt?.getTime()).toBe(accountRow.passwordChangedAt?.getTime())
  })

  it.each(['body', 'localhost cookie', 'loopback cookie', 'public cookie', 'ignored public plain cookie'])(
    'POST /api/auth/reset-password with token from %s syncs the password and rejects replay',
    async (source) => {
      const token = jwt.sign(
        {
          accountId: ACCOUNT_ID,
          email: 'owner@example.com',
          purpose: 'password-reset',
        },
        TEST_SECRET,
        { expiresIn: '1h', audience: PASSWORD_RESET_AUDIENCE }
      )

      const publicHost = source === 'public cookie' || source === 'ignored public plain cookie'
      const origin = publicHost ? 'https://app.pospay.test'
        : source === 'loopback cookie' ? 'http://127.0.0.1:3000' : 'http://localhost'
      const cookieName = source === 'public cookie' ? '__Host-pospay_reset_token' : 'pospay_reset_token'
      const firstReq = new NextRequest(origin + '/api/auth/reset-password', {
        method: 'POST',
        headers: {
          origin,
          host: new URL(origin).host,
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
          ...(publicHost && { 'x-forwarded-proto': 'http' }),
          ...(source !== 'body' && { cookie: cookieName + '=' + token }),
        },
        body: JSON.stringify({
          ...(source === 'body' && { token }),
          ...(source === 'public cookie' && { token: 'ignored-body-token' }),
          newPassword: 'ResetPass123',
        }),
      })

      const env = jest.replaceProperty(process, 'env', { ...process.env, NEXT_PUBLIC_BASE_DOMAIN: 'pospay.test' })
      const firstRes = await resetPasswordPost(firstReq).finally(() => env.restore())
      const expectedName = publicHost ? '__Host-pospay_reset_token' : 'pospay_reset_token'
      expect(firstRes.cookies.getAll()).toEqual([
        expect.objectContaining({ name: expectedName, value: '', path: '/', maxAge: 0, secure: publicHost }),
      ])
      if (source === 'ignored public plain cookie') {
        expect(firstRes.status).toBe(400)
        expect(await firstRes.json()).toEqual({ error: 'Invalid or expired reset link. Please request a new one.' })
        return
      }
      expect(firstRes.status).toBe(200)

      const [afterFirstReset] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_ID))
      expect(await bcrypt.compare('ResetPass123', afterFirstReset.passwordHash)).toBe(true)

      const sentinelHash = 'sentinel-hash-before-replay'
      await testDb
        .update(schema.users)
        .set({ passwordHash: sentinelHash })
        .where(eq(schema.users.id, USER_ID))

      const replayReq = new NextRequest('http://localhost/api/auth/reset-password', {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
        },
        body: JSON.stringify({
          token,
          newPassword: 'ReplayPass999',
        }),
      })

      const replayRes = await resetPasswordPost(replayReq)
      expect(replayRes.status).toBeGreaterThanOrEqual(400)

      const [afterReplay] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_ID))
      expect(afterReplay.passwordHash).toBe(sentinelHash)
    }
  )

  it('POST /api/auth/reset-password rejects a request without a token', async () => {
    const request = new NextRequest('http://localhost/api/auth/reset-password', {
      method: 'POST',
      headers: { origin: 'http://localhost', 'content-type': 'application/json' },
      body: JSON.stringify({ newPassword: 'ResetPass123' }),
    })

    const response = await resetPasswordPost(request)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'Invalid or expired reset link. Please request a new one.',
    })
  })

  it.each([
    ['sibling origin even with a matching referer', 'https://evil.pospay.test', 'https://app.pospay.test/forgot-password', 'NewPassword123', 403],
    ['missing origin and referer', '', '', 'NewPassword123', 403],
    ['same public origin with a weak password', 'https://app.pospay.test', '', 'weak', 400],
    ['same public referer with a weak password', '', 'https://app.pospay.test/forgot-password', 'weak', 400],
  ])('protects the cookie for %s', async (_case, origin, referer, newPassword, status) => {
    const request = new NextRequest('http://0.0.0.0:3000/api/auth/reset-password', {
      method: 'POST',
      headers: {
        host: 'app.pospay.test',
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
      const response = await resetPasswordPost(request)
      expect(response.status).toBe(status)
      expect(response.headers.get('set-cookie')).toBeNull()
    } finally {
      if (previousBase === undefined) delete process.env.NEXT_PUBLIC_BASE_DOMAIN
      else process.env.NEXT_PUBLIC_BASE_DOMAIN = previousBase
    }
  })

  test.each([
    { scenario: 'staff reset audience', audience: STAFF_PASSWORD_RESET_AUDIENCE },
    { scenario: 'email verification audience', audience: EMAIL_VERIFICATION_AUDIENCE },
    { scenario: 'missing audience', audience: undefined },
  ])(
    'POST /api/auth/reset-password rejects token with $scenario without changing password',
    async ({ audience }) => {
      const [beforeAccount] = await testDb
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, ACCOUNT_ID))
      const [beforeUser] = await testDb
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, USER_ID))

      const invalidReq = new NextRequest('http://localhost/api/auth/reset-password', {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.11',
          cookie: 'pospay_reset_token=not-a-valid-jwt',
        },
        body: JSON.stringify({
          newPassword: 'ResetPass123',
        }),
      })
      const invalidRes = await resetPasswordPost(invalidReq)
      const invalidBody = await invalidRes.json()
      expect(invalidRes.cookies.get('pospay_reset_token')).toMatchObject({ value: '', path: '/', maxAge: 0 })

      const token = jwt.sign(
        {
          accountId: ACCOUNT_ID,
          email: 'owner@example.com',
          purpose: 'password-reset',
        },
        TEST_SECRET,
        audience ? { expiresIn: '1h', audience } : { expiresIn: '1h' }
      )

      const req = new NextRequest('http://localhost/api/auth/reset-password', {
        method: 'POST',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.12',
        },
        body: JSON.stringify({
          token,
          newPassword: 'ResetPass123',
        }),
      })

      const res = await resetPasswordPost(req)
      const body = await res.json()

      expect(res.status).toBe(invalidRes.status)
      expect(body).toEqual(invalidBody)

      const [afterAccount] = await testDb
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, ACCOUNT_ID))
      const [afterUser] = await testDb
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, USER_ID))

      expect(afterAccount.passwordHash).toBe(beforeAccount.passwordHash)
      expect(afterUser.passwordHash).toBe(beforeUser.passwordHash)
    }
  )
})
