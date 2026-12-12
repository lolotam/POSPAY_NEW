import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { layaways, layawayItems, layawayPayments, sales, saleItems, payments, items as itemsTable, warehouseStock, stockMovements, warehouses, workOrderParts, workOrders, heldSales, insuranceEstimateItems, insuranceEstimates, customers, glEntries } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import type { TenantDb } from '@/lib/db/tenant-context'
import { eq, and, sql, asc } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { postIfEnabled } from '@/lib/accounting/post-if-enabled'
import {
  postingErrorResponse,
  proveLayawaySettlement,
  readPostingSettings,
  sumSettlement,
} from '@/lib/accounting/layaway-gl'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { addMoney, compareMoney, mulMoney, parseMoneyInput, sumMoney, toDbAmount } from '@/lib/money'
import { roundDecimalValue } from '@/lib/utils/round'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { layawayCompleteSchema } from '@/lib/validation/schemas/layaways'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchIdOf, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { paymentInsert, salesInsert, stockMovementInsert } from '@/lib/branches/inserts'

/** The refusal of a completion whose earlier journals cannot be proven (R05, P2). */
function advanceMismatch(): NextResponse {
  return NextResponse.json(
    {
      error:
        'Earlier layaway journals could not be verified. Turn automatic posting back on or ask your accountant for help.',
      code: 'LAYAWAY_ADVANCE_MISMATCH',
    },
    { status: 409 }
  )
}

/** The refusal of a contract whose stored figures do not agree with its receipts. */
function balanceMismatch(): NextResponse {
  return NextResponse.json(
    { error: 'The layaway balance requires reconciliation.', code: 'LAYAWAY_BALANCE_MISMATCH' },
    { status: 409 }
  )
}

/** The method of the summary payment of a completion (R08). */
function summaryMethod(
  receipts: { amount: string; paymentMethod: string }[],
  currency: string
): 'cash' | 'card' | 'bank_transfer' | 'knet' {
  const methods = new Set(receipts.map((receipt) => receipt.paymentMethod))
  if (methods.size === 1) {
    return receipts[0].paymentMethod as 'cash' | 'card' | 'bank_transfer' | 'knet'
  }

  // Several methods: the largest individual tender wins; a tie goes to the
  // first receipt in the order of the receipts.
  let best = receipts[0]
  for (const receipt of receipts) {
    if (compareMoney(receipt.amount, best.amount, currency) > 0) best = receipt
  }
  return best.paymentMethod as 'cash' | 'card' | 'bank_transfer' | 'knet'
}

// POST complete a layaway (convert to sale)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
  if (!paramsParsed.success) return paramsParsed.response
  const { id } = paramsParsed.data

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'createSales')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  let result
  try {
    result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, review round 2 (finding 1): a layaway carries no branch, so
      // the completion is a company-wide screen (OD-3). A scoped person is refused
      // before any read (B7).
      requireCompanyScreen(scopeOf(session))

      // Station layaway-cash (R02): the body of a completion carries the stock
      // location and nothing else. A malformed body, an amount or a tender is
      // refused instead of being ignored.
      let body: { warehouseId?: string | null } = {}
      const text = await request.text()
      if (text) {
        let raw: unknown
        try {
          raw = JSON.parse(text)
        } catch {
          return { error: NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 }) }
        }
        const parsed = layawayCompleteSchema.strict().safeParse(raw)
        if (!parsed.success) {
          return {
            error: NextResponse.json(
              { error: 'Validation failed', details: parsed.error.issues },
              { status: 400 }
            ),
          }
        }
        body = parsed.data
      }

      // Station layaway-cash (R01/R05): the posting settings are read once for
      // this operation and locked when the row exists; a missing row is OFF. The
      // settings come before the document.
      const settings = await readPostingSettings(tx, session.user.tenantId)

      // Get layaway with lock
      const [layaway] = await tx
        .select()
        .from(layaways)
        .where(and(eq(layaways.id, id), eq(layaways.tenantId, session.user.tenantId)))
        .for('update')

      if (!layaway) {
        return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
      }

      // The currency of the tenant decides the decimals of every amount below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      if (layaway.status !== 'active' && layaway.status !== 'fully_paid') {
        return {
          error: NextResponse.json(
            {
              error: 'Layaway cannot be completed. Current status: ' + layaway.status,
            },
            { status: 400 }
          ),
        }
      }

      // The receipts are locked with the contract, in the order the settlement
      // reads them (createdAt, then id).
      const receipts = (await tx
        .select({
          id: layawayPayments.id,
          amount: layawayPayments.amount,
          paymentMethod: layawayPayments.paymentMethod,
          autoPostSales: layawayPayments.autoPostSales,
          tenderAccountId: layawayPayments.tenderAccountId,
          advanceAccountId: layawayPayments.advanceAccountId,
        })
        .from(layawayPayments)
        .where(
          and(
            eq(layawayPayments.layawayId, id),
            eq(layawayPayments.tenantId, session.user.tenantId),
          )
        )
        .orderBy(asc(layawayPayments.createdAt), asc(layawayPayments.id))
        .for('update')) as {
        id: string
        amount: string
        paymentMethod: string
        autoPostSales: boolean | null
        tenderAccountId: string | null
        advanceAccountId: string | null
      }[]

      // Get layaway items
      const layawayItemsData = await tx
        .select({
          id: layawayItems.id,
          itemId: layawayItems.itemId,
          itemName: layawayItems.itemName,
          quantity: layawayItems.quantity,
          unitPrice: layawayItems.unitPrice,
          total: layawayItems.total,
        })
        .from(layawayItems)
        .where(and(eq(layawayItems.layawayId, id), eq(layawayItems.tenantId, session.user.tenantId)))

      // Station layaway-cash (R02/P6): the contract prices stored at creation are
      // the prices of the sale; the completion never reauthorises them.
      const lineItems = layawayItemsData.map((item) => ({
        itemId: item.itemId,
        lineTotal: mulMoney(item.quantity, item.unitPrice, currency),
      }))
      const taxCalcResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'sales' })

      const saleTaxBreakdown = taxCalcResult.taxBreakdown
      const hasTemplateTax = !!(taxCalcResult.taxBreakdown && taxCalcResult.taxBreakdown.length > 0)
      const saleSubtotal = hasTemplateTax
        ? taxCalcResult.subtotal
        : parseMoneyInput(String(layaway.subtotal), currency).ok
          ? (parseMoneyInput(String(layaway.subtotal), currency) as { value: string }).value
          : null
      const saleTaxAmount = hasTemplateTax
        ? taxCalcResult.totalTax
        : parseMoneyInput(String(layaway.taxAmount), currency).ok
          ? (parseMoneyInput(String(layaway.taxAmount), currency) as { value: string }).value
          : null

      if (saleSubtotal === null || saleTaxAmount === null) return { error: balanceMismatch() }

      // total = subtotal + the tax that is not included in the price.
      const saleTotal = addMoney(saleSubtotal, saleTaxAmount, currency)

      const totalStored = parseMoneyInput(String(layaway.total), currency)
      const paidStored = parseMoneyInput(String(layaway.paidAmount), currency)
      const dueStored = parseMoneyInput(String(layaway.balanceDue), currency)
      if (!totalStored.ok || !paidStored.ok || !dueStored.ok) return { error: balanceMismatch() }

      const receiptSum = sumMoney(
        receipts.map((receipt) => String(receipt.amount)),
        currency
      )

      // R02: the contract is settled only when every figure agrees exactly: the
      // due is zero, the receipts add up to the paid amount, and the paid amount
      // is the total of the contract as it is recalculated now.
      if (
        compareMoney(dueStored.value, '0', currency) !== 0 ||
        compareMoney(receiptSum, paidStored.value, currency) !== 0 ||
        compareMoney(paidStored.value, saleTotal, currency) !== 0 ||
        compareMoney(totalStored.value, saleTotal, currency) !== 0
      ) {
        return { error: balanceMismatch() }
      }

      // Station layaway-cash (R05, P2): the earlier journals are proven before any
      // business write. The proof lives in the layaway caller, not in the helper.
      const proof = await proveLayawaySettlement(tx, session.user.tenantId, {
        layawayId: id,
        customerId: layaway.customerId,
        receipts,
        currency,
      })
      if (!proof.ok) return { error: advanceMismatch() }

      // While posting is required every receipt has to be posted: an amount that
      // was never posted cannot fund the debit of the settlement.
      if (settings && settings.autoPostSales && proof.omitted.length > 0) {
        return { error: advanceMismatch() }
      }

      const settledTotal = sumSettlement(proof.posted, currency)
      if (compareMoney(settledTotal, paidStored.value, currency) !== 0 && proof.posted.length > 0) {
        return { error: advanceMismatch() }
      }

      // Get warehouse - use provided or default
      let warehouseId = body.warehouseId
      if (!warehouseId) {
        const defaultWarehouse = await tx.query.warehouses.findFirst({
          where: and(
            eq(warehouses.isDefault, true),
            eq(warehouses.isActive, true),
            eq(warehouses.tenantId, session.user.tenantId),
          ),
        })
        if (defaultWarehouse) {
          warehouseId = defaultWarehouse.id
        } else {
          const anyWarehouse = await tx.query.warehouses.findFirst({
            where: and(eq(warehouses.isActive, true), eq(warehouses.tenantId, session.user.tenantId)),
          })
          if (anyWarehouse) warehouseId = anyWarehouse.id
        }
      }

      if (!warehouseId) {
        return {
          error: NextResponse.json(
            { error: 'No warehouse configured. Please set up a warehouse first.' },
            { status: 400 }
          ),
        }
      }

      // Station 1.8: the branch of this operation is the branch of the stock
      // location the completion moves the goods from.
      const saleBranch = await resolveBranch(tx, session.user.tenantId, {
        kind: 'warehouse',
        warehouseId,
      })
      const saleBranchId = branchIdOf(saleBranch)
      const movementBranchId = branchIdOf(saleBranch)
      if (movementBranchId !== saleBranchId) {
        throw new HierarchyConflictError(
          'BRANCH_MISMATCH',
          'The stock location of this layaway is on another branch than the sale.'
        )
      }

      // Check stock availability with reservation awareness before creating the sale
      const reservedFromWO = await tx
        .select({
          itemId: workOrderParts.itemId,
          reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
        })
        .from(workOrderParts)
        .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
        .where(
          and(
            eq(workOrders.status, 'draft'),
            eq(workOrders.warehouseId, warehouseId),
            eq(workOrders.tenantId, session.user.tenantId),
            eq(workOrderParts.tenantId, session.user.tenantId),
          )
        )
        .groupBy(workOrderParts.itemId)

      const heldSalesData = await tx.query.heldSales.findMany({
        where: and(
          eq(heldSales.warehouseId, warehouseId),
          eq(heldSales.tenantId, session.user.tenantId),
          sql`${heldSales.expiresAt} > NOW()`,
        ),
      })

      const reservedFromEst = await tx
        .select({
          itemId: insuranceEstimateItems.itemId,
          reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
        })
        .from(insuranceEstimateItems)
        .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
        .where(
          and(
            eq(insuranceEstimates.holdStock, true),
            eq(insuranceEstimates.warehouseId, warehouseId),
            eq(insuranceEstimates.tenantId, session.user.tenantId),
            eq(insuranceEstimateItems.tenantId, session.user.tenantId),
            sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
            sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
          )
        )
        .groupBy(insuranceEstimateItems.itemId)

      const reservedMap = new Map<string, number>()
      for (const r of reservedFromWO) {
        reservedMap.set(r.itemId, (reservedMap.get(r.itemId) || 0) + parseFloat(r.reservedQty))
      }
      for (const held of heldSalesData) {
        const cartItems = held.cartItems as Array<{ itemId: string; quantity: number }>
        if (Array.isArray(cartItems)) {
          for (const ci of cartItems) {
            if (ci.itemId) {
              reservedMap.set(ci.itemId, (reservedMap.get(ci.itemId) || 0) + (ci.quantity || 0))
            }
          }
        }
      }
      for (const r of reservedFromEst) {
        if (r.itemId) {
          reservedMap.set(r.itemId, (reservedMap.get(r.itemId) || 0) + parseFloat(r.reservedQty))
        }
      }

      // Validate stock for all items before proceeding
      const insufficientItems: string[] = []
      for (const item of layawayItemsData) {
        if (!item.itemId) continue
        // A quantity is not money.
        const quantity = parseFloat(item.quantity)
        const [itemRecord] = await tx
          .select({ id: itemsTable.id, trackStock: itemsTable.trackStock })
          .from(itemsTable)
          .where(and(eq(itemsTable.id, item.itemId), eq(itemsTable.tenantId, session.user.tenantId)))
        if (itemRecord?.trackStock) {
          const [stock] = await tx
            .select({ currentStock: warehouseStock.currentStock })
            .from(warehouseStock)
            .where(
              and(
                eq(warehouseStock.warehouseId, warehouseId),
                eq(warehouseStock.itemId, item.itemId),
                eq(warehouseStock.tenantId, session.user.tenantId),
              )
            )
          const currentStock = stock ? parseFloat(stock.currentStock) : 0
          const reserved = reservedMap.get(item.itemId) || 0
          const available = currentStock - reserved
          if (available < quantity) {
            insufficientItems.push(
              item.itemName + ' (need: ' + quantity + ', available: ' + Math.max(0, available) + ')'
            )
          }
        }
      }

      if (insufficientItems.length > 0) {
        return {
          error: NextResponse.json(
            {
              error: 'Insufficient stock for: ' + insufficientItems.join(', '),
              insufficientStockItems: insufficientItems,
            },
            { status: 400 }
          ),
        }
      }

      // Lock order (station 1.10): document -> customer -> nextCounterNumber.
      if (layaway.customerId) {
        await tx
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.id, layaway.customerId), eq(customers.tenantId, session.user.tenantId)))
          .for('key share')
      }

      requireBranchAccess(scopeOf(session), saleBranchId)

      const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, 'INV')
      const method = summaryMethod(receipts, currency)

      const saleResult = await tx.insert(sales).values(salesInsert({
        tenantId: session.user.tenantId,
        invoiceNo,
        customerId: layaway.customerId,
        warehouseId,
        branchId: saleBranchId,
        subtotal: toDbAmount(saleSubtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(saleTaxAmount, currency, { integerDigits: 11 }),
        taxBreakdown: toTaxBreakdownJson(saleTaxBreakdown ?? null),
        total: toDbAmount(saleTotal, currency, { integerDigits: 11 }),
        paidAmount: toDbAmount(paidStored.value, currency, { integerDigits: 11 }),
        paymentMethod: method,
        status: 'completed',
        notes: 'Converted from layaway ' + layaway.layawayNo,
        createdBy: session.user.id,
        ...(await invoiceMarksFor(tx as unknown as TenantDb, {
          tenantId: session.user.tenantId,
          writer: 'layaway_completion',
          owner: 'legacy',
        })),
      })).returning()
      const newSale = (saleResult as typeof sales.$inferSelect[])[0]

      // Create sale items and update stock
      let totalCOGS = '0'
      for (let idx = 0; idx < layawayItemsData.length; idx++) {
        const item = layawayItemsData[idx]
        // A quantity is not money.
        const quantity = parseFloat(item.quantity)
        const perItem = taxCalcResult.perItemTax[idx]
        const itemTaxAmount = perItem ? perItem.taxAmount : '0'
        const itemLineTotal = mulMoney(item.quantity, item.unitPrice, currency)
        // The tax rate is a percentage, not money.
        const itemTaxRate = Number(itemLineTotal) > 0
          ? roundDecimalValue((Number(itemTaxAmount) / Number(itemLineTotal)) * 100, 2)
          : 0

        await tx.insert(saleItems).values({
          tenantId: session.user.tenantId,
          saleId: newSale.id,
          itemId: item.itemId,
          itemName: item.itemName,
          quantity: item.quantity, // A quantity is not money
          unitPrice: toDbAmount(item.unitPrice, currency, { integerDigits: 11 }),
          taxRate: String(itemTaxRate),
          taxAmount: toDbAmount(itemTaxAmount, currency, { integerDigits: 13 }),
          taxBreakdown: toTaxBreakdownJson(perItem?.taxBreakdown ?? null),
          total: toDbAmount(item.total, currency, { integerDigits: 11 }),
        })

        if (item.itemId) {
          const [itemRecord] = await tx
            .select({ id: itemsTable.id, trackStock: itemsTable.trackStock, costPrice: itemsTable.costPrice })
            .from(itemsTable)
            .where(and(eq(itemsTable.id, item.itemId), eq(itemsTable.tenantId, session.user.tenantId)))

          if (itemRecord?.costPrice) {
            totalCOGS = addMoney(totalCOGS, mulMoney(itemRecord.costPrice, String(quantity), currency), currency)
          }

          if (itemRecord?.trackStock) {
            const [existingStock] = await tx
              .select()
              .from(warehouseStock)
              .where(
                and(
                  eq(warehouseStock.warehouseId, warehouseId),
                  eq(warehouseStock.itemId, item.itemId),
                  eq(warehouseStock.tenantId, session.user.tenantId),
                )
              )
              .for('update')

            const currentStock = existingStock ? parseFloat(existingStock.currentStock) : 0
            if (currentStock < quantity) {
              throw new Error(
                'Insufficient stock for item "' + item.itemName + '". Available: ' + currentStock + ', Required: ' + quantity
              )
            }

            if (existingStock) {
              await tx
                .update(warehouseStock)
                .set({
                  currentStock: sql`${warehouseStock.currentStock} - ${quantity}`,
                  updatedAt: new Date(),
                })
                .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session.user.tenantId)))
            }

            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId: session.user.tenantId,
              warehouseId,
              branchId: movementBranchId,
              itemId: item.itemId,
              type: 'out',
              quantity: Math.abs(quantity).toString(),
              notes: 'Sale from layaway ' + layaway.layawayNo,
              referenceType: 'sale',
              referenceId: newSale.id,
              createdBy: session.user.id,
            }))
          }
        }
      }

      // Station layaway-cash (R06/R08): the completion receives no money. One
      // summary payment row carries the money the receipts brought in, on the
      // method of those receipts, and it is linked to the layaway it settles.
      const [summary] = await tx
        .insert(payments)
        .values(paymentInsert({
          tenantId: session.user.tenantId,
          saleId: newSale.id,
          branchId: newSale.branchId,
          amount: toDbAmount(paidStored.value, currency, { integerDigits: 11 }),
          appliedAmount: toDbAmount(paidStored.value, currency, { integerDigits: 11 }),
          method,
          reference: 'Layaway payments from ' + layaway.layawayNo,
          receivedBy: session.user.id,
          layawayId: id,
        }))
        .returning()

      // Station layaway-cash (R05/R06): OFF completes without any GL write; ON
      // requires the sale voucher with the advance settlement in this
      // transaction, or the whole completion rolls back.
      const saleTaxBreakdownForGL = saleTaxBreakdown as TaxBreakdownItem[] | undefined
      const outcome = await postIfEnabled(settings, async () => {
        return postSaleToGL(tx, session.user.tenantId, {
          saleId: newSale.id,
          invoiceNumber: invoiceNo,
          saleDate: new Date().toISOString().split('T')[0],
          subtotal: saleSubtotal,
          tax: saleTaxAmount,
          discount: '0',
          total: saleTotal,
          // The completion takes no money: the tenders were taken by the receipts.
          amountPaid: parseMoneyInput('0', currency).ok
            ? (parseMoneyInput('0', currency) as { value: string }).value
            : '0.000',
          creditAmount: paidStored.value,
          costOfGoodsSold: totalCOGS,
          paymentMethod: method,
          customerId: layaway.customerId || null,
          taxBreakdown: saleTaxBreakdownForGL,
          // The snapshot of this operation: postSaleToGL reads no setting itself.
          config: settings,
          // The settlement of the advances of the receipts, by receipt.
          advanceSettlement: proof.posted.map((line) => ({
            accountId: line.advanceAccountId,
            amount: line.amount,
            receiptId: line.receiptId,
          })),
        })
      })

      // Station layaway-cash (R08/R11): the completion evidence is written with
      // the summary, in the same transaction, whether or not GL rows exist.
      const saleLines = outcome.autoPostSales
        ? ((await tx
            .select({
              accountId: glEntries.accountId,
              debit: glEntries.debit,
              credit: glEntries.credit,
              againstVoucherType: glEntries.againstVoucherType,
              againstVoucherId: glEntries.againstVoucherId,
            })
            .from(glEntries)
            .where(
              and(
                eq(glEntries.tenantId, session.user.tenantId),
                eq(glEntries.voucherType, 'sale'),
                eq(glEntries.voucherId, newSale.id),
              )
            )) as {
            accountId: string
            debit: string
            credit: string
            againstVoucherType: string | null
            againstVoucherId: string | null
          }[])
        : []

      await tx
        .update(payments)
        .set({
          layawayCompletionEvidence: {
            autoPostSales: outcome.autoPostSales,
            layawayId: id,
            layawayNo: layaway.layawayNo,
            saleId: newSale.id,
            customerId: layaway.customerId,
            receipts: receipts.map((receipt) => ({
              receiptId: receipt.id,
              method: receipt.paymentMethod,
              amount: String(receipt.amount),
              posted: receipt.autoPostSales === true,
              tenderAccountId: receipt.tenderAccountId,
              advanceAccountId: receipt.advanceAccountId,
            })),
            saleLines,
          },
        })
        .where(and(eq(payments.id, summary.id), eq(payments.tenantId, session.user.tenantId)))

      // Update layaway status to completed
      await tx
        .update(layaways)
        .set({ status: 'completed', updatedAt: new Date() })
        .where(and(eq(layaways.id, id), eq(layaways.tenantId, session.user.tenantId)))

      return {
        data: {
          layaway: { id: layaway.id, layawayNo: layaway.layawayNo, status: 'completed' },
          sale: { id: newSale.id, invoiceNo: newSale.invoiceNo },
          autoPostSales: outcome.autoPostSales,
        },
        tenantId: session.user.tenantId,
        warehouseId,
        branchId: saleBranchId,
      }
    })
  } catch (err: unknown) {
    // Station layaway-cash: a posting failure is a refusal of the contract, not
    // a server fault; the transaction has already rolled back.
    const postingRefusal = postingErrorResponse(err)
    if (postingRefusal) return postingRefusal

    const message = err instanceof Error ? err.message : 'Failed to complete layaway'
    if (message.startsWith('Insufficient stock')) {
      return NextResponse.json({ error: message }, { status: 400 })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(err)
    if (hierarchyResponse) return hierarchyResponse

    return NextResponse.json({ error: message }, { status: 500 })
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  // Broadcast changes
  logAndBroadcast(result.tenantId, 'layaway', 'updated', id)
  logAndBroadcast(result.tenantId, 'sale', 'created', result.data.sale.id, { branchIds: [result.branchId] })
  logAndBroadcast(result.tenantId, 'warehouse-stock', 'updated', result.warehouseId, { branchIds: [result.branchId] })

  return NextResponse.json(result.data)
}
