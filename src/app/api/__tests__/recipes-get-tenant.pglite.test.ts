/** @jest-environment node */

// Station 2.7 (review round 1, P2-7): the read of one recipe carries the
// explicit condition of the tenant.
//
// The route reads inside `withTenant`, but the query filtered by the id of the
// recipe only, so the isolation of a recipe of another company relied on RLS
// alone. This suite replaces `withTenant` with a plain callback, so RLS never
// applies here: a read that is not scoped by the tenant answers the recipe of
// the other company.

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

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { GET as getRecipe } from '@/app/api/recipes/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const RECIPE_A_ID = '44444444-4444-4444-8444-44444444444a'
const RECIPE_B_ID = '55555555-5555-4555-8555-55555555555b'

function buildSession(tenantId: string) {
  return {
    user: {
      id: '66666666-6666-4666-8666-666666666666',
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId,
      tenantSlug: tenantId === TENANT_A_ID ? 'tenant-a' : 'tenant-b',
      tenantName: tenantId === TENANT_A_ID ? 'Tenant A' : 'Tenant B',
      businessType: 'restaurant',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

describe('The read of one recipe is scoped to the tenant (PGlite, review round 1, P2-7)', () => {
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
        name: 'Tenant A Restaurant',
        slug: 'tenant-a-restaurant',
        email: 'a@example.com',
        primaryOwnerId: ACCOUNT_ID,
        currency: 'KWD',
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B Restaurant',
        slug: 'tenant-b-restaurant',
        email: 'b@example.com',
        primaryOwnerId: ACCOUNT_ID,
        currency: 'KWD',
      },
    ])

    // The recipe of the other company is inserted first, so a read that is not
    // scoped by the tenant answers it.
    await testDb.insert(schema.recipes).values([
      {
        id: RECIPE_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Recipe of B',
        yieldQuantity: '1.00',
        yieldUnit: 'portion',
      },
      {
        id: RECIPE_A_ID,
        tenantId: TENANT_A_ID,
        name: 'Recipe of A',
        yieldQuantity: '1.00',
        yieldUnit: 'portion',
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

  it('answers 404 for the recipe of another company', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const request = new NextRequest(`http://localhost/api/recipes/${RECIPE_B_ID}`)
    const response = await getRecipe(request, {
      params: Promise.resolve({ id: RECIPE_B_ID }),
    })

    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body).toEqual({ error: 'Recipe not found' })
  })

  it('answers the recipe of the company of the session', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A_ID))

    const request = new NextRequest(`http://localhost/api/recipes/${RECIPE_A_ID}`)
    const response = await getRecipe(request, {
      params: Promise.resolve({ id: RECIPE_A_ID }),
    })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.name).toBe('Recipe of A')
  })
})
