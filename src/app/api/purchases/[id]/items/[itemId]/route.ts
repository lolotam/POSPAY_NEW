import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { purchases, purchaseItems } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePurchaseItemSchema } from '@/lib/validation/schemas/purchases'
import { z } from 'zod'
import { assertRowFoundInScope, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { addMoney, mulMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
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
    const parsed = await validateBody(request, updatePurchaseItemSchema)
    if (!parsed.success) return parsed.response
    const { quantity, unitPrice, tax } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Verify purchase exists and is editable (RLS scopes to tenant)
      const [purchase] = await db
        .select()
        .from(purchases)
        .where(eq(purchases.id, id))

      // Station 1.9, K6: the invoice is a row of a branch, so the branch it
      // carries has to be inside the scope of the person before it is written.
      assertRowFoundInScope(scopeOf(session), purchase)

      if (!purchase) {
        return NextResponse.json({ error: 'Purchase not found' }, { status: 404 })
      }

      if (purchase.status !== 'draft') {
        return NextResponse.json({ error: 'Items can only be edited on draft purchases' }, { status: 400 })
      }

      // Verify item exists
      const [existingItem] = await db
        .select()
        .from(purchaseItems)
        .where(and(
          eq(purchaseItems.id, itemId),
          eq(purchaseItems.purchaseId, id)
        ))

      if (!existingItem) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Build update data
      const updateData: Record<string, string> = {}

      if (quantity !== undefined) {
        if (quantity <= 0) {
          return NextResponse.json({ error: 'Quantity must be greater than 0' }, { status: 400 })
        }
        updateData.quantity = quantity.toString()
      }

      if (unitPrice !== undefined) {
        if (unitPrice < 0) {
          return NextResponse.json({ error: 'Unit price cannot be negative' }, { status: 400 })
        }
        updateData.unitPrice = toDbAmount(toAmountText(unitPrice), currency, { integerDigits: 11 })
      }

      if (tax !== undefined) {
        updateData.tax = toDbAmount(toAmountText(tax), currency, { integerDigits: 11 })
      }

      // Calculate new total
      const newQuantity = quantity !== undefined ? quantity : parseFloat(existingItem.quantity)
      const newUnitPrice = unitPrice !== undefined ? toAmountText(unitPrice) : existingItem.unitPrice
      const newTax = tax !== undefined ? toAmountText(tax) : existingItem.tax
      const lineTotal = addMoney(mulMoney(newUnitPrice, newQuantity, currency), newTax, currency)
      updateData.total = toDbAmount(lineTotal, currency, { integerDigits: 11 })

      const [updated] = await db.update(purchaseItems)
        .set(updateData)
        .where(eq(purchaseItems.id, itemId))
        .returning()

      // Recalculate totals
      const items = await db
        .select({
          total: purchaseItems.total,
          tax: purchaseItems.tax,
        })
        .from(purchaseItems)
        .where(eq(purchaseItems.purchaseId, id))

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
        .where(eq(purchases.id, id))

      // Get the updated purchase's updatedAt to prevent client conflicts
      const [updatedPurchase] = await db
        .select({ updatedAt: purchases.updatedAt })
        .from(purchases)
        .where(eq(purchases.id, id))

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'purchase', 'updated', id, { userId: session.user.id, branchIds: [purchase.branchId] })

      return NextResponse.json({ ...updated, purchaseUpdatedAt: updatedPurchase?.updatedAt })
    })
  } catch (error) {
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
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'managePurchases')
    if (permError) return permError

    const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), itemId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { id, itemId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Verify purchase exists and is editable (RLS scopes to tenant)
      const [purchase] = await db
        .select()
        .from(purchases)
        .where(eq(purchases.id, id))

      // Station 1.9, K6: the invoice is a row of a branch, so the branch it
      // carries has to be inside the scope of the person before it is written.
      assertRowFoundInScope(scopeOf(session), purchase)

      if (!purchase) {
        return NextResponse.json({ error: 'Purchase not found' }, { status: 404 })
      }

      if (purchase.status !== 'draft') {
        return NextResponse.json({ error: 'Items can only be removed from draft purchases' }, { status: 400 })
      }

      // Delete item
      const [deleted] = await db.delete(purchaseItems)
        .where(and(
          eq(purchaseItems.id, itemId),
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
        .where(eq(purchaseItems.purchaseId, id))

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
        .where(eq(purchases.id, id))

      // Get the updated purchase's updatedAt to prevent client conflicts
      const [updatedPurchase] = await db
        .select({ updatedAt: purchases.updatedAt })
        .from(purchases)
        .where(eq(purchases.id, id))

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'purchase', 'updated', id, { userId: session.user.id, branchIds: [purchase.branchId] })

      return NextResponse.json({ success: true, purchaseUpdatedAt: updatedPurchase?.updatedAt })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/purchases/[id]/items/[itemId]', error)
    return NextResponse.json({ error: 'Failed to delete item' }, { status: 500 })
  }
}
