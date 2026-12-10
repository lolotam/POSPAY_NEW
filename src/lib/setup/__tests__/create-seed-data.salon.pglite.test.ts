/** @jest-environment node */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createSeedData, type SetupWizardData } from '@/lib/setup/create-seed-data'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'
const SALON_TENANT_ID = '55555555-5555-4555-8555-555555555555'
const RETAIL_TENANT_ID = '66666666-6666-4666-8666-666666666666'
const SALON_SPACING_TENANT_ID = '77777777-7777-4777-8777-777777777777'

/** The setup writers refuse a NULL branch link, so a seeded company needs its
 * default activity and default branch (station 1.7). */
async function seedDefaultHierarchy(
  tenantId: string,
  tenantName: string,
  businessType: 'retail' | 'salon'
) {
  const [activity] = await testDb
    .insert(schema.activities)
    .values({
      tenantId,
      name: businessType,
      businessType,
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

function wizardData(selectedCategories: string[]): SetupWizardData {
  return {
    coaTemplate: 'numbered',
    selectedCategories,
    paymentMethods: ['cash'],
    posProfileName: 'Default POS',
    receiptFormat: '80mm',
  }
}

describe('salon seed data (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    const pool = pgliteAsPool(pglite)
    const client = await pool.connect()
    testDb = drizzle(client as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'salon-owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Salon Owner',
      phone: '+94770000002',
    })

    await testDb.insert(schema.tenants).values({
      id: SALON_TENANT_ID,
      name: 'Salon Test',
      slug: 'salon-test',
      email: 'salon@example.com',
      primaryOwnerId: ACCOUNT_ID,
      businessType: 'salon',
    })
    await seedDefaultHierarchy(SALON_TENANT_ID, 'Salon Test', 'salon')

    await testDb.transaction((tx) =>
      createSeedData(tx, SALON_TENANT_ID, 'salon', wizardData([]), DEFAULT_CURRENCY_CODE)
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
      .where(eq(schema.categories.tenantId, SALON_TENANT_ID))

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
      .where(eq(schema.items.tenantId, SALON_TENANT_ID))

    expect(rows).toHaveLength(6)
    expect(rows.map((row) => row.name).sort()).toEqual([
      'Blow-dry',
      'Colour',
      'Facial',
      'Haircut',
      'Manicure',
      'Pedicure',
    ])

    for (const row of rows) {
      expect(row.kind).toBe('service')
      expect(row.durationMinutes).toBe(30)
      expect(row.trackStock).toBe(false)
      expect(row.trackBatches).toBe(false)
      expect(row.trackSerialNumbers).toBe(false)
      expect(row.isActive).toBe(true)
    }
  })

  it('leaves the service prices at zero', async () => {
    const rows = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.tenantId, SALON_TENANT_ID))

    for (const row of rows) {
      expect(row.costPrice).toMatch(/^0(\.0+)?$/)
      expect(row.sellingPrice).toMatch(/^0(\.0+)?$/)
      expect(Number(row.costPrice)).toBe(0)
      expect(Number(row.sellingPrice)).toBe(0)
    }
  })

  it('writes no stock rows for the services', async () => {
    const rows = await testDb
      .select()
      .from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.tenantId, SALON_TENANT_ID))

    expect(rows).toHaveLength(0)
  })

  it('puts every service in its service category', async () => {
    const categories = await testDb
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.tenantId, SALON_TENANT_ID))
    const nameById = new Map(categories.map((category) => [category.id, category.name]))

    const items = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.tenantId, SALON_TENANT_ID))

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
      .where(eq(schema.chartOfAccounts.tenantId, SALON_TENANT_ID))

    const numbers = rows.map((row) => row.accountNumber)

    // The retail leaves a salon reuses.
    expect(numbers).toEqual(expect.arrayContaining(['2130', '2140', '4200', '5240', '5250']))
    // The account the salon books its services to.
    expect(numbers).toContain('4210')
    expect(rows.find((row) => row.accountNumber === '4210')?.name).toBe('Service Revenue')
  })

  it('keeps every account number unique for the tenant', async () => {
    const rows = await testDb
      .select()
      .from(schema.chartOfAccounts)
      .where(eq(schema.chartOfAccounts.tenantId, SALON_TENANT_ID))

    const counts = new Map<string, number>()
    for (const row of rows) {
      counts.set(row.accountNumber, (counts.get(row.accountNumber) ?? 0) + 1)
    }

    const duplicates = [...counts.entries()].filter(([, count]) => count > 1)
    expect(duplicates).toEqual([])
  })

  it('drops a category that only differs in case or spacing', async () => {
    await testDb.insert(schema.tenants).values({
      id: RETAIL_TENANT_ID,
      name: 'Retail Test',
      slug: 'retail-test',
      email: 'retail@example.com',
      primaryOwnerId: ACCOUNT_ID,
      businessType: 'retail',
    })
    await seedDefaultHierarchy(RETAIL_TENANT_ID, 'Retail Test', 'retail')

    await testDb.transaction((tx) =>
      createSeedData(
        tx,
        RETAIL_TENANT_ID,
        'retail',
        wizardData(['  Bridal Makeup  ', 'bridal makeup', 'Bridal  Makeup', 'Nail Care', 'nail care']),
        DEFAULT_CURRENCY_CODE
      )
    )

    const rows = await testDb
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.tenantId, RETAIL_TENANT_ID))

    // The first spelling wins and the empty ones are dropped.
    expect(rows.map((row) => row.name).sort()).toEqual(['Bridal Makeup', 'Nail Care'])
  })

  it('keeps the salon default spelling and its service link when the owner retypes a default', async () => {
    await testDb.insert(schema.tenants).values({
      id: SALON_SPACING_TENANT_ID,
      name: 'Salon Spacing',
      slug: 'salon-spacing',
      email: 'salon-spacing@example.com',
      primaryOwnerId: ACCOUNT_ID,
      businessType: 'salon',
    })
    await seedDefaultHierarchy(SALON_SPACING_TENANT_ID, 'Salon Spacing', 'salon')

    await testDb.transaction((tx) =>
      createSeedData(tx, SALON_SPACING_TENANT_ID, 'salon', wizardData(['hair  SERVICES']), DEFAULT_CURRENCY_CODE)
    )

    const cats = await testDb
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.tenantId, SALON_SPACING_TENANT_ID))
    const hair = cats.filter((row) => row.name.toLowerCase().replace(/\s+/g, ' ') === 'hair services')
    expect(hair.map((row) => row.name)).toEqual(['Hair Services'])

    const [haircut] = await testDb
      .select()
      .from(schema.items)
      .where(eq(schema.items.name, 'Haircut'))
      .then((rows) => rows.filter((row) => row.tenantId === SALON_SPACING_TENANT_ID))
    expect(haircut.categoryId).toBe(hair[0].id)
  })
})
