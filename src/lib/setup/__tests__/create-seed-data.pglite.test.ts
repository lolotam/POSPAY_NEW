/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import {
  createMinimalDefaults,
  createSeedData,
  type SetupWizardData,
} from '@/lib/setup/create-seed-data'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'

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

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_MINIMAL_ID = '22222222-2222-4222-8222-222222222221'
const TENANT_SEED_ID = '22222222-2222-4222-8222-222222222222'

/**
 * The setup writers refuse a NULL branch link, so a seeded company needs its
 * default activity and default branch (station 1.7).
 */
async function seedDefaultHierarchy(tenantId: string, tenantName: string) {
  const [activity] = await testDb
    .insert(schema.activities)
    .values({
      tenantId,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    .returning()

  await testDb.insert(schema.branches).values({
    tenantId,
    activityId: activity.id,
    name: tenantName,
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })
}

describe('create-seed-data default Basic salary component (PGlite)', () => {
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
          rowMode === 'array' ? { rowMode: 'array' } : undefined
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
      fullName: 'Seed Owner',
      phone: '+94770000001',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('createMinimalDefaults seeds the default Basic earning salary component', async () => {
    await testDb.insert(schema.tenants).values({
      id: TENANT_MINIMAL_ID,
      name: 'Minimal Defaults Store',
      slug: 'minimal-defaults-store',
      email: 'minimal@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })
    await seedDefaultHierarchy(TENANT_MINIMAL_ID, 'Minimal Defaults Store')

    await testDb.transaction((tx) =>
      createMinimalDefaults(tx, TENANT_MINIMAL_ID, 'retail', DEFAULT_CURRENCY_CODE)
    )

    const rows = await testDb
      .select()
      .from(schema.salaryComponents)
      .where(eq(schema.salaryComponents.tenantId, TENANT_MINIMAL_ID))

    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('Basic')
    expect(rows[0].abbreviation).toBe('BASIC')
    expect(rows[0].componentType).toBe('earning')
    expect(rows[0].formulaExpression).toBe('base')
    expect(rows[0].isActive).toBe(true)
  })

  it('createSeedData seeds the default Basic earning salary component', async () => {
    await testDb.insert(schema.tenants).values({
      id: TENANT_SEED_ID,
      name: 'Full Seed Store',
      slug: 'full-seed-store',
      email: 'seed@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })
    await seedDefaultHierarchy(TENANT_SEED_ID, 'Full Seed Store')

    const minimalWizardData: SetupWizardData = {
      coaTemplate: 'numbered',
      selectedCategories: [],
      paymentMethods: ['cash'],
      posProfileName: 'Default POS',
      receiptFormat: '80mm',
    }

    await testDb.transaction((tx) =>
      createSeedData(tx, TENANT_SEED_ID, 'retail', minimalWizardData, DEFAULT_CURRENCY_CODE)
    )

    const rows = await testDb
      .select()
      .from(schema.salaryComponents)
      .where(eq(schema.salaryComponents.tenantId, TENANT_SEED_ID))

    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('Basic')
    expect(rows[0].abbreviation).toBe('BASIC')
    expect(rows[0].componentType).toBe('earning')
    expect(rows[0].formulaExpression).toBe('base')
    expect(rows[0].isActive).toBe(true)
  })

  it('both setup paths assign the owner to the default warehouse', async () => {
    const cases = [
      { tenantId: '22222222-2222-4222-8222-2222222222b1', slug: 'owner-wh-minimal', ownerId: '33333333-3333-4333-8333-3333333333b1', minimal: true },
      { tenantId: '22222222-2222-4222-8222-2222222222b2', slug: 'owner-wh-seed', ownerId: '33333333-3333-4333-8333-3333333333b2', minimal: false },
    ]
    for (const c of cases) {
      await testDb.insert(schema.tenants).values({ id: c.tenantId, name: c.slug, slug: c.slug, email: `${c.slug}@example.com`, primaryOwnerId: ACCOUNT_ID })
      await seedDefaultHierarchy(c.tenantId, c.slug)
      await testDb.insert(schema.users).values({ id: c.ownerId, tenantId: c.tenantId, email: `${c.slug}-owner@example.com`, passwordHash: 'h', fullName: 'Owner', role: 'owner' })

      await testDb.transaction((tx) =>
        c.minimal
          ? createMinimalDefaults(tx, c.tenantId, 'retail', DEFAULT_CURRENCY_CODE, c.ownerId)
          : createSeedData(
              tx, c.tenantId, 'retail',
              { coaTemplate: 'numbered', selectedCategories: [], paymentMethods: ['cash'], posProfileName: 'Default POS', receiptFormat: '80mm' },
              DEFAULT_CURRENCY_CODE, c.ownerId,
            ),
      )

      const [defaultWarehouse] = await testDb.select().from(schema.warehouses)
        .where(eq(schema.warehouses.tenantId, c.tenantId))
      const assignments = await testDb.select().from(schema.userWarehouses)
        .where(eq(schema.userWarehouses.tenantId, c.tenantId))

      expect(defaultWarehouse.isDefault).toBe(true)
      expect(assignments.map((row) => [row.userId, row.warehouseId, row.isActive])).toEqual([
        [c.ownerId, defaultWarehouse.id, true],
      ])
    }
  })

  it('gives warehouses whose codes come from the same name start distinct codes', async () => {
    const tenantId = '22222222-2222-4222-8222-2222222222b3'
    await testDb.insert(schema.tenants).values({ id: tenantId, name: 'Two WH', slug: 'two-wh', email: 'two-wh@example.com', primaryOwnerId: ACCOUNT_ID })
    await seedDefaultHierarchy(tenantId, 'two-wh')

    await testDb.transaction((tx) =>
      createSeedData(tx, tenantId, 'retail', {
        coaTemplate: 'numbered', selectedCategories: [], paymentMethods: ['cash'], posProfileName: 'Default POS', receiptFormat: '80mm',
        warehouses: [{ name: 'Warehouse A', code: '', isDefault: true }, { name: 'Warehouse B', code: '', isDefault: false }, { name: 'Warehouse C', code: '', isDefault: false }],
      }, DEFAULT_CURRENCY_CODE),
    )

    const rows = await testDb.select({ name: schema.warehouses.name, code: schema.warehouses.code })
      .from(schema.warehouses).where(eq(schema.warehouses.tenantId, tenantId))
    expect(rows.map((row) => [row.name, row.code]).sort()).toEqual([
      ['Warehouse A', 'WARE'], ['Warehouse B', 'WARE-2'], ['Warehouse C', 'WARE-3'],
    ])
  })

  it('keeps a given code for its warehouse when a name before it would make the same code', async () => {
    const tenantId = '22222222-2222-4222-8222-2222222222b4'
    await testDb.insert(schema.tenants).values({ id: tenantId, name: 'Given code', slug: 'given-code', email: 'given-code@example.com', primaryOwnerId: ACCOUNT_ID })
    await seedDefaultHierarchy(tenantId, 'given-code')

    await testDb.transaction((tx) =>
      createSeedData(tx, tenantId, 'retail', {
        coaTemplate: 'numbered', selectedCategories: [], paymentMethods: ['cash'], posProfileName: 'Default POS', receiptFormat: '80mm',
        warehouses: [{ name: 'Warehouse A', code: '', isDefault: true }, { name: 'Ware Store', code: 'ware', isDefault: false }],
      }, DEFAULT_CURRENCY_CODE),
    )

    const rows = await testDb.select({ name: schema.warehouses.name, code: schema.warehouses.code })
      .from(schema.warehouses).where(eq(schema.warehouses.tenantId, tenantId))
    expect(rows.map((row) => [row.name, row.code]).sort()).toEqual([
      ['Ware Store', 'ware'], ['Warehouse A', 'WARE-2'],
    ])
  })

  // The setup route refuses a fiscal year that is not a real period before it
  // reaches the seed. The seed refuses it as well, so a company never ends
  // its setup without the fiscal year it asked for.
  it('createSeedData refuses a fiscal year that is not a real period', async () => {
    const tenantId = '22222222-2222-4222-8222-222222222223'
    await testDb.insert(schema.tenants).values({
      id: tenantId,
      name: 'Fiscal Year Store',
      slug: 'fiscal-year-store',
      email: 'fiscal-year@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })
    await seedDefaultHierarchy(tenantId, 'Fiscal Year Store')

    const wizardData: SetupWizardData = {
      coaTemplate: 'numbered',
      selectedCategories: [],
      paymentMethods: ['cash'],
      posProfileName: 'Default POS',
      receiptFormat: '80mm',
      fiscalYearStart: '2026-02-30',
      fiscalYearEnd: '2026-12-31',
    }

    await expect(
      testDb.transaction((tx) =>
        createSeedData(tx, tenantId, 'retail', wizardData, DEFAULT_CURRENCY_CODE)
      )
    ).rejects.toThrow(/fiscal year/i)

    // The company is left without a fiscal year rather than with a wrong one.
    const years = await testDb
      .select()
      .from(schema.fiscalYears)
      .where(eq(schema.fiscalYears.tenantId, tenantId))
    expect(years).toHaveLength(0)
  })
})
