import { historical, lockItems, parents, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import { supplierQuotations, supplierQuotationItems, purchaseOrders, purchaseOrderItems } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { convertQuotationToPOSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { mulMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { purchaseOrderInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// POST - Convert awarded quotation to PO
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await purchaseTransaction(async (session, tx, client, afterCommit) => {
      // Station 1.9b, review round 2 (finding 1): a supplier quotation carries no
      // branch, so the conversion is a company-wide screen (OD-3). A scoped person
      // is refused before any read (B7): otherwise they could convert a quotation
      // of another branch by sending a warehouse of their own branch.
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, convertQuotationToPOSchema)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    const [quotation] = await tx.select()
      .from(supplierQuotations)
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))
      .for('update')

    if (!quotation) return { error: NextResponse.json({ error: 'Quotation not found' }, { status: 404 }) }
    if (quotation.status !== 'received') {
      return { error: NextResponse.json({ error: 'Only received quotations can be converted to PO' }, { status: 400 }) }
    }

    const qItems = await tx.select()
      .from(supplierQuotationItems)
      .where(and(eq(supplierQuotationItems.tenantId, session.user.tenantId), eq(supplierQuotationItems.quotationId, id)))

    if (qItems.length === 0) {
      return { error: NextResponse.json({ error: 'Quotation has no items' }, { status: 400 }) }
    }

    // Recalculate tax using templates for PO (dual mode)
    const lineItems = qItems.map(item => ({
      itemId: item.itemId,
      lineTotal: mulMoney(item.unitPrice, item.quantity, currency),
    }))
    const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'purchase' })

    // Use template values if available, otherwise carry SQ values
    const hasTemplateTax = Boolean(taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0)
    const poSubtotal = hasTemplateTax
      ? toDbAmount(moneyText(taxResult.subtotal, currency), currency, { integerDigits: 11 })
      : toDbAmount(quotation.subtotal, currency, { integerDigits: 11 })
    const poTaxAmount = hasTemplateTax
      ? toDbAmount(moneyText(taxResult.totalTax, currency), currency, { integerDigits: 11 })
      : toDbAmount(quotation.taxAmount, currency, { integerDigits: 11 })
    const poTotal = hasTemplateTax
      ? toDbAmount(moneyText(taxResult.total, currency), currency, { integerDigits: 11 })
      : toDbAmount(quotation.total, currency, { integerDigits: 11 })
    const poTaxBreakdown = hasTemplateTax
      ? toTaxBreakdownJson(taxResult.taxBreakdown)
      : (quotation.taxBreakdown ? toTaxBreakdownJson(quotation.taxBreakdown as Parameters<typeof toTaxBreakdownJson>[0]) : null)

    // Station 1.8: the branch of the converted order is the branch of the
    // stock location that receives the goods. The resolver locks that stock
    // location FOR SHARE, so it cannot move between this decision and the
    // insert below.
    let orderBranchId: string | null = null
    try {
      orderBranchId = await branchOfWarehouse(
        tx,
        session.user.tenantId,
        body.warehouseId
      )
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    // Station 1.9, K6: the order lands in the branch of the receiving stock
    // location, so that branch has to be inside the scope of the person. The
    // check runs before the counter, so a refused request burns no order number.
    requireBranchAccess(scopeOf(session), orderBranchId)
    await parents(tx, session.user.tenantId, session.user.id, quotation.supplierId)

    const orderNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PO', new Date())

    await lockItems(tx, client, session.user.tenantId, qItems.flatMap(l => l.itemId ? [l.itemId] : []))
    const [newOrder] = await tx.insert(purchaseOrders).values(purchaseOrderInsert({
      tenantId: session.user.tenantId,
      orderNo,
      supplierId: quotation.supplierId,
      warehouseId: body.warehouseId,
      // Station 1.8: the branch of the receiving stock location.
      branchId: orderBranchId,
      expectedDeliveryDate: body.expectedDeliveryDate || null,
      notes: body.notes || `Created from quotation ${quotation.quotationNo}`,
      status: 'draft',
      subtotal: poSubtotal,
      taxAmount: poTaxAmount,
      taxBreakdown: poTaxBreakdown,
      total: poTotal,
      createdBy: session.user.id,
    })).returning()

    await tx.insert(purchaseOrderItems).values(
      qItems.map((item, idx) => {
        const perItem = hasTemplateTax ? taxResult.perItemTax[idx] : null
        return {
          tenantId: session.user.tenantId,
          purchaseOrderId: newOrder.id,
          itemId: item.itemId,
          itemName: item.itemName,
          ...historical(item),
          quantity: item.quantity,
          unitPrice: toDbAmount(item.unitPrice, currency, { integerDigits: 11 }),
          tax: toDbAmount(item.tax, currency, { integerDigits: 11 }), // Keep legacy flat amount
          taxRate: perItem ? perItem.taxRate.toString() : (item.taxRate || '0'),
          taxAmount: perItem
            ? toDbAmount(moneyText(perItem.taxAmount, currency), currency, { integerDigits: 13 })
            : toDbAmount(item.taxAmount || '0', currency, { integerDigits: 13 }),
          taxBreakdown: perItem?.taxBreakdown
            ? toTaxBreakdownJson(perItem.taxBreakdown)
            : (item.taxBreakdown ? toTaxBreakdownJson(item.taxBreakdown as Parameters<typeof toTaxBreakdownJson>[0]) : null),
          total: toDbAmount(item.total, currency, { integerDigits: 11 }),
        }
      })
    )

    // Mark quotation as awarded
    await tx.update(supplierQuotations)
      .set({
        status: 'awarded',
        convertedToPOId: newOrder.id,
        updatedAt: new Date(),
      })
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))

    afterCommit(() => logAndBroadcast(session.user.tenantId, 'supplier-quotation', 'updated', id))
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'created', newOrder.id, { branchIds: [newOrder.branchId] }))

    return { data: { purchaseOrderId: newOrder.id, orderNo: newOrder.orderNo } }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
