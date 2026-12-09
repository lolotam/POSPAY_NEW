/** @jest-environment node */
// PB10 regression tests: /api/register verificationToken audience enforcement
process.env.TZ = 'UTC'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import jwt from 'jsonwebtoken'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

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
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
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

import { POST as registerPost } from '@/app/api/register/route'
import {
  EMAIL_VERIFICATION_AUDIENCE,
  PASSWORD_RESET_AUDIENCE,
} from '@/lib/auth/token-audience'

const TEST_SECRET = 'test-only-nextauth-secret-register-aud'

describe('POST /api/register verificationToken audience (PGlite)', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    pglite = new PGlite()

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
    await testDb.delete(schema.accounts)
    await pglite.exec('DELETE FROM rate_limit_attempts')
  })

  test.each([
    {
      scenario: 'correct email-verification audience marks emailVerified true',
      email: 'verified-user@example.com',
      phone: '+94771112233',
      audience: EMAIL_VERIFICATION_AUDIENCE,
      expectedVerified: true,
    },
    {
      scenario: 'wrong audience creates account with emailVerified false',
      email: 'wrong-aud-user@example.com',
      phone: '+94771112244',
      audience: PASSWORD_RESET_AUDIENCE,
      expectedVerified: false,
    },
    {
      scenario: 'missing audience creates account with emailVerified false',
      email: 'no-aud-user@example.com',
      phone: '+94771112255',
      audience: undefined,
      expectedVerified: false,
    },
  ])('$scenario', async ({ email, phone, audience, expectedVerified }) => {
    const verificationToken = jwt.sign(
      { email, verified: true },
      TEST_SECRET,
      audience ? { expiresIn: '1h', audience } : { expiresIn: '1h' }
    )

    const req = new NextRequest('http://localhost/api/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.50',
      },
      body: JSON.stringify({
        fullName: 'Register Test User',
        email,
        password: 'StrongPassword123',
        country: 'KW',
        phone,
        verificationToken,
        tosAcceptedAt: new Date().toISOString(),
      }),
    })

    const res = await registerPost(req)
    expect(res.status).toBe(200)

    const [stored] = await testDb
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.email, email))

    expect(stored).toBeDefined()
    expect(stored.emailVerified).toBe(expectedVerified)
  })
})

describe('POST /api/register stores the visitor language (PGlite)', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    // The other suite closes its database when it ends, so this one opens its own.
    pglite = new PGlite()
    {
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
        const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
        const statements = rawSql
          .split('--> statement-breakpoint')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
        for (const piece of statements) {
          await pglite.exec(piece)
        }
      }
      testDb = drizzle(fakeClient as never, { schema })
    }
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
    await testDb.delete(schema.accounts)
    await pglite.exec('DELETE FROM rate_limit_attempts')
  })

  async function register(email: string, phone: string, ip: string, cookie?: string) {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    }
    if (cookie) headers.cookie = cookie

    const req = new NextRequest('http://localhost/api/register', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fullName: 'Language Test User',
        email,
        password: 'StrongPassword123',
        country: 'KW',
        phone,
        tosAcceptedAt: new Date().toISOString(),
      }),
    })

    const res = await registerPost(req)
    expect(res.status).toBe(200)

    const [stored] = await testDb
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.email, email))
    return stored
  }

  it('stores Arabic when the visitor has no language cookie', async () => {
    const stored = await register('no-cookie@example.com', '+94771110001', '203.0.113.61')
    expect(stored.language).toBe('ar')
  })

  it('stores the language of a supported cookie', async () => {
    const stored = await register('english-cookie@example.com', '+94771110002', '203.0.113.62', 'pp_locale=en')
    expect(stored.language).toBe('en')
  })

  it('stores Arabic for an unsupported cookie value', async () => {
    const stored = await register('french-cookie@example.com', '+94771110003', '203.0.113.63', 'pp_locale=fr')
    expect(stored.language).toBe('ar')
  })

  it('leaves the language of an existing account alone', async () => {
    await testDb.insert(schema.accounts).values({
      email: 'existing@example.com',
      passwordHash: 'hash',
      fullName: 'Existing User',
      phone: '+94771110004',
      country: 'KW',
      currency: 'KWD',
      language: 'en',
    })

    await register('new-visitor@example.com', '+94771110005', '203.0.113.64')

    const [existing] = await testDb
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.email, 'existing@example.com'))
    expect(existing.language).toBe('en')
  })
})
