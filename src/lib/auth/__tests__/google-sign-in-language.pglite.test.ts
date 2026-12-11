/** @jest-environment node */

/**
 * The language of the account behind a Google sign-in (src/lib/auth/google-sign-in.ts).
 *
 * A Google account created on the first sign-in saves the language of the
 * visit, so an explicit English choice stays saved even when the cookie does
 * not reach the company host later on. An account that already exists keeps
 * the language it has: signing in or linking Google never overwrites a stored
 * preference (QA-026).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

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
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
  }
})

import { signInWithGoogle } from '@/lib/auth/google-sign-in'

const GOOGLE_EMAIL = 'google-visitor@example.com'
const GOOGLE_ACCOUNT_ID = 'google-sub-1'

describe('the language of an account behind a Google sign-in (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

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

    testDb = drizzle(fakeClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await testDb.delete(schema.accounts)
  })

  async function storedLanguage(email: string): Promise<string | undefined> {
    const [row] = await testDb
      .select({ language: schema.accounts.language })
      .from(schema.accounts)
      .where(eq(schema.accounts.email, email))
    return row?.language
  }

  it.each([
    { label: 'English', cookie: 'en', expected: 'en' },
    { label: 'Arabic', cookie: 'ar', expected: 'ar' },
    { label: 'no cookie at all', cookie: undefined, expected: 'ar' },
    { label: 'an unsupported cookie', cookie: 'fr', expected: 'ar' },
  ])(
    'saves $expected for a Google account created with $label',
    async ({ cookie, expected }) => {
      const result = await signInWithGoogle({
        email: GOOGLE_EMAIL,
        name: 'Google Visitor',
        providerAccountId: GOOGLE_ACCOUNT_ID,
        localeCookieValue: cookie,
      })

      expect(result.ok).toBe(true)
      expect(await storedLanguage(GOOGLE_EMAIL)).toBe(expected)
    }
  )

  it.each([
    {
      label: 'an account that already signs in with Google',
      stored: 'en',
      cookie: 'ar',
      googleId: 'google-existing',
      emailVerified: true,
    },
    {
      label: 'an account being linked to Google for the first time',
      stored: 'ar',
      cookie: 'en',
      googleId: null,
      emailVerified: true,
    },
    {
      label: 'an unverified account being linked to Google',
      stored: 'en',
      cookie: 'ar',
      googleId: null,
      emailVerified: false,
    },
  ])(
    'google_sign_in_preserves_existing_account_language: $label',
    async ({ stored, cookie, googleId, emailVerified }) => {
      await testDb.insert(schema.accounts).values({
        email: GOOGLE_EMAIL,
        passwordHash: 'hash',
        fullName: 'Existing Owner',
        phone: '+97360000201',
        language: stored,
        googleId,
        emailVerified,
      })

      const result = await signInWithGoogle({
        email: GOOGLE_EMAIL,
        name: 'Google Visitor',
        providerAccountId: GOOGLE_ACCOUNT_ID,
        localeCookieValue: cookie,
      })

      expect(result.ok).toBe(true)
      expect(await storedLanguage(GOOGLE_EMAIL)).toBe(stored)

      // The sign-in itself still did its job: the account is linked to Google, and an
      // unverified account loses the password set at registration.
      const [linked] = await testDb
        .select({ googleId: schema.accounts.googleId, passwordHash: schema.accounts.passwordHash })
        .from(schema.accounts)
        .where(eq(schema.accounts.email, GOOGLE_EMAIL))
      expect(linked?.googleId).toBe(googleId ?? GOOGLE_ACCOUNT_ID)
      if (!emailVerified && googleId === null) {
        expect(linked?.passwordHash).toBe('')
      }
    }
  )

  it('refuses a deactivated account without touching it', async () => {
    await testDb.insert(schema.accounts).values({
      email: GOOGLE_EMAIL,
      passwordHash: 'hash',
      fullName: 'Deactivated Owner',
      phone: '+97360000202',
      language: 'en',
      isActive: false,
    })

    const result = await signInWithGoogle({
      email: GOOGLE_EMAIL,
      name: 'Google Visitor',
      providerAccountId: GOOGLE_ACCOUNT_ID,
      localeCookieValue: 'ar',
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('deactivated')
    }

    const [row] = await testDb
      .select({ googleId: schema.accounts.googleId, language: schema.accounts.language })
      .from(schema.accounts)
      .where(eq(schema.accounts.email, GOOGLE_EMAIL))
    expect(row?.googleId).toBeNull()
    expect(row?.language).toBe('en')
  })
})
