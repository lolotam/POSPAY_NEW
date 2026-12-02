/** @jest-environment node */
// AC8 regression tests (F8B route audit, fixed 2026-12-02)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq, isNull } from 'drizzle-orm'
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
  accountAuth: (...args: unknown[]) => mockAccountAuth(...args),
}))

import { POST as createInvitePost } from '@/app/api/account/invites/route'

const OWNER_A_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_B_ACCOUNT_ID = '11111111-1111-4111-8111-222222222222'
const TENANT_A_ID = '22222222-2222-4222-8222-111111111111'
const TENANT_B_ID = '22222222-2222-4222-8222-222222222222'
const INVITED_EMAIL = 'shared@example.com'

function callCreateInvite(
  accountId: string,
  email: string,
  tenantAssignments: Array<{ tenantId: string; role: string }>
) {
  mockAccountAuth.mockResolvedValue({ user: { accountId } })

  return createInvitePost(
    new NextRequest('http://localhost/api/account/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, tenantAssignments }),
    })
  )
}

describe('POST /api/account/invites tenant-scoped duplicate check (PGlite)', () => {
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

    const passwordHash = await bcrypt.hash('SeededOldPass1!', 4)

    await testDb.insert(schema.accounts).values([
      {
        id: OWNER_A_ACCOUNT_ID,
        email: 'owner-a@example.com',
        passwordHash,
        fullName: 'Owner A',
        phone: '+94771111111',
        isActive: true,
      },
      {
        id: OWNER_B_ACCOUNT_ID,
        email: 'owner-b@example.com',
        passwordHash,
        fullName: 'Owner B',
        phone: '+94772222222',
        isActive: true,
      },
    ])

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'Company A',
        slug: 'company-a',
        email: 'company-a@example.com',
        primaryOwnerId: OWNER_A_ACCOUNT_ID,
      },
      {
        id: TENANT_B_ID,
        name: 'Company B',
        slug: 'company-b',
        email: 'company-b@example.com',
        primaryOwnerId: OWNER_B_ACCOUNT_ID,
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
    await testDb.delete(schema.staffInvites)

    await testDb.insert(schema.staffInvites).values({
      email: INVITED_EMAIL,
      token: 'seeded-pending-invite-token',
      tenantAssignments: [{ tenantId: TENANT_A_ID, role: 'cashier' }],
      invitedBy: OWNER_A_ACCOUNT_ID,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      acceptedAt: null,
    })
  })

  it('allows owner B to invite shared@example.com to tenant B when owner A has a pending invite for tenant A', async () => {
    const response = await callCreateInvite(OWNER_B_ACCOUNT_ID, INVITED_EMAIL, [
      { tenantId: TENANT_B_ID, role: 'cashier' },
    ])
    const rawBody = await response.text()

    expect(response.status).toBe(201)
    expect(rawBody).not.toContain(TENANT_A_ID)
    expect(rawBody.toLowerCase()).not.toContain('active')

    const pendingRows = await testDb
      .select()
      .from(schema.staffInvites)
      .where(isNull(schema.staffInvites.acceptedAt))

    const rowsForEmail = pendingRows.filter((row) => row.email === INVITED_EMAIL)
    expect(rowsForEmail).toHaveLength(2)
  })

  it.each([
    {
      scenario: 'exact lowercase email',
      email: INVITED_EMAIL,
    },
    {
      scenario: 'upper-case email (normalised)',
      email: 'SHARED@example.com',
    },
  ])(
    'refuses owner A inviting $scenario to tenant A when a pending invite already exists for tenant A',
    async ({ email }) => {
      const response = await callCreateInvite(OWNER_A_ACCOUNT_ID, email, [
        { tenantId: TENANT_A_ID, role: 'cashier' },
      ])
      const body = (await response.json()) as { error?: string }

      expect(response.status).toBe(400)
      expect(body.error).toBe('An active invite already exists for this email')

      const rows = await testDb
        .select()
        .from(schema.staffInvites)
        .where(eq(schema.staffInvites.email, INVITED_EMAIL))

      const tenantARows = rows.filter((row) =>
        (row.tenantAssignments as Array<{ tenantId: string }>).some(
          (assignment) => assignment.tenantId === TENANT_A_ID
        )
      )
      expect(tenantARows).toHaveLength(1)
    }
  )

  it('allows owner A to invite shared@example.com to tenant A when the existing invite is expired', async () => {
    await testDb
      .update(schema.staffInvites)
      .set({ expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000) })
      .where(eq(schema.staffInvites.email, INVITED_EMAIL))

    const response = await callCreateInvite(OWNER_A_ACCOUNT_ID, INVITED_EMAIL, [
      { tenantId: TENANT_A_ID, role: 'cashier' },
    ])

    expect(response.status).toBe(201)

    const rows = await testDb
      .select()
      .from(schema.staffInvites)
      .where(eq(schema.staffInvites.email, INVITED_EMAIL))

    expect(rows).toHaveLength(2)
  })
})
