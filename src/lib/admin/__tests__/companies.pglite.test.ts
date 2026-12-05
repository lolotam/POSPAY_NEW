/** @jest-environment node */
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

import { listAdminCompanies } from '@/lib/admin/companies'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TIER_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_WITH_SUB_ID = '33333333-3333-4333-8333-333333333331'
const TENANT_WITHOUT_SUB_ID = '33333333-3333-4333-8333-333333333332'
const TENANT_OLDER_ID = '33333333-3333-4333-8333-333333333333'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'

describe('listAdminCompanies (PGlite)', () => {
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

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'billing-owner@example.com',
      passwordHash: 'hash',
      fullName: 'Billing Owner',
      phone: '+96550000099',
    })

    await testDb.insert(schema.pricingTiers).values({
      id: TIER_ID,
      name: 'standard',
      displayName: 'Standard',
      priceMonthly: '20.00',
      priceYearly: '200.00',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM subscriptions;
      DELETE FROM tenant_usage;
      DELETE FROM tenants;
      COMMIT;
    `)
  })

  it('returns an empty array when there are no tenants', async () => {
    const rows = await listAdminCompanies(testDb)
    expect(rows).toEqual([])
  })

  it('returns a tenant with its subscription fields and tenant plan fields', async () => {
    const planExpiresAt = new Date('2027-02-15T12:00:00.000Z')
    const trialEndsAt = new Date('2027-01-10T00:00:00.000Z')
    const currentPeriodEnd = new Date('2027-03-01T00:00:00.000Z')
    const createdAt = new Date('2026-11-01T08:30:00.000Z')

    await testDb.insert(schema.tenants).values({
      id: TENANT_WITH_SUB_ID,
      name: 'Alpha Trading',
      slug: 'alpha-trading',
      email: 'secret-contact@alpha.example',
      phone: '+96550001111',
      status: 'suspended',
      plan: 'standard',
      planExpiresAt,
      fileStorageCapOverrideBytes: 12_884_901_888,
      createdAt,
    })

    await testDb.insert(schema.subscriptions).values({
      id: SUBSCRIPTION_ID,
      tenantId: TENANT_WITH_SUB_ID,
      billingAccountId: ACCOUNT_ID,
      tierId: TIER_ID,
      status: 'past_due',
      trialEndsAt,
      currentPeriodEnd,
    })

    const rows = await listAdminCompanies(testDb)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({
      id: TENANT_WITH_SUB_ID,
      name: 'Alpha Trading',
      slug: 'alpha-trading',
      tenantStatus: 'suspended',
      plan: 'standard',
      planExpiresAt,
      createdAt,
      subscriptionStatus: 'past_due',
      trialEndsAt,
      currentPeriodEnd,
      fileStorageCapOverrideBytes: 12_884_901_888,
    })
  })

  it('returns a tenant without a subscription once with null subscription fields', async () => {
    await testDb.insert(schema.tenants).values({
      id: TENANT_WITHOUT_SUB_ID,
      name: 'Solo Shop',
      slug: 'solo-shop',
      email: 'solo@example.com',
      status: 'active',
      plan: 'trial',
    })

    const rows = await listAdminCompanies(testDb)
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(TENANT_WITHOUT_SUB_ID)
    expect(rows[0].subscriptionStatus).toBeNull()
    expect(rows[0].trialEndsAt).toBeNull()
    expect(rows[0].currentPeriodEnd).toBeNull()
  })

  it('orders rows newest createdAt first', async () => {
    const oldest = new Date('2026-01-01T00:00:00.000Z')
    const middle = new Date('2026-06-01T00:00:00.000Z')
    const newest = new Date('2026-11-15T00:00:00.000Z')

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_OLDER_ID,
        name: 'Oldest Co',
        slug: 'oldest-co',
        email: 'oldest@example.com',
        createdAt: oldest,
      },
      {
        id: TENANT_WITH_SUB_ID,
        name: 'Newest Co',
        slug: 'newest-co',
        email: 'newest@example.com',
        createdAt: newest,
      },
      {
        id: TENANT_WITHOUT_SUB_ID,
        name: 'Middle Co',
        slug: 'middle-co',
        email: 'middle@example.com',
        createdAt: middle,
      },
    ])

    const rows = await listAdminCompanies(testDb)
    expect(rows.map((row) => row.id)).toEqual([
      TENANT_WITH_SUB_ID,
      TENANT_WITHOUT_SUB_ID,
      TENANT_OLDER_ID,
    ])
  })

  it('exposes only the allowed projection keys and omits contact and billing columns', async () => {
    await testDb.insert(schema.tenants).values({
      id: TENANT_WITH_SUB_ID,
      name: 'Guarded Co',
      slug: 'guarded-co',
      email: 'private@guarded.example',
      phone: '+96550002222',
      address: 'Private Street 1',
      primaryOwnerId: ACCOUNT_ID,
    })

    const rows = await listAdminCompanies(testDb)
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        'id',
        'name',
        'slug',
        'tenantStatus',
        'plan',
        'planExpiresAt',
        'createdAt',
        'subscriptionStatus',
        'trialEndsAt',
        'currentPeriodEnd',
        'fileStorageCapOverrideBytes',
      ].sort()
    )
  })
})
