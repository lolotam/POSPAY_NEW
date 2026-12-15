// POST /api/purchases/[id]/return - Create a purchase return against an existing purchase
// Fix #8: Implements purchase returns with stock reversal and supplier balance adjustment

import { NextRequest, NextResponse } from 'next/server'
import { db as rawDb, withAuthTenantTransaction } from '@/lib/db'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import {
  purchases, purchaseItems, suppliers, warehouseStock, stockMovements, supplierBalanceAudit,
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
        .where(eq(purchaseItems.purchaseId, id))

      const originalItemMap = new Map(originalItems.map(i => [i.id, i]))

      // Check already-returned quantities and amounts from previous returns
      const existingReturns = await tx
        .select({ id: purchases.id })
        .from(purchases)
        .where(and(
          eq(purchases.returnAgainst, id),
          eq(purchases.isReturn, true),
          ne(purchases.status, 'cancelled')
        ))

      let existingReturnItems: typeof originalItems = []
      if (existingReturns.length > 0) {
        existingReturnItems = await tx
          .select()
          .from(purchaseItems)
          .where(inArray(purchaseItems.purchaseId, existingReturns.map(r => r.id)))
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

        returnLines.push({
          item,
          returnQty,
          lineTotal,
          taxAmount,
          total: addMoney(lineTotal, taxAmount, currency),
          taxRate: parseFloat(item.taxRate),
          taxBreakdown,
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

      // Generate return purchase number from daily counter, right before the insert
      const returnPurchaseNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PR', new Date())

      // Create the return purchase record with template tax breakdown
      // Station 1.9, K6: the return of an invoice belongs to the branch that
      // invoice was stamped with, so that branch has to be inside the scope of
      // the person. The movements of the return carry the same branch.
      requireBranchAccess(scopeOf(session), returnBranchId)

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
        await tx.insert(purchaseItems).values({
          tenantId: session.user.tenantId,
          purchaseId: returnPurchase.id,
          itemId: line.item.itemId,
          itemName: line.item.itemId
            ? catalogueNameOf(returnItemNames, line.item.itemId) ?? line.item.itemName
            : line.item.itemName,
          quantity: (-line.returnQty).toString(),
          unitPrice: toDbAmount(line.item.unitPrice, currency, { integerDigits: 11 }),
          tax: toDbAmount(subMoney('0', line.taxAmount, currency), currency, { integerDigits: 13 }),
          taxRate: line.taxRate.toString(),
          taxAmount: toDbAmount(subMoney('0', line.taxAmount, currency), currency, { integerDigits: 13 }),
          taxBreakdown: toTaxBreakdownJson(line.taxBreakdown.length > 0 ? line.taxBreakdown : null),
          total: toDbAmount(subMoney('0', line.total, currency), currency, { integerDigits: 11 }),
        })
      }

      // Reverse stock for returned items
      if (originalPurchase.warehouseId) {
        for (const { item, returnQty } of validatedItems) {
          if (item.itemId && returnMovementBranchId) {
            const [existingStock] = await tx
              .select()
              .from(warehouseStock)
              .where(and(
                eq(warehouseStock.tenantId, session.user.tenantId),
              eq(warehouseStock.warehouseId, originalPurchase.warehouseId!),
                eq(warehouseStock.itemId, item.itemId)
              ))
              .for('update')

            if (existingStock) {
              await tx.update(warehouseStock)
                .set({
                  currentStock: sql`GREATEST(0, ${warehouseStock.currentStock} - ${returnQty})`,
                  updatedAt: new Date(),
                })
                .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session.user.tenantId)))
            }

            // Create stock movement record
            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId: session.user.tenantId,
              warehouseId: originalPurchase.warehouseId!,
              itemId: item.itemId,
              type: 'out',
              quantity: returnQty.toString(),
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
      }

      // Reverse supplier balance
      if (originalPurchase.supplierId && Number(returnTotal) > 0) {
        const [currentSupplier] = await tx
          .select({ balance: suppliers.balance })
          .from(suppliers)
          .where(and(eq(suppliers.id, originalPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
          .for('update')

        const previousBalance = moneyText(currentSupplier?.balance || '0', currency)
        const newBalance = subMoney(previousBalance, returnTotal, currency)

        await tx.update(suppliers)
          .set({ balance: toDbAmount(newBalance, currency, { integerDigits: 11 }) })
          .where(and(eq(suppliers.id, originalPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))

        await tx.insert(supplierBalanceAudit).values({
          tenantId: session.user.tenantId,
          supplierId: originalPurchase.supplierId,
          type: 'return',
          amount: toDbAmount(subMoney('0', returnTotal, currency), currency, { integerDigits: 11 }),
          previousBalance: toDbAmount(previousBalance, currency, { integerDigits: 11 }),
          newBalance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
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
