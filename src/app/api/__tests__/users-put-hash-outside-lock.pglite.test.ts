/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})
// USERS-PUT-BCRYPT (2026-12-19): PUT must hash the password before the
// transaction locks the row, not while the FOR UPDATE lock is held.
process.env.TZ = 'UTC'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'


type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let fakeClient: ReturnType<typeof makeFakeClient>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

// The type of the client comes from the literal itself (like the linked
// account suite), so nothing here widens or narrows the result of pglite.
function makeFakeClient(target: PGliteType) {
  return {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params =
        values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

      const res = await target.query(text, params, {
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
const TENANT_1_ID = '22222222-2222-4222-8222-111111111111'
const OWNER_USER_ID = '33333333-3333-4333-8333-000000000001'
const STAFF_USER_ID = '33333333-3333-4333-8333-222222222222'

describe('PUT /api/users/[id] password hash outside the row lock (PGlite)', () => {
  let initialStaffHash: string

  beforeAll(async () => {
    pglite = createReplayPglite()

    fakeClient = makeFakeClient(pglite)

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

    initialStaffHash = await bcrypt.hash('StaffOldPass1', 4)

    await testDb.insert(schema.accounts).values([
      {
        id: OWNER_ACCOUNT_ID,
        email: 'owner@example.com',
        passwordHash: initialStaffHash,
        fullName: 'Company Owner',
        phone: '+94771111111',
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
        passwordHash: initialStaffHash,
        fullName: 'Company Owner',
        role: 'owner',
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

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('valid password change hashes before the locked select and stores a verifiable hash', async () => {
    const querySpy = jest.spyOn(fakeClient, 'query')
    // jest.spyOn calls through to the real bcrypt by default, so the stored
    // hash stays verifiable while the call order is recorded.
    const hashSpy = jest.spyOn(bcrypt, 'hash')

    const request = new NextRequest(`http://localhost/api/users/${STAFF_USER_ID}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'NewPassword123' }),
    })

    const response = await updateUserPut(request, {
      params: Promise.resolve({ id: STAFF_USER_ID }),
    })

    expect(response.status).toBe(200)
    expect(hashSpy).toHaveBeenCalledTimes(1)

    const lockCallIndex = querySpy.mock.calls.findIndex(([arg]) => {
      const text = typeof arg === 'string' ? arg : arg.text
      return /for\s+update/i.test(text)
    })
    expect(lockCallIndex).toBeGreaterThan(-1)
    expect(hashSpy.mock.invocationCallOrder[0]).toBeLessThan(
      querySpy.mock.invocationCallOrder[lockCallIndex]
    )

    const [userRow] = await testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, STAFF_USER_ID))
    expect(await bcrypt.compare('NewPassword123', userRow.passwordHash)).toBe(true)
  })

  test('weak password returns the validation refusal and leaves the row unchanged', async () => {
    const hashSpy = jest.spyOn(bcrypt, 'hash')

    const request = new NextRequest(`http://localhost/api/users/${STAFF_USER_ID}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'short' }),
    })

    const response = await updateUserPut(request, {
      params: Promise.resolve({ id: STAFF_USER_ID }),
    })

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.error).toBe('Validation failed')
    expect(body.details).toEqual(
      expect.arrayContaining([
        { field: 'password', message: 'Password must be at least 8 characters long' },
      ])
    )
    expect(hashSpy).not.toHaveBeenCalled()

    const [userRow] = await testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, STAFF_USER_ID))
    expect(userRow.fullName).toBe('Staff Original')
    expect(userRow.passwordHash).toBe(initialStaffHash)
  })

  test('no password in the body never calls bcrypt.hash', async () => {
    const hashSpy = jest.spyOn(bcrypt, 'hash')

    const request = new NextRequest(`http://localhost/api/users/${STAFF_USER_ID}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fullName: 'Renamed Staff' }),
    })

    const response = await updateUserPut(request, {
      params: Promise.resolve({ id: STAFF_USER_ID }),
    })

    expect(response.status).toBe(200)
    expect(hashSpy).not.toHaveBeenCalled()

    const [userRow] = await testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, STAFF_USER_ID))
    expect(userRow.fullName).toBe('Renamed Staff')
    expect(userRow.passwordHash).toBe(initialStaffHash)
  })
})
