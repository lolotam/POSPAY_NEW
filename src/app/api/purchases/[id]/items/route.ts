import { editClaim } from '@/lib/uom/purchase-invoice'
import { selections, draftTax, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { minorFromAmount } from '@/lib/uom/money'
import { mills } from '@/lib/uom/cost'
import { formatBaseQuantity } from '@/lib/uom/quantity'
import { buildStructuredSnapshot, validateAcceptedSnapshot } from '@/lib/uom/snapshot'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchases, purchaseItems, items as itemsTable } from '@/lib/db/schema'
import { eq, and, getTableColumns, isNull } from 'drizzle-orm'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addPurchaseItemSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { addMoney, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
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
    .where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, purchaseId)))

  // Try template-based tax calculation
  const lineItems = items.map(item => ({
    itemId: item.itemId,
    lineTotal: mulMoney(item.quantity, item.unitPrice, currency),
  }))
  const taxResult = await draftTax(db, tenantId, lineItems, items)

  if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
    // Template configured Ã¢â‚¬â€ use computed values
    await db.update(purchases)
      .set({
        subtotal: toDbAmount(moneyText(taxResult.subtotal, currency), currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(moneyText(taxResult.totalTax, currency), currency, { integerDigits: 11 }),
        taxBreakdown: taxResult.taxBreakdown,
        total: toDbAmount(moneyText(taxResult.total, currency), currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, purchaseId)))
  } else {
    // No template Ã¢â‚¬â€ use manual flat tax from items
    const subtotal = sumMoney(
      items.map((item) => mulMoney(item.quantity, item.unitPrice, currency)),
      currency,
    )
    const taxAmount = sumMoney(
      items.map((item) => moneyText(item.tax, currency)),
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
      .where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, purchaseId)))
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
      .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))

    // Station 1.9b, disposition P: the items are the children of the invoice,
    // so the parent is checked first and a hidden parent answers like a
    // missing one.
    if (!visibleRow(scopeOf(session), purchase)) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    // Get items
    const items = await db
      .select({
        ...getTableColumns(purchaseItems),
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
      .leftJoin(itemsTable, and(eq(itemsTable.tenantId, session.user.tenantId), eq(purchaseItems.itemId, itemsTable.id)))
      .where(and(eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.purchaseId, id)))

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

  const parsed = await validateBody(request, addPurchaseItemSchema, purchaseBody)
  if (!parsed.success) return parsed.response
  let result
  try {
  if ('purchaseReceiptItemId' in parsed.data) return await editClaim(id, parsed.data)
  const input = parsed.data
  const { itemId, quantity, unitPrice, tax } = input
  let itemName = input.itemName ?? ''
  result = await purchaseTransaction(async (session, db, client, afterCommit) => {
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
      .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id))).for('update')

    // Station 1.9, K6: the invoice is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), purchase)

    if (!purchase) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    if (purchase.purchaseOrderId || purchase.status !== 'draft') {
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

    // Validate before binding the price to the numeric predicate at slot 6.
    minorFromAmount(unitPrice, currency)
    // R33: merge only legacy base-unit entries into draft lines without a unit snapshot.
    const [legacy] = itemId && !('uomContractVersion' in parsed.data)
      ? await db.select({ id: purchaseItems.id, quantity: purchaseItems.quantity, tax: purchaseItems.tax })
        .from(purchaseItems).where(and(
          eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.purchaseId, id),
          eq(purchaseItems.itemId, itemId), eq(purchaseItems.unitPrice, unitPrice), isNull(purchaseItems.itemUnitId),
        )).orderBy(purchaseItems.id).limit(1).for('update')
      : []
    const [snapshot] = await selections(db, client, session.user.tenantId, input, [input])
    const itemTax = tax ?? '0'
    const itemTotal = addMoney(mulMoney(unitPrice, quantity, currency), itemTax, currency)
    if (legacy) {
      const [item] = await db.select().from(itemsTable).where(and(
        eq(itemsTable.tenantId, session.user.tenantId), eq(itemsTable.id, itemId!)))
      const { snapshot: unit, baseMills } = validateAcceptedSnapshot(snapshot)
      const merged = formatBaseQuantity(mills(legacy.quantity) + baseMills)
      const mergedTax = addMoney(legacy.tax, itemTax, currency)
      const mergedTotal = addMoney(mulMoney(merged, unitPrice, currency), mergedTax, currency)
      await db.update(purchaseItems).set({
        ...buildStructuredSnapshot({ ...unit, quantity: merged, whole: item.requiresWholeQuantity || item.trackSerialNumbers }),
        itemName, quantity: merged,
        tax: toDbAmount(mergedTax, currency, { integerDigits: 11 }),
        total: toDbAmount(mergedTotal, currency, { integerDigits: 11 }),
      }).where(and(eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.id, legacy.id)))
    } else {
      await db.insert(purchaseItems).values({
        ...snapshot,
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
      .where(and(eq(purchases.tenantId, session.user.tenantId), eq(purchases.id, id)))


    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase', 'updated', id, { userId: session.user.id, branchIds: [purchase.branchId] }))

    return { data: { success: true, purchaseUpdatedAt: updatedPurchase?.updatedAt } }
  })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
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
