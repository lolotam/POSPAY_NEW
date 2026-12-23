import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { supplierQuotations, supplierQuotationItems, suppliers, users, purchaseRequisitions } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateSupplierQuotationSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // QA-022/035: the quotation carries the prices of the supplier, so it is
      // a purchasing read like the list and the comparison.
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const [quotation] = await db.select({
      id: supplierQuotations.id,
      quotationNo: supplierQuotations.quotationNo,
      supplierId: supplierQuotations.supplierId,
      supplierName: suppliers.name,
      requisitionId: supplierQuotations.requisitionId,
      requisitionNo: purchaseRequisitions.requisitionNo,
      status: supplierQuotations.status,
      validUntil: supplierQuotations.validUntil,
      deliveryDays: supplierQuotations.deliveryDays,
      paymentTerms: supplierQuotations.paymentTerms,
      subtotal: supplierQuotations.subtotal,
      taxAmount: supplierQuotations.taxAmount,
      total: supplierQuotations.total,
      supplierReference: supplierQuotations.supplierReference,
      notes: supplierQuotations.notes,
      convertedToPOId: supplierQuotations.convertedToPOId,
      cancellationReason: supplierQuotations.cancellationReason,
      cancelledAt: supplierQuotations.cancelledAt,
      createdBy: supplierQuotations.createdBy,
      createdByName: users.fullName,
      createdAt: supplierQuotations.createdAt,
      updatedAt: supplierQuotations.updatedAt,
    })
      .from(supplierQuotations)
      .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(supplierQuotations.supplierId, suppliers.id)))
      .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(supplierQuotations.createdBy, users.id)))
      .leftJoin(purchaseRequisitions, and(eq(purchaseRequisitions.tenantId, session.user.tenantId), eq(supplierQuotations.requisitionId, purchaseRequisitions.id)))
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))

    if (!quotation) return { notFound: true }

    const items = await db.select()
      .from(supplierQuotationItems)
      .where(and(eq(supplierQuotationItems.tenantId, session.user.tenantId), eq(supplierQuotationItems.quotationId, id)))

    return { data: { ...quotation, items } }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  if ('notFound' in result) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(result.data)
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
    const result = await purchaseTransaction(async (session, tx, _client, afterCommit) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, updateSupplierQuotationSchema)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const [existing] = await tx.select()
      .from(supplierQuotations)
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))
      .for('update')

    if (!existing) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updates: Record<string, any> = { updatedAt: new Date() }

    if (body.validUntil !== undefined) updates.validUntil = body.validUntil
    if (body.deliveryDays !== undefined) updates.deliveryDays = body.deliveryDays
    if (body.paymentTerms !== undefined) updates.paymentTerms = body.paymentTerms
    if (body.supplierReference !== undefined) updates.supplierReference = body.supplierReference
    if (body.notes !== undefined) updates.notes = body.notes

    if (body.status) {
      const validTransitions: Record<string, string[]> = {
        draft: ['submitted', 'cancelled'],
        submitted: ['received', 'cancelled'],
        received: ['awarded', 'rejected', 'cancelled'],
      }
      const allowed = validTransitions[existing.status] || []
      if (!allowed.includes(body.status)) {
        return { error: NextResponse.json({ error: `Cannot transition from ${existing.status} to ${body.status}` }, { status: 400 }) }
      }
      updates.status = body.status
      if (body.status === 'cancelled') {
        updates.cancellationReason = body.cancellationReason || null
        updates.cancelledAt = new Date()
      }
    }

    const [updated] = await tx.update(supplierQuotations)
      .set(updates)
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))
      .returning()

    afterCommit(() => logAndBroadcast(session.user.tenantId, 'supplier-quotation', 'updated', id))
    return { data: updated }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await purchaseTransaction(async (session, tx, _client, afterCommit) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      const [existing] = await tx.select()
        .from(supplierQuotations)
        .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))

    if (!existing) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
    if (existing.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Only draft quotations can be deleted' }, { status: 400 }) }
    }

    await tx.delete(supplierQuotations).where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'supplier-quotation', 'deleted', id))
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
