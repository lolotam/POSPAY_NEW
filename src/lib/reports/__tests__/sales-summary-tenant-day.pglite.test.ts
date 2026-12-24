/** @jest-environment node */

/**
 * Station 2.7 (QA, PR3b review): the day of the sales summary is the day of the
 * tenant. A sale made at 00:30 in Kuwait on 14 December is stored as
 * 21:30 UTC on 13 December; the summary of the 14th has to count it and the
 * summary of the 13th must not.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { drizzle } from 'drizzle-orm/pglite'

jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db', () => ({ withTenant: jest.fn() }))
jest.mock('@/lib/auth/roles', () => ({ requirePermission: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { eq, sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { COMPANY_SCOPE, setRequestScope } from '@/lib/branches/scope'
import { getDailySales, getSalesByCustomer, getSalesByItem, getSalesSummary, getTaxReport, getUncollectedAmounts } from '@/lib/reports/sales'
import { salesPeriod } from '@/lib/reports/sales-period'
import { getChangeByDay, getTenderAmountsByMethod, periodOf } from '@/lib/reports/tender-amounts'
import { layawaySummaryReference, readLayawaySummaryRows } from '@/lib/layaways/summary-payment'
import { readSalePaymentAllocationsBatch } from '@/lib/sales/outstanding'
import { GET as daily } from '@/app/api/reports/daily-sales/route'
import { GET as byItem } from '@/app/api/reports/sales-by-item/route'
import { GET as byCustomer } from '@/app/api/reports/sales-by-customer/route'
import { GET as tax } from '@/app/api/reports/tax-report/route'

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACTIVITY = '33333333-3333-4333-8333-333333333333'
const BRANCH = '44444444-4444-4444-8444-444444444444'

let pglite: PGliteType
let db: ReturnType<typeof drizzle<typeof schema>>

function sale(id: string, invoiceNo: string, total: string, createdAt: string) {
  return {
    id,
    tenantId: TENANT,
    branchId: BRANCH,
    invoiceNo,
    subtotal: total,
    taxAmount: '0.000',
    total,
    paidAmount: total,
    paymentMethod: 'cash' as const,
    status: 'completed' as const,
    createdAt: new Date(createdAt),
  }
}

describe('sales summary reads the day in the zone of the tenant', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    db = drizzle(pglite, { schema })
    await db.insert(schema.tenants).values({
      id: TENANT,
      name: 'Midnight Co',
      slug: 'midnight-co',
      email: 'midnight@example.com',
      businessType: 'supermarket',
      currency: 'KWD',
      taxRate: '0',
      taxInclusive: false,
      timezone: 'Asia/Kuwait',
    })
    await db.insert(schema.activities).values({
      id: ACTIVITY,
      tenantId: TENANT,
      name: 'Main',
      businessType: 'supermarket',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH,
      tenantId: TENANT,
      activityId: ACTIVITY,
      name: 'Main Store',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.sales).values([
      // 23:30 on 13 Dec in Kuwait
      sale('22222222-2222-4222-8222-222222222221', 'INV-1', '10.000', '2026-12-13T20:30:00Z'),
      // 00:30 on 14 Dec in Kuwait
      sale('22222222-2222-4222-8222-222222222222', 'INV-2', '20.000', '2026-12-13T21:30:00Z'),
      // 23:30 on 14 Dec in Kuwait
      sale('22222222-2222-4222-8222-222222222223', 'INV-3', '40.000', '2026-12-14T20:30:00Z'),
      // 00:30 on 15 Dec in Kuwait
      sale('22222222-2222-4222-8222-222222222224', 'INV-4', '80.000', '2026-12-14T21:30:00Z'),
    ])
    await db.insert(schema.payments).values(
      [
        ['22222222-2222-4222-8222-222222222221', '10.000'],
        ['22222222-2222-4222-8222-222222222222', '20.000'],
        ['22222222-2222-4222-8222-222222222223', '40.000'],
        ['22222222-2222-4222-8222-222222222224', '80.000'],
      ].map(([saleId, amount]) => ({ tenantId: TENANT, saleId, branchId: BRANCH, amount, method: 'cash' as const })),
    )
  })

  it('counts INV-2 and INV-3 with their cash on the Kuwait business day', async () => {
    const filters = { fromDate: '2026-12-14', toDate: '2026-12-14', timeZone: 'Asia/Kuwait' }
    const rows = await getDailySales(db, TENANT, filters, 'KWD', COMPANY_SCOPE)
    expect(rows).toEqual([
      {
        date: '2026-12-14',
        orderCount: 2,
        totalSales: 60,
        avgOrder: 30,
        deliveryFees: '0.000',
        serviceGross: 0,
        serviceReversed: 0,
        serviceNet: 0,
        payments: { cash: 60 },
      },
    ])
  })

  describe('New York month end', () => {
    const filters = { fromDate: '2026-01-30', toDate: '2026-01-31', timeZone: 'America/New_York' }
    const bounds = salesPeriod(filters)
    const first = sale(crypto.randomUUID(), 'FIRST', '1.001', '2026-01-30T05:00:00Z')
    const last = sale(crypto.randomUUID(), 'LAST', '3.003', '2026-02-01T04:59:59Z')
    const next = sale(crypto.randomUUID(), 'NEXT', '8.000', '2026-02-01T05:00:00Z')
    const edge = sql`timestamp '2026-02-01 04:59:59.999999'`

    beforeAll(async () => {
      await db.insert(schema.sales).values([first, { ...last, createdAt: edge }, next])
      const [item] = await db.insert(schema.items).values({ tenantId: TENANT, name: 'Test' }).returning()
      await db.insert(schema.saleItems).values([first, last, next].map(row => ({
        tenantId: TENANT, saleId: row.id, itemId: item.id, itemName: item.name,
        quantity: '1.000', unitPrice: row.total, total: row.total,
      })))
      await db.insert(schema.payments).values([first, last, next].map(row => ({
        tenantId: TENANT, branchId: BRANCH, saleId: row.id, method: 'cash' as const,
        amount: row === last ? '5.003' : row.total, appliedAmount: row.total,
        createdAt: row === last ? edge : row.createdAt,
      })))
    })

    it('resolves both limits and supports open tender periods', () => {
      expect(bounds.start.toISOString()).toBe('2026-01-30T05:00:00.000Z')
      expect(bounds.endExclusive.toISOString()).toBe('2026-02-01T05:00:00.000Z')
      expect(salesPeriod({ ...filters, timeZone: 'Invalid/Zone' }).timeZone).toBe('Asia/Kuwait')
      expect(periodOf({ ...filters, fromDate: undefined })).toMatchObject({ from: null, until: bounds.endExclusive })
      expect(periodOf({ ...filters, toDate: undefined })).toMatchObject({ from: bounds.start, until: null })
    })

    it('keeps the final microsecond and assigns midnight only to the next day', async () => {
      const args = [db, TENANT, filters, 'KWD', COMPANY_SCOPE] as const
      expect(await getDailySales(...args)).toMatchObject([
        { date: '2026-01-30', totalSales: 1.001, payments: { cash: 1.001 } },
        { date: '2026-01-31', totalSales: 3.003, payments: { cash: 3.003 } },
      ])
      expect(await getSalesByItem(...args)).toMatchObject([{ qtySold: 2, revenue: 4.004 }])
      expect(await getSalesByCustomer(...args)).toMatchObject([{ orderCount: 2, totalSpent: 4.004 }])
      expect((await getTaxReport(...args)).data).toMatchObject([{ month: '2026-01', salesTotal: 4.004 }])
      expect((await getSalesSummary(...args)).summary.totalSales).toBe(4.004)
      expect((await run('2026-02-01', '2026-02-01', filters.timeZone)).summary.totalSales).toBe(8)
      expect(await getDailySales(db, TENANT, filters, 'KWD', { mode: 'scoped', branchIds: [] })).toEqual([])
    })

    it('uses the same day for change, net tenders and settlements', async () => {
      expect((await getChangeByDay(db, TENANT, filters, 'KWD')).get('2026-01-31')).toBe('2.000')
      expect(await getTenderAmountsByMethod(db, TENANT, filters, 'KWD')).toContainEqual({
        date: '2026-01-31', method: 'cash', orderCount: 1, amount: '3.003',
      })
      const allocations = await readSalePaymentAllocationsBatch(COMPANY_SCOPE, db, TENANT, [last, next],
        'KWD', { asOfDate: filters.toDate, endExclusive: bounds.endExclusive })
      expect(allocations.get(last.id)?.directPaid).toBe('3.003')
      expect(allocations.get(next.id)?.directPaid).toBe('0.000')
    })

    it('uses the stored zone across report routes even if a different zone is requested', async () => {
      await db.update(schema.tenants).set({ timezone: filters.timeZone }).where(eq(schema.tenants.id, TENANT))
      const session = { user: { tenantId: TENANT } }
      setRequestScope(session, COMPANY_SCOPE)
      ;(authWithCompany as jest.Mock).mockResolvedValue(session)
      ;(withTenant as jest.Mock).mockImplementation((_session, read) => read(db))
      try {
        const req = new NextRequest('http://localhost/?fromDate=2026-01-30&toDate=2026-01-31&timeZone=UTC')
        expect(await (await daily(req)).json()).toMatchObject([{ totalSales: 1.001 }, { totalSales: 3.003 }])
        expect(await (await byItem(req)).json()).toMatchObject([{ revenue: 4.004 }])
        expect(await (await byCustomer(req)).json()).toMatchObject([{ totalSpent: 4.004 }])
        expect((await (await tax(req)).json()).data).toMatchObject([{ month: '2026-01', salesTotal: 4.004 }])
      } finally {
        await db.update(schema.tenants).set({ timezone: 'Asia/Kuwait' }).where(eq(schema.tenants.id, TENANT))
      }
    })

    it('includes only layaway summaries inside the same sale period', async () => {
      const ids = sql`tenant_id = ${TENANT} and sale_id in (${last.id}, ${next.id})`
      await db.update(schema.payments).set({ reference: layawaySummaryReference('LAY-000001') }).where(ids)
      try {
        expect(await readLayawaySummaryRows(db, TENANT, { period: periodOf(filters) }))
          .toMatchObject([{ saleId: last.id, date: '2026-01-31' }])
      } finally {
        await db.update(schema.payments).set({ reference: null }).where(ids)
      }
    })
  })

  it('cuts the payment-method rows at the same instants as the totals', async () => {
    const result = await run('2026-12-14', '2026-12-14', 'Asia/Kuwait', 'payment_method')
    const rows = result.data as { group: string; totalSales: string; orderCount: number }[]
    const cash = rows.find((row) => row.group.toLowerCase() === 'cash')
    // INV-2 (20.000) and INV-3 (40.000): the same two sales as the totals.
    expect(Number(cash?.totalSales)).toBe(60)
    expect(cash?.orderCount).toBe(2)
    expect(Number(result.summary.totalSales)).toBe(60)
  })

  // Production shape (ops, 2026-12-14): sales.created_at is timestamp WITHOUT
  // time zone holding naive UTC, the session TimeZone is UTC, the tenant is in
  // Asia/Riyadh (UTC+3). The bounds are JS instants sent as ISO text; the
  // server drops the offset, so a naive-UTC column compares correctly.
  describe('production shape: naive UTC column, UTC session, Asia/Riyadh tenant', () => {
    it('has the column and the session the production database has', async () => {
      const column = await pglite.query<{ data_type: string }>(
        "select data_type from information_schema.columns where table_name = 'sales' and column_name = 'created_at'",
      )
      expect(column.rows[0].data_type).toBe('timestamp without time zone')
      const zone = await pglite.query<{ TimeZone: string }>('show timezone')
      expect(['UTC', 'Etc/UTC']).toContain(zone.rows[0].TimeZone)
    })

    it('puts 23:30 and 00:30 Riyadh time on different days', async () => {
      // Riyadh is UTC+3 like Kuwait: 23:30 on the 13th is 20:30Z, 00:30 on the 14th is 21:30Z.
      expect((await run('2026-12-13', '2026-12-13', 'Asia/Riyadh')).summary.orderCount).toBe(1)
      expect((await run('2026-12-14', '2026-12-14', 'Asia/Riyadh')).summary.orderCount).toBe(2)
      const byDay = (await run('2026-12-13', '2026-12-15', 'Asia/Riyadh')).data as { group: string; orderCount: number }[]
      expect(Object.fromEntries(byDay.map((row) => [row.group, row.orderCount]))).toEqual({
        '2026-12-13': 1,
        '2026-12-14': 2,
        '2026-12-15': 1,
      })
    })

    it('gives the same answer when the session zone is not UTC', async () => {
      await pglite.exec("set timezone = 'America/Los_Angeles'")
      try {
        expect((await run('2026-12-14', '2026-12-14', 'Asia/Riyadh')).summary.orderCount).toBe(2)
        expect((await run('2026-12-13', '2026-12-13', 'Asia/Riyadh')).summary.orderCount).toBe(1)
      } finally {
        await pglite.exec("set timezone = 'UTC'")
      }
    })
  })

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  const run = (fromDate: string, toDate: string, timeZone?: string, groupBy: 'day' | 'month' | 'payment_method' = 'day') =>
    getSalesSummary(db as never, TENANT, { fromDate, toDate, groupBy, timeZone }, 'KWD', COMPANY_SCOPE)

  it('counts the sales between 00:00 and 24:00 Kuwait time on the 14th, and no others', async () => {
    const result = await run('2026-12-14', '2026-12-14', 'Asia/Kuwait')
    expect(result.summary.orderCount).toBe(2)
    expect(Number(result.summary.totalSales)).toBe(60)
  })

  it('keeps the 13th and the 15th apart', async () => {
    expect((await run('2026-12-13', '2026-12-13', 'Asia/Kuwait')).summary.orderCount).toBe(1)
    expect((await run('2026-12-15', '2026-12-15', 'Asia/Kuwait')).summary.orderCount).toBe(1)
  })

  it('groups the rows by the day of the tenant', async () => {
    const result = await run('2026-12-13', '2026-12-15', 'Asia/Kuwait')
    const byDay = Object.fromEntries(result.data.map((row: { group: string; orderCount: number }) => [row.group, row.orderCount]))
    expect(byDay).toEqual({ '2026-12-13': 1, '2026-12-14': 2, '2026-12-15': 1 })
  })

  it('cuts the uncollected row at the same instants as the totals', async () => {
    // 00:30 on 20 Nov in Kuwait (21:30 UTC on the 19th): 30.000, 10.000 paid
    // in cash, 20.000 left on the account of the customer.
    const id = '22222222-2222-4222-8222-222222222225'
    await db.insert(schema.sales).values({ ...sale(id, 'INV-5', '30.000', '2026-11-19T21:30:00Z'), paidAmount: '10.000' })
    await db.insert(schema.payments).values({ tenantId: TENANT, saleId: id, branchId: BRANCH, amount: '10.000', method: 'cash' })

    const bounds = salesPeriod({ fromDate: '2026-11-20', toDate: '2026-11-20' })
    expect(await getUncollectedAmounts(db, TENANT, bounds, 'KWD', COMPANY_SCOPE))
      .toMatchObject({ salesAmount: '20.000', orderCount: 1 })

    const result = await run('2026-11-20', '2026-11-20', 'Asia/Kuwait', 'payment_method')
    const rows = result.data as { group: string; totalSales: string }[]
    // The row of the money not collected sees the sale the totals see: a
    // window in server time started at 00:00 UTC and left it out.
    expect(Number(rows.find((row) => row.group === 'on_account')?.totalSales)).toBe(20)
    expect(rows.reduce((sum, row) => sum + Number(row.totalSales), 0)).toBe(Number(result.summary.totalSales))
  })

  it('falls back to the Kuwait day when the zone is missing or unknown', async () => {
    expect((await run('2026-12-14', '2026-12-14')).summary.orderCount).toBe(2)
    expect((await run('2026-12-14', '2026-12-14', "Not/AZone'x")).summary.orderCount).toBe(2)
  })
})
