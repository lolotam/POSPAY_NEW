import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { layaways, layawayItems, layawayPayments, sales, saleItems, payments, glEntries, items as itemsTable, warehouseStock, stockMovements, warehouses, workOrderParts, workOrders, heldSales, insuranceEstimateItems, insuranceEstimates, customers } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import type { TenantDb } from '@/lib/db/tenant-context'
import { eq, and, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'
import type { LayawayTaxBreakdown } from '@/lib/layaways/tax-split'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { addMoney, allocate, compareMoney, mulMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { layawayCompleteSchema } from '@/lib/validation/schemas/layaways'
import { stripNullValues, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchIdOf, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { paymentInsert, salesInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { isLayawayPaidInFull, layawayBalanceDue } from '@/lib/layaways/paid-in-full'
import { layawaySummaryReference, summariseLayawayReceipts } from '@/lib/layaways/summary-payment'
import { planLayawayLineTax } from '@/lib/layaways/tax-split'

/**
 * The breakdown of the tax as it is stored in a JSONB column: the amounts are
 * decimal text, and the helper of the tax writes it back exactly as it is.
 */
type StoredTaxBreakdown = Parameters<typeof toTaxBreakdownJson>[0]

// POST complete a layaway (convert to sale)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  // Station 1.9b (review round 3, finding 5): the body is read inside the
  // transaction, after the company-only refusal, so a scoped person cannot
  // make the route parse its request before it is refused (B7).
  let body: { warehouseId?: string | null } = {}

  let result
  try {

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'createSales')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  // Pre-validate accounting config before starting transaction.
  // Station 1.9b (B6): the check reads only the accounting settings of the
  // tenant, a table without a branch stamp, and it runs on its own tenant
  // handle (the handle of the request is not open yet), so this route needs no
  // privileged connection.
  const acctError = await requireAccountingConfig(null, preSession.user.tenantId, 'sale')
  if (acctError) return acctError

  result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b, review round 2 (finding 1): a layaway carries no branch, so
    // the completion is a company-wide screen (OD-3). A scoped person is refused
    // before any read (B7): otherwise they could convert a layaway of another
    // branch by sending a warehouse of their own branch in the body.
    requireCompanyScreen(scopeOf(session))

    try {
      const text = await request.text()
      if (text) {
        const raw = stripNullValues(JSON.parse(text))
        const parsed = layawayCompleteSchema.safeParse(raw)
        if (parsed.success) body = parsed.data
      }
    } catch {
      // Allow empty body - warehouse will be resolved to default
    }

    // Get layaway with lock (RLS filters by tenant)
    const [layaway] = await tx
      .select()
      .from(layaways)
      .where(and(
        eq(layaways.id, id),
        eq(layaways.tenantId, session.user.tenantId),
      ))
      .for('update')

    if (!layaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    if (layaway.status !== 'active' && layaway.status !== 'fully_paid') {
      return {
        error: NextResponse.json({
          error: `Layaway cannot be completed. Current status: ${layaway.status}`
        }, { status: 400 })
      }
    }

    // Station QA (fix round 3, P1-1): the layaway is completed when the
    // customer has paid the whole total. The rule is the one rule of the
    // layaways (`isLayawayPaidInFull`): nothing is rounded away and no
    // tolerance is allowed. A layaway that is short of a thousandth of a
    // dinar still owes money, so it is not completed: the old check let a
    // balance of up to 0.010 KWD through.
    const totalText = moneyText(layaway.total, currency)
    const paidText = moneyText(layaway.paidAmount, currency)
    if (!isLayawayPaidInFull(totalText, paidText, currency)) {
      const balanceDue = layawayBalanceDue(totalText, paidText, currency)
      return {
        error: NextResponse.json({
          error: `Layaway has outstanding balance of ${moneyText(balanceDue, currency)}. All payments must be made before completing.`
        }, { status: 400 })
      }
    }

    // The money that paid the contract is the money of the contract.
    //
    // The completion settles the sale with the advance of the customer, and
    // the advance is the total of the contract: the invoice and the advance
    // have to be the same amount, or the receivable of the sale would stay
    // open. A contract whose payments do not add up to its total is refused
    // before any write (fix round 1, item 2).
    if (compareMoney(paidText, totalText, currency) !== 0) {
      return {
        error: NextResponse.json({
          error: `The payments of this layaway (${paidText}) do not add up to its total (${totalText}).`
        }, { status: 400 })
      }
    }

    // The sale of a layaway is settled with the advance of the customer, so
    // the company needs the account of the advance: without it the voucher of
    // the sale would leave the receivable of the sale open.
    //
    // The advance is settled with the accounts the INSTALMENTS credited, not
    // with the account of today: every instalment credited the account of the
    // advance that was configured when it was collected, and the setting may
    // have changed between the instalment and the completion. Without this,
    // the account of the instalments stays credited and the account of today
    // is debited with the same money (fix round 3, P1-b).
    //
    // The read runs UNDER the lock of the layaway and BEFORE the first write
    // of this route (the counter of the invoice, the sale, its lines, the
    // stock and the summary).
    const instalmentCredits = await tx
      .select({
        accountId: glEntries.accountId,
        credit: glEntries.credit,
      })
      .from(glEntries)
      .where(and(
        eq(glEntries.tenantId, session.user.tenantId),
        eq(glEntries.voucherType, 'layaway_payment'),
        eq(glEntries.voucherId, id),
      ))

    // The accounts the instalments credited, and what each of them carries.
    const creditedByAccount = new Map<string, string>()
    for (const entry of instalmentCredits) {
      const credit = moneyText(entry.credit, currency)
      if (compareMoney(credit, '0', currency) <= 0) continue
      creditedByAccount.set(
        entry.accountId,
        addMoney(creditedByAccount.get(entry.accountId) ?? '0', credit, currency),
      )
    }

    const advances = await readCustomerAdvancesAccount(tx, session.user.tenantId)

    // The settlement of the sale: the accounts of the instalments, and the
    // account of today for the money that no instalment credited.
    const settlement = new Map<string, string>()
    const creditedAmounts = [...creditedByAccount.values()]
    if (creditedAmounts.length > 0) {
      const creditedTotal = sumMoney(creditedAmounts, currency)
      // The instalments never credit more than the contract: when they do,
      // the money is shared between the accounts the way the largest
      // remainder method shares it.
      const amounts = compareMoney(creditedTotal, paidText, currency) > 0
        ? allocate(paidText, creditedAmounts, currency)
        : creditedAmounts
      const accountIds = [...creditedByAccount.keys()]
      accountIds.forEach((accountId, index) => settlement.set(accountId, amounts[index]))
    }

    const settledTotal = sumMoney([...settlement.values()], currency)
    const remainder = subMoney(paidText, settledTotal, currency)
    if (compareMoney(remainder, '0', currency) > 0) {
      // The money that no instalment credited comes from the account of
      // today: a company without the account is refused with nothing written
      // at all (fix round 1, item 1).
      if (advances.autoPostSales && !advances.advanceAccountId) {
        return {
          error: NextResponse.json({
            error: "Accounting not configured: missing Customer Advances account. Go to Settings → Accounting to configure default accounts.",
            code: 'GL_ACCOUNTS_MISSING',
          }, { status: 400 }),
        }
      }
      if (advances.advanceAccountId) {
        settlement.set(
          advances.advanceAccountId,
          addMoney(settlement.get(advances.advanceAccountId) ?? '0', remainder, currency),
        )
      }
    }

    // Get layaway items
    const layawayItemsData = await tx
      .select({
        id: layawayItems.id,
        itemId: layawayItems.itemId,
        itemName: layawayItems.itemName,
        quantity: layawayItems.quantity,
        unitPrice: layawayItems.unitPrice,
        // The tax of the line is stored with the line of the contract
        // (P6/R06): the completion writes the invoice of the contract at the
        // prices and the taxes the contract carries.
        taxRate: layawayItems.taxRate,
        taxAmount: layawayItems.taxAmount,
        taxBreakdown: layawayItems.taxBreakdown,
        // The template of the tax of the line: the invoice of the contract
        // carries it, so a return of the line knows the tax it reverses.
        taxTemplateId: layawayItems.taxTemplateId,
        total: layawayItems.total,
      })
      .from(layawayItems)
      .where(and(
        eq(layawayItems.layawayId, id),
        eq(layawayItems.tenantId, session.user.tenantId),
      ))

    // The receipts of the layaway: the money the customer really paid, and
    // the methods it was paid with.
    //
    // The summary row of the completion stands for these receipts, and the
    // readers of the money of a tender read the receipts instead of the
    // summary (R08): the money of a layaway is counted once, by the receipt
    // that brought it in.
    const layawayReceipts = await tx
      .select({
        id: layawayPayments.id,
        paymentMethod: layawayPayments.paymentMethod,
        amount: layawayPayments.amount,
      })
      .from(layawayPayments)
      .where(and(
        eq(layawayPayments.layawayId, id),
        eq(layawayPayments.tenantId, session.user.tenantId),
      ))
      .orderBy(layawayPayments.createdAt, layawayPayments.id)

    // The method of the completion is the method the money really came in
    // with: the only method of the receipts, or the method of the largest
    // receipt when there are several (R08).
    const { method: summaryMethod } = summariseLayawayReceipts(layawayReceipts, currency)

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
        // Fallback: get any active warehouse
        const anyWarehouse = await tx.query.warehouses.findFirst({
          where: and(
            eq(warehouses.isActive, true),
            eq(warehouses.tenantId, session.user.tenantId),
          ),
        })
        if (anyWarehouse) {
          warehouseId = anyWarehouse.id
        }
      }
    }

    if (!warehouseId) {
      return {
        error: NextResponse.json({
          error: 'No warehouse configured. Please set up a warehouse first.'
        }, { status: 400 })
      }
    }

    // Station 1.8: the branch of this operation.
    //
    // The layaway itself carries no branch, so the branch of the sale is the
    // branch of the stock location the completion moves the goods from. The
    // resolver locks that stock location FOR SHARE and validates its branch,
    // so the stamp cannot change between the decision and the write.
    const saleBranch = await resolveBranch(
      tx,
      session.user.tenantId,
      { kind: 'warehouse', warehouseId }
    )
    const saleBranchId = branchIdOf(saleBranch)

    // Every movement of this sale moves the goods of the stock location of the
    // sale, so it carries the branch of THAT stock location. The branch of the
    // movement and the branch of the sale have to agree: a stock location on
    // another branch is refused as a site conflict instead of being stamped
    // with the branch of the sale.
    const movementBranchId = branchIdOf(saleBranch)
    if (movementBranchId !== saleBranchId) {
      throw new HierarchyConflictError(
        'BRANCH_MISMATCH',
        'The stock location of this layaway is on another branch than the sale.'
      )
    }

    // Check stock availability with reservation awareness before creating the sale
    // This prevents overselling items reserved by work orders, held sales, or estimates
    const reservedFromWO = await tx
      .select({
        itemId: workOrderParts.itemId,
        reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
      })
      .from(workOrderParts)
      .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
      .where(and(
        eq(workOrders.status, 'draft'),
        eq(workOrders.warehouseId, warehouseId!),
        eq(workOrders.tenantId, session.user.tenantId),
        eq(workOrderParts.tenantId, session.user.tenantId),
      ))
      .groupBy(workOrderParts.itemId)

    const heldSalesData = await tx.query.heldSales.findMany({
      where: and(
        eq(heldSales.warehouseId, warehouseId!),
        eq(heldSales.tenantId, session.user.tenantId),
        sql`${heldSales.expiresAt} > NOW()`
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
          eq(insuranceEstimates.warehouseId, warehouseId!),
          eq(insuranceEstimates.tenantId, session.user.tenantId),
          eq(insuranceEstimateItems.tenantId, session.user.tenantId),
          sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
          sql`${insuranceEstimateItems.itemId} IS NOT NULL`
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
        .where(and(
          eq(itemsTable.id, item.itemId),
          eq(itemsTable.tenantId, session.user.tenantId),
        ))
      if (itemRecord?.trackStock) {
        const [stock] = await tx
          .select({ currentStock: warehouseStock.currentStock })
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.warehouseId, warehouseId),
            eq(warehouseStock.itemId, item.itemId),
            eq(warehouseStock.tenantId, session.user.tenantId),
          ))
        const currentStock = stock ? parseFloat(stock.currentStock) : 0
        const reserved = reservedMap.get(item.itemId) || 0
        const available = currentStock - reserved
        if (available < quantity) {
          insufficientItems.push(`${item.itemName} (need: ${quantity}, available: ${Math.max(0, available)})`)
        }
      }
    }

    if (insufficientItems.length > 0) {
      return {
        error: NextResponse.json({
          error: `Insufficient stock for: ${insufficientItems.join(', ')}`,
          insufficientStockItems: insufficientItems,
        }, { status: 400 })
      }
    }

    // The price of the sale is the price of the contract (P6, R06).
    //
    // The amounts of the contract were fixed when it was created: the
    // subtotal, the tax, the total and the breakdown of the tax are the ones
    // the contract carries. A template that changed in the meantime never
    // reprices a contract, and the tax that is already inside the prices is
    // never added a second time.
    const saleSubtotal = moneyText(layaway.subtotal, currency)
    const saleTaxAmount = moneyText(layaway.taxAmount, currency)
    const saleTotal = moneyText(layaway.total, currency)
    const saleTaxBreakdown = (layaway.taxBreakdown ?? null) as unknown as LayawayTaxBreakdown[] | null

    // The tax of every line of the invoice (fix round 3, P1-a).
    //
    // A contract that was created before the tax was stored with its lines
    // carries the tax on its header only. The invoice needs the tax of every
    // line, because the return of a line reads the tax of the line and the
    // voucher of the return reverses the tax of the lines it returns. The
    // split is rebuilt from the header with the largest-remainder method, so
    // the lines add up EXACTLY to the tax of the header.
    //
    // A split that cannot be proven (the lines do not add up to the subtotal
    // of the header, or the total of the header does not add up to its
    // subtotal and its tax) is refused here, BEFORE the first write of this
    // route: an invoice with a tax that cannot be proven is worse than no
    // invoice at all.
    const taxPlan = planLayawayLineTax({
      lines: layawayItemsData.map((item) => ({
        total: item.total,
        taxAmount: item.taxAmount,
        taxRate: item.taxRate,
        taxBreakdown: (item.taxBreakdown ?? null) as unknown as LayawayTaxBreakdown[] | null,
        taxTemplateId: item.taxTemplateId,
      })),
      subtotal: saleSubtotal,
      taxAmount: saleTaxAmount,
      total: saleTotal,
      taxBreakdown: saleTaxBreakdown,
      currency,
    })
    if (!taxPlan.ok) {
      return {
        error: NextResponse.json({
          error: taxPlan.reason,
          code: 'LAYAWAY_TAX_SPLIT_UNPROVEN',
        }, { status: 400 }),
      }
    }

    // Lock order (station 1.10, F4/F6/F7): document -> customer ->
    // nextCounterNumber -> the insert of the sale -> the usage row. The row of
    // the customer is locked before the counter, so this sale and a
    // concurrent POS sale of the same customer cannot deadlock.
    // The lock is only as strong as the request needs: completing a layaway
    // does not change the balance of the customer, so it locks the row for
    // key share. A lock for update here would deadlock with
    // PUT /api/vehicles/[id], which locks the vehicle and then inserts a row
    // of ownership history whose foreign key takes a key share lock on the
    // customer.
    if (layaway.customerId) {
      await tx
        .select({ id: customers.id })
        .from(customers)
        .where(and(
          eq(customers.id, layaway.customerId),
          eq(customers.tenantId, session.user.tenantId),
        ))
        .for('key share')
    }

    // Create sale from layaway
    // Station 1.9, K6: the sale lands in the branch of its own stock
    // location, so that branch has to be inside the scope of the person. The
    // movements and the payments of the sale carry the same branch. The check
    // runs before the counter, so a refused request burns no invoice number.
    requireBranchAccess(scopeOf(session), saleBranchId)

    // The invoice number comes from the per-tenant counter, taken right before the insert.
    const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, 'INV')

    const saleResult = await tx.insert(sales).values(salesInsert({
      tenantId: session.user.tenantId,
      invoiceNo,
      customerId: layaway.customerId,
      warehouseId,
      // Station 1.8: the branch of the operation.
      branchId: saleBranchId,
      subtotal: toDbAmount(saleSubtotal, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(saleTaxAmount, currency, { integerDigits: 11 }),
      taxBreakdown: toTaxBreakdownJson(saleTaxBreakdown ?? null),
      total: toDbAmount(saleTotal, currency, { integerDigits: 11 }),
      paidAmount: toDbAmount(layaway.paidAmount, currency, { integerDigits: 11 }), // All paid
      // The method the money really came in with (R08): the summary is
      // not a tender, so the header may not say 'cash' for a layaway that
      // was paid with a card.
      paymentMethod: summaryMethod,
      status: 'completed',
      notes: `Converted from layaway ${layaway.layawayNo}`,
      createdBy: session.user.id,
      // Station 4.5 (section 1.8): the marks of the invoice.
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
      // The tax of the line is the tax the contract carries for it (P6/R06),
      // rebuilt from the header when the contract stores it on the header
      // only (fix round 3, P1-a).
      const itemTax = taxPlan.lines[idx]
      const itemTaxAmount = itemTax.taxAmount
      const itemTaxRate = itemTax.taxRate

      // Create sale item with per-item tax
      await tx.insert(saleItems).values({
        tenantId: session.user.tenantId,
        saleId: newSale.id,
        itemId: item.itemId,
        itemName: item.itemName,
        quantity: item.quantity, // A quantity is not money
        unitPrice: toDbAmount(item.unitPrice, currency, { integerDigits: 11 }),
        taxRate: itemTaxRate,
        taxAmount: toDbAmount(itemTaxAmount, currency, { integerDigits: 13 }),
        // The template of the tax of the line: the return of the line knows
        // the tax it reverses from it.
        taxTemplateId: itemTax.taxTemplateId,
        taxBreakdown: toTaxBreakdownJson(itemTax.taxBreakdown as StoredTaxBreakdown),
        total: toDbAmount(item.total, currency, { integerDigits: 11 }),
      })

      // Update stock if item exists and tracks stock
      if (item.itemId) {
        const [itemRecord] = await tx
          .select({ id: itemsTable.id, trackStock: itemsTable.trackStock, costPrice: itemsTable.costPrice })
          .from(itemsTable)
          .where(and(
            eq(itemsTable.id, item.itemId),
            eq(itemsTable.tenantId, session.user.tenantId),
          ))

        // Accumulate COGS from item cost prices
        if (itemRecord?.costPrice) {
          totalCOGS = addMoney(totalCOGS, mulMoney(itemRecord.costPrice, quantity, currency), currency)
        }

        if (itemRecord?.trackStock) {
          // Lock and update warehouse stock
          const [existingStock] = await tx
            .select()
            .from(warehouseStock)
            .where(and(
              eq(warehouseStock.warehouseId, warehouseId),
              eq(warehouseStock.itemId, item.itemId),
              eq(warehouseStock.tenantId, session.user.tenantId),
            ))
            .for('update')

          // Check if sufficient stock exists before deducting.
          // A stock level is a quantity, not money.
          const currentStock = existingStock ? parseFloat(existingStock.currentStock) : 0
          if (currentStock < quantity) {
            throw new Error(
              `Insufficient stock for item "${item.itemName}". Available: ${currentStock}, Required: ${quantity}`
            )
          }

          if (existingStock) {
            await tx.update(warehouseStock)
              .set({
                currentStock: sql`${warehouseStock.currentStock} - ${quantity}`,
                updatedAt: new Date(),
              })
              .where(and(
                eq(warehouseStock.id, existingStock.id),
                eq(warehouseStock.tenantId, session.user.tenantId),
              ))
          }

          // Create stock movement record
          await tx.insert(stockMovements).values(stockMovementInsert({
            tenantId: session.user.tenantId,
            warehouseId,
            // Station 1.8: the movement carries the branch of its own stock
            // location, which is the branch of this sale.
            branchId: movementBranchId,
            itemId: item.itemId,
            type: 'out',
            quantity: Math.abs(quantity).toString(),
            notes: `Sale from layaway ${layaway.layawayNo}`,
            referenceType: 'sale',
            referenceId: newSale.id,
            createdBy: session.user.id,
          }))
        }
      }
    }

    // The summary row of the completion: it stands for the receipts of the
    // layaway, and it is NOT a tender.
    //
    // The completion takes no money at all: the money of the layaway entered
    // the store when the instalments were collected, and the receipts of the
    // layaway are the rows that carry it. A summary that counted as a tender
    // would count the money of the layaway twice, once through the receipts
    // and once through the summary.
    //
    // The reserved reference marks the row (R06, R08): every reader of the
    // money of a tender leaves it out, and the reader of the money of a sale
    // still counts it, so the invoice of the layaway is settled.
    await tx.insert(payments).values(paymentInsert({
      tenantId: session.user.tenantId,
      saleId: newSale.id,
      // Station 1.8: the payment copies the branch of the sale it pays.
      branchId: newSale.branchId,
      amount: toDbAmount(layaway.paidAmount, currency, { integerDigits: 11 }),
      appliedAmount: toDbAmount(layaway.paidAmount, currency, { integerDigits: 11 }),
      method: summaryMethod,
      reference: layawaySummaryReference(layaway.layawayNo),
      // The system wrote the row: no cashier received money at the
      // completion, the money was received when the instalments were paid.
      receivedBy: null,
    }))

    // Post sale to GL (revenue, tax, COGS)
    //
    // The completion receives ZERO new money (R06): the money of the layaway
    // entered the store when the instalments were collected, and the receipts
    // of the layaway already debited the cash or the bank. The voucher of the
    // completion therefore settles the sale with the advance of the customer:
    // it debits Customer Advances and credits the revenue and the tax of the
    // sale, and it moves no cash, no bank and no card.
    const saleTaxBreakdownForGL = saleTaxBreakdown ?? undefined
    await postSaleToGL(tx, session.user.tenantId, {
      saleId: newSale.id,
      invoiceNumber: invoiceNo,
      saleDate: new Date().toISOString().split('T')[0],
      subtotal: saleSubtotal,
      tax: saleTaxAmount,
      discount: 0,
      total: saleTotal,
      // No money is received at the completion.
      amountPaid: moneyText('0', currency),
      // The money that paid the sale is the advance the instalments
      // built, and it is the total of the contract: the receivable of the
      // sale nets to zero.
      creditAmount: saleTotal,
      // The advance settles against the accounts the instalments credited,
      // not against the account of today (fix round 3, P1-b).
      creditAllocations: [...settlement.entries()].map(([accountId, amount]) => ({
        accountId,
        amount,
      })),
      costOfGoodsSold: moneyNumber(totalCOGS, currency),
      paymentMethod: summaryMethod,
      customerId: layaway.customerId || null,
      // The breakdown of the contract carries the amounts as decimal text:
      // the poster reads them with the money module.
      taxBreakdown: saleTaxBreakdownForGL as TaxBreakdownItem[] | undefined,
    })

    // Update layaway status to completed
    await tx.update(layaways)
      .set({
        status: 'completed',
        updatedAt: new Date(),
      })
      .where(and(
        eq(layaways.id, id),
        eq(layaways.tenantId, session.user.tenantId),
      ))

    return {
      data: {
        layaway: { id: layaway.id, layawayNo: layaway.layawayNo, status: 'completed' },
        sale: { id: newSale.id, invoiceNo: newSale.invoiceNo },
      },
      tenantId: session.user.tenantId,
      warehouseId,
      // The branch of the stock location the completion moves the goods from,
      // which is the branch of the sale.
      branchId: saleBranchId,
    }
  })
  } catch (err: unknown) {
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
