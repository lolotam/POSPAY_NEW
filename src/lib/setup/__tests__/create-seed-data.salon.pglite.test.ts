/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createSeedData, type SetupWizardData } from '@/lib/setup/create-seed-data'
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

const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'
const TENANT_ID = '55555555-5555-4555-8555-555555555555'

/** The setup writers refuse a NULL branch link, so a seeded company needs its
 * default activity and default branch (station 1.7). */
async function seedDefaultHierarchy(tenantId: string, tenantName: string) {
  const [activity] = await testDb
    .insert(schema.activities)
    .values({
      tenantId,
      name: 'salon',
      businessType: 'salon',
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

describe('salon seed data (PGlite)', () => {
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
          command: text.trim().split(/\s+/)?.[0]?.toUpperCase() ?? '',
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
      email: 'salon-owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Salon Owner',
      phone: '+94770000002',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Salon Test',
      slug: 'salon-test',
      email: 'salon@example.com',
      primaryOwnerId: ACCOUNT_ID,
      businessType: 'salon',
    })
    await seedDefaultHierarchy(TENANT_ID, 'Salon Test')

    const wizardData: SetupWizardData = {
      coaTemplate: 'numbered',
      selectedCategories: [],
      paymentMethods: ['cash'],
      posProfileName: 'Default POS',
      receiptFormat: '80mm',
    }

    await testDb.transaction((tx) =>
      createSeedData(tx, TENANT_ID, 'salon', wizardData, DEFAULT_CURRENCY_CODE)
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('seeds the salon service categories', async () => {
    const rows = await testDb
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.tenantId, TENANT_ID))

    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        'Hair Services',
        'Colour & Treatment',
        'Styling & Blow-dry',
        'Nail Care',
        'Skin & Facial',
      ])
    )
  })

  it('seeds the sample services without stock tracking', async () => {
    const rows = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.tenantId, TENANT_ID))

    expect(rows.map((row) => row.name).sort()).toEqual([
      'Blow-dry',
      'Colour',
      'Facial',
      'Haircut',
      'Manicure',
      'Pedicure',
    ])

    for (const row of rows) {
      expect(row.trackStock).toBe(false)
      expect(row.trackBatches).toBe(false)
      expect(row.trackSerialNumbers).toBe(false)
      expect(row.isActive).toBe(true)
    }
  })

  it('puts every service in its service category', async () => {
    const categories = await testDb
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.tenantId, TENANT_ID))
    const nameById = new Map(categories.map((category) => [category.id, category.name]))

    const items = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.tenantId, TENANT_ID))

    const categoryOfService: Record<string, string | undefined> = {}
    for (const item of items) {
      categoryOfService[item.name] = item.categoryId ? nameById.get(item.categoryId) : undefined
    }

    expect(categoryOfService).toEqual({
      Haircut: 'Hair Services',
      Colour: 'Colour & Treatment',
      'Blow-dry': 'Styling & Blow-dry',
      Manicure: 'Nail Care',
      Pedicure: 'Nail Care',
      Facial: 'Skin & Facial',
    })
  })

  it('seeds the retail chart of accounts plus the service revenue account', async () => {
    const rows = await testDb
      .select()
      .from(schema.chartOfAccounts)
      .where(eq(schema.chartOfAccounts.tenantId, TENANT_ID))

    const byName = new Map(rows.map((row) => [row.name, row]))
    expect(byName.get('Sales Revenue')).toBeDefined()
    expect(byName.get('Service Revenue')?.accountNumber).toBe('4210')
  })
})
