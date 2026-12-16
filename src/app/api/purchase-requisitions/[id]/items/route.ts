import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseRequisitions, purchaseRequisitionItems, suppliers, warehouses } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addRequisitionItemSchema, updateRequisitionItemsSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const data = await db.select({
      id: purchaseRequisitionItems.id,
      itemId: purchaseRequisitionItems.itemId,
      itemName: purchaseRequisitionItems.itemName,
      quantity: purchaseRequisitionItems.quantity,
      orderedQuantity: purchaseRequisitionItems.orderedQuantity,
      estimatedUnitPrice: purchaseRequisitionItems.estimatedUnitPrice,
      estimatedTotal: purchaseRequisitionItems.estimatedTotal,
      preferredSupplierId: purchaseRequisitionItems.preferredSupplierId,
      preferredSupplierName: suppliers.name,
      warehouseId: purchaseRequisitionItems.warehouseId,
      warehouseName: warehouses.name,
      notes: purchaseRequisitionItems.notes,
    })
      .from(purchaseRequisitionItems)
      .leftJoin(suppliers, eq(purchaseRequisitionItems.preferredSupplierId, suppliers.id))
      .leftJoin(warehouses, eq(purchaseRequisitionItems.warehouseId, warehouses.id))
      .where(eq(purchaseRequisitionItems.requisitionId, id))

    return data
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (result instanceof NextResponse) return result
  return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, addRequisitionItemSchema)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'createRequisitions')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    const [requisition] = await tx.select()
      .from(purchaseRequisitions)
      .where(eq(purchaseRequisitions.id, id))
      .for('update')

    if (!requisition) return { error: NextResponse.json({ error: 'Requisition not found' }, { status: 404 }) }
    if (requisition.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Can only add items to draft requisitions' }, { status: 400 }) }
    }

    const unitPriceText = toAmountText(body.estimatedUnitPrice || 0)
    const estimatedTotal = mulMoney(unitPriceText, body.quantity || 0, currency)

    const [item] = await tx.insert(purchaseRequisitionItems).values({
      tenantId: session.user.tenantId,
      requisitionId: id,
      itemId: body.itemId || null,
      itemName: body.itemName,
      quantity: body.quantity.toString(),
      estimatedUnitPrice: toDbAmount(unitPriceText, currency, { integerDigits: 11 }),
      estimatedTotal: toDbAmount(estimatedTotal, currency, { integerDigits: 11 }),
      preferredSupplierId: body.preferredSupplierId || null,
      warehouseId: body.warehouseId || null,
      notes: body.notes || null,
    }).returning()

    // Recalculate total
    const allReqItems = await tx
      .select({ estimatedTotal: purchaseRequisitionItems.estimatedTotal })
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, id))
    const newTotal = sumMoney(allReqItems.map((row) => row.estimatedTotal), currency)

    await tx.update(purchaseRequisitions)
      .set({ estimatedTotal: toDbAmount(newTotal, currency, { integerDigits: 11 }), updatedAt: new Date() })
      .where(eq(purchaseRequisitions.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-requisition', 'updated', id)
    return { data: item }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, updateRequisitionItemsSchema)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'createRequisitions')
    if (permError) return { error: permError }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    const [requisition] = await tx.select()
      .from(purchaseRequisitions)
      .where(eq(purchaseRequisitions.id, id))
      .for('update')

    if (!requisition) return { error: NextResponse.json({ error: 'Requisition not found' }, { status: 404 }) }
    if (requisition.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Can only update items on draft requisitions' }, { status: 400 }) }
    }

    for (const update of body) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updates: Record<string, any> = {}
      if (update.quantity !== undefined) updates.quantity = update.quantity.toString()
      if (update.estimatedUnitPrice !== undefined) {
        updates.estimatedUnitPrice = toDbAmount(toAmountText(update.estimatedUnitPrice), currency, { integerDigits: 11 })
      }
      if (update.preferredSupplierId !== undefined) updates.preferredSupplierId = update.preferredSupplierId
      if (update.warehouseId !== undefined) updates.warehouseId = update.warehouseId
      if (update.notes !== undefined) updates.notes = update.notes

      if (update.quantity !== undefined || update.estimatedUnitPrice !== undefined) {
        const [current] = await tx.select()
          .from(purchaseRequisitionItems)
          .where(eq(purchaseRequisitionItems.id, update.id))

        if (current) {
          const qty = update.quantity !== undefined ? update.quantity : parseFloat(current.quantity)
          const priceText = update.estimatedUnitPrice !== undefined
            ? toAmountText(update.estimatedUnitPrice)
            : current.estimatedUnitPrice
          updates.estimatedTotal = toDbAmount(mulMoney(priceText, qty, currency), currency, { integerDigits: 11 })
        }
      }

      if (Object.keys(updates).length > 0) {
        await tx.update(purchaseRequisitionItems)
          .set(updates)
          .where(eq(purchaseRequisitionItems.id, update.id))
      }
    }

    // Recalculate total
    const allReqItems = await tx
      .select({ estimatedTotal: purchaseRequisitionItems.estimatedTotal })
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, id))
    const newTotal = sumMoney(allReqItems.map((row) => row.estimatedTotal), currency)

    await tx.update(purchaseRequisitions)
      .set({ estimatedTotal: toDbAmount(newTotal, currency, { integerDigits: 11 }), updatedAt: new Date() })
      .where(eq(purchaseRequisitions.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase-requisition', 'updated', id)
    return { success: true }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json({ success: true })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
