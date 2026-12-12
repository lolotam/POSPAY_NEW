/** @jest-environment node */

/**
 * Station 2.7 (T066): the labels the workspace builds for itself.
 *
 * The chart builds the names of its days and of its months, and the words of
 * the first party. The test reads them through the shared layer of the
 * station, in two tenants of two zones, and it checks that the chart keeps
 * the values it was given: a label never becomes a number and a number never
 * becomes a label.
 *
 * The test also measures the reads of the settings: a chart of a hundred
 * rows must not read the settings of the tenant once per row.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { fetchChartData } from '@/lib/workspace/metrics'
import { createFormatting } from '@/i18n/formatting'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import type { TenantDb } from '@/lib/db/tenant-context'

let pglite: PGliteType
let db: TenantDb

/** The queries the chart read, and the ones of them that read a setting. */
const queries: string[] = []

const TENANT_KUWAIT = '11111111-1111-4111-8111-111111111111'
const TENANT_DUBAI = '11111111-1111-4111-8111-111111111112'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const ITEM_ID = '55555555-5555-4555-8555-555555555551'
const SALE_A = '66666666-6666-4666-8666-666666666661'

/** The result of a chart, as the route reads it. */
interface ChartResult {
  labels: string[]
  datasets: Array<{ label: string; data: number[]; colors?: string[] }>
}

/**
 * The presentation of a chart, as the test hands it over.
 *
 * The type is written here and not imported, so the test describes the
 * contract of the caller and not the shape of the module.
 */
interface TestPresentation {
  formatting?: ReturnType<typeof createFormatting>
  t?: (path: string) => string
}

/** The chart of the workspace, with the presentation of the caller. */
type ChartFetcher = (
  scope: BranchScope,
  db: TenantDb,
  key: string,
  tenantId: string,
  presentation?: TestPresentation,
) => Promise<ChartResult | null>

const fetchChart = fetchChartData as unknown as ChartFetcher

/** The words of the workspace, in Arabic. */
const arabicWords: Record<string, string> = {
  'charts.datasets.sales': 'المبيعات',
  'charts.datasets.qtySold': 'الكمية المباعة',
  'charts.datasets.revenue': 'الإيرادات',
  'blocks.status.draft': 'مسودة',
  'charts.unknown': 'غير معروف',
}

/** The translator of the test: a word of the first party, or its path. */
function arabic(path: string): string {
  return arabicWords[path] ?? path
}

/** The formatting of a screen in Arabic, in the zone of the tenant. */
function arabicFormatting(timeZone: string) {
  return createFormatting({
    locale: 'ar',
    channel: 'screen',
    dateFormat: null,
    timeFormat: null,
    timeZone,
    currency: 'KWD',
    referenceTime: new Date('2024-01-15T12:00:00Z'),
  })
}

describe('the labels of the workspace charts (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    const pool = {
      ...basePool,
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[]
      ) {
        const text =
          typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        queries.push(text)
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    db = drizzle(pool as never, { schema }) as unknown as TenantDb

    await db.insert(schema.tenants).values([
      {
        id: TENANT_KUWAIT,
        name: 'Kuwait Co',
        slug: 'kuwait-co',
        email: 'owner@kuwait.test',
        businessType: 'retail',
        currency: 'KWD',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '12h',
        timezone: 'Asia/Kuwait',
      },
      {
        id: TENANT_DUBAI,
        name: 'Dubai Co',
        slug: 'dubai-co',
        email: 'owner@dubai.test',
        businessType: 'retail',
        currency: 'AED',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '24h',
        timezone: 'Asia/Dubai',
      },
    ])
    await db.insert(schema.activities).values({
      id: ACT_ID,
      tenantId: TENANT_KUWAIT,
      name: 'Main',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_A,
      tenantId: TENANT_KUWAIT,
      activityId: ACT_ID,
      name: 'Branch A',
      code: 'BR-A',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_KUWAIT,
      name: 'Oil Filter',
      sellingPrice: '10.000',
      costPrice: '5.000',
    })
    await db.insert(schema.sales).values({
      id: SALE_A,
      tenantId: TENANT_KUWAIT,
      invoiceNo: 'INV-A1',
      branchId: BRANCH_A,
      subtotal: '30.000',
      total: '30.000',
      status: 'completed',
      createdAt: new Date('2024-01-15T08:00:00Z'),
    })
    await db.insert(schema.saleItems).values({
      tenantId: TENANT_KUWAIT,
      saleId: SALE_A,
      itemId: ITEM_ID,
      itemName: 'Oil Filter',
      quantity: '1.000',
      unitPrice: '10.000',
      total: '10.000',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    queries.length = 0
  })

  it('names the days of the week in the language of the screen', async () => {
    const result = await fetchChart(COMPANY_SCOPE, db, 'sales_last_7_days', TENANT_KUWAIT, {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    })

    expect(result).not.toBeNull()
    expect(result!.labels).toHaveLength(7)

    // The name of a day is the name of the language of the screen.
    for (const label of result!.labels) {
      expect(label).not.toMatch(/^[A-Za-z]/)
    }
    expect(result!.datasets[0].label).toBe('المبيعات')
  })

  it('names the months in the language of the screen', async () => {
    const result = await fetchChart(COMPANY_SCOPE, db, 'monthly_revenue', TENANT_KUWAIT, {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    })

    expect(result).not.toBeNull()
    expect(result!.labels).toHaveLength(6)
    for (const label of result!.labels) {
      expect(label).not.toMatch(/^[A-Za-z]/)
    }
    expect(result!.datasets[0].label).toBe('الإيرادات')
  })

  it('keeps the values of the chart and the order of its rows', async () => {
    const withoutPresentation = await fetchChart(
      COMPANY_SCOPE,
      db,
      'top_selling_items',
      TENANT_KUWAIT,
    )
    const withPresentation = await fetchChart(COMPANY_SCOPE, db, 'top_selling_items', TENANT_KUWAIT, {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    })

    expect(withPresentation).not.toBeNull()
    // The values and the order of the rows are the ones of the chart.
    expect(withPresentation!.datasets[0].data).toEqual(withoutPresentation!.datasets[0].data)
    expect(withPresentation!.labels).toEqual(withoutPresentation!.labels)
    // The name of the dataset is the word of the first party.
    expect(withPresentation!.datasets[0].label).toBe('الكمية المباعة')
  })

  it('answers the shape the route has always answered', async () => {
    const result = await fetchChart(COMPANY_SCOPE, db, 'sales_last_7_days', TENANT_KUWAIT, {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    })

    expect(Object.keys(result!).sort()).toEqual(['datasets', 'labels'])
    expect(Array.isArray(result!.labels)).toBe(true)
    expect(Object.keys(result!.datasets[0]).sort()).toEqual(['data', 'label'])
    expect(typeof result!.datasets[0].data[0]).toBe('number')
  })

  it('reads the settings of each tenant in its own zone', async () => {
    const kuwait = await getTenantPresentationSettings(db, TENANT_KUWAIT)
    const dubai = await getTenantPresentationSettings(db, TENANT_DUBAI)

    expect(kuwait.timezone).toBe('Asia/Kuwait')
    expect(kuwait.currency).toBe('KWD')
    expect(dubai.timezone).toBe('Asia/Dubai')
    expect(dubai.currency).toBe('AED')
  })

  it('does not read the settings of the tenant once per row of the chart', async () => {
    // A read of the settings of the tenant: the row of the tenant itself.
    const settingsReads = () =>
      queries.filter((text) => text.includes('from "tenants"')).length

    const presentation = {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    }

    queries.length = 0
    await fetchChart(COMPANY_SCOPE, db, 'sales_by_payment_method', TENANT_KUWAIT, presentation)
    const oneRowSettings = settingsReads()
    const oneRowQueries = queries.length

    // A hundred rows of the chart.
    await db.insert(schema.saleItems).values(
      Array.from({ length: 99 }, (_, index) => ({
        tenantId: TENANT_KUWAIT,
        saleId: SALE_A,
        itemId: null,
        itemName: `Line ${index}`,
        quantity: '1.000',
        unitPrice: '1.000',
        total: '1.000',
      })),
    )

    queries.length = 0
    await fetchChart(COMPANY_SCOPE, db, 'sales_by_payment_method', TENANT_KUWAIT, presentation)
    const manyRowSettings = settingsReads()
    const manyRowQueries = queries.length

    // The chart reads the settings of the tenant once, before its rows: a
    // hundred rows do not read them a hundred times.
    expect(oneRowSettings).toBe(1)
    expect(manyRowSettings).toBeLessThanOrEqual(oneRowSettings)
    expect(manyRowQueries).toBeLessThanOrEqual(oneRowQueries)
  })
})
