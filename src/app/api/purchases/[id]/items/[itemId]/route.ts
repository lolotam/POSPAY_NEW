import { editClaim, editLegacyLinkedClaim } from '@/lib/uom/purchase-invoice'
import { selections, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { purchases, purchaseItems } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePurchaseItemSchema } from '@/lib/validation/schemas/purchases'
import { z } from 'zod'
import { assertRowFoundInScope, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { addMoney, mulMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// PUT update item in purchase
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'managePurchases')
    if (permError) return permError

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id, itemId } = paramsParsed.data
    const parsed = await validateBody(request, updatePurchaseItemSchema, purchaseBody)
    if (!parsed.success) return parsed.response
    if ('purchaseReceiptItemId' in parsed.data) return await editClaim(id, parsed.data, itemId)
    const { quantity, unitPrice, tax } = parsed.data

    // Execute with RLS tenant context
    const result = await purchaseTransaction(async (session, db, client, afterCommit) => {
      const denied = requirePermission(session, 'managePurchases')
      if (denied) return denied

      // A PO-linked draft routes to the claim editor: the purchaseOrders FOR
      // UPDATE lock is taken first there, per LOCK_ORDER. Only the currency of
      // the tenant decides the number of decimals of every amount below.
      const [probe] = await db
        .select({ purchaseOrderId: purchases.purchaseOrderId, branchId: purchases.branchId })
        .from(purchases)
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))
      assertRowFoundInScope(scopeOf(session), probe)
      if (probe.purchaseOrderId) {
        return await editLegacyLinkedClaim(session, db, client, afterCommit, id, itemId, parsed.data)
      }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Verify purchase exists and is editable (RLS scopes to tenant)
      const [purchase] = await db
        .select()
        .from(purchases)
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id))).for('update')

      // Station 1.9, K6: the invoice is a row of a branch, so the branch it
      // carries has to be inside the scope of the person before it is written.
      assertRowFoundInScope(scopeOf(session), purchase)

      if (!purchase) {
        return NextResponse.json({ error: 'Purchase not found' }, { status: 404 })
      }

      if (purchase.purchaseOrderId || purchase.status !== 'draft') {
        return NextResponse.json({ error: 'Items can only be edited on draft purchases' }, { status: 400 })
      }

      // Verify item exists
      const [existingItem] = await db
        .select()
        .from(purchaseItems)
        .where(and(
          eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.id, itemId),
          eq(purchaseItems.purchaseId, id)
        )).for('update')

      if (!existingItem) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      const next = { ...parsed.data, itemId: existingItem.itemId, quantity: quantity ?? existingItem.quantity,
        unitPrice: unitPrice ?? existingItem.unitPrice, tax: tax ?? existingItem.tax }
      const [snapshot] = await selections(db, client, session.user.tenantId, next, [next], existingItem.itemUnitId)
      const [updated] = await db.update(purchaseItems)
        .set({ ...snapshot, quantity: next.quantity, unitPrice: next.unitPrice, tax: next.tax,
        total: toDbAmount(addMoney(mulMoney(next.unitPrice, next.quantity, currency), next.tax, currency),
          currency, { integerDigits: 11 }) })
        .where(and(eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.id, itemId)))
        .returning()

      // Recalculate totals
      const items = await db
        .select({
          total: purchaseItems.total,
          tax: purchaseItems.tax,
        })
        .from(purchaseItems)
        .where(and(eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.purchaseId, id)))

      // The purchase totals are the sum of the stored line amounts.
      const subtotal = sumMoney(
        items.map((item) => subMoney(item.total, item.tax, currency)),
        currency,
      )
      const taxAmount = sumMoney(
        items.map((item) => moneyText(item.tax, currency)),
        currency,
      )
      const purchaseTotal = addMoney(subtotal, taxAmount, currency)

      await db.update(purchases)
        .set({
          subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
          taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
          total: toDbAmount(purchaseTotal, currency, { integerDigits: 11 }),
          updatedAt: new Date(),
        })
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))

      // Get the updated purchase's updatedAt to prevent client conflicts
      const [updatedPurchase] = await db
        .select({ updatedAt: purchases.updatedAt })
        .from(purchases)
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))

      // Broadcast the change to connected clients
      afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase', 'updated', id, { userId: session.user.id, branchIds: [purchase.branchId] }))

      return NextResponse.json({ ...updated, purchaseUpdatedAt: updatedPurchase?.updatedAt })
    })
    return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/purchases/[id]/items/[itemId]', error)
    return NextResponse.json({ error: 'Failed to update item' }, { status: 500 })
  }
}

// DELETE remove item from purchase
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  try {
    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id, itemId } = paramsParsed.data

    // Execute with RLS tenant context
    const result = await purchaseTransaction(async (session, db, _client, afterCommit) => {
      const denied = requirePermission(session, 'managePurchases')
      if (denied) return denied
      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Verify purchase exists and is editable (RLS scopes to tenant)
      const [purchase] = await db
        .select()
        .from(purchases)
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id))).for('update')

      // Station 1.9, K6: the invoice is a row of a branch, so the branch it
      // carries has to be inside the scope of the person before it is written.
      assertRowFoundInScope(scopeOf(session), purchase)

      if (!purchase) {
        return NextResponse.json({ error: 'Purchase not found' }, { status: 404 })
      }

      if (purchase.purchaseOrderId || purchase.status !== 'draft') {
        return NextResponse.json({ error: 'Items can only be removed from draft purchases' }, { status: 400 })
      }

      // Delete item
      const [deleted] = await db.delete(purchaseItems)
        .where(and(
          eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.id, itemId),
          eq(purchaseItems.purchaseId, id)
        ))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Recalculate totals
      const items = await db
        .select({
          total: purchaseItems.total,
          tax: purchaseItems.tax,
        })
        .from(purchaseItems)
        .where(and(eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.purchaseId, id)))

      // The purchase totals are the sum of the stored line amounts.
      const subtotal = sumMoney(
        items.map((item) => subMoney(item.total, item.tax, currency)),
        currency,
      )
      const taxAmount = sumMoney(
        items.map((item) => moneyText(item.tax, currency)),
        currency,
      )
      const purchaseTotal = addMoney(subtotal, taxAmount, currency)

      await db.update(purchases)
        .set({
          subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
          taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
          total: toDbAmount(purchaseTotal, currency, { integerDigits: 11 }),
          updatedAt: new Date(),
        })
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))

      // Get the updated purchase's updatedAt to prevent client conflicts
      const [updatedPurchase] = await db
        .select({ updatedAt: purchases.updatedAt })
        .from(purchases)
        .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))

      // Broadcast the change to connected clients
      afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase', 'updated', id, { userId: session.user.id, branchIds: [purchase.branchId] }))

      return NextResponse.json({ success: true, purchaseUpdatedAt: updatedPurchase?.updatedAt })
    })
    return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/purchases/[id]/items/[itemId]', error)
    return NextResponse.json({ error: 'Failed to delete item' }, { status: 500 })
  }
}
