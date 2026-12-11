/** @jest-environment node */

/**
 * The phone number of the account behind PUT /api/account.
 *
 * A phone number belongs to one account only: an account that asks for a number
 * another account already has is refused. An account without a phone number (an
 * account created with Google has none) may keep it that way, and may also
 * clear a number it has.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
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

const ACCOUNT_A_ID = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B_ID = '22222222-2222-4222-8222-222222222222'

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
      getDbTransaction(cb)
    ),
  }
})

function getDbTransaction(cb: (tx: unknown) => Promise<unknown>) {
  return getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
}

let mockCurrentAccountId = ACCOUNT_A_ID

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({
    user: {
      accountId: mockCurrentAccountId,
      email: 'owner@example.com',
    },
  })),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { PUT as updateAccount } from '@/app/api/account/route'

function putRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/account', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the phone number of the account behind PUT /api/account (PGlite)', () => {
  beforeAll(async () => {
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
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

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
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCurrentAccountId = ACCOUNT_A_ID
    await testDb.delete(schema.accounts)

    // The account that signs in: a Google account, so it has no phone number.
    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_A_ID,
      email: 'owner@example.com',
      passwordHash: 'hash',
      fullName: 'Owner',
      phone: null,
    })

    // Another account that holds a phone number.
    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_B_ID,
      email: 'other@example.com',
      passwordHash: 'hash',
      fullName: 'Other Owner',
      phone: '+96550000001',
    })
  })

  it('refuses_a_phone_number_that_belongs_to_another_account', async () => {
    const response = await updateAccount(
      putRequest({ fullName: 'Owner', phone: '+96550000001' })
    )

    expect(response.status).toBe(400)

    const [account] = await testDb
      .select({ phone: schema.accounts.phone })
      .from(schema.accounts)
      .where(eq(schema.accounts.id, ACCOUNT_A_ID))
    expect(account?.phone).toBeNull()
  })

  it('accepts_a_phone_number_that_no_other_account_has', async () => {
    const response = await updateAccount(
      putRequest({ fullName: 'Owner', phone: '+96550000002' })
    )

    expect(response.status).toBe(200)

    const [account] = await testDb
      .select({ phone: schema.accounts.phone })
      .from(schema.accounts)
      .where(eq(schema.accounts.id, ACCOUNT_A_ID))
    expect(account?.phone).toBe('+96550000002')
  })

  it('clears_the_phone_number_of_an_account_that_has_one', async () => {
    mockCurrentAccountId = ACCOUNT_B_ID

    const response = await updateAccount(putRequest({ fullName: 'Other Owner', phone: null }))

    expect(response.status).toBe(200)

    const [account] = await testDb
      .select({ phone: schema.accounts.phone })
      .from(schema.accounts)
      .where(eq(schema.accounts.id, ACCOUNT_B_ID))
    expect(account?.phone).toBeNull()
  })
})
