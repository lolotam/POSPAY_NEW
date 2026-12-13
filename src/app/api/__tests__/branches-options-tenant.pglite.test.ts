/** @jest-environment node */

/**
 * Station 2.7d (review round 1, P2-8): the read of the branches of the
 * register carries the zone of every branch.
 *
 * The receipt of a sale prints the day and the hour of the branch the sale
 * happened at, so the register has to know the zone of its branches. The read
 * answers the branches of the company of the session only, with the explicit
 * predicate of the tenant: the rows of another company never come out.
 *
 * The suite replaces `withTenant` with a plain callback, so RLS never applies
 * here: a read that is not scoped by the tenant answers the branches of the
 * other company.
 */

jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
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
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0]),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { GET as getBranchOptions } from '@/app/api/branches/options/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const ACTIVITY_A_ID = '44444444-4444-4444-8444-44444444444a'
const ACTIVITY_B_ID = '55555555-5555-4555-8555-55555555555b'
const BRANCH_A_ID = '66666666-6666-4666-8666-66666666666a'
const BRANCH_B_ID = '77777777-7777-4777-8777-77777777777b'

function buildSession(tenantId: string) {
  return {
    user: {
      id: '88888888-8888-4888-8888-888888888888',
      email: 'owner@example.com',
      name: 'Owner',
      // The cashier of the register: the read of the branches is the read of
      // the people who work on the register.
      role: 'cashier',
      tenantId,
      tenantSlug: tenantId === TENANT_A_ID ? 'tenant-a' : 'tenant-b',
      tenantName: tenantId === TENANT_A_ID ? 'Tenant A' : 'Tenant B',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

describe('The read of the branches of the register (PGlite, review round 1, P2-8)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )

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

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Primary Owner',
      phone: '+15550000001',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'Tenant A Store',
        slug: 'tenant-a-store',
        email: 'a@example.com',
        primaryOwnerId: ACCOUNT_ID,
        currency: 'KWD',
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B Store',
        slug: 'tenant-b-store',
        email: 'b@example.com',
        primaryOwnerId: ACCOUNT_ID,
        currency: 'KWD',
      },
    ])

    await testDb.insert(schema.activities).values([
      {
        id: ACTIVITY_A_ID,
        tenantId: TENANT_A_ID,
        name: 'Retail A',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACTIVITY_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Retail B',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
    ])

    // The branch of the other company is inserted first, so a read that is not
    // scoped by the tenant answers it.
    await testDb.insert(schema.branches).values([
      {
        id: BRANCH_B_ID,
        tenantId: TENANT_B_ID,
        activityId: ACTIVITY_B_ID,
        name: 'Branch of B',
        code: 'B-MAIN',
        timezone: 'Europe/Paris',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_A_ID,
        tenantId: TENANT_A_ID,
        activityId: ACTIVITY_A_ID,
        name: 'Branch of A',
        code: 'A-MAIN',
        timezone: 'Asia/Kuwait',
        isDefault: true,
        isActive: true,
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('answers the branches of the company of the session, with the zone of every branch', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const response = await getBranchOptions()

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toHaveLength(1)
    expect(body[0].id).toBe(BRANCH_A_ID)
    // The zone of the branch travels with it: the receipt of a sale prints the
    // day and the hour of the branch the sale happened at.
    expect(body[0].timezone).toBe('Asia/Kuwait')
    // The branch of the other company never comes out.
    expect(body.some((row: { id: string }) => row.id === BRANCH_B_ID)).toBe(false)
  })

  it.each(['waiter', 'dealer_sales'])('supplies receipt time zones to a %s within the tenant', async (role) => {
    const session = buildSession(TENANT_A_ID)
    mockAuthWithCompany.mockResolvedValue({ ...session, user: { ...session.user, role, isOwner: false } })
    const response = await getBranchOptions(new NextRequest('http://localhost/api/branches/options?includeInactive=true'))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([expect.objectContaining({ id: BRANCH_A_ID, timezone: 'Asia/Kuwait' })])
  })

  it('answers the branches of the other company to the other company only', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B_ID))

    const response = await getBranchOptions()

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toHaveLength(1)
    expect(body[0].id).toBe(BRANCH_B_ID)
    expect(body[0].timezone).toBe('Europe/Paris')
    expect(body.some((row: { id: string }) => row.id === BRANCH_A_ID)).toBe(false)
  })
})
