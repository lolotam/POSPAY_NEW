/** @jest-environment node */

/**
 * The phone number of an account behind a Google sign-in (src/lib/auth/google-sign-in.ts).
 *
 * A Google account has no phone number, so it is stored as NULL. Two Google
 * accounts may live side by side: with the phone stored as an empty string the
 * unique constraint of the column refused the second one.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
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

describe('the phone number of an account behind a Google sign-in (PGlite)', () => {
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

  it('two Google sign-ups with different emails both succeed and both store no phone number', async () => {
    const first = await signInWithGoogle({
      email: 'first-google@example.com',
      name: 'First Google Visitor',
      providerAccountId: 'google-sub-first',
    })
    const second = await signInWithGoogle({
      email: 'second-google@example.com',
      name: 'Second Google Visitor',
      providerAccountId: 'google-sub-second',
    })

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)

    const rows = await testDb
      .select({ email: schema.accounts.email, phone: schema.accounts.phone })
      .from(schema.accounts)
      .orderBy(schema.accounts.email)

    expect(rows).toEqual([
      { email: 'first-google@example.com', phone: null },
      { email: 'second-google@example.com', phone: null },
    ])
  })
})
