import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseOrders, purchaseOrderItems, purchases, suppliers } from '@/lib/db/schema'
import { eq, and, sql, gte, lte } from 'drizzle-orm'
import { validateSearchParams, validateParams } from '@/lib/validation/helpers'
import { supplierPerformanceSchema } from '@/lib/validation/schemas/suppliers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { formatMoneyPlain, subMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, scopeOf } from '@/lib/branches/scope'

// GET - Supplier performance metrics
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const parsed = validateSearchParams(request, supplierPerformanceSchema)
  if (!parsed.success) return parsed.response
  const { from: fromDate, to: toDate } = parsed.data

  const result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // Verify supplier exists
    const [supplier] = await db.select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(and(eq(suppliers.tenantId, session.user.tenantId), eq(suppliers.id, id)))

    if (!supplier) return { notFound: true }

    // Station 1.9b, disposition F: the metrics are counted over the orders and
    // the invoices of the branches of the person only, on the totals as well
    // as on the rows (B10).
    const scope = scopeOf(session)

    // Build date conditions for POs
    const poConditions = [eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.supplierId, id)]
    const scopedOrders = branchFilter(scope, purchaseOrders.branchId)
    if (scopedOrders) poConditions.push(scopedOrders)
    if (fromDate) poConditions.push(gte(purchaseOrders.createdAt, new Date(fromDate)))
    if (toDate) poConditions.push(lte(purchaseOrders.createdAt, new Date(toDate)))

    // Total POs
    const [poStats] = await db.select({
      totalOrders: sql<number>`count(*)`,
      totalValue: sql<string>`COALESCE(SUM(total::numeric), 0)`,
      confirmedOrders: sql<number>`count(*) FILTER (WHERE status IN ('confirmed', 'invoice_created'))`,
      cancelledOrders: sql<number>`count(*) FILTER (WHERE status = 'cancelled')`,
    })
      .from(purchaseOrders)
      .where(and(...poConditions))

    // Purchase invoices
    const purchaseConditions = [eq(purchases.tenantId, session.user.tenantId), eq(purchases.supplierId, id)]
    const scopedPurchases = branchFilter(scope, purchases.branchId)
    if (scopedPurchases) purchaseConditions.push(scopedPurchases)
    if (fromDate) purchaseConditions.push(gte(purchases.createdAt, new Date(fromDate)))
    if (toDate) purchaseConditions.push(lte(purchases.createdAt, new Date(toDate)))

    const [purchaseStats] = await db.select({
      totalInvoices: sql<number>`count(*)`,
      totalPurchased: sql<string>`COALESCE(SUM(total::numeric), 0)`,
      totalPaid: sql<string>`COALESCE(SUM(paid_amount::numeric), 0)`,
      avgLeadTime: sql<string>`COALESCE(
        AVG(EXTRACT(EPOCH FROM (created_at - (SELECT po.created_at FROM purchase_orders po WHERE po.tenant_id = purchases.tenant_id AND po.id = purchases.purchase_order_id LIMIT 1))) / 86400),
        0
      )`,
    })
      .from(purchases)
      .where(and(...purchaseConditions))

    // Fulfillment rate: PO items received vs ordered
    const [fulfillment] = await db.select({
      totalOrdered: sql<string>`COALESCE(SUM(COALESCE(purchase_order_items.base_quantity, purchase_order_items.quantity)), 0)`,
      totalReceived: sql<string>`COALESCE(SUM(COALESCE(purchase_order_items.received_base_quantity, purchase_order_items.received_quantity)), 0)`,
    })
      .from(purchaseOrders)
      .innerJoin(purchaseOrderItems, and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id)))
      .where(and(...poConditions))

    const totalOrdered = parseFloat(fulfillment.totalOrdered)
    const totalReceived = parseFloat(fulfillment.totalReceived)
    const fulfillmentRate = totalOrdered > 0 ? (totalReceived / totalOrdered * 100) : 0

    return {
      data: {
        supplier: { id: supplier.id, name: supplier.name },
        metrics: {
          totalOrders: Number(poStats.totalOrders),
          totalOrderValue: formatMoneyPlain(poStats.totalValue, currency),
          confirmedOrders: Number(poStats.confirmedOrders),
          cancelledOrders: Number(poStats.cancelledOrders),
          totalInvoices: Number(purchaseStats.totalInvoices),
          totalPurchased: formatMoneyPlain(purchaseStats.totalPurchased, currency),
          totalPaid: formatMoneyPlain(purchaseStats.totalPaid, currency),
          // The outstanding balance is money: the purchased total minus the paid total.
          outstandingBalance: formatMoneyPlain(
            subMoney(
              moneyText(purchaseStats.totalPurchased, currency),
              moneyText(purchaseStats.totalPaid, currency),
              currency,
            ),
            currency,
          ),
          // The fulfilment rate is a percentage, not money: it keeps two decimals.
          fulfillmentRate: Math.round(fulfillmentRate * 100) / 100,
          // The lead time is a number of days, not money: it keeps one decimal.
          avgLeadTimeDays: Math.round(parseFloat(purchaseStats.avgLeadTime) * 10) / 10,
        },
      },
    }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  if ('notFound' in result) return NextResponse.json({ error: 'Supplier not found' }, { status: 404 })
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
