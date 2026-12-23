// POST /api/purchases/[id]/return - Create a purchase return against an existing purchase
// Fix #8: Implements purchase returns with stock reversal and supplier balance adjustment

import { NextRequest, NextResponse } from 'next/server'
import { db as rawDb, withAuthTenantTransaction } from '@/lib/db'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import {
  purchases, purchaseItems, suppliers, warehouseStock, stockMovements, supplierBalanceAudit,
  items as itemsTable, purchaseReceiptItems,
} from '@/lib/db/schema'
import { eq, and, sql, inArray, ne } from 'drizzle-orm'
import { addMoney, allocate, compareMoney, mulDivMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, proratedRefund } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPurchaseToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import {
  aggregateTaxBreakdownForCurrency,
  toTaxBreakdownJson,
  type TaxBreakdownItem,
} from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createPurchaseReturnSchema } from '@/lib/validation/schemas/purchases'
import { catalogueItemNames, catalogueNameOf } from '@/lib/purchases/line-names'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { currentBranchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { purchaseInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowInScope, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { parseConversionFactor } from '@/lib/uom/decimal'
import { convertToBaseExact, formatBaseQuantity, parseQuantity, requireInventoryQuantity } from '@/lib/uom/quantity'
import { mills, zero } from '@/lib/uom/cost'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/purchase'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, createPurchaseReturnSchema)
  if (!parsed.success) return parsed.response
  const { items: returnItems, reason, returnReason } = parsed.data

  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined

  try {

    const preSession = await authWithCompany()
    if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    requestTenantId = preSession.user.tenantId

    const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Pre-validate accounting config before starting transaction
    const acctError = await requireAccountingConfig(rawDb, preSession.user.tenantId, 'purchase')
    if (acctError) return acctError

    const result = await withAuthTenantTransaction(async (session, tx) => {
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      // Get original purchase with lock
      const [originalPurchase] = await tx
        .select()
        .from(purchases)
        .where(and(
          eq(purchases.id, id),
          eq(purchases.tenantId, session.user.tenantId)
        ))
        .for('update')

      if (!originalPurchase) {
        return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
      }

      // Station 1.8: this return belongs to the invoice it returns against.
      // The invoice keeps the branch it was stamped with, and the goods go
      // back into the stock location of that invoice.
      let returnBranchId: string | null = originalPurchase.branchId
      let returnMovementBranchId: string | null = null
      try {
        if (originalPurchase.warehouseId) {
          // Station 1.8: a return of a historical invoice belongs to the
          // branch that invoice was stamped with. A branch that was
          // deactivated in the meantime does not stop the return (spec
          // section 5).
          const warehouseBranchId = await currentBranchOfWarehouse(
            tx,
            session.user.tenantId,
            originalPurchase.warehouseId
          )
          assertStampsAgree(
            originalPurchase.branchId,
            warehouseBranchId,
            'The stock location of this invoice is on another branch than the invoice itself.'
          )
          returnMovementBranchId = originalPurchase.branchId
          returnBranchId = returnMovementBranchId
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }

      if (originalPurchase.status === 'draft' || originalPurchase.status === 'cancelled') {
        return { error: NextResponse.json({ error: 'Cannot return items from a draft or cancelled purchase' }, { status: 400 }) }
      }

      // The supplier of the invoice must belong to the company, checked
      // before any write (T105 batch A review).
      if (originalPurchase.supplierId) {
        const [ownSupplier] = await tx.select({ id: suppliers.id }).from(suppliers)
          .where(and(eq(suppliers.id, originalPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
        if (!ownSupplier) {
          return { error: NextResponse.json({ error: 'The supplier of this purchase was not found' }, { status: 409 }) }
        }
      }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      const absMoney = (value: string) =>
        compareMoney(value, '0', currency) < 0 ? subMoney('0', value, currency) : roundMoney(value, currency)

      // Get original purchase items
      const originalItems = await tx
        .select()
        .from(purchaseItems)
        .where(and(eq(purchaseItems.tenantId, session.user.tenantId), eq(purchaseItems.purchaseId, id)))
        .orderBy(purchaseItems.id)
        .for('update')

      const originalItemMap = new Map(originalItems.map(i => [i.id, i]))

      // Check already-returned quantities and amounts from previous returns
      const existingReturns = await tx
        .select({ id: purchases.id })
        .from(purchases)
        .where(and(
          eq(purchases.tenantId, session.user.tenantId),
          eq(purchases.returnAgainst, id),
          eq(purchases.isReturn, true),
          ne(purchases.status, 'cancelled')
        ))

      let existingReturnItems: typeof originalItems = []
      if (existingReturns.length > 0) {
        existingReturnItems = await tx
          .select()
          .from(purchaseItems)
          .where(and(
            eq(purchaseItems.tenantId, session.user.tenantId),
            inArray(purchaseItems.purchaseId, existingReturns.map(r => r.id))
          ))
      }

      // Track original line identity (purchase_items.id), so same-SKU lines keep their
      // own stored amounts and repeated/batched returns update running totals in order.
      interface PurchaseLineRefundState {
        item: typeof originalItems[0]
        origQty: number
        storedLineTotal: string
        storedTax: string
        storedBreakdown: TaxBreakdownItem[]
        returnedQty: number
        refundedLine: string
        refundedTax: string
      }

      const lineStates: PurchaseLineRefundState[] = originalItems.map((oi) => {
        const storedTotal = moneyText(oi.total, currency)
        const storedTax = moneyText(oi.taxAmount, currency)
        return {
          item: oi,
          origQty: parseFloat(oi.quantity),
          storedLineTotal: subMoney(storedTotal, storedTax, currency),
          storedTax,
          storedBreakdown: (oi.taxBreakdown as TaxBreakdownItem[] | null) || [],
          returnedQty: 0,
          refundedLine: roundMoney('0', currency),
          refundedTax: roundMoney('0', currency),
        }
      })
      const lineStateById = new Map(lineStates.map((s) => [s.item.id, s]))

      // Attribute prior return lines to original lines (matching itemId/itemName and
      // unitPrice first, then falling back to itemId/itemName).
      const attributeReturnItem = (eri: typeof originalItems[0], candidates: PurchaseLineRefundState[]) => {
        let remainingQty = Math.abs(parseFloat(eri.quantity))
        if (remainingQty <= 0 || candidates.length === 0) return

        const eriTotal = absMoney(moneyText(eri.total, currency))
        const eriTax = absMoney(moneyText(eri.taxAmount, currency))
        const eriLine = subMoney(eriTotal, eriTax, currency)
        const initialQty = remainingQty
        let remainingLine = eriLine
        let remainingTax = eriTax

        for (let idx = 0; idx < candidates.length && remainingQty > 0; idx++) {
          const state = candidates[idx]
          const available = state.origQty - state.returnedQty
          if (available <= 0) continue

          const takeQty = Math.min(available, remainingQty)
          const isLastSlice = takeQty >= remainingQty
          const sliceLine = isLastSlice
            ? remainingLine
            : mulDivMoney(eriLine, String(takeQty), String(initialQty), currency)
          const sliceTax = isLastSlice
            ? remainingTax
            : mulDivMoney(eriTax, String(takeQty), String(initialQty), currency)

          state.returnedQty += takeQty
          state.refundedLine = addMoney(state.refundedLine, sliceLine, currency)
          state.refundedTax = addMoney(state.refundedTax, sliceTax, currency)

          remainingQty -= takeQty
          remainingLine = subMoney(remainingLine, sliceLine, currency)
          remainingTax = subMoney(remainingTax, sliceTax, currency)
        }
      }

      for (const eri of existingReturnItems) {
        if (eri.originalPurchaseItemId) {
          const direct = lineStateById.get(eri.originalPurchaseItemId)
          if (direct && direct.origQty - direct.returnedQty > 0) {
            attributeReturnItem(eri, [direct])
            continue
          }
        }
        const sameItem = (s: PurchaseLineRefundState) =>
          eri.itemId ? s.item.itemId === eri.itemId : s.item.itemName === eri.itemName
        const exactPriceMatches = lineStates.filter(
          (s) => sameItem(s) && compareMoney(s.item.unitPrice, eri.unitPrice, currency) === 0 && s.origQty - s.returnedQty > 0
        )
        const fallbackMatches = lineStates.filter(
          (s) => sameItem(s) && s.origQty - s.returnedQty > 0
        )
        attributeReturnItem(eri, exactPriceMatches.length > 0 ? exactPriceMatches : fallbackMatches)
      }

      // Validate return quantities per original line
      const validatedItems: { item: typeof originalItems[0]; returnQty: number }[] = []
      const batchReturnByLineId = new Map<string, number>()

      for (const ri of returnItems) {
        const origItem = originalItemMap.get(ri.purchaseItemId)
        if (!origItem) {
          return { error: NextResponse.json({ error: `Purchase item ${ri.purchaseItemId} not found` }, { status: 404 }) }
        }

        if (ri.returnQuantity <= 0) {
          return { error: NextResponse.json({ error: 'Return quantity must be positive' }, { status: 400 }) }
        }

        const state = lineStateById.get(origItem.id)!
        const batchReturned = batchReturnByLineId.get(origItem.id) || 0
        const maxReturnable = state.origQty - state.returnedQty - batchReturned

        if (ri.returnQuantity > maxReturnable) {
          return { error: NextResponse.json({
            error: state.returnedQty > 0
              ? `Cannot return ${ri.returnQuantity} of ${origItem.itemName}. Only ${maxReturnable} remaining (${state.returnedQty} already returned)`
              : `Return quantity (${ri.returnQuantity}) exceeds original quantity (${state.origQty}) for ${origItem.itemName}`,
          }, { status: 400 }) }
        }

        batchReturnByLineId.set(origItem.id, batchReturned + ri.returnQuantity)
        validatedItems.push({ item: origItem, returnQty: ri.returnQuantity })
      }

      // The refund of every returned line: the stored line prorated by the returned
      // quantity, and the return that brings the returned quantity to the purchased
      // quantity takes the remainder (owner decision 3).
      const returnLines: Array<{
        item: typeof originalItems[0]
        returnQty: number
        lineTotal: string
        taxAmount: string
        total: string
        taxRate: number
        taxBreakdown: TaxBreakdownItem[]
        isStructuredLine: boolean
        returnBaseMills: bigint
        returnBaseQty: string | null
        shouldDeductStock: boolean
        createdPurchaseItemId?: string
      }> = []

      for (const { item, returnQty } of validatedItems) {
        const state = lineStateById.get(item.id)!

        const lineTotal = proratedRefund(
          state.storedLineTotal,
          state.origQty,
          returnQty,
          state.refundedLine,
          state.returnedQty,
          currency,
        )
        const taxAmount = proratedRefund(
          state.storedTax,
          state.origQty,
          returnQty,
          state.refundedTax,
          state.returnedQty,
          currency,
        )

        // Update the line's running totals immediately so subsequent lines in the same
        // batch against the same original line see what this line already took.
        state.returnedQty += returnQty
        state.refundedLine = addMoney(state.refundedLine, lineTotal, currency)
        state.refundedTax = addMoney(state.refundedTax, taxAmount, currency)

        // The tax components of the stored line are shared over the refund the same
        // way, so the components always add up to the tax of the return.
        const taxBreakdown: TaxBreakdownItem[] = state.storedBreakdown.map((component) => ({
          ...component,
          amount: Number(component.amount),
        }))
        if (taxBreakdown.length > 0) {
          const componentAmounts = taxBreakdown.map((component) => moneyText(component.amount, currency))
          const allocated = allocate(taxAmount, componentAmounts, currency)
          taxBreakdown.forEach((component, index) => {
            component.amount = Number(allocated[index])
          })
        }

        const isStructuredLine = item.itemUnitId != null && item.conversionFactor != null &&
          item.baseQuantity != null && item.unitCode != null && item.baseUnitCode != null &&
          item.quantityIncrement != null && item.unitVersion != null
        let returnBaseMills = zero
        let returnBaseQty: string | null = null
        let shouldDeductStock: boolean
        if (isStructuredLine) {
          const factor = parseConversionFactor(item.conversionFactor!)
          returnBaseMills = requireInventoryQuantity(
            convertToBaseExact(parseQuantity(String(returnQty)), factor)
          ).mills
          returnBaseQty = formatBaseQuantity(returnBaseMills)
          if (!originalPurchase.warehouseId || !item.itemId || !returnMovementBranchId) {
            shouldDeductStock = false
          } else if (item.stockPosted === true) {
            shouldDeductStock = true
          } else if (item.purchaseReceiptItemId != null) {
            const [receiptItem] = await tx
              .select({ stockPosted: purchaseReceiptItems.stockPosted })
              .from(purchaseReceiptItems)
              .where(and(
                eq(purchaseReceiptItems.tenantId, session.user.tenantId),
                eq(purchaseReceiptItems.id, item.purchaseReceiptItemId)
              ))
            shouldDeductStock = receiptItem?.stockPosted === true
          } else {
            shouldDeductStock = false
          }
        } else {
          shouldDeductStock = Boolean(originalPurchase.warehouseId && item.itemId && returnMovementBranchId)
        }

        returnLines.push({
          item,
          returnQty,
          lineTotal,
          taxAmount,
          total: addMoney(lineTotal, taxAmount, currency),
          taxRate: parseFloat(item.taxRate),
          taxBreakdown,
          isStructuredLine,
          returnBaseMills,
          returnBaseQty,
          shouldDeductStock,
        })
      }

      const returnSubtotal = sumMoney(returnLines.map((line) => line.lineTotal), currency)
      const returnTax = sumMoney(returnLines.map((line) => line.taxAmount), currency)
      const returnTotal = sumMoney(returnLines.map((line) => line.total), currency)
      const returnTaxBreakdown = aggregateTaxBreakdownForCurrency(
        [returnLines.flatMap((line) => line.taxBreakdown)],
        currency,
      )

      // Validate returnReason if provided
      const validReturnReasons = ['defective', 'wrong_item', 'excess_quantity', 'damaged', 'expired', 'other']
      if (returnReason && !validReturnReasons.includes(returnReason)) {
        return { error: NextResponse.json({ error: `Invalid return reason. Valid values: ${validReturnReasons.join(', ')}` }, { status: 400 }) }
      }

      // Station 1.9, K6: the return of an invoice belongs to the branch that
      // invoice was stamped with, so that branch has to be inside the scope of
      // the person. The movements of the return carry the same branch.
      requireBranchAccess(scopeOf(session), returnBranchId)

      // Phase 1 - lock and validate only, before any write (LOCK_ORDER).
      let supplierReversal: {
        supplierId: string
        previousBalance: string
        newBalance: string
      } | null = null
      if (originalPurchase.supplierId && compareMoney(returnTotal, '0', currency) > 0) {
        const [currentSupplier] = await tx
          .select({ balance: suppliers.balance })
          .from(suppliers)
          .where(and(eq(suppliers.id, originalPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
          .for('update')
        const previousBalance = moneyText(currentSupplier?.balance || '0', currency)
        const newBalance = subMoney(previousBalance, returnTotal, currency)
        supplierReversal = {
          supplierId: originalPurchase.supplierId,
          previousBalance,
          newBalance,
        }
      }

      const structuredItemIds = [...new Set(returnLines.flatMap(line =>
        line.isStructuredLine && line.shouldDeductStock && line.item.itemId != null
          ? [line.item.itemId]
          : []))].sort()
      const structuredWarehouseId = originalPurchase.warehouseId

      // Acquire the daily counter (LOCK_ORDER slot 10, shared 'purchase_invoice_'
      // advisory lock with 'PI') BEFORE locking items (11a) and warehouse_stock (11c).
      const returnPurchaseNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PR', new Date())

      if (structuredItemIds.length > 0 && structuredWarehouseId) {
        const lockedItems = await tx
          .select()
          .from(itemsTable)
          .where(and(eq(itemsTable.tenantId, session.user.tenantId), inArray(itemsTable.id, structuredItemIds)))
          .orderBy(itemsTable.id)
          .for('update')
        const itemMap = new Map(lockedItems.map(row => [row.id, row]))
        if (itemMap.size !== structuredItemIds.length) throw uomError('UOM_REFERENCE_INVALID')
        for (const line of returnLines) {
          if (!line.isStructuredLine || !line.shouldDeductStock || line.item.itemId == null) continue
          const catalogItem = itemMap.get(line.item.itemId)
          if (!catalogItem) throw uomError('UOM_REFERENCE_INVALID')
          if (catalogItem.trackSerialNumbers) {
            throw uomError('UOM_SERIAL_INVALID', 'Serialised UOM purchase returns must be reversed by cancelling the purchase.')
          }
          if (catalogItem.requiresWholeQuantity && line.returnBaseMills % BigInt(1000) !== zero) {
            throw uomError('UOM_QTY_NOT_DIVISIBLE')
          }
        }

        const lockedStocks = await tx
          .select()
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.tenantId, session.user.tenantId),
            eq(warehouseStock.warehouseId, structuredWarehouseId),
            inArray(warehouseStock.itemId, structuredItemIds)
          ))
          .orderBy(warehouseStock.itemId)
          .for('update')
        const stockByItem = new Map(lockedStocks.map(row => [row.itemId, row]))
        const totalReturnByItem = new Map<string, bigint>()
        for (const line of returnLines) {
          if (!line.isStructuredLine || !line.shouldDeductStock || line.item.itemId == null) continue
          totalReturnByItem.set(
            line.item.itemId,
            (totalReturnByItem.get(line.item.itemId) ?? zero) + line.returnBaseMills
          )
        }
        for (const [itemId, totalReturnMills] of totalReturnByItem) {
          const stock = stockByItem.get(itemId)
          if (mills(stock?.currentStock ?? '0') < totalReturnMills) throw uomError('INSUFFICIENT_STOCK')
        }
      }

      // Create the return purchase record with template tax breakdown
      const [returnPurchase] = await tx.insert(purchases).values(purchaseInsert({
        tenantId: session.user.tenantId,
        purchaseNo: returnPurchaseNo,
        supplierId: originalPurchase.supplierId,
        warehouseId: originalPurchase.warehouseId,
        // Station 1.8: the return carries the branch of the invoice it
        // returns against.
        branchId: returnBranchId,
        supplierInvoiceNo: originalPurchase.supplierInvoiceNo ? `RET-${originalPurchase.supplierInvoiceNo}` : null,
        paymentTerm: originalPurchase.paymentTerm,
        subtotal: toDbAmount(subMoney('0', returnSubtotal, currency), currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(subMoney('0', returnTax, currency), currency, { integerDigits: 11 }),
        taxBreakdown: toTaxBreakdownJson(
          returnTaxBreakdown
            ? returnTaxBreakdown.map((b) => ({ ...b, amount: -b.amount }))
            : null
        ),
        total: toDbAmount(subMoney('0', returnTotal, currency), currency, { integerDigits: 11 }),
        paidAmount: '0',
        status: 'pending',
        isReturn: true,
        returnAgainst: id,
        returnReason: returnReason || null,
        notes: reason || `Return against ${originalPurchase.purchaseNo}`,
        costCenterId: originalPurchase.costCenterId,
        createdBy: session.user.id,
      })).returning()

      // Create the return purchase items. The amounts are the stored line's share (see
      // above), so repeated partial returns sum exactly to the stored line.
      // R33: a linked return line carries the catalogue name, not a name the
      // original line may have stored wrongly.
      const returnItemNames = await catalogueItemNames(
        tx,
        session.user.tenantId,
        returnLines.map((line) => line.item.itemId).filter((value): value is string => Boolean(value))
      )
      for (const line of returnLines) {
        const [createdItem] = await tx.insert(purchaseItems).values({
          tenantId: session.user.tenantId,
          purchaseId: returnPurchase.id,
          itemId: line.item.itemId,
          itemName: line.item.itemId
            ? catalogueNameOf(returnItemNames, line.item.itemId) ?? line.item.itemName
            : line.item.itemName,
          quantity: (-line.returnQty).toString(),
          originalPurchaseItemId: line.isStructuredLine ? line.item.id : null,
          stockPosted: line.isStructuredLine ? line.shouldDeductStock : null,
          ...(line.isStructuredLine ? {
            itemUnitId: line.item.itemUnitId,
            unitCode: line.item.unitCode,
            baseUnitCode: line.item.baseUnitCode,
            conversionFactor: line.item.conversionFactor,
            quantityIncrement: line.item.quantityIncrement,
            unitVersion: line.item.unitVersion,
            baseQuantity: `-${line.returnBaseQty!}`,
          } : {}),
          unitPrice: toDbAmount(line.item.unitPrice, currency, { integerDigits: 11 }),
          tax: toDbAmount(subMoney('0', line.taxAmount, currency), currency, { integerDigits: 13 }),
          taxRate: line.taxRate.toString(),
          taxAmount: toDbAmount(subMoney('0', line.taxAmount, currency), currency, { integerDigits: 13 }),
          taxBreakdown: toTaxBreakdownJson(line.taxBreakdown.length > 0 ? line.taxBreakdown : null),
          total: toDbAmount(subMoney('0', line.total, currency), currency, { integerDigits: 11 }),
        }).returning({ id: purchaseItems.id })
        line.createdPurchaseItemId = createdItem.id
      }

      // Reverse stock for returned items
      const reversalWarehouseId = originalPurchase.warehouseId
      if (reversalWarehouseId) {
        for (const line of returnLines) {
          if (!line.shouldDeductStock || !line.item.itemId || !returnMovementBranchId) continue
          const itemId = line.item.itemId

          const [existingStock] = await tx
            .select()
            .from(warehouseStock)
            .where(and(
              eq(warehouseStock.tenantId, session.user.tenantId),
              eq(warehouseStock.warehouseId, reversalWarehouseId),
              eq(warehouseStock.itemId, itemId)
            ))
            .for('update')

          if (existingStock) {
            await tx.update(warehouseStock)
              .set({
                currentStock: line.isStructuredLine
                  ? sql`${warehouseStock.currentStock} - ${line.returnBaseQty!}`
                  : sql`GREATEST(0, ${warehouseStock.currentStock} - ${line.returnQty})`,
                updatedAt: new Date(),
              })
              .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session.user.tenantId)))
          }

          // Create stock movement record
          await tx.insert(stockMovements).values(stockMovementInsert({
            tenantId: session.user.tenantId,
            warehouseId: reversalWarehouseId,
            itemId,
            type: 'out',
            quantity: line.isStructuredLine ? line.returnBaseQty! : line.returnQty.toString(),
            ...(line.isStructuredLine ? { purchaseItemId: line.createdPurchaseItemId } : {}),
            // Station 1.8: the movement carries the branch of its own stock
            // location.
            branchId: returnMovementBranchId,
            notes: `Purchase return ${returnPurchaseNo} against ${originalPurchase.purchaseNo}`,
            referenceType: 'purchase',
            referenceId: returnPurchase.id,
            createdBy: session.user.id,
          }))
        }
      }

      // Reverse supplier balance (deferred until after the stock reversal)
      if (supplierReversal) {
        await tx.update(suppliers)
          .set({ balance: toDbAmount(supplierReversal.newBalance, currency, { integerDigits: 11 }) })
          .where(and(eq(suppliers.id, supplierReversal.supplierId), eq(suppliers.tenantId, session.user.tenantId)))

        await tx.insert(supplierBalanceAudit).values({
          tenantId: session.user.tenantId,
          supplierId: supplierReversal.supplierId,
          type: 'return',
          amount: toDbAmount(subMoney('0', returnTotal, currency), currency, { integerDigits: 11 }),
          previousBalance: toDbAmount(supplierReversal.previousBalance, currency, { integerDigits: 11 }),
          newBalance: toDbAmount(supplierReversal.newBalance, currency, { integerDigits: 11 }),
          referenceType: 'purchase',
          referenceId: returnPurchase.id,
          notes: `Purchase return ${returnPurchaseNo} against ${originalPurchase.purchaseNo}`,
          createdBy: session.user.id,
        })
      }

      // Post return to GL with template breakdown for per-account entries
      // Use positive amounts + isReturn flag (GL function handles reversal)
      await postPurchaseToGL(tx, session.user.tenantId, {
        purchaseId: returnPurchase.id,
        invoiceNumber: returnPurchaseNo,
        purchaseDate: new Date().toISOString().split('T')[0],
        subtotal: Number(returnSubtotal),
        tax: Number(returnTax),
        discount: 0,
        total: Number(returnTotal),
        amountPaid: 0,
        supplierId: originalPurchase.supplierId || null,
        costCenterId: originalPurchase.costCenterId || null,
        taxBreakdown: returnTaxBreakdown || undefined,
        isReturn: true,
      })

      return {
        data: returnPurchase,
        tenantId: session.user.tenantId,
        supplierId: originalPurchase.supplierId,
      }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    logAndBroadcast(result.tenantId, 'purchase', 'created', result.data.id, { branchIds: [result.data.branchId] })
    if (result.supplierId) {
      logAndBroadcast(result.tenantId, 'supplier', 'updated', result.supplierId)
    }
    logAndBroadcast(result.tenantId, 'warehouse-stock', 'updated', 'bulk', { branchIds: [result.data.branchId] })

    return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom

    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // return is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/purchases/[id]/return', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/purchases/[id]/return', error)
    return NextResponse.json({ error: 'Failed to create purchase return' }, { status: 500 })
  }
}
