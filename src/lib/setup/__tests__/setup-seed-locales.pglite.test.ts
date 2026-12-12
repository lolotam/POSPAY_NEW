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

const ACCOUNT_ID = '88888888-8888-4888-8888-888888888888'
const AR_TENANT_ID = '99999999-9999-4999-8999-999999999991'
const EN_TENANT_ID = '99999999-9999-4999-8999-999999999992'

/** The setup writers refuse a NULL branch link, so a seeded company needs its
 * default activity and default branch (station 1.7). */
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

function wizardData(): SetupWizardData {
  return {
    coaTemplate: 'numbered',
    selectedCategories: [],
    paymentMethods: ['cash'],
    posProfileName: 'Default POS',
    receiptFormat: '80mm',
  }
}

async function createTenant(tenantId: string, slug: string, name: string) {
  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name,
    slug,
    email: `${slug}@example.com`,
    primaryOwnerId: ACCOUNT_ID,
  })
  await seedDefaultHierarchy(tenantId, name)
}

describe('the print defaults of a new company follow the language of the setup screen (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    const pool = pgliteAsPool(pglite)
    const client = await pool.connect()
    testDb = drizzle(client as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'print-defaults@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Print Defaults Owner',
      phone: '+94770000003',
    })

    await createTenant(AR_TENANT_ID, 'print-defaults-ar', 'Print Defaults Arabic')
    await createTenant(EN_TENANT_ID, 'print-defaults-en', 'Print Defaults English')
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('writes the Arabic letter head, templates and footer when the setup screen was in Arabic', async () => {
    await testDb.transaction((tx) =>
      createSeedData(tx, AR_TENANT_ID, 'retail', wizardData(), DEFAULT_CURRENCY_CODE, undefined, 'ar')
    )

    const heads = await testDb
      .select()
      .from(schema.letterHeads)
      .where(eq(schema.letterHeads.tenantId, AR_TENANT_ID))

    expect(heads).toHaveLength(1)
    expect(heads[0].name).toBe('افتراضي')
    expect(heads[0].footerHtml).toContain('شكرًا لتعاملكم معنا')

    const templates = await testDb
      .select()
      .from(schema.printTemplates)
      .where(eq(schema.printTemplates.tenantId, AR_TENANT_ID))

    expect(templates).toHaveLength(11)
    expect(templates.find((t) => t.documentType === 'sales_invoice')?.name).toBe('افتراضي فاتورة بيع')
    expect(templates.find((t) => t.documentType === 'receipt')?.name).toBe('افتراضي إيصال / نقطة بيع')
  })

  it('writes the English letter head, templates and footer when the setup screen was in English', async () => {
    await testDb.transaction((tx) =>
      createSeedData(tx, EN_TENANT_ID, 'retail', wizardData(), DEFAULT_CURRENCY_CODE, undefined, 'en')
    )

    const heads = await testDb
      .select()
      .from(schema.letterHeads)
      .where(eq(schema.letterHeads.tenantId, EN_TENANT_ID))

    expect(heads).toHaveLength(1)
    expect(heads[0].name).toBe('Default')
    expect(heads[0].footerHtml).toContain('Thank you for your business')

    const templates = await testDb
      .select()
      .from(schema.printTemplates)
      .where(eq(schema.printTemplates.tenantId, EN_TENANT_ID))

    expect(templates).toHaveLength(11)
    expect(templates.find((t) => t.documentType === 'sales_invoice')?.name).toBe('Default Sales Invoice')
    expect(templates.find((t) => t.documentType === 'receipt')?.name).toBe('Default Receipt / POS')
  })
})
