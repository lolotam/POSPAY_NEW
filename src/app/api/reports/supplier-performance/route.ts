import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { suppliers, purchaseOrders, purchases } from '@/lib/db/schema'
import { sql, and, eq, gte, lte } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'

// GET - Summary supplier performance for all suppliers
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('from')
    const toDate = searchParams.get('to')

    const result = await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report
      // (station 1.9b, B2).
      const scope = scopeOf(session)
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The purchase order and the purchase carry the branch they were made
      // at, so the scope of the person is the filter of the rows (station
      // 1.9b, B2). The condition is always true for a company-wide person,
      // so their answer stays the same.
      const poScope = branchFilter(scope, purchaseOrders.branchId) ?? sql`true`
      const purchaseScope = branchFilter(scope, purchases.branchId) ?? sql`true`

      // Build date conditions for purchase orders (raw SQL aliases for subqueries)
      const poDateCondition = fromDate || toDate
        ? sql`AND ${and(
            ...[
              ...(fromDate ? [gte(purchaseOrders.createdAt, new Date(fromDate))] : []),
              ...(toDate ? [lte(purchaseOrders.createdAt, new Date(toDate + 'T23:59:59'))] : []),
            ]
          )}`
        : sql``

      // Build date conditions for purchases (same date range)
      const purchaseDateCondition = fromDate || toDate
        ? sql`AND ${and(
            ...[
              ...(fromDate ? [gte(purchases.createdAt, new Date(fromDate))] : []),
              ...(toDate ? [lte(purchases.createdAt, new Date(toDate + 'T23:59:59'))] : []),
            ]
          )}`
        : sql``

      // The correlated subqueries name the outer table in plain text: a column
      // interpolated into the template is rendered without its table ("id"), so
      // the subquery would compare the purchase with itself and every supplier
      // would come back without activity.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any[] = await db.select({
        id: suppliers.id,
        name: suppliers.name,
        totalOrders: sql<number>`COALESCE((
          SELECT count(*) FROM purchase_orders
          WHERE purchase_orders.supplier_id = suppliers.id
          AND purchase_orders.tenant_id = suppliers.tenant_id
          AND purchase_orders.status NOT IN ('cancelled', 'draft')
          ${poDateCondition}
          AND ${poScope}
        ), 0)`,
        totalOrderValue: sql<string>`COALESCE((
          SELECT SUM(purchase_orders.total::numeric) FROM purchase_orders
          WHERE purchase_orders.supplier_id = suppliers.id
          AND purchase_orders.tenant_id = suppliers.tenant_id
          AND purchase_orders.status NOT IN ('cancelled', 'draft')
          ${poDateCondition}
          AND ${poScope}
        ), 0)`,
        totalInvoices: sql<number>`COALESCE((
          SELECT count(*) FROM purchases
          WHERE purchases.supplier_id = suppliers.id
          AND purchases.tenant_id = suppliers.tenant_id
          AND purchases.status NOT IN ('cancelled', 'draft')
          AND purchases.is_return = false
          ${purchaseDateCondition}
          AND ${purchaseScope}
        ), 0)`,
        totalPurchased: sql<string>`COALESCE((
          SELECT SUM(purchases.total::numeric) FROM purchases
          WHERE purchases.supplier_id = suppliers.id
          AND purchases.tenant_id = suppliers.tenant_id
          AND purchases.status NOT IN ('cancelled', 'draft')
          AND purchases.is_return = false
          ${purchaseDateCondition}
          AND ${purchaseScope}
        ), 0)`,
        outstandingBalance: sql<string>`COALESCE((
          SELECT SUM((purchases.total::numeric - purchases.paid_amount::numeric)) FROM purchases
          WHERE purchases.supplier_id = suppliers.id
          AND purchases.tenant_id = suppliers.tenant_id
          AND purchases.status NOT IN ('cancelled', 'draft')
          AND purchases.is_return = false
          AND ${purchaseScope}
        ), 0)`,
      })
        .from(suppliers)
        .where(eq(suppliers.tenantId, session.user.tenantId))

      // Filter to suppliers with activity
      const activeSuppliers = data.filter(s => Number(s.totalOrders) > 0 || Number(s.totalInvoices) > 0)

      // Sort by total order value descending
      activeSuppliers.sort((a, b) => parseFloat(b.totalOrderValue) - parseFloat(a.totalOrderValue))

      // Money: the amounts stay decimal text, at the tenant's currency decimals.
      return activeSuppliers.map((s) => ({
        ...s,
        totalOrderValue: moneyText(s.totalOrderValue, currency),
        totalPurchased: moneyText(s.totalPurchased, currency),
        outstandingBalance: moneyText(s.outstandingBalance, currency),
      }))
    })

    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/supplier-performance', error)
    return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 })
  }
}
