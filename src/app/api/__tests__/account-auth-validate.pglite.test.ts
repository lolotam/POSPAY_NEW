/** @jest-environment node */
// PB4 regression tests (F8B route audit 2026-12-01)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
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

const mockAccountAuth = jest.fn()
jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: () => mockAccountAuth(),
}))

import { GET as validateGet } from '@/app/api/account-auth/validate/route'

const ACTIVE_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const INACTIVE_ACCOUNT_ID = '11111111-1111-4111-8111-222222222222'

describe('GET /api/account-auth/validate session & account status checks (PGlite)', () => {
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
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.accounts)

    await testDb.insert(schema.accounts).values([
      {
        id: ACTIVE_ACCOUNT_ID,
        email: 'active@example.com',
        passwordHash: 'hash-active',
        fullName: 'Active User',
        phone: '+94771111111',
        isActive: true,
        lastActiveAt: new Date(),
      },
      {
        id: INACTIVE_ACCOUNT_ID,
        email: 'inactive@example.com',
        passwordHash: 'hash-inactive',
        fullName: 'Inactive User',
        phone: '+94772222222',
        isActive: false,
        lastActiveAt: new Date(),
      },
    ])
  })

  test.each([
    {
      label: 'blanked invalidated session',
      session: { user: { id: '', accountId: null } },
      expectedStatus: 401,
      expectedBody: { valid: false, reason: 'Session has no account context' },
    },
    {
      label: 'deactivated account session',
      session: { user: { id: INACTIVE_ACCOUNT_ID, accountId: INACTIVE_ACCOUNT_ID } },
      expectedStatus: 401,
      expectedBody: { valid: false, reason: 'Account deactivated' },
    },
    {
      label: 'active account with recent activity',
      session: { user: { id: ACTIVE_ACCOUNT_ID, accountId: ACTIVE_ACCOUNT_ID } },
      expectedStatus: 200,
      expectedBody: { valid: true },
    },
  ])('returns $expectedStatus for $label', async ({ session, expectedStatus, expectedBody }) => {
    mockAccountAuth.mockResolvedValue(session)

    const response = await validateGet()
    const body = await response.json()

    expect(response.status).toBe(expectedStatus)
    expect(body).toEqual(expectedBody)
  })
})
