/** @jest-environment node */
// SC3 regression tests: admin session tokens are stored as sha256 hex hashes
process.env.TZ = 'UTC'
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

const cookieStore = new Map<string, string>()

const mockCookieGet = jest.fn((name: string) => {
  const value = cookieStore.get(name)
  return value !== undefined ? { value } : undefined
})

const mockCookieSet = jest.fn((name: string, value: string) => {
  cookieStore.set(name, value)
})

const mockCookieDelete = jest.fn((name: string) => {
  cookieStore.delete(name)
})

jest.mock('next/headers', () => ({
  cookies: jest.fn(async () => ({
    get: mockCookieGet,
    set: mockCookieSet,
    delete: mockCookieDelete,
  })),
  headers: jest.fn(async () => new Headers()),
}))

import {
  createAdminSession,
  destroyAdminSession,
  hashAdminSessionToken,
  validateAdminSession,
} from '@/lib/admin/session'

const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111'

describe('admin session token hashing (SC3, PGlite)', () => {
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
    cookieStore.clear()

    await testDb.delete(schema.adminSessions)
    await testDb.delete(schema.superAdmins)

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'admin@example.com',
      passwordHash: 'admin-hash',
      fullName: 'Super Admin',
      isActive: true,
      lockedUntil: null,
    })
  })

  it('createAdminSession stores a sha256 hex hash in DB and sets cookie to the raw token', async () => {
    const rawToken = await createAdminSession(SUPER_ADMIN_ID)

    const rawRows = await testDb
      .select()
      .from(schema.adminSessions)
      .where(eq(schema.adminSessions.sessionToken, rawToken))
    expect(rawRows).toHaveLength(0)

    const allRows = await testDb
      .select()
      .from(schema.adminSessions)
      .where(eq(schema.adminSessions.superAdminId, SUPER_ADMIN_ID))
    expect(allRows).toHaveLength(1)

    const storedToken = allRows[0].sessionToken
    expect(storedToken).toBe(hashAdminSessionToken(rawToken))
    expect(storedToken).toMatch(/^[0-9a-f]{64}$/)
    expect(cookieStore.get('admin_session')).toBe(rawToken)
  })

  it('round trip: validateAdminSession returns the session after createAdminSession', async () => {
    await createAdminSession(SUPER_ADMIN_ID)

    const session = await validateAdminSession()
    expect(session).not.toBeNull()
    expect(session?.superAdminId).toBe(SUPER_ADMIN_ID)
  })

  it('a cookie carrying the stored hash value itself does not validate', async () => {
    await createAdminSession(SUPER_ADMIN_ID)

    const [row] = await testDb
      .select()
      .from(schema.adminSessions)
      .where(eq(schema.adminSessions.superAdminId, SUPER_ADMIN_ID))
    expect(row).toBeDefined()

    cookieStore.set('admin_session', row.sessionToken)

    const session = await validateAdminSession()
    expect(session).toBeNull()
  })

  it('destroyAdminSession() with raw cookie present deletes the session row', async () => {
    await createAdminSession(SUPER_ADMIN_ID)

    await destroyAdminSession()

    const rows = await testDb
      .select()
      .from(schema.adminSessions)
      .where(eq(schema.adminSessions.superAdminId, SUPER_ADMIN_ID))
    expect(rows).toHaveLength(0)
    expect(cookieStore.get('admin_session')).toBeUndefined()
  })
})
