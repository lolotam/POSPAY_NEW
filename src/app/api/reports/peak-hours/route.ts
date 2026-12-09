import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { sales } from '@/lib/db/schema'
import { eq, and, sql, gte, lte } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { addMoney, mulDivMoney } from '@/lib/money'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'restaurant') {
      return NextResponse.json({ error: 'This report is only available for restaurant businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('fromDate')
    const toDate = searchParams.get('toDate')

    if (!fromDate || !toDate) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {

      // The scope of the person decides the branches of the report

      // (station 1.9b, B2).

      const scope = scopeOf(session)
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Sales grouped by hour of day
      const data = await db.select({
        hour: sql<number>`EXTRACT(HOUR FROM ${sales.createdAt})::int`,
        orderCount: sql<number>`COUNT(*)::int`,
        totalRevenue: sql<string>`COALESCE(SUM(CAST(${sales.total} AS numeric)), 0)`,
        avgOrderValue: sql<string>`CASE WHEN COUNT(*) > 0 THEN SUM(CAST(${sales.total} AS numeric)) / COUNT(*) ELSE 0 END`,
      })
        .from(sales)
        .where(and(
          eq(sales.tenantId, session.user.tenantId),
          gte(sales.createdAt, new Date(fromDate)),
          lte(sales.createdAt, new Date(toDate + 'T23:59:59')),
          sql`${sales.status} != 'void'`,
          eq(sales.isReturn, false),
          // The sale carries the branch it was made at, so the scope of
          // the person is the filter of the rows (station 1.9b, B2).
          branchFilter(scope, sales.branchId),
        ))
        .groupBy(sql`EXTRACT(HOUR FROM ${sales.createdAt})`)
        .orderBy(sql`EXTRACT(HOUR FROM ${sales.createdAt})`)

      let totalOrders = 0
      // Money: the revenue is summed exactly, at the tenant's currency decimals.
      let totalRevenue = '0'
      let peakHour = 0
      let peakOrders = 0

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const hours = data.map((row: any) => {
        const orderCount = row.orderCount
        const revenue = moneyNumber(row.totalRevenue, currency)
        totalOrders += orderCount
        totalRevenue = addMoney(totalRevenue, toAmountText(revenue), currency)

        if (orderCount > peakOrders) {
          peakOrders = orderCount
          peakHour = row.hour
        }

        return {
          hour: row.hour,
          hourLabel: `${row.hour.toString().padStart(2, '0')}:00`,
          orderCount,
          totalRevenue: revenue,
          avgOrderValue: moneyNumber(row.avgOrderValue, currency),
        }
      })

      const hoursWithData = hours.length
      const totalRevenueNumber = moneyNumber(totalRevenue, currency)
      const avgHourlyRevenue = hoursWithData > 0
        ? moneyNumber(mulDivMoney(totalRevenue, 1, hoursWithData, currency), currency)
        : 0

      return NextResponse.json({
        summary: {
          peakHour: `${peakHour.toString().padStart(2, '0')}:00`,
          peakOrders,
          totalOrders,
          totalRevenue: totalRevenueNumber,
          avgHourlyRevenue,
        },
        data: hours,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/peak-hours', error)
    return NextResponse.json({ error: 'Failed to generate peak hours report' }, { status: 500 })
  }
}
