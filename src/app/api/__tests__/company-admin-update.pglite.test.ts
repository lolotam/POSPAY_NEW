/** @jest-environment node */
// AC7 regression tests (F8B route audit 2026-12-01)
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

const mockAccountAuth = jest.fn()
jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: () => mockAccountAuth(),
}))

import { PUT as updateAdminPut } from '@/app/api/account/companies/[id]/admins/[userId]/route'

const OWNER_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_OWNER_ACCOUNT_ID = '11111111-1111-4111-8111-222222222222'
const LINKED_ACCOUNT_ID = '11111111-1111-4111-8111-333333333333'
const TENANT_1_ID = '22222222-2222-4222-8222-111111111111'
const TENANT_2_ID = '22222222-2222-4222-8222-222222222222'
const LINKED_USER_ID = '33333333-3333-4333-8333-111111111111'
const STAFF_USER_ID = '33333333-3333-4333-8333-222222222222'

describe('PUT /api/account/companies/[id]/admins/[userId] (PGlite)', () => {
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
        id: OTHER_OWNER_ACCOUNT_ID,
        email: 'other-owner@example.com',
        passwordHash: initialLinkedHash,
        fullName: 'Other Owner',
        phone: '+94772222222',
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
      {
        id: TENANT_2_ID,
        name: 'Other Company',
        slug: 'other-company',
        email: 't2@example.com',
        primaryOwnerId: OTHER_OWNER_ACCOUNT_ID,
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

    mockAccountAuth.mockResolvedValue({
      user: {
        id: OWNER_ACCOUNT_ID,
        accountId: OWNER_ACCOUNT_ID,
      },
    })
  })

  test.each([
    {
      scenario: 'rejects password update for linked user and writes nothing',
      companyId: TENANT_1_ID,
      userId: LINKED_USER_ID,
      body: { password: 'NewPassword123', fullName: 'Changed' },
      expectedStatus: 400,
      expectedFullName: 'Linked Original',
      expectedNewPassword: null as string | null,
      expectOriginalHashUnchanged: true,
    },
    {
      scenario: 'updates password for staff-only user and stores verifiable hash',
      companyId: TENANT_1_ID,
      userId: STAFF_USER_ID,
      body: { password: 'NewPassword123' },
      expectedStatus: 200,
      expectedFullName: 'Staff Original',
      expectedNewPassword: 'NewPassword123',
      expectOriginalHashUnchanged: false,
    },
    {
      scenario: 'updates fullName for linked user when no password is sent',
      companyId: TENANT_1_ID,
      userId: LINKED_USER_ID,
      body: { fullName: 'Renamed' },
      expectedStatus: 200,
      expectedFullName: 'Renamed',
      expectedNewPassword: null as string | null,
      expectOriginalHashUnchanged: true,
    },
    {
      scenario: 'returns 404 when URL company id belongs to another owner',
      companyId: TENANT_2_ID,
      userId: LINKED_USER_ID,
      body: { fullName: 'Cross Tenant Attempt' },
      expectedStatus: 404,
      expectedFullName: 'Linked Original',
      expectedNewPassword: null as string | null,
      expectOriginalHashUnchanged: true,
    },
  ])(
    '$scenario',
    async ({
      companyId,
      userId,
      body,
      expectedStatus,
      expectedFullName,
      expectedNewPassword,
      expectOriginalHashUnchanged,
    }) => {
      const request = new NextRequest(
        `http://localhost/api/account/companies/${companyId}/admins/${userId}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      )

      const response = await updateAdminPut(request, {
        params: Promise.resolve({ id: companyId, userId }),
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
