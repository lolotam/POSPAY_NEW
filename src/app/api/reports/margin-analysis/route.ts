import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { saleItems, items, categories, sales } from '@/lib/db/schema'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { sql } from 'drizzle-orm'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { salesPeriod } from '@/lib/reports/sales-period'
import { costAvailabilityOf, costAvailabilityTotals, profitCostSql, profitEstimatedCostSql, profitEstimatedLineCountSql, profitQuantitySql, profitRecognizedCostSql, profitRecognizedLineCountSql, profitRevenueSql } from '@/lib/reports/persisted-cost'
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
            COALESCE(${categories.name}, 'Uncategorized') AS "name",
            ${profitRevenueSql} AS "totalRevenue",
            ${profitCostSql} AS "totalCost",
            ${profitRecognizedCostSql} AS "recognizedCost",
            ${profitEstimatedCostSql} AS "estimatedCost",
            ${profitRecognizedLineCountSql} AS "recognizedLines",
            ${profitEstimatedLineCountSql} AS "estimatedLines",
            ${profitQuantitySql} AS "unitsSold"
          FROM ${saleItems}
          JOIN ${sales} ON ${sales.id} = ${saleItems.saleId} AND ${sales.tenantId} = ${saleItems.tenantId}
          LEFT JOIN ${items} ON ${items.id} = ${saleItems.itemId} AND ${items.tenantId} = ${saleItems.tenantId}
          LEFT JOIN ${categories} ON ${categories.id} = ${items.categoryId} AND ${categories.tenantId} = ${saleItems.tenantId}
          WHERE ${saleItems.tenantId} = ${session.user.tenantId}
            AND (${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')
            AND ${sales.createdAt} >= ${start.toISOString()}::timestamp
            AND ${sales.createdAt} < ${endExclusive.toISOString()}::timestamp
            AND ${sales.status} != 'void'
            AND ${salesScope}
          GROUP BY ${categories.name}
          ORDER BY "totalRevenue" DESC
        `)
      } else {
        rows = await db.execute(sql`
          SELECT
            COALESCE(${items.name}, ${saleItems.itemName}) AS "name",
            ${items.sku} AS "sku",
            ${profitRevenueSql} AS "totalRevenue",
            ${profitCostSql} AS "totalCost",
            ${profitRecognizedCostSql} AS "recognizedCost",
            ${profitEstimatedCostSql} AS "estimatedCost",
            ${profitRecognizedLineCountSql} AS "recognizedLines",
            ${profitEstimatedLineCountSql} AS "estimatedLines",
            ${profitQuantitySql} AS "unitsSold"
          FROM ${saleItems}
          JOIN ${sales} ON ${sales.id} = ${saleItems.saleId} AND ${sales.tenantId} = ${saleItems.tenantId}
          LEFT JOIN ${items} ON ${items.id} = ${saleItems.itemId} AND ${items.tenantId} = ${saleItems.tenantId}
          WHERE ${saleItems.tenantId} = ${session.user.tenantId}
            AND (${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')
            AND ${sales.createdAt} >= ${start.toISOString()}::timestamp
            AND ${sales.createdAt} < ${endExclusive.toISOString()}::timestamp
            AND ${sales.status} != 'void'
            AND ${salesScope}
          GROUP BY COALESCE(${items.name}, ${saleItems.itemName}), ${items.sku}
          ORDER BY "totalRevenue" DESC
        `)
      }

      const rawRows = (rows.rows || []) as Record<string, unknown>[]
      const data = rawRows.map((r) => {
        // Money: the revenue, the cost and the profit are rounded at the tenant's
        // currency decimals.
        const totalRevenue = moneyNumber(Number(r.totalRevenue) || 0, currency)
        const totalCost = moneyNumber(Number(r.totalCost) || 0, currency)
        const grossProfit = moneyNumber(subMoney(totalRevenue, totalCost, currency), currency)
        // A percentage, not money: it keeps one decimal and is never rounded at the
        // currency's decimals.
        const marginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0
        const availability = costAvailabilityOf(r, currency)

        return {
          name: r.name,
          sku: r.sku || '',
          totalRevenue,
          totalCost,
          grossProfit,
          marginPct: Math.round(marginPct * 10) / 10,
          // A quantity, not money.
          unitsSold: Number(r.unitsSold) || 0,
          recognizedCost: availability.recognizedCost,
          estimatedCost: availability.estimatedCost,
          costAvailability: availability.costAvailability,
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
      // The raw subtotals are summed before the one rounding at the currency's
      // decimals; an empty summary carries no classification at all.
      const overallAvailability = costAvailabilityTotals(rawRows, currency)

      return NextResponse.json({
        summary: {
          totalRevenue: overallRevenue,
          totalCost: overallCost,
          totalProfit: overallProfit,
          overallMarginPct: Math.round(overallMargin * 10) / 10,
          itemCount: data.length,
          recognizedCost: overallAvailability.recognizedCost,
          estimatedCost: overallAvailability.estimatedCost,
          costAvailability: overallAvailability.costAvailability,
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
