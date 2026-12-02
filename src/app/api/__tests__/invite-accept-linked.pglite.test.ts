/** @jest-environment node */
// AC7 sibling regression tests (F8B route audit 2026-12-01)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
import bcrypt from 'bcryptjs'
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

import { POST as acceptInvitePost } from '@/app/api/invites/[token]/accept/route'

const OWNER_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const LINKED_OWNER_ACCOUNT_ID = '11111111-1111-4111-8111-222222222222'
const TENANT_ID = '22222222-2222-4222-8222-111111111111'
const INVITEE_EMAIL = 'invitee@example.com'
const STRONG_PASSWORD = 'Str0ng!Passw0rd#2026'

async function seedInvite(token: string) {
  const [invite] = await testDb
    .insert(schema.staffInvites)
    .values({
      email: INVITEE_EMAIL,
      token,
      tenantAssignments: [{ tenantId: TENANT_ID, role: 'cashier' }],
      invitedBy: OWNER_ACCOUNT_ID,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      acceptedAt: null,
    })
    .returning()

  return invite
}

function callAcceptInvite(token: string, body: { fullName: string; password: string }) {
  return acceptInvitePost(
    new Request(`http://localhost/api/invites/${token}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token }) }
  )
}

describe('POST /api/invites/[token]/accept linked user guard (PGlite)', () => {
  let initialSeededHash: string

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

    initialSeededHash = await bcrypt.hash('SeededOldPass1!', 4)

    // Keep accounts free of INVITEE_EMAIL so the route reaches the tenant user check
    // instead of exiting early on the global account email lookup.
    await testDb.insert(schema.accounts).values([
      {
        id: OWNER_ACCOUNT_ID,
        email: 'owner@example.com',
        passwordHash: initialSeededHash,
        fullName: 'Company Owner',
        phone: '+94771111111',
        isActive: true,
      },
      {
        id: LINKED_OWNER_ACCOUNT_ID,
        email: 'owner-of-link@example.com',
        passwordHash: initialSeededHash,
        fullName: 'Linked Account Owner',
        phone: '+94772222222',
        isActive: true,
      },
    ])

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Owner Company',
      slug: 'owner-company',
      email: 't1@example.com',
      primaryOwnerId: OWNER_ACCOUNT_ID,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.staffInvites)
    await testDb.delete(schema.users)
  })

  it('refuses linked users row and leaves user and invite untouched', async () => {
    // Distinct 8-char prefix avoids the route's in-memory per-token rate limit across tests.
    const token = 'tok00001-invite-linked-user'
    const invite = await seedInvite(token)

    const [seededUser] = await testDb
      .insert(schema.users)
      .values({
        tenantId: TENANT_ID,
        accountId: LINKED_OWNER_ACCOUNT_ID,
        email: INVITEE_EMAIL,
        passwordHash: initialSeededHash,
        fullName: 'Old Name',
        role: 'manager',
        isActive: false,
      })
      .returning()

    const response = await callAcceptInvite(token, {
      fullName: 'New Name',
      password: STRONG_PASSWORD,
    })
    const body = (await response.json()) as { error?: string }

    expect(response.status).toBe(400)
    expect(body.error).toContain("We couldn't accept this invite")

    const [userRow] = await testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, seededUser.id))

    expect(userRow.passwordHash).toBe(initialSeededHash)
    expect(userRow.fullName).toBe('Old Name')
    expect(userRow.role).toBe('manager')
    expect(userRow.isActive).toBe(false)
    expect(userRow.accountId).toBe(LINKED_OWNER_ACCOUNT_ID)

    const [inviteRow] = await testDb
      .select()
      .from(schema.staffInvites)
      .where(eq(schema.staffInvites.id, invite.id))

    expect(inviteRow.acceptedAt).toBeNull()
  })

  it('reactivates staff-only inactive user and marks invite accepted', async () => {
    const token = 'tok00002-invite-staff-reactivate'
    const invite = await seedInvite(token)

    const [seededUser] = await testDb
      .insert(schema.users)
      .values({
        tenantId: TENANT_ID,
        accountId: null,
        email: INVITEE_EMAIL,
        passwordHash: initialSeededHash,
        fullName: 'Old Name',
        role: 'manager',
        isActive: false,
      })
      .returning()

    const response = await callAcceptInvite(token, {
      fullName: 'New Name',
      password: STRONG_PASSWORD,
    })

    expect(response.status).toBe(200)

    const [userRow] = await testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, seededUser.id))

    expect(userRow.isActive).toBe(true)
    expect(userRow.fullName).toBe('New Name')
    expect(userRow.role).toBe('cashier')
    expect(await bcrypt.compare(STRONG_PASSWORD, userRow.passwordHash)).toBe(true)

    const [inviteRow] = await testDb
      .select()
      .from(schema.staffInvites)
      .where(eq(schema.staffInvites.id, invite.id))

    expect(inviteRow.acceptedAt).not.toBeNull()
  })

  it('inserts brand-new staff user without account link and marks invite accepted', async () => {
    const token = 'tok00003-invite-brand-new'
    const invite = await seedInvite(token)

    const response = await callAcceptInvite(token, {
      fullName: 'New Name',
      password: STRONG_PASSWORD,
    })

    expect(response.status).toBe(200)

    const userRows = await testDb
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.email, INVITEE_EMAIL), eq(schema.users.tenantId, TENANT_ID)))

    expect(userRows).toHaveLength(1)
    expect(userRows[0].accountId).toBeNull()
    expect(userRows[0].isActive).toBe(true)
    expect(userRows[0].fullName).toBe('New Name')
    expect(userRows[0].role).toBe('cashier')
    expect(await bcrypt.compare(STRONG_PASSWORD, userRows[0].passwordHash)).toBe(true)

    const [inviteRow] = await testDb
      .select()
      .from(schema.staffInvites)
      .where(eq(schema.staffInvites.id, invite.id))

    expect(inviteRow.acceptedAt).not.toBeNull()
  })
})
