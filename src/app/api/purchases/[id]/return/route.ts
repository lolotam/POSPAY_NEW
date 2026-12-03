// POST /api/purchases/[id]/return - Create a purchase return against an existing purchase
// Fix #8: Implements purchase returns with stock reversal and supplier balance adjustment

import { NextRequest, NextResponse } from 'next/server'
import { db as rawDb, withAuthTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import {
  purchases, purchaseItems, suppliers, warehouseStock, stockMovements, supplierBalanceAudit,
} from '@/lib/db/schema'
import { eq, and, sql, inArray, ne } from 'drizzle-orm'
import { addMoney, allocate, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText, proratedRefund } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPurchaseToGL } from '@/lib/accounting/auto-post'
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
import { idParamSchema } from '@/lib/validation/schemas/common'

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

  try {

    const preSession = await authWithCompany()
    if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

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
        .where(eq(purchases.id, id))
        .for('update')

      if (!originalPurchase) {
        return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
      }

      if (originalPurchase.status === 'draft' || originalPurchase.status === 'cancelled') {
        return { error: NextResponse.json({ error: 'Cannot return items from a draft or cancelled purchase' }, { status: 400 }) }
      }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // Get original purchase items
      const originalItems = await tx
        .select()
        .from(purchaseItems)
        .where(eq(purchaseItems.purchaseId, id))

      const originalItemMap = new Map(originalItems.map(i => [i.id, i]))

      // Check already-returned quantities from previous returns
      const existingReturns = await tx
        .select({ id: purchases.id })
        .from(purchases)
        .where(and(
          eq(purchases.returnAgainst, id),
          eq(purchases.isReturn, true),
          ne(purchases.status, 'cancelled')
        ))

      const alreadyReturnedMap = new Map<string, number>()
      let existingReturnItems: typeof originalItems = []
      if (existingReturns.length > 0) {
        existingReturnItems = await tx
          .select()
          .from(purchaseItems)
          .where(inArray(purchaseItems.purchaseId, existingReturns.map(r => r.id)))

        for (const eri of existingReturnItems) {
          if (eri.itemId) {
            const prev = alreadyReturnedMap.get(eri.itemId) || 0
            alreadyReturnedMap.set(eri.itemId, prev + Math.abs(parseFloat(eri.quantity)))
          }
        }
      }

      // Aggregate total original quantities per itemId (same item may appear on multiple lines)
      const totalOriginalQtyByItemId = new Map<string, number>()
      for (const oi of originalItems) {
        if (oi.itemId) {
          const prev = totalOriginalQtyByItemId.get(oi.itemId) || 0
          totalOriginalQtyByItemId.set(oi.itemId, prev + parseFloat(oi.quantity))
        }
      }

      // Validate return quantities
      const validatedItems: { item: typeof originalItems[0]; returnQty: number }[] = []
      // Track return quantities requested in this batch per itemId to prevent over-returning
      const batchReturnByItemId = new Map<string, number>()

      for (const ri of returnItems) {
        const origItem = originalItemMap.get(ri.purchaseItemId)
        if (!origItem) {
          return { error: NextResponse.json({ error: `Purchase item ${ri.purchaseItemId} not found` }, { status: 404 }) }
        }

        if (ri.returnQuantity <= 0) {
          return { error: NextResponse.json({ error: 'Return quantity must be positive' }, { status: 400 }) }
        }

        // For items with itemId, validate against total original qty for that item across all lines
        // This correctly handles the same inventory item appearing on multiple purchase lines
        if (origItem.itemId) {
          const totalOriginalQty = totalOriginalQtyByItemId.get(origItem.itemId) || 0
          const alreadyReturned = alreadyReturnedMap.get(origItem.itemId) || 0
          const batchReturned = batchReturnByItemId.get(origItem.itemId) || 0
          const maxReturnable = totalOriginalQty - alreadyReturned - batchReturned

          if (ri.returnQuantity > maxReturnable) {
            return { error: NextResponse.json({
              error: alreadyReturned > 0
                ? `Cannot return ${ri.returnQuantity} of ${origItem.itemName}. Only ${maxReturnable} remaining (${alreadyReturned} already returned)`
                : `Return quantity (${ri.returnQuantity}) exceeds original quantity (${totalOriginalQty}) for ${origItem.itemName}`,
            }, { status: 400 }) }
          }

          batchReturnByItemId.set(origItem.itemId, batchReturned + ri.returnQuantity)
        } else {
          // For items without itemId, validate against the specific line item quantity only
          const originalQty = parseFloat(origItem.quantity)
          if (ri.returnQuantity > originalQty) {
            return { error: NextResponse.json({
              error: `Return quantity (${ri.returnQuantity}) exceeds original quantity (${originalQty}) for ${origItem.itemName}`,
            }, { status: 400 }) }
          }
        }

        validatedItems.push({ item: origItem, returnQty: ri.returnQuantity })
      }

      // The stored lines of the purchase, per item: the line part (the total without its
      // tax) and the tax, so a partial refund can take a share of each of them.
      const storedLineTotalByItemId = new Map<string, string>()
      const storedTaxByItemId = new Map<string, string>()
      const storedBreakdownByItemId = new Map<string, TaxBreakdownItem[]>()

      // The parts that earlier returns already took, per item.
      const refundedLineTotalByItemId = new Map<string, string>()
      const refundedTaxByItemId = new Map<string, string>()

      for (const oi of originalItems) {
        if (!oi.itemId) continue
        const storedTotal = moneyText(oi.total, currency)
        const storedTax = moneyText(oi.taxAmount, currency)
        const storedLine = subMoney(storedTotal, storedTax, currency)

        storedLineTotalByItemId.set(
          oi.itemId,
          addMoney(storedLineTotalByItemId.get(oi.itemId) || '0', storedLine, currency),
        )
        storedTaxByItemId.set(
          oi.itemId,
          addMoney(storedTaxByItemId.get(oi.itemId) || '0', storedTax, currency),
        )

        const breakdown = (oi.taxBreakdown as TaxBreakdownItem[] | null) || []
        storedBreakdownByItemId.set(oi.itemId, [...(storedBreakdownByItemId.get(oi.itemId) || []), ...breakdown])
      }

      for (const eri of existingReturnItems) {
        if (!eri.itemId) continue
        const refundedTotal = moneyText(Math.abs(parseFloat(eri.total)), currency)
        const refundedTax = moneyText(Math.abs(parseFloat(eri.taxAmount)), currency)

        refundedLineTotalByItemId.set(
          eri.itemId,
          addMoney(refundedLineTotalByItemId.get(eri.itemId) || '0', subMoney(refundedTotal, refundedTax, currency), currency),
        )
        refundedTaxByItemId.set(
          eri.itemId,
          addMoney(refundedTaxByItemId.get(eri.itemId) || '0', refundedTax, currency),
        )
      }

      // The refund of every returned line: the stored line prorated by the returned
      // quantity, and the return that brings the returned quantity to the sold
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
        const itemId = item.itemId
        const soldQuantity = itemId ? totalOriginalQtyByItemId.get(itemId) || 0 : parseFloat(item.quantity)
        const alreadyReturnedQuantity = itemId ? alreadyReturnedMap.get(itemId) || 0 : 0

        const storedLineTotal = itemId
          ? storedLineTotalByItemId.get(itemId) || '0'
          : subMoney(moneyText(item.total, currency), moneyText(item.taxAmount, currency), currency)
        const storedTax = itemId
          ? storedTaxByItemId.get(itemId) || '0'
          : moneyText(item.taxAmount, currency)
        const alreadyRefundedLine = itemId ? refundedLineTotalByItemId.get(itemId) || '0' : '0'
        const alreadyRefundedTax = itemId ? refundedTaxByItemId.get(itemId) || '0' : '0'

        const lineTotal = proratedRefund(
          storedLineTotal,
          soldQuantity,
          returnQty,
          alreadyRefundedLine,
          alreadyReturnedQuantity,
          currency,
        )
        const taxAmount = proratedRefund(
          storedTax,
          soldQuantity,
          returnQty,
          alreadyRefundedTax,
          alreadyReturnedQuantity,
          currency,
        )

        // The tax components of the stored line are shared over the refund the same
        // way, so the components always add up to the tax of the return.
        const storedComponents = (itemId ? storedBreakdownByItemId.get(itemId) : []) || []
        const taxBreakdown: TaxBreakdownItem[] = storedComponents.map((component) => ({
          ...component,
          amount: Number(component.amount),
        }))
        const componentAmounts = taxBreakdown.map((component) => moneyText(component.amount, currency))
        const allocated = allocate(taxAmount, componentAmounts, currency)
        taxBreakdown.forEach((component, index) => {
          component.amount = Number(allocated[index])
        })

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

      // Generate return purchase number with lock, right before the insert
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const returnPurchaseNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.purchaseReturn, `PR-${dateStr}-`)

      // Create the return purchase record with template tax breakdown
      const [returnPurchase] = await tx.insert(purchases).values({
        tenantId: session.user.tenantId,
        purchaseNo: returnPurchaseNo,
        supplierId: originalPurchase.supplierId,
        warehouseId: originalPurchase.warehouseId,
        supplierInvoiceNo: originalPurchase.supplierInvoiceNo ? `RET-${originalPurchase.supplierInvoiceNo}` : null,
        paymentTerm: originalPurchase.paymentTerm,
        subtotal: toDbAmount(moneyText(-Number(returnSubtotal), currency), currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(moneyText(-Number(returnTax), currency), currency, { integerDigits: 11 }),
        taxBreakdown: toTaxBreakdownJson(
          returnTaxBreakdown
            ? returnTaxBreakdown.map((b) => ({ ...b, amount: -b.amount }))
            : null
        ),
        total: toDbAmount(moneyText(-Number(returnTotal), currency), currency, { integerDigits: 11 }),
        paidAmount: '0',
        status: 'pending',
        isReturn: true,
        returnAgainst: id,
        returnReason: returnReason || null,
        notes: reason || `Return against ${originalPurchase.purchaseNo}`,
        costCenterId: originalPurchase.costCenterId,
        createdBy: session.user.id,
      }).returning()

      // Create the return purchase items. The amounts are the stored line's share (see
      // above), so repeated partial returns sum exactly to the stored line.
      for (const line of returnLines) {
        await tx.insert(purchaseItems).values({
          tenantId: session.user.tenantId,
          purchaseId: returnPurchase.id,
          itemId: line.item.itemId,
          itemName: line.item.itemName,
          quantity: (-line.returnQty).toString(),
          unitPrice: toDbAmount(line.item.unitPrice, currency, { integerDigits: 11 }),
          tax: toDbAmount(moneyText(-Number(line.taxAmount), currency), currency, { integerDigits: 13 }),
          taxRate: line.taxRate.toString(),
          taxAmount: toDbAmount(moneyText(-Number(line.taxAmount), currency), currency, { integerDigits: 13 }),
          taxBreakdown: toTaxBreakdownJson(line.taxBreakdown.length > 0 ? line.taxBreakdown : null),
          total: toDbAmount(moneyText(-Number(line.total), currency), currency, { integerDigits: 11 }),
        })
      }

      // Reverse stock for returned items
      if (originalPurchase.warehouseId) {
        for (const { item, returnQty } of validatedItems) {
          if (item.itemId) {
            const [existingStock] = await tx
              .select()
              .from(warehouseStock)
              .where(and(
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
                .where(eq(warehouseStock.id, existingStock.id))
            }

            // Create stock movement record
            await tx.insert(stockMovements).values({
              tenantId: session.user.tenantId,
              warehouseId: originalPurchase.warehouseId!,
              itemId: item.itemId,
              type: 'out',
              quantity: returnQty.toString(),
              notes: `Purchase return ${returnPurchaseNo} against ${originalPurchase.purchaseNo}`,
              referenceType: 'purchase',
              referenceId: returnPurchase.id,
              createdBy: session.user.id,
            })
          }
        }
      }

      // Reverse supplier balance
      if (originalPurchase.supplierId && Number(returnTotal) > 0) {
        const [currentSupplier] = await tx
          .select({ balance: suppliers.balance })
          .from(suppliers)
          .where(eq(suppliers.id, originalPurchase.supplierId))
          .for('update')

        const previousBalance = parseFloat(currentSupplier?.balance || '0')
        const newBalance = moneyText(previousBalance - Number(returnTotal), currency)

        await tx.update(suppliers)
          .set({ balance: toDbAmount(newBalance, currency, { integerDigits: 11 }) })
          .where(eq(suppliers.id, originalPurchase.supplierId))

        await tx.insert(supplierBalanceAudit).values({
          tenantId: session.user.tenantId,
          supplierId: originalPurchase.supplierId,
          type: 'return',
          amount: toDbAmount(moneyText(-Number(returnTotal), currency), currency, { integerDigits: 11 }),
          previousBalance: toDbAmount(moneyText(previousBalance, currency), currency, { integerDigits: 11 }),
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

    logAndBroadcast(result.tenantId, 'purchase', 'created', result.data.id)
    if (result.supplierId) {
      logAndBroadcast(result.tenantId, 'supplier', 'updated', result.supplierId)
    }
    logAndBroadcast(result.tenantId, 'warehouse-stock', 'updated', 'bulk')

    return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    logError('api/purchases/[id]/return', error)
    return NextResponse.json({ error: 'Failed to create purchase return' }, { status: 500 })
  }
}
