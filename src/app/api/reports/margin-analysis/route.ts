import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { sales } from '@/lib/db/schema'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { sql } from 'drizzle-orm'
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

    const { searchParams } = new URL(request.url)
    const fromDateParam = searchParams.get('fromDate')
    const toDateParam = searchParams.get('toDate')
    const groupBy = searchParams.get('groupBy') || 'item'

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

      // The sale carries the branch it was made at, so the scope of the person
      // is the filter of the rows (station 1.9b, B2). The condition is
      // always true for a company-wide person, so their answer is the same.
      const salesScope = branchFilter(scope, sales.branchId) ?? sql`true`

      let rows

      if (groupBy === 'category') {
        rows = await db.execute(sql`
          SELECT
            COALESCE(c.name, 'Uncategorized') AS "name",
            SUM(CAST(si.total AS numeric)) AS "totalRevenue",
            SUM(CAST(si.quantity AS numeric) * CAST(COALESCE(i.cost_price, '0') AS numeric)) AS "totalCost",
            SUM(CAST(si.quantity AS numeric)) AS "unitsSold"
          FROM sale_items si
          JOIN sales ON sales.id = si.sale_id AND sales.tenant_id = si.tenant_id
          LEFT JOIN items i ON i.id = si.item_id AND i.tenant_id = si.tenant_id
          LEFT JOIN categories c ON c.id = i.category_id AND c.tenant_id = si.tenant_id
          WHERE si.tenant_id = ${session.user.tenantId}
            AND (si.line_kind IS NULL OR si.line_kind <> 'service_charge')
            AND sales.created_at >= ${start.toISOString()}::timestamp
            AND sales.created_at < ${endExclusive.toISOString()}::timestamp
            AND sales.status != 'void'
            AND sales.is_return = false
            AND ${salesScope}
          GROUP BY c.name
          ORDER BY "totalRevenue" DESC
        `)
      } else {
        rows = await db.execute(sql`
          SELECT
            COALESCE(i.name, si.item_name) AS "name",
            i.sku,
            SUM(CAST(si.total AS numeric)) AS "totalRevenue",
            SUM(CAST(si.quantity AS numeric) * CAST(COALESCE(i.cost_price, '0') AS numeric)) AS "totalCost",
            SUM(CAST(si.quantity AS numeric)) AS "unitsSold"
          FROM sale_items si
          JOIN sales ON sales.id = si.sale_id AND sales.tenant_id = si.tenant_id
          LEFT JOIN items i ON i.id = si.item_id AND i.tenant_id = si.tenant_id
          WHERE si.tenant_id = ${session.user.tenantId}
            AND (si.line_kind IS NULL OR si.line_kind <> 'service_charge')
            AND sales.created_at >= ${start.toISOString()}::timestamp
            AND sales.created_at < ${endExclusive.toISOString()}::timestamp
            AND sales.status != 'void'
            AND sales.is_return = false
            AND ${salesScope}
          GROUP BY COALESCE(i.name, si.item_name), i.sku
          ORDER BY "totalRevenue" DESC
        `)
      }

      const data = (rows.rows || []).map((r: Record<string, unknown>) => {
        // Money: the revenue, the cost and the profit are rounded at the tenant's
        // currency decimals.
        const totalRevenue = moneyNumber(Number(r.totalRevenue) || 0, currency)
        const totalCost = moneyNumber(Number(r.totalCost) || 0, currency)
        const grossProfit = moneyNumber(subMoney(totalRevenue, totalCost, currency), currency)
        // A percentage, not money: it keeps one decimal and is never rounded at the
        // currency's decimals.
        const marginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0

        return {
          name: r.name,
          sku: r.sku || '',
          totalRevenue,
          totalCost,
          grossProfit,
          marginPct: Math.round(marginPct * 10) / 10,
          // A quantity, not money.
          unitsSold: Number(r.unitsSold) || 0,
        }
      })

      // Overall summary. The totals are exact sums, at the tenant's currency decimals.
      const overallRevenue = moneyNumber(
        sumMoney(data.map((d: { totalRevenue: number }) => toAmountText(d.totalRevenue)), currency),
        currency,
      )
      const overallCost = moneyNumber(
        sumMoney(data.map((d: { totalCost: number }) => toAmountText(d.totalCost)), currency),
        currency,
      )
      const overallProfit = moneyNumber(subMoney(overallRevenue, overallCost, currency), currency)
      const overallMargin = overallRevenue > 0 ? (overallProfit / overallRevenue) * 100 : 0

      return NextResponse.json({
        summary: {
          totalRevenue: overallRevenue,
          totalCost: overallCost,
          totalProfit: overallProfit,
          overallMarginPct: Math.round(overallMargin * 10) / 10,
          itemCount: data.length,
        },
        groupBy,
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/margin-analysis', error)
    return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 })
  }
}
