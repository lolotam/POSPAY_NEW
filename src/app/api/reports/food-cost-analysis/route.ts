import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { sales, saleItems, items, categories } from '@/lib/db/schema'
import { eq, and, sql, gte, lt } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { salesPeriod } from '@/lib/reports/sales-period'
import { dateStringSchema } from '@/lib/validation/schemas/common'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { subMoney, sumMoney } from '@/lib/money'

const dateRangeSchema = z.object({
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
})

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'restaurant' && session.user.businessType !== 'supermarket') {
      return NextResponse.json({ error: 'This report is only available for restaurant and supermarket businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDateParam = searchParams.get('fromDate')
    const toDateParam = searchParams.get('toDate')

    if (!fromDateParam || !toDateParam) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }
    const dates = dateRangeSchema.safeParse({ fromDate: fromDateParam, toDate: toDateParam })
    if (!dates.success) {
      return NextResponse.json(
        {
          error: 'fromDate and toDate must be real calendar dates in YYYY-MM-DD format',
          details: dates.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 }
      )
    }
    const { fromDate, toDate } = dates.data

    return await withTenant(session, async (db) => {

      // The scope of the person decides the branches of the report

      // (station 1.9b, B2).

      const scope = scopeOf(session)
      const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, session.user.tenantId)
      const { start, endExclusive } = salesPeriod({ fromDate, toDate, timeZone })

      // Sale items joined with items to get cost price, grouped by item
      const data = await db.select({
        itemId: saleItems.itemId,
        itemName: saleItems.itemName,
        categoryName: sql<string>`COALESCE(${categories.name}, 'Uncategorized')`,
        totalSold: sql<string>`COALESCE(SUM(CAST(${saleItems.quantity} AS numeric)), 0)`,
        revenue: sql<string>`COALESCE(SUM(CAST(${saleItems.total} AS numeric)), 0)`,
        costOfGoods: sql<string>`COALESCE(SUM(CAST(${saleItems.quantity} AS numeric) * CAST(${items.costPrice} AS numeric)), 0)`,
      })
        .from(saleItems)
        .innerJoin(sales, and(eq(saleItems.saleId, sales.id), eq(sales.tenantId, session.user.tenantId)))
        .leftJoin(items, and(eq(saleItems.itemId, items.id), eq(items.tenantId, session.user.tenantId)))
        .leftJoin(categories, and(eq(items.categoryId, categories.id), eq(categories.tenantId, session.user.tenantId)))
        .where(and(
          eq(saleItems.tenantId, session.user.tenantId),
          // Station 5.2: a dedicated service_charge line is not merchandise.
          sql`(${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')`,
          gte(sales.createdAt, start),
          lt(sales.createdAt, endExclusive),
          sql`${sales.status} != 'void'`,
          eq(sales.isReturn, false),
          // The sale carries the branch it was made at, so the scope of
          // the person is the filter of the rows (station 1.9b, B2).
          branchFilter(scope, sales.branchId),
        ))
        .groupBy(saleItems.itemId, saleItems.itemName, categories.name)
        .orderBy(sql`SUM(CAST(${saleItems.total} AS numeric)) DESC`)

      // Money: the revenue and the cost of goods are rounded at the tenant's currency
      // decimals, and the totals are exact sums.
      const revenues: string[] = []
      const costs: string[] = []

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const menuItems = data.map((row: any) => {
        const revenue = moneyNumber(row.revenue, currency)
        const costOfGoods = moneyNumber(row.costOfGoods, currency)
        const grossProfit = moneyNumber(subMoney(revenue, costOfGoods, currency), currency)
        // A percentage, not money: it keeps two decimals and is never rounded at the
        // currency's decimals.
        const foodCostPct = revenue > 0 ? (costOfGoods / revenue) * 100 : 0

        revenues.push(toAmountText(revenue))
        costs.push(toAmountText(costOfGoods))

        return {
          itemId: row.itemId,
          itemName: row.itemName,
          categoryName: row.categoryName,
          // A quantity, not money.
          totalSold: Math.round(Number(row.totalSold) * 1000) / 1000,
          revenue,
          costOfGoods,
          foodCostPct: Math.round(foodCostPct * 100) / 100,
          grossProfit,
        }
      })

      const totalRevenue = moneyNumber(sumMoney(revenues, currency), currency)
      const totalCost = moneyNumber(sumMoney(costs, currency), currency)
      // A percentage, not money.
      const overallFoodCostPct = totalRevenue > 0 ? (totalCost / totalRevenue) * 100 : 0

      return NextResponse.json({
        summary: {
          overallFoodCostPct: Math.round(overallFoodCostPct * 100) / 100,
          totalRevenue,
          totalCost,
          totalProfit: moneyNumber(subMoney(totalRevenue, totalCost, currency), currency),
          itemCount: menuItems.length,
        },
        data: menuItems,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/food-cost-analysis', error)
    return NextResponse.json({ error: 'Failed to generate food cost analysis report' }, { status: 500 })
  }
}
