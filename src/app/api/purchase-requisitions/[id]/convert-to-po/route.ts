import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseRequisitions, purchaseRequisitionItems, purchaseOrders, purchaseOrderItems, suppliers } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { convertRequisitionToPOSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { purchaseOrderInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'

// POST - Convert approved requisition to purchase order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, convertRequisitionToPOSchema)
  if (!parsed.success) return parsed.response
  const body = parsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return { error: quotaError }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    const [requisition] = await tx.select()
      .from(purchaseRequisitions)
      .where(eq(purchaseRequisitions.id, id))
      .for('update')

    if (!requisition) return { error: NextResponse.json({ error: 'Requisition not found' }, { status: 404 }) }
    if (requisition.status !== 'approved' && requisition.status !== 'partially_ordered') {
      return { error: NextResponse.json({ error: 'Only approved or partially ordered requisitions can be converted' }, { status: 400 }) }
    }

    // Validate supplier
    const [supplier] = await tx.select({ id: suppliers.id })
      .from(suppliers)
      .where(eq(suppliers.id, body.supplierId))

    if (!supplier) return { error: NextResponse.json({ error: 'Supplier not found' }, { status: 404 }) }

    // Get items to convert
    const reqItems = await tx.select()
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, id))

    // Filter to only unordered/partially ordered items
    const itemsToConvert = reqItems.filter(item => {
      if (body.itemIds?.length) {
        if (!body.itemIds.includes(item.id)) return false
      }
      const remaining = parseFloat(item.quantity) - parseFloat(item.orderedQuantity)
      return remaining > 0
    })

    if (itemsToConvert.length === 0) {
      return { error: NextResponse.json({ error: 'No items available to convert (all already ordered)' }, { status: 400 }) }
    }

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

    // Create PO
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const orderNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.purchaseOrder, `PO-${dateStr}-`)

    // Station 1.9, K6: the order lands in the branch of the receiving stock
    // location, so that branch has to be inside the scope of the person.
    requireBranchAccess(scopeOf(session), orderBranchId)

    const [newOrder] = await tx.insert(purchaseOrders).values(purchaseOrderInsert({
      tenantId: session.user.tenantId,
      orderNo,
      supplierId: body.supplierId,
      warehouseId: body.warehouseId,
      // Station 1.8: the branch of the receiving stock location.
      branchId: orderBranchId,
      expectedDeliveryDate: body.expectedDeliveryDate || null,
      notes: body.notes || `Created from requisition ${requisition.requisitionNo}`,
      status: 'draft',
      createdBy: session.user.id,
    })).returning()

    // Create PO items from requisition items
    const lineTotals: string[] = []
    const poItems = itemsToConvert.map(item => {
      const remaining = parseFloat(item.quantity) - parseFloat(item.orderedQuantity)
      const itemTotal = mulMoney(item.estimatedUnitPrice, remaining, currency)
      lineTotals.push(itemTotal)

      return {
        tenantId: session.user.tenantId,
        purchaseOrderId: newOrder.id,
        itemId: item.itemId,
        itemName: item.itemName,
        quantity: remaining.toString(),
        unitPrice: toDbAmount(item.estimatedUnitPrice, currency, { integerDigits: 11 }),
        tax: toDbAmount('0', currency, { integerDigits: 11 }),
        total: toDbAmount(itemTotal, currency, { integerDigits: 11 }),
      }
    })

    const subtotal = sumMoney(lineTotals, currency)
    const subtotalDb = toDbAmount(subtotal, currency, { integerDigits: 11 })

    await tx.insert(purchaseOrderItems).values(poItems)

    // Update PO totals
    await tx.update(purchaseOrders)
      .set({
        subtotal: subtotalDb,
        total: subtotalDb,
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, newOrder.id))

    // Update ordered quantities on requisition items
    for (const item of itemsToConvert) {
      const remaining = parseFloat(item.quantity) - parseFloat(item.orderedQuantity)
      await tx.update(purchaseRequisitionItems)
        .set({
          orderedQuantity: (parseFloat(item.orderedQuantity) + remaining).toFixed(3),
        })
        .where(eq(purchaseRequisitionItems.id, item.id))
    }

    // Check if all items are fully ordered
    const updatedItems = await tx.select()
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, id))

    const allOrdered = updatedItems.every(
      item => parseFloat(item.orderedQuantity) >= parseFloat(item.quantity)
    )

    await tx.update(purchaseRequisitions)
      .set({
        status: allOrdered ? 'ordered' : 'partially_ordered',
        updatedAt: new Date(),
      })
      .where(eq(purchaseRequisitions.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-requisition', 'updated', id)
    logAndBroadcast(session.user.tenantId, 'purchase-order', 'created', newOrder.id, { branchIds: [newOrder.branchId] })

    return { data: { purchaseOrderId: newOrder.id, orderNo: newOrder.orderNo } }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
