/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})
// AC7 sibling regression tests (F8B route audit 2026-12-01)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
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

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

const mockAuthWithCompany = jest.fn()
jest.mock('@/lib/auth', () => ({
  authWithCompany: () => mockAuthWithCompany(),
}))

import { PUT as updateUserPut } from '@/app/api/users/[id]/route'

const OWNER_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const LINKED_ACCOUNT_ID = '11111111-1111-4111-8111-333333333333'
const TENANT_1_ID = '22222222-2222-4222-8222-111111111111'
const OWNER_USER_ID = '33333333-3333-4333-8333-000000000001'
const LINKED_USER_ID = '33333333-3333-4333-8333-111111111111'
const STAFF_USER_ID = '33333333-3333-4333-8333-222222222222'

describe('PUT /api/users/[id] linked account password guard (PGlite)', () => {
  let initialLinkedHash: string
  let initialStaffHash: string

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
        email: 'linked-admin@example.com',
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
        slug: 'owner-company',
        email: 't1@example.com',
        primaryOwnerId: OWNER_ACCOUNT_ID,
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
    await testDb.delete(schema.users)

    await testDb.insert(schema.users).values([
      {
        id: OWNER_USER_ID,
        tenantId: TENANT_1_ID,
        accountId: OWNER_ACCOUNT_ID,
        email: 'owner@example.com',
        passwordHash: initialLinkedHash,
        fullName: 'Company Owner',
        role: 'owner',
      },
      {
        id: LINKED_USER_ID,
        tenantId: TENANT_1_ID,
        accountId: LINKED_ACCOUNT_ID,
        email: 'linked-admin@example.com',
        passwordHash: initialLinkedHash,
        fullName: 'Linked Original',
        role: 'manager',
      },
      {
        id: STAFF_USER_ID,
        tenantId: TENANT_1_ID,
        accountId: null,
        email: 'staff-cashier@example.com',
        passwordHash: initialStaffHash,
        fullName: 'Staff Original',
        role: 'cashier',
      },
    ])

    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: OWNER_USER_ID,
        tenantId: TENANT_1_ID,
        role: 'owner',
        email: 'owner@example.com',
        name: 'Company Owner',
      },
    })
  })

  test.each([
    {
      scenario: 'linked user with password and fullName returns 400 and writes nothing',
      userId: LINKED_USER_ID,
      body: { password: 'NewPassword123', fullName: 'Changed Name' },
      expectedStatus: 400,
      expectedFullName: 'Linked Original',
      expectedNewPassword: null as string | null,
      expectOriginalHashUnchanged: true,
    },
    {
      scenario: 'linked user with fullName only returns 200 and updates fullName while keeping hash unchanged',
      userId: LINKED_USER_ID,
      body: { fullName: 'Renamed Linked' },
      expectedStatus: 200,
      expectedFullName: 'Renamed Linked',
      expectedNewPassword: null as string | null,
      expectOriginalHashUnchanged: true,
    },
    {
      scenario: 'staff-only user with password returns 200 and stores verifiable hash',
      userId: STAFF_USER_ID,
      body: { password: 'NewPassword123' },
      expectedStatus: 200,
      expectedFullName: 'Staff Original',
      expectedNewPassword: 'NewPassword123',
      expectOriginalHashUnchanged: false,
    },
  ])(
    '$scenario',
    async ({
      userId,
      body,
      expectedStatus,
      expectedFullName,
      expectedNewPassword,
      expectOriginalHashUnchanged,
    }) => {
      const request = new NextRequest(`http://localhost/api/users/${userId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

      const response = await updateUserPut(request, {
        params: Promise.resolve({ id: userId }),
      })

      expect(response.status).toBe(expectedStatus)

      const [userRow] = await testDb
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, userId))

      expect(userRow.fullName).toBe(expectedFullName)

      if (expectedNewPassword) {
        expect(await bcrypt.compare(expectedNewPassword, userRow.passwordHash)).toBe(true)
      }

      if (expectOriginalHashUnchanged) {
        const expectedHash = userId === LINKED_USER_ID ? initialLinkedHash : initialStaffHash
        expect(userRow.passwordHash).toBe(expectedHash)
      }
    }
  )
})
