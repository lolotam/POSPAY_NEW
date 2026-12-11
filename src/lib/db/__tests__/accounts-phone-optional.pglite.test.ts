/** @jest-environment node */

/**
 * The phone number of an account (src/lib/db/schema.ts).
 *
 * The phone number of an account is optional: an account created with Google
 * has none. The partial unique index on the column keeps a phone number
 * belonging to one account only, while accounts without one are free.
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

describe('the phone number of an account (PGlite)', () => {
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

  it('refuses_a_second_account_with_the_same_non_empty_phone_number', async () => {
    await testDb.insert(schema.accounts).values({
      email: 'first@example.com',
      passwordHash: 'hash',
      fullName: 'First Owner',
      phone: '+96550000001',
    })

    await expect(
      testDb.insert(schema.accounts).values({
        email: 'second@example.com',
        passwordHash: 'hash',
        fullName: 'Second Owner',
        phone: '+96550000001',
      })
    ).rejects.toThrow()
  })

  it('accepts_two_accounts_without_a_phone_number', async () => {
    await testDb.insert(schema.accounts).values({
      email: 'first@example.com',
      passwordHash: 'hash',
      fullName: 'First Owner',
      phone: null,
    })
    await testDb.insert(schema.accounts).values({
      email: 'second@example.com',
      passwordHash: 'hash',
      fullName: 'Second Owner',
      phone: null,
    })

    const rows = await testDb
      .select({ email: schema.accounts.email, phone: schema.accounts.phone })
      .from(schema.accounts)
      .orderBy(schema.accounts.email)

    expect(rows).toEqual([
      { email: 'first@example.com', phone: null },
      { email: 'second@example.com', phone: null },
    ])
  })
})
