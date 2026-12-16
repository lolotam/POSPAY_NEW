import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchases, purchaseItems, items as itemsTable } from '@/lib/db/schema'
import { eq, and, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addPurchaseItemSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { addMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'
import { catalogueItemNames, catalogueNameOf } from '@/lib/purchases/line-names'

// Recalculate and update purchase totals (dual mode: template or manual flat tax)
async function recalculateTotals(db: TenantDb, tenantId: string, purchaseId: string) {
  const currency = await getTenantCurrency(db, tenantId)

  const items = await db
    .select({
      itemId: purchaseItems.itemId,
      quantity: purchaseItems.quantity,
      unitPrice: purchaseItems.unitPrice,
      tax: purchaseItems.tax,
    })
    .from(purchaseItems)
    .where(eq(purchaseItems.purchaseId, purchaseId))

  // Try template-based tax calculation
  const lineItems = items.map(item => ({
    itemId: item.itemId,
    lineTotal: moneyText(parseFloat(item.quantity) * parseFloat(item.unitPrice), currency),
  }))
  const taxResult = await recalculateDocumentTax(db, tenantId, lineItems, { type: 'purchase' })

  if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
    // Template configured Ã¢â‚¬â€ use computed values
    await db.update(purchases)
      .set({
        subtotal: toDbAmount(moneyText(taxResult.subtotal, currency), currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(moneyText(taxResult.totalTax, currency), currency, { integerDigits: 11 }),
        taxBreakdown: toTaxBreakdownJson(taxResult.taxBreakdown),
        total: toDbAmount(moneyText(taxResult.total, currency), currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(eq(purchases.id, purchaseId))
  } else {
    // No template Ã¢â‚¬â€ use manual flat tax from items
    const subtotal = sumMoney(
      items.map((item) => moneyText(parseFloat(item.quantity) * parseFloat(item.unitPrice), currency)),
      currency,
    )
    const taxAmount = sumMoney(
      items.map((item) => moneyText(parseFloat(item.tax), currency)),
      currency,
    )

    await db.update(purchases)
      .set({
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
        taxBreakdown: null,
        total: toDbAmount(addMoney(subtotal, taxAmount, currency), currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(eq(purchases.id, purchaseId))
  }
}

// GET items for a purchase
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    // QA-022/035: the lines of an invoice carry the cost prices, so they are
    // a purchasing read like the invoice itself.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Verify purchase exists (RLS filters by tenant)
    const [purchase] = await db
      .select({ id: purchases.id, branchId: purchases.branchId })
      .from(purchases)
      .where(eq(purchases.id, id))

    // Station 1.9b, disposition P: the items are the children of the invoice,
    // so the parent is checked first and a hidden parent answers like a
    // missing one.
    if (!visibleRow(scopeOf(session), purchase)) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    // Get items
    const items = await db
      .select({
        id: purchaseItems.id,
        itemId: purchaseItems.itemId,
        itemName: purchaseItems.itemName,
        itemSku: itemsTable.sku,
        itemBarcode: itemsTable.barcode,
        itemOemPartNumber: itemsTable.oemPartNumber,
        itemPluCode: itemsTable.pluCode,
        quantity: purchaseItems.quantity,
        unitPrice: purchaseItems.unitPrice,
        tax: purchaseItems.tax,
        total: purchaseItems.total,
      })
      .from(purchaseItems)
      .leftJoin(itemsTable, eq(purchaseItems.itemId, itemsTable.id))
      .where(eq(purchaseItems.purchaseId, id))

    return { data: items }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// POST add item to purchase
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, addPurchaseItemSchema)
  if (!parsed.success) return parsed.response
  const { itemId, quantity, unitPrice, tax } = parsed.data
  // The refine of the schema guarantees a name for a free-text line.
  let itemName = parsed.data.itemName ?? ''

  let result
  try {
  result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the number of decimals of every amount.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // Verify purchase exists and is editable (RLS filters by tenant)
    const [purchase] = await db
      .select()
      .from(purchases)
      .where(eq(purchases.id, id))

    // Station 1.9, K6: the invoice is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), purchase)

    if (!purchase) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    if (purchase.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Items can only be added to draft purchases' }, { status: 400 }) }
    }

    // Salon 4.2: services carry no stock.
    if (itemId) {
      const serviceItems = await findServiceItems(db, session.user.tenantId, [itemId])
      if (serviceItems.length > 0) {
        return { error: NextResponse.json(serviceItemResponse(
          `"${serviceItems[0].name}" is a service and cannot be bought.`
        ), { status: 400 }) }
      }

      // R33: a linked line carries the catalogue name, never the name the client sent.
      const catalogueName = catalogueNameOf(await catalogueItemNames(db, session.user.tenantId, [itemId]), itemId)
      if (catalogueName === undefined) {
        return { error: NextResponse.json({ error: 'Item not found' }, { status: 400 }) }
      }
      itemName = catalogueName
    }

    const itemTax = Math.max(0, tax || 0)
    const itemTotal = moneyNumber((quantity * unitPrice + itemTax), currency)

    // Check for existing item with same itemId/name and price
    let existingItem: (typeof purchaseItems.$inferSelect)[] = []
    if (itemId) {
      existingItem = await db
        .select()
        .from(purchaseItems)
        .where(and(
          eq(purchaseItems.purchaseId, id),
          eq(purchaseItems.itemId, itemId),
          eq(purchaseItems.unitPrice, unitPrice.toString())
        ))
        .limit(1)
    } else {
      existingItem = await db
        .select()
        .from(purchaseItems)
        .where(and(
          eq(purchaseItems.purchaseId, id),
          isNull(purchaseItems.itemId),
          eq(purchaseItems.itemName, itemName),
          eq(purchaseItems.unitPrice, unitPrice.toString())
        ))
        .limit(1)
    }

    if (existingItem.length > 0) {
      // Fix #19: Quantity uses 3 decimals (for fractional units like kg/litre), currency uses 2 decimals
      const newQuantity = Math.round((parseFloat(existingItem[0].quantity) + quantity) * 1000) / 1000
      const newTax = moneyNumber((parseFloat(existingItem[0].tax) + itemTax), currency)
      const newTotal = moneyNumber((newQuantity * unitPrice + newTax), currency)

      await db.update(purchaseItems)
        .set({
          // R33: a merged linked line also gets the catalogue name back.
          itemName,
          quantity: newQuantity.toString(),
          tax: toDbAmount(newTax, currency, { integerDigits: 11 }),
          total: toDbAmount(newTotal, currency, { integerDigits: 11 }),
        })
        .where(eq(purchaseItems.id, existingItem[0].id))
    } else {
      await db.insert(purchaseItems).values({
        tenantId: session.user.tenantId,
        purchaseId: id,
        itemId: itemId || null,
        itemName,
        quantity: quantity.toString(),
        unitPrice: toDbAmount(unitPrice, currency, { integerDigits: 11 }),
        tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
        total: toDbAmount(itemTotal, currency, { integerDigits: 11 }),
      })
    }

    await recalculateTotals(db, session.user.tenantId, id)

    const [updatedPurchase] = await db
      .select({ updatedAt: purchases.updatedAt })
      .from(purchases)
      .where(eq(purchases.id, id))

    logAndBroadcast(session.user.tenantId, 'purchase', 'updated', id, { userId: session.user.id, branchIds: [purchase.branchId] })

    return { data: { success: true, purchaseUpdatedAt: updatedPurchase?.updatedAt } }
  })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}
