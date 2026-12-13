import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { stockMovements } from '@/lib/db/schema'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { sql } from 'drizzle-orm'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { addMoney, sumMoney } from '@/lib/money'
import { utcTimestampToIso } from '@/lib/db/utc-timestamp'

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

      // The movement carries the branch it happened at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2). The condition
      // is always true for a company-wide person, so their answer is the same.
      const movementScope = branchFilter(scope, stockMovements.branchId) ?? sql`true`

      // Stock movements of type 'adjustment' with negative quantity represent waste/write-offs/damage
      // referenceType or notes may contain the reason (e.g., 'write_off', 'waste', 'damage', 'expired')
      const rows = await db.execute(sql`
        SELECT
          stock_movements.id,
          stock_movements.item_id AS "itemId",
          i.name AS "itemName",
          i.sku,
          COALESCE(c.name, 'Uncategorized') AS "category",
          ABS(CAST(stock_movements.quantity AS numeric)) AS "quantity",
          CAST(COALESCE(i.cost_price, '0') AS numeric) AS "costPrice",
          ABS(CAST(stock_movements.quantity AS numeric)) * CAST(COALESCE(i.cost_price, '0') AS numeric) AS "totalValue",
          COALESCE(stock_movements.reference_type, 'adjustment') AS "reason",
          stock_movements.notes,
          stock_movements.created_at AS "date"
        FROM stock_movements
        JOIN items i ON i.id = stock_movements.item_id
        LEFT JOIN categories c ON c.id = i.category_id
        WHERE stock_movements.tenant_id = ${session.user.tenantId}
          AND stock_movements.type = 'adjustment'
          AND CAST(stock_movements.quantity AS numeric) < 0
          AND stock_movements.created_at >= ${fromDate}::date
          AND stock_movements.created_at < (${toDate}::date + interval '1 day')
          AND ${movementScope}
        ORDER BY stock_movements.created_at DESC
      `)

      const data = (rows.rows || []).map((r: Record<string, unknown>) => ({
        id: r.id,
        itemId: r.itemId,
        itemName: r.itemName,
        sku: r.sku || '',
        category: r.category,
        // A quantity, not money.
        quantity: Number(r.quantity) || 0,
        // Money.
        costPrice: moneyNumber(Number(r.costPrice) || 0, currency),
        totalValue: moneyNumber(Number(r.totalValue) || 0, currency),
        reason: r.reason,
        notes: r.notes,
        date: utcTimestampToIso(r.date),
      }))

      // Money: the waste value is the exact sum of the wasted values, at the tenant's
      // currency decimals.
      const totalWasteValue = moneyNumber(
        sumMoney(data.map((d: { totalValue: number }) => toAmountText(d.totalValue)), currency),
        currency,
      )
      // A quantity, not money.
      const totalItemsWasted = data.reduce((s: number, d: { quantity: number }) => s + d.quantity, 0)

      // Find top wasted item by total value
      const wasteByItem = new Map<string, { name: string; value: string }>()
      for (const d of data) {
        const key = d.itemId as string
        const existing = wasteByItem.get(key)
        wasteByItem.set(key, {
          name: (existing?.name ?? d.itemName) as string,
          value: addMoney(existing?.value ?? '0', toAmountText(d.totalValue), currency),
        })
      }
      const topWastedItem = Array.from(wasteByItem.values())
        .sort((a, b) => Number(b.value) - Number(a.value))[0]?.name || 'N/A'

      // Waste by category for chart — sorted by value descending
      const wasteByCategoryTotals = new Map<string, string>()
      for (const d of data) {
        const cat = d.category as string
        wasteByCategoryTotals.set(
          cat,
          addMoney(wasteByCategoryTotals.get(cat) ?? '0', toAmountText(d.totalValue), currency),
        )
      }
      const wasteByCategory: Record<string, number> = {}
      for (const [k, v] of Array.from(wasteByCategoryTotals.entries()).sort(([, a], [, b]) => Number(b) - Number(a))) {
        wasteByCategory[k] = moneyNumber(v, currency)
      }

      return NextResponse.json({
        summary: {
          totalWasteValue,
          totalItemsWasted: Math.round(totalItemsWasted * 1000) / 1000,
          topWastedItem,
          recordCount: data.length,
        },
        byCategory: wasteByCategory,
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/waste-analysis', error)
    return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 })
  }
}
