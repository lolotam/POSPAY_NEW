import { commercial, historical, uomErrorResponse } from '@/lib/uom/purchase'
import { unitCost, basis } from '@/lib/uom/cost'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { supplierQuotations, supplierQuotationItems, suppliers } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET - Compare quotations side by side
export async function GET(request: NextRequest) {
  try {
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b, disposition C: this screen has no branch dimension, so it
    // is reserved for company-wide users (OD-3). The check runs before any
    // read and before any cache lookup (B7).
    requireCompanyScreen(scopeOf(session))

    const { searchParams } = new URL(request.url)
    const quotationIds = searchParams.get('ids')?.split(',').filter(Boolean) || []
    const requisitionId = searchParams.get('requisitionId')

    // Validate UUID format for ID params
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (requisitionId && !UUID_RE.test(requisitionId)) {
      return { error: NextResponse.json({ error: 'Invalid requisitionId format' }, { status: 400 }) }
    }
    for (const qId of quotationIds) {
      if (!UUID_RE.test(qId)) {
        return { error: NextResponse.json({ error: 'Invalid quotation ID format' }, { status: 400 }) }
      }
    }

    if (quotationIds.length === 0 && !requisitionId) {
      return { error: NextResponse.json({ error: 'Provide quotation ids or requisitionId' }, { status: 400 }) }
    }

    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const currency = await getTenantCurrency(db, session.user.tenantId)

    let qIds = quotationIds

    // If requisitionId provided, find all quotations for that requisition
    if (requisitionId) {
      const quotations = await db.select({ id: supplierQuotations.id })
        .from(supplierQuotations)
        .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.requisitionId, requisitionId)))

      qIds = quotations.map(q => q.id)
    }

    if (qIds.length === 0) {
      return { quotations: [], comparison: [] }
    }

    // Get quotation headers
    const quotationHeaders = await db.select({
      id: supplierQuotations.id,
      quotationNo: supplierQuotations.quotationNo,
      supplierId: supplierQuotations.supplierId,
      supplierName: suppliers.name,
      status: supplierQuotations.status,
      validUntil: supplierQuotations.validUntil,
      deliveryDays: supplierQuotations.deliveryDays,
      paymentTerms: supplierQuotations.paymentTerms,
      subtotal: supplierQuotations.subtotal,
      taxAmount: supplierQuotations.taxAmount,
      total: supplierQuotations.total,
    })
      .from(supplierQuotations)
      .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(supplierQuotations.supplierId, suppliers.id)))
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), inArray(supplierQuotations.id, qIds)))

    // Get all items across all quotations
    const allItems = await db.select()
      .from(supplierQuotationItems)
      .where(and(eq(supplierQuotationItems.tenantId, session.user.tenantId), inArray(supplierQuotationItems.quotationId, qIds)))

    // Build comparison matrix: group by itemName
    const itemMap = new Map<string, {
      offers: Array<typeof allItems[number] & { baseCost: string }>
      itemName: string
      itemId: string | null
      quotations: Record<string, {
        quotationId: string
        unitPrice: string
        quantity: string
        tax: string
        total: string
        deliveryDays: number | null
      }>
    }>()

    for (const item of allItems) {
      const key = item.itemId || item.itemName
      if (!itemMap.has(key)) {
        itemMap.set(key, {
          itemName: item.itemName,
          itemId: item.itemId,
          quotations: {}, offers: [],
        })
      }
      historical(item)
      const cost = unitCost({ quantity: item.baseQuantity ?? item.quantity,
        value: basis(commercial(item, item.quantity, currency), currency) })
      itemMap.get(key)!.offers.push({ ...item, baseCost: cost.amount })
      itemMap.get(key)!.quotations[item.quotationId] = {
        quotationId: item.quotationId,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        tax: item.tax,
        total: item.total,
        deliveryDays: item.deliveryDays,
      }
    }

    // Mark best prices
    const comparison = Array.from(itemMap.values()).map(row => {
      const ratio = (item: typeof allItems[number]) => unitCost({
        quantity: item.baseQuantity ?? item.quantity, value: basis(commercial(item, item.quantity, currency), currency),
      }).exactRate
      row.offers.sort((a, b) => {
        const x = ratio(a), y = ratio(b)
        const d = x.numerator * y.denominator - y.numerator * x.denominator
        return d < 0 ? -1 : d > 0 ? 1 : 0
      })
      return {
        ...row, currency, bestPrice: row.offers[0].baseCost, bestQuotationId: row.offers[0].quotationId,
      }
    })

    return { quotations: quotationHeaders, comparison }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
