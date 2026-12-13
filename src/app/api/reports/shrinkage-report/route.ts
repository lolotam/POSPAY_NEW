import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { warehouses } from '@/lib/db/schema'
import { warehouseBranchFilter, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { sql } from 'drizzle-orm'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { addMoney, subMoney } from '@/lib/money'
import { utcTimestampToIso } from '@/lib/db/utc-timestamp'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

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

      // The stock location of the stock take carries its branch, so the scope
      // of the person is the filter of the rows (station 1.9b, B2 and B1a).
      // The condition is always true for a company-wide person, so their
      // answer stays the same.
      const warehouseScope = warehouseBranchFilter(scope, warehouses.branchId) ?? sql`true`

      // Stock take items with non-zero variance, joined with stock takes for date filtering
      const rows = await db.execute(sql`
        SELECT
          sti.id,
          sti.item_name AS "itemName",
          sti.item_sku AS "sku",
          CAST(sti.expected_quantity AS numeric) AS "expectedQty",
          CAST(sti.counted_quantity AS numeric) AS "actualQty",
          CAST(sti.variance AS numeric) AS "variance",
          CAST(sti.cost_price AS numeric) AS "costPrice",
          CAST(sti.variance_value AS numeric) AS "varianceValue",
          st.count_no AS "stockTakeNo",
          st.created_at AS "stockTakeDate",
          sti.notes
        FROM stock_take_items sti
        JOIN stock_takes st ON st.id = sti.stock_take_id
        LEFT JOIN warehouses ON warehouses.id = st.warehouse_id
        WHERE sti.tenant_id = ${session.user.tenantId}
          AND st.tenant_id = ${session.user.tenantId}
          AND st.status IN ('completed', 'pending_review')
          AND st.created_at >= ${fromDate}::date
          AND st.created_at < (${toDate}::date + interval '1 day')
          AND sti.variance IS NOT NULL
          AND CAST(sti.variance AS numeric) != 0
          AND ${warehouseScope}
        ORDER BY CAST(sti.variance_value AS numeric) ASC
      `)

      const data = (rows.rows || []).map((r: Record<string, unknown>) => ({
        id: r.id,
        itemName: r.itemName,
        sku: r.sku || '',
        // Quantities, not money.
        expectedQty: Number(r.expectedQty) || 0,
        actualQty: Number(r.actualQty) || 0,
        variance: Number(r.variance) || 0,
        // Money.
        costPrice: moneyNumber(Number(r.costPrice) || 0, currency),
        varianceValue: moneyNumber(Number(r.varianceValue) || 0, currency),
        stockTakeNo: r.stockTakeNo,
        stockTakeDate: utcTimestampToIso(r.stockTakeDate),
        notes: r.notes,
      }))

      // Calculate summary. Money: the shortage and the excess values are summed
      // exactly, at the tenant's currency decimals.
      let totalShortageValue = '0'
      let totalExcessValue = '0'
      let shortageCount = 0
      let excessCount = 0

      for (const d of data) {
        if (d.varianceValue < 0) {
          totalShortageValue = addMoney(totalShortageValue, toAmountText(Math.abs(d.varianceValue)), currency)
          shortageCount++
        } else {
          totalExcessValue = addMoney(totalExcessValue, toAmountText(d.varianceValue), currency)
          excessCount++
        }
      }

      const netVariance = subMoney(totalExcessValue, totalShortageValue, currency)

      return NextResponse.json({
        summary: {
          totalShortageValue: moneyNumber(totalShortageValue, currency),
          totalExcessValue: moneyNumber(totalExcessValue, currency),
          netVariance: moneyNumber(netVariance, currency),
          itemsAffected: data.length,
          shortageCount,
          excessCount,
        },
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/shrinkage-report', error)
    return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 })
  }
}
