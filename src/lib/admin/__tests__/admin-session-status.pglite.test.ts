/** @jest-environment node */
// SC7 regression tests (F8B route audit 2026-12-01)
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

const SESSION_TOKEN = 'test-admin-session-token-sc7'
const mockCookieGet = jest.fn((name: string) =>
  name === 'admin_session' ? { value: SESSION_TOKEN } : undefined
)
const mockCookieSet = jest.fn()
const mockCookieDelete = jest.fn()

jest.mock('next/headers', () => ({
  cookies: jest.fn(async () => ({
    get: mockCookieGet,
    set: mockCookieSet,
    delete: mockCookieDelete,
  })),
  headers: jest.fn(async () => new Headers()),
}))

import {
  hashAdminSessionToken,
  validateAdminSession,
  validateAdminSessionWithRefresh,
} from '@/lib/admin/session'

const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const ADMIN_SESSION_ID = '22222222-2222-4222-8222-222222222222'

describe('super admin session status checks (PGlite)', () => {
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
    mockCookieGet.mockImplementation((name: string) =>
      name === 'admin_session' ? { value: SESSION_TOKEN } : undefined
    )

    await testDb.delete(schema.adminSessions)
    await testDb.delete(schema.superAdmins)

    const now = new Date()
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000)

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'admin@example.com',
      passwordHash: 'admin-hash',
      fullName: 'Super Admin',
      isActive: true,
      lockedUntil: null,
    })

    await testDb.insert(schema.adminSessions).values({
      id: ADMIN_SESSION_ID,
      superAdminId: SUPER_ADMIN_ID,
      sessionToken: hashAdminSessionToken(SESSION_TOKEN),
      lastActivityAt: now,
      expiresAt,
    })
  })

  test.each([
    { label: 'validateAdminSession', validate: validateAdminSession },
    { label: 'validateAdminSessionWithRefresh', validate: validateAdminSessionWithRefresh },
  ])('active unlocked super admin keeps open session ($label)', async ({ validate }) => {
    const session = await validate()
    expect(session).not.toBeNull()
    expect(session?.superAdminId).toBe(SUPER_ADMIN_ID)
    expect(session?.sessionToken).toBe(hashAdminSessionToken(SESSION_TOKEN))
  })

  it('deactivated super admin loses an open session (read-only leaves row; refresh deletes row)', async () => {
    await testDb
      .update(schema.superAdmins)
      .set({ isActive: false })
      .where(eq(schema.superAdmins.id, SUPER_ADMIN_ID))

    const readOnlyResult = await validateAdminSession()
    expect(readOnlyResult).toBeNull()

    const rowsAfterReadOnly = await testDb
      .select()
      .from(schema.adminSessions)
      .where(eq(schema.adminSessions.id, ADMIN_SESSION_ID))
    expect(rowsAfterReadOnly).toHaveLength(1)

    const refreshResult = await validateAdminSessionWithRefresh()
    expect(refreshResult).toBeNull()

    const rowsAfterRefresh = await testDb
      .select()
      .from(schema.adminSessions)
      .where(eq(schema.adminSessions.id, ADMIN_SESSION_ID))
    expect(rowsAfterRefresh).toHaveLength(0)
  })

  test.each([
    { label: 'validateAdminSession', validate: validateAdminSession },
    { label: 'validateAdminSessionWithRefresh', validate: validateAdminSessionWithRefresh },
  ])('locked super admin with future lockedUntil loses open session ($label)', async ({ validate }) => {
    const futureLock = new Date(Date.now() + 10 * 60 * 1000)
    await testDb
      .update(schema.superAdmins)
      .set({ lockedUntil: futureLock })
      .where(eq(schema.superAdmins.id, SUPER_ADMIN_ID))

    const session = await validate()
    expect(session).toBeNull()
  })

  it('super admin with past lockedUntil retains open session on validateAdminSession', async () => {
    const pastLock = new Date(Date.now() - 10 * 60 * 1000)
    await testDb
      .update(schema.superAdmins)
      .set({ lockedUntil: pastLock })
      .where(eq(schema.superAdmins.id, SUPER_ADMIN_ID))

    const session = await validateAdminSession()
    expect(session).not.toBeNull()
    expect(session?.superAdminId).toBe(SUPER_ADMIN_ID)
  })
})
