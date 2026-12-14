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
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/workspace/chart-data/route'
import { authWithCompany } from '@/lib/auth'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { fetchChartData } from '@/lib/workspace/metrics'
import { createFormatting, resolveDateFormat, resolveTimeFormat } from '@/i18n/formatting'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import type { TenantDb } from '@/lib/db/tenant-context'

let pglite: PGliteType
let db: TenantDb
let testPool: ReturnType<typeof pgliteAsPool>

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => testPool,
}))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

/** The queries the chart read, and the ones of them that read a setting. */
const queries: string[] = []

const TENANT_KUWAIT = '11111111-1111-4111-8111-111111111111'
const TENANT_DUBAI = '11111111-1111-4111-8111-111111111112'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const ITEM_ID = '55555555-5555-4555-8555-555555555551'
const SALE_A = '66666666-6666-4666-8666-666666666661'
const OWNER_A = '77777777-7777-4777-8777-777777777771'
const OWNER_B = '77777777-7777-4777-8777-777777777772'
const NOW = new Date('2024-01-15T12:00:00Z')

async function requestChart(key: string, tenantId = TENANT_KUWAIT, locale?: 'ar' | 'en') {
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { id: tenantId === TENANT_KUWAIT ? OWNER_A : OWNER_B, tenantId },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const url = new URL('http://localhost/api/workspace/chart-data')
  url.searchParams.set('key', key)
  if (locale) url.searchParams.set('locale', locale)
  const response = await GET(new NextRequest(url))
  expect(response.status).toBe(200)
  return await response.json() as ChartResult
}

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
    referenceTime: NOW,
  })
}

describe('the labels of the workspace charts (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    // The superuser harness deliberately leaves RLS out of the results so
    // a missing explicit predicate cannot be hidden by the policy.
    testPool = {
      async connect() {
        const client = await basePool.connect()
        return {
          release: client.release,
          async query(queryOrText, values) {
            queries.push(typeof queryOrText === 'string' ? queryOrText : queryOrText.text)
            return client.query(queryOrText, values)
          },
        }
      },
    }
    const pool = {
      ...testPool,
      async query(...args: Parameters<Awaited<ReturnType<typeof testPool.connect>>['query']>) {
        const client = await testPool.connect()
        try {
          return await client.query(...args)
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
        dateFormat: '',
        timeFormat: '',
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
    const [activityB] = await db.insert(schema.activities).values({
      tenantId: TENANT_DUBAI, name: 'Dubai activity', businessType: 'retail',
    }).returning({ id: schema.activities.id })
    const [branchB] = await db.insert(schema.branches).values({
      tenantId: TENANT_DUBAI, activityId: activityB.id, name: 'Dubai branch', code: 'BR-B',
    }).returning({ id: schema.branches.id })
    const [saleB] = await db.insert(schema.sales).values({
      tenantId: TENANT_DUBAI, branchId: branchB.id, invoiceNo: 'INV-B1',
      subtotal: '81.000', total: '81.000', status: 'completed',
      createdAt: new Date('2024-01-15T08:00:00Z'),
    }).returning({ id: schema.sales.id })
    await db.insert(schema.saleItems).values([
      { tenantId: TENANT_KUWAIT, saleId: SALE_A, itemName: 'Wipers',
        quantity: '2.000', unitPrice: '5.000', total: '10.000' },
      { tenantId: TENANT_DUBAI, saleId: saleB.id, itemName: 'Brake Pads',
        quantity: '9.000', unitPrice: '9.000', total: '81.000' },
    ])

    for (const fixture of [
      { tenantId: TENANT_KUWAIT, branchId: BRANCH_A, saleId: SALE_A, ownerId: OWNER_A, name: 'Kuwait', amount: '0.040',
        workStatus: 'draft', purchaseStatus: 'submitted', stock: '2.000' },
      { tenantId: TENANT_DUBAI, branchId: branchB.id, saleId: saleB.id, ownerId: OWNER_B, name: 'Dubai', amount: '83.000',
        workStatus: 'confirmed', purchaseStatus: 'confirmed', stock: '9.000' },
    ] as const) {
      const { tenantId, branchId, saleId, ownerId, name, amount, workStatus, purchaseStatus, stock } = fixture
      await db.insert(schema.users).values({
        id: ownerId, tenantId, email: `owner@${name}.test`, fullName: name, role: 'owner', passwordHash: 'fixture',
      })
      await db.insert(schema.payments).values({ tenantId, branchId, saleId, amount, method: 'cash', createdAt: NOW })
      await db.insert(schema.workOrders).values({ tenantId, branchId, orderNo: 'WO-1', status: workStatus })
      const [warehouse] = await db.insert(schema.warehouses).values({
        tenantId, branchId, name, code: 'MAIN',
      }).returning({ id: schema.warehouses.id })
      const [supplier] = await db.insert(schema.suppliers).values({ tenantId, name }).returning({ id: schema.suppliers.id })
      await db.insert(schema.purchaseOrders).values({
        tenantId, branchId, orderNo: 'PO-1', status: purchaseStatus, supplierId: supplier.id, warehouseId: warehouse.id,
      })
      const [item] = await db.insert(schema.items).values({
        tenantId, name: 'Stock item', costPrice: '2.000',
      }).returning({ id: schema.items.id })
      await db.insert(schema.warehouseStock).values({
        tenantId, warehouseId: warehouse.id, itemId: item.id, currentStock: stock,
      })
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    queries.length = 0
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    jest.replaceProperty(process, 'env', { ...process.env, DATABASE_APP_ROLE: undefined })
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('names the days of the week in the language of the screen', async () => {
    const result = await fetchChart(COMPANY_SCOPE, db, 'sales_last_7_days', TENANT_KUWAIT, {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    })

    expect(result).not.toBeNull()
    expect(result!.labels).toEqual([
      'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد', 'الاثنين',
    ])
    expect(result!.datasets[0].label).toBe('المبيعات')
  })

  it('names the months in the language of the screen', async () => {
    const result = await fetchChart(COMPANY_SCOPE, db, 'monthly_revenue', TENANT_KUWAIT, {
      formatting: arabicFormatting('Asia/Kuwait'),
      t: arabic,
    })

    expect(result).not.toBeNull()
    expect(result!.labels).toEqual(['أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر', 'يناير'])
    expect(result!.datasets[0].label).toBe('الإيرادات')
  })

  it('keeps the values of the chart and the order of its rows', async () => {
    const english = await requestChart('top_selling_items')
    const arabic = await requestChart('top_selling_items', TENANT_KUWAIT, 'ar')

    expect(english).toEqual({
      labels: ['Wipers', 'Oil Filter'],
      datasets: [{ label: 'Qty Sold', data: [2, 1] }],
    })
    expect(arabic).toEqual({
      labels: english.labels,
      datasets: [{ label: 'الكمية المباعة', data: english.datasets[0].data }],
    })
  })

  it('returns only the requested tenant’s rows for all seven charts through GET', async () => {
    const expected = {
      sales_last_7_days: [[0, 0, 0, 0, 0, 0, 30], [0, 0, 0, 0, 0, 0, 81]],
      sales_by_payment_method: [[0.04], [81]],
      work_orders_by_status: [[1], [1]],
      top_selling_items: [[2, 1], [9]],
      monthly_revenue: [[0, 0, 0, 0, 0, 30], [0, 0, 0, 0, 0, 81]],
      purchase_orders_by_status: [[1], [1]],
      stock_value_by_warehouse: [[4], [18]],
    }
    const actual: Record<string, number[][]> = {}
    const labels: Record<string, string[][]> = {}
    for (const key of Object.keys(expected)) {
      const kuwait = await requestChart(key)
      const dubai = await requestChart(key, TENANT_DUBAI)
      actual[key] = [kuwait.datasets[0].data, dubai.datasets[0].data]
      labels[key] = [kuwait.labels, dubai.labels]
    }

    expect(actual).toEqual(expected)
    expect(labels).toMatchObject({
      work_orders_by_status: [['Draft'], ['Confirmed']],
      top_selling_items: [['Wipers', 'Oil Filter'], ['Brake Pads']],
      purchase_orders_by_status: [['Submitted'], ['Confirmed']],
      stock_value_by_warehouse: [['Kuwait'], ['Dubai']],
    })

    // The returned rows exercise isolation on the primary tables. Inspect
    // the actual queries as well so foreign joins also need a tenant filter.
    const chartQueries = queries.filter((query) => query.startsWith('select '))
    const joinQueries = chartQueries.filter((query) => query.includes(' inner join '))
    // sales_by_payment_method reads 3 joined queries per tenant: tenders,
    // layaway summary rows (substituted by their instalments), and overpaid sales.
    expect(joinQueries).toHaveLength(10)
    for (const query of joinQueries) {
      const tables = [...query.matchAll(/(?:from|inner join) "([^"]+)"/g)]
      for (const [, table] of tables) {
        expect(query).toMatch(new RegExp(`"${table}"\\."tenant_id" = \\$\\d+`))
      }
    }
  }, 20_000)

  it('answers the shape the route has always answered', async () => {
    expect(await requestChart('sales_last_7_days')).toEqual({
      labels: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon'],
      datasets: [{ label: 'Sales', data: [0, 0, 0, 0, 0, 0, 30] }],
    })
  })

  it('reads the settings of each tenant in its own zone', async () => {
    const kuwait = await getTenantPresentationSettings(db, TENANT_KUWAIT)
    const dubai = await getTenantPresentationSettings(db, TENANT_DUBAI)

    expect(kuwait.timezone).toBe('Asia/Kuwait')
    expect(kuwait.currency).toBe('KWD')
    expect(dubai.timezone).toBe('Asia/Dubai')
    expect(dubai.currency).toBe('AED')
  })

  it('preserves empty stored date and time formats for the locale fallback', async () => {
    const settings = await getTenantPresentationSettings(db, TENANT_DUBAI)
    expect(settings).toMatchObject({ dateFormat: '', timeFormat: '' })
    expect(resolveDateFormat(settings.dateFormat, 'en')).toBe('MM/DD/YYYY')
    expect(resolveTimeFormat(settings.timeFormat)).toBeNull()
  })

  it('does not read the settings of the tenant once per row of the chart', async () => {
    // A read of the settings of the tenant: the row of the tenant itself.
    const settingsReads = () =>
      queries.filter((text) => text.includes('from "tenants"')).length

    const oneRow = await requestChart('sales_by_payment_method')
    const oneRowSettings = settingsReads()
    const oneRowQueries = queries.length

    expect(oneRowSettings).toBe(1)
    expect(oneRow).toEqual({
      labels: ['Cash'],
      datasets: [{ label: 'Payment Methods', data: [0.04],
        colors: ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ef4444'] }],
    })

    // A hundred payment rows for this tenant, read by the same chart.
    await db.insert(schema.payments).values(
      Array.from({ length: 99 }, () => ({
        tenantId: TENANT_KUWAIT,
        branchId: BRANCH_A,
        saleId: SALE_A,
        method: 'cash' as const,
        amount: '0.040',
        createdAt: NOW,
      })),
    )

    queries.length = 0
    const manyRows = await requestChart('sales_by_payment_method', TENANT_KUWAIT, 'ar')
    const manyRowSettings = settingsReads()
    const manyRowQueries = queries.length

    // The chart reads the settings of the tenant once, before its rows: a
    // hundred rows do not read them a hundred times.
    expect(manyRowSettings).toBe(oneRowSettings)
    expect(manyRowQueries).toBe(oneRowQueries)
    expect(manyRows.labels).toEqual(['نقداً'])
    expect(manyRows.datasets[0].data).toEqual([4])
  })
})
