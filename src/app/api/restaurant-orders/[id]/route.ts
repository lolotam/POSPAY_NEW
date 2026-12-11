import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { restaurantOrders, restaurantOrderItems, kitchenOrders, kitchenOrderItems, restaurantTables, sales, saleItems, payments, recipes, warehouseStock, stockMovements, customers, warehouses } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import type { TenantDb } from '@/lib/db/tenant-context'
import { eq, and, ne } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { logError } from '@/lib/ai/error-logger'
import { addMoney, compareMoney, mulMoney, parseMoneyInput, roundMoney, subMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { roundDecimalValue } from '@/lib/utils/round'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'
import { BranchScopeError, HierarchyConflictError } from '@/lib/branches/errors'
import { paymentInsert, salesInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { checkOpenShiftForCash, type OpenShiftCheck } from '@/lib/pos/open-shift'

// Status workflow: open -> closed -> completed OR cancelled
const validStatusTransitions: Record<string, string[]> = {
  open: ['closed', 'cancelled'],
  closed: ['completed', 'cancelled'],
  completed: [], // Terminal state
  cancelled: [], // Terminal state
}

// GET single restaurant order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const order = await db.query.restaurantOrders.findFirst({
        where: and(
          eq(restaurantOrders.id, id),
          eq(restaurantOrders.tenantId, session.user.tenantId),
        ),
        with: {
          table: true,
          customer: true,
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            with: {
              item: true,
            },
          },
          kitchenOrder: {
            with: {
              items: {
                with: {
                  restaurantOrderItem: true,
                },
              },
            },
          },
          sale: {
            with: {
              items: true,
              payments: true,
            },
          },
        },
      })

      // Station 1.9b: an order of a branch outside the scope of the person
      // is answered like an order that does not exist.
      const visibleOrder = visibleRow(scopeOf(session), order)

      if (!visibleOrder) {
        return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
      }

      return NextResponse.json(visibleOrder)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch restaurant order' }, { status: 500 })
  }
}

// PUT update restaurant order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const userId = await resolveUserIdRequired(session)
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateRestaurantOrderSchema)
    if (!parsed.success) return parsed.response
    const { status, tipAmount, cancellationReason, expectedUpdatedAt,
      deliveryStatus, deliveryAddress, deliveryPhone, deliveryNotes,
      driverName, driverPhone, estimatedDeliveryTime, deliveryFee,
      skipSaleCreation, saleId: providedSaleId } = parsed.data

    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the tip and the delivery fee are checked against it.
      let tipAmountText: string | undefined
      if (tipAmount !== undefined) {
        const parsed = parseMoneyInput(toAmountText(tipAmount), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `Tip amount is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
        tipAmountText = parsed.value
      }

      let deliveryFeeText: string | undefined
      if (deliveryFee !== undefined) {
        const parsed = parseMoneyInput(toAmountText(deliveryFee), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `Delivery fee is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
        deliveryFeeText = parsed.value
      }

      const result = await db.transaction(async (tx) => {
        // ── The shift of the cash of this invoice (owner decision A) ─────────
        // A completion that invoices the order writes a CASH payment row: that
        // money has to land in the drawer of the open shift of the cashier.
        //
        // The shift is the FIRST lock of this write (shift -> order -> ...), the
        // order the sale takes, so two writers cannot deadlock. The branch of
        // the order is read without a lock here: this read locks nothing, and
        // the order itself is locked right after. The refusal itself waits for
        // the amount of the invoice, which is known only once the order is read.
        let invoiceShiftCheck: OpenShiftCheck | null = null
        let previewBranchId: string | null = null
        if (status === 'completed') {
          const [orderPreview] = await tx
            .select({ branchId: restaurantOrders.branchId })
            .from(restaurantOrders)
            .where(and(
              eq(restaurantOrders.id, id),
              eq(restaurantOrders.tenantId, session.user.tenantId),
            ))
            .limit(1)
          if (orderPreview) {
            previewBranchId = orderPreview.branchId
            invoiceShiftCheck = await checkOpenShiftForCash({
              db: tx,
              tenantId: session.user.tenantId,
              branchId: orderPreview.branchId,
              userId,
              hasCashTender: true,
            })
          }
        }

        // Lock and get current order (WSR-012: the tenant is filtered explicitly)
        const [currentOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the restaurant order.
        assertRowFoundInScope(scopeOf(session), currentOrder)

        // Optimistic locking check
        if (expectedUpdatedAt) {
          const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
          const serverUpdatedAt = currentOrder.updatedAt ? new Date(currentOrder.updatedAt).getTime() : 0
          if (serverUpdatedAt > clientUpdatedAt) {
            throw new Error('CONFLICT')
          }
        }

        // Station 1.8: the branch of this order.
        //
        // The order row is locked FOR UPDATE, so the stamp it carries is
        // the stamp of the site the order was taken at. The invoice of the
        // order and the stock movements of its recipes carry that branch.
        const orderBranchId = currentOrder.branchId

        // The shift was resolved against the branch the order carried before
        // the lock. When the locked row carries another branch, the shift is
        // resolved again against the branch of the locked row.
        if (invoiceShiftCheck && previewBranchId !== orderBranchId) {
          invoiceShiftCheck = await checkOpenShiftForCash({
            db: tx,
            tenantId: session.user.tenantId,
            branchId: orderBranchId,
            userId,
            hasCashTender: true,
          })
        }

        // ── The sale that invoices the order (station 1.10, R3) ──────────────────
        // The POS pays the sale and completes the order afterwards. The totals of the
        // order are the totals of that sale: they are never recomputed here, so the
        // invoice of the order and the invoice the cashier paid carry the same numbers.
        /** The amounts of a sale: the totals of the order it invoices. */
        type SaleTotals = {
          id: string
          subtotal: string
          taxAmount: string
          total: string
          discountAmount: string
        }

        const saleTotalsOf = async (saleId: string): Promise<SaleTotals | null> => {
          const [row] = await tx
            .select({
              id: sales.id,
              subtotal: sales.subtotal,
              taxAmount: sales.taxAmount,
              total: sales.total,
              discountAmount: sales.discountAmount,
            })
            .from(sales)
            .where(and(
              eq(sales.id, saleId),
              eq(sales.tenantId, session.user.tenantId),
            ))
            .limit(1)
          return row ?? null
        }

        // The tip of a sale: the part of its total that is neither the subtotal nor the
        // tax (the discount of the sale is not a tip).
        const tipOfSale = (
          sale: { subtotal: string; taxAmount: string; total: string; discountAmount: string },
        ): string => {
          const tip = subMoney(
            addMoney(sale.total, sale.discountAmount, currency),
            addMoney(sale.subtotal, sale.taxAmount, currency),
            currency,
          )
          return compareMoney(tip, '0', currency) < 0 ? '0' : tip
        }

        // The sale the order is already invoiced by.
        const orderSale = currentOrder.saleId ? await saleTotalsOf(currentOrder.saleId) : null

        // The sale the completion names: the POS paid it before it completed the order.
        let providedSale: SaleTotals | null = null
        if (status === 'completed' && skipSaleCreation && providedSaleId) {
          const [providedSaleRow] = await tx
            .select({ id: sales.id, restaurantOrderId: sales.restaurantOrderId })
            .from(sales)
            .where(and(
              eq(sales.id, providedSaleId),
              eq(sales.tenantId, session.user.tenantId),
            ))
            .limit(1)

          const belongsToThisOrder =
            !!providedSaleRow &&
            (providedSaleRow.restaurantOrderId === id || currentOrder.saleId === providedSaleId)

          if (!belongsToThisOrder) {
            throw new Error('SALE_DOES_NOT_BELONG_TO_ORDER')
          }

          // The order points at that sale: the completion belongs to it.
          if (currentOrder.saleId === providedSaleId) {
            providedSale = await saleTotalsOf(providedSaleId)
          }
        }

        // A repeated completion of the same sale returns the order unchanged: nothing is
        // recomputed and the ingredients are not deducted a second time (station 1.10, R3).
        if (providedSale && currentOrder.status === 'completed') {
          return currentOrder
        }

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        // R3: the totals of an order that a sale invoices are the totals of that sale.
        const totalsSource = providedSale ?? orderSale
        if (totalsSource) {
          updateData.subtotal = toDbAmount(totalsSource.subtotal, currency, { integerDigits: 11 })
          updateData.taxAmount = toDbAmount(totalsSource.taxAmount, currency, { integerDigits: 11 })
          updateData.total = toDbAmount(totalsSource.total, currency, { integerDigits: 11 })
          updateData.tipAmount = toDbAmount(tipOfSale(totalsSource), currency, { integerDigits: 11 })
        } else if (tipAmountText !== undefined) {
          // Handle tip amount update
          updateData.tipAmount = toDbAmount(tipAmountText, currency, { integerDigits: 11 })
          // Recalculate total
          const newTotal = addMoney(
            addMoney(currentOrder.subtotal, currentOrder.taxAmount, currency),
            tipAmountText,
            currency,
          )
          updateData.total = toDbAmount(newTotal, currency, { integerDigits: 11 })
        }

        // Handle delivery fields
        if (deliveryAddress !== undefined) updateData.deliveryAddress = deliveryAddress
        if (deliveryPhone !== undefined) updateData.deliveryPhone = deliveryPhone
        if (deliveryNotes !== undefined) updateData.deliveryNotes = deliveryNotes
        if (driverName !== undefined) updateData.driverName = driverName
        if (driverPhone !== undefined) updateData.driverPhone = driverPhone
        if (estimatedDeliveryTime !== undefined) updateData.estimatedDeliveryTime = estimatedDeliveryTime ? new Date(estimatedDeliveryTime) : null
        if (deliveryFeeText !== undefined) updateData.deliveryFee = toDbAmount(deliveryFeeText, currency, { integerDigits: 11 })
        if (deliveryStatus !== undefined) {
          updateData.deliveryStatus = deliveryStatus
          if (deliveryStatus === 'delivered') {
            updateData.actualDeliveryTime = new Date()
          }
        }

        // Handle status change
        if (status && status !== currentOrder.status) {
          // F8: the POS writes the sale and completes the order in one flow. The sale
          // transaction links the order to that sale, so the order is still open when
          // the completion arrives and the normal workflow (open -> closed -> completed)
          // does not fit. When the order is already linked to the sale of this request,
          // the completion is allowed from the open status and runs the normal
          // completion exactly once: the totals, the release of the table and the
          // deduction of the ingredients.
          // The sale of this request was checked above: it belongs to this tenant and
          // to this order, and the order points at it.
          const linkedSaleCompletion = !!providedSale

          const allowedTransitions = validStatusTransitions[currentOrder.status] || []
          const completesLinkedSale = linkedSaleCompletion && currentOrder.status === 'open'
          if (!allowedTransitions.includes(status) && !completesLinkedSale) {
            throw new Error(`INVALID_TRANSITION:Cannot change status from '${currentOrder.status}' to '${status}'. Allowed: ${allowedTransitions.join(', ') || 'none (terminal state)'}`)
          }

          updateData.status = status

          // When status = cancelled
          if (status === 'cancelled') {
            if (!cancellationReason) {
              throw new Error('CANCELLATION_REASON_REQUIRED')
            }
            updateData.cancellationReason = cancellationReason
            updateData.cancelledAt = new Date()

            // Set table back to available if it's a dine_in order (WSR-012)
            if (currentOrder.tableId && currentOrder.orderType === 'dine_in') {
              await tx.update(restaurantTables)
                .set({ status: 'available' })
                .where(and(
                  eq(restaurantTables.id, currentOrder.tableId),
                  eq(restaurantTables.tenantId, session.user.tenantId),
                ))

              logAndBroadcast(session.user.tenantId, 'table', 'updated', currentOrder.tableId)
            }

            // Update kitchen order status to cancelled (WSR-012)
            await tx.update(kitchenOrders)
              .set({
                status: 'cancelled',
                updatedAt: new Date(),
              })
              .where(and(
                eq(kitchenOrders.restaurantOrderId, id),
                eq(kitchenOrders.tenantId, session.user.tenantId),
              ))
          }

          // When status = completed: create sale record and set table to available
          if (status === 'completed') {
            // Get all order items (WSR-012: the tenant is filtered explicitly)
            const orderItems = await tx.query.restaurantOrderItems.findMany({
              where: and(
                eq(restaurantOrderItems.orderId, id),
                eq(restaurantOrderItems.tenantId, session.user.tenantId),
              ),
            })

            // F8: the order of the POS carries no lines: the sale that the POS paid is
            // the invoice of the order. Only an order that is not bound to a sale must
            // have lines.
            if (orderItems.length === 0 && !linkedSaleCompletion) {
              throw new Error('CANNOT_COMPLETE_EMPTY_ORDER')
            }

            // Use tax template system for consistent tax across the order lifecycle
            const lineItems = orderItems.map(item => ({
              itemId: item.itemId,
              lineTotal: mulMoney(item.unitPrice, item.quantity, currency),
            }))
            const taxCalcResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'sales' })
            const subtotalStr = moneyText(taxCalcResult.subtotal, currency)
            const taxAmountStr = moneyText(taxCalcResult.totalTax, currency)
            const saleTaxBreakdown = taxCalcResult.taxBreakdown ? toTaxBreakdownJson(taxCalcResult.taxBreakdown) : null
            const tipAmtStr = roundMoney(currentOrder.tipAmount || '0', currency)
            const totalStr = addMoney(moneyText(taxCalcResult.total, currency), tipAmtStr, currency)

            // F3: an order is invoiced once. A sale of this tenant that is already linked to
            // the order is reused instead of a second one. The sale that the caller names
            // was checked above: it must belong to this tenant and to this order.
            const [existingOrderSale] = await tx
              .select({ id: sales.id })
              .from(sales)
              .where(and(
                eq(sales.tenantId, session.user.tenantId),
                eq(sales.restaurantOrderId, id),
                ne(sales.status, 'void'),
              ))
              .limit(1)

            const linkedSaleId = existingOrderSale
              ? existingOrderSale.id
              : skipSaleCreation && providedSaleId
                ? providedSaleId
                : null

            if (linkedSaleId) {
              updateData.saleId = linkedSaleId

              // R3: the totals of an order that a sale invoices are the totals of that
              // sale. The order is not recomputed: the invoice of the order and the
              // invoice the cashier paid carry the same numbers (F8: the order of the POS
              // carries no lines, the sale the POS paid is the invoice of the order).
              const linkedSaleTotals = await saleTotalsOf(linkedSaleId)
              if (linkedSaleTotals) {
                updateData.subtotal = toDbAmount(linkedSaleTotals.subtotal, currency, { integerDigits: 11 })
                updateData.taxAmount = toDbAmount(linkedSaleTotals.taxAmount, currency, { integerDigits: 11 })
                updateData.total = toDbAmount(linkedSaleTotals.total, currency, { integerDigits: 11 })
                updateData.tipAmount = toDbAmount(tipOfSale(linkedSaleTotals), currency, { integerDigits: 11 })
              } else if (orderItems.length > 0) {
                updateData.subtotal = toDbAmount(subtotalStr, currency, { integerDigits: 11 })
                updateData.taxAmount = toDbAmount(taxAmountStr, currency, { integerDigits: 11 })
                updateData.total = toDbAmount(totalStr, currency, { integerDigits: 11 })
              }
            } else {
              // Default flow: auto-create sale record (standalone restaurant orders page)
              //
              // Owner decision A: the cash of this invoice needs the open shift
              // of the cashier. The refusal comes before the counter, so a
              // refused invoice never burns a number.
              const invoiceShiftId = invoiceShiftCheck?.ok ? invoiceShiftCheck.shiftId : null
              if (compareMoney(totalStr, '0', currency) > 0 && !invoiceShiftId) {
                throw new Error('OPEN_SHIFT_REQUIRED')
              }

              // Lock order (station 1.10, F4): restaurant order -> customer ->
              // nextCounterNumber -> the insert of the sale. The customer row is locked before the
              // counter, so an invoice that waits for the counter cannot block a return that
              // holds the customer row.
              if (currentOrder.customerId) {
                await tx
                  .select({ id: customers.id })
                  .from(customers)
                  .where(and(
                    eq(customers.id, currentOrder.customerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                  .for('key share')
              }

              // The invoice number comes from the per-tenant counter, taken right before the insert.
              const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, 'INV')

              // Station 1.9, K6: the invoice lands in the branch of the order,
              // so that branch has to be inside the scope of the person.
              requireBranchAccess(scopeOf(session), orderBranchId)

              // Create sale record with tax template data
              const saleResult = await tx.insert(sales).values(salesInsert({
                tenantId: session.user.tenantId,
                invoiceNo,
                customerId: currentOrder.customerId,
                customerName: null,
                subtotal: toDbAmount(subtotalStr, currency, { integerDigits: 11 }),
                discountAmount: toDbAmount('0', currency, { integerDigits: 11 }),
                taxAmount: toDbAmount(taxAmountStr, currency, { integerDigits: 11 }),
                taxBreakdown: saleTaxBreakdown,
                total: toDbAmount(totalStr, currency, { integerDigits: 11 }),
                paidAmount: toDbAmount(totalStr, currency, { integerDigits: 11 }),
                paymentMethod: 'cash',
                status: 'completed',
                createdBy: userId,
                restaurantOrderId: id,
                // Station 1.8: the invoice of the order carries the branch
                // of the order.
                branchId: orderBranchId,
                // Owner decision A: the money of this invoice belongs to the
                // drawer of the shift of the cashier.
                posOpeningEntryId: invoiceShiftId,
                // Station 4.5 (section 1.8): the marks of the invoice.
                ...(await invoiceMarksFor(tx as unknown as TenantDb, {
                  tenantId: session.user.tenantId,
                  writer: 'restaurant_order',
                  owner: 'legacy',
                })),
              })).returning()
              const sale = (saleResult as typeof sales.$inferSelect[])[0]

              // Create sale items with per-item template tax
              for (let i = 0; i < orderItems.length; i++) {
                const orderItem = orderItems[i]
                const perItem = taxCalcResult.perItemTax[i]
                const itemLineTotalStr = mulMoney(orderItem.unitPrice, orderItem.quantity, currency)
                const itemTaxAmountStr = perItem ? moneyText(perItem.taxAmount, currency) : roundMoney('0', currency)
                const itemLineTotalNum = Number(itemLineTotalStr)
                const itemTaxRate = itemLineTotalNum > 0
                  ? roundDecimalValue((Number(itemTaxAmountStr) / itemLineTotalNum) * 100, 2)
                  : 0

                await tx.insert(saleItems).values({
                  tenantId: session.user.tenantId,
                  saleId: sale.id,
                  itemId: orderItem.itemId,
                  itemName: orderItem.itemName,
                  quantity: String(orderItem.quantity),
                  unitPrice: toDbAmount(orderItem.unitPrice, currency, { integerDigits: 11 }),
                  discount: toDbAmount('0', currency, { integerDigits: 11 }),
                  taxRate: String(itemTaxRate),
                  taxAmount: toDbAmount(itemTaxAmountStr, currency, { integerDigits: 13 }),
                  taxBreakdown: perItem?.taxBreakdown ? toTaxBreakdownJson(perItem.taxBreakdown) : null,
                  total: toDbAmount(itemLineTotalStr, currency, { integerDigits: 11 }),
                })
              }

              // Create payment record
              await tx.insert(payments).values(paymentInsert({
                tenantId: session.user.tenantId,
                saleId: sale.id,
                // Station 1.8: the payment copies the branch of the sale it
                // pays.
                branchId: sale.branchId,
                amount: toDbAmount(totalStr, currency, { integerDigits: 11 }),
                method: 'cash',
                receivedBy: userId,
                // The cash of this row is money of the drawer of that shift.
                posOpeningEntryId: invoiceShiftId,
              }))

              // Update order with sale reference and final totals
              updateData.saleId = sale.id
              updateData.subtotal = toDbAmount(subtotalStr, currency, { integerDigits: 11 })
              updateData.taxAmount = toDbAmount(taxAmountStr, currency, { integerDigits: 11 })
              updateData.total = toDbAmount(totalStr, currency, { integerDigits: 11 })

              // Broadcast sale creation
              logAndBroadcast(session.user.tenantId, 'sale', 'created', sale.id, { branchIds: [sale.branchId] })
            }

            // Set table back to available (WSR-012)
            if (currentOrder.tableId && currentOrder.orderType === 'dine_in') {
              await tx.update(restaurantTables)
                .set({ status: 'available' })
                .where(and(
                  eq(restaurantTables.id, currentOrder.tableId),
                  eq(restaurantTables.tenantId, session.user.tenantId),
                ))

              logAndBroadcast(session.user.tenantId, 'table', 'updated', currentOrder.tableId)
            }

            // Deduct recipe ingredient stock for completed order
            try {
              for (const orderItem of orderItems) {
                if (!orderItem.itemId) continue

                const recipe = await tx.query.recipes.findFirst({
                  where: and(
                    eq(recipes.itemId, orderItem.itemId),
                    eq(recipes.isActive, true),
                    // WSR-012: the tenant is filtered explicitly.
                    eq(recipes.tenantId, session.user.tenantId),
                  ),
                  with: { ingredients: true },
                })

                if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) continue

                for (const ingredient of recipe.ingredients) {
                  const deductQty = parseFloat(String(ingredient.quantity)) * orderItem.quantity

                  // Station 1.8: the stock row of the ingredient is FILTERED
                  // by the branch of the order BEFORE a row is chosen, so the
                  // goods are taken from the site of the order and never from
                  // another one. The join brings the branch of the stock
                  // location the movement moves the goods from.
                  const [stockRow] = await tx
                    .select({
                      stock: warehouseStock,
                      warehouseBranchId: warehouses.branchId,
                    })
                    .from(warehouseStock)
                    .innerJoin(warehouses, eq(warehouseStock.warehouseId, warehouses.id))
                    .where(and(
                      eq(warehouseStock.itemId, ingredient.ingredientItemId),
                      // WSR-012: the tenant is filtered explicitly.
                      eq(warehouseStock.tenantId, session.user.tenantId),
                      eq(warehouses.tenantId, session.user.tenantId),
                      // The stock has to sit on the branch of the order. An
                      // order without a branch (a company whose hierarchy was
                      // never set up) keeps the old behaviour.
                      orderBranchId ? eq(warehouses.branchId, orderBranchId) : undefined,
                    ))
                    .for('update', { of: warehouseStock })

                  if (!stockRow) {
                    if (orderBranchId) {
                      // The ingredient is not in the stock of the branch of
                      // the order: the completion cannot happen on another
                      // site, so the whole completion rolls back.
                      throw new HierarchyConflictError(
                        'BRANCH_MISMATCH',
                        `The stock of an ingredient of this order is not in the branch of the order.`
                      )
                    }
                    continue
                  }

                  const stockRecord = stockRow.stock

                  // Station 1.9, K6: the movement lands in the branch of its
                  // own stock location, so that branch has to be inside the
                  // scope of the person. The check runs BEFORE the stock is
                  // deducted: a refusal after the write would leave the
                  // stock of another branch changed without its movement
                  // (station 1.9, fix round 2, item 4).
                  requireBranchAccess(scopeOf(session), stockRow.warehouseBranchId)

                  const newStock = Math.max(0, parseFloat(String(stockRecord.currentStock)) - deductQty)
                  await tx.update(warehouseStock)
                    .set({ currentStock: String(newStock), updatedAt: new Date() })
                    .where(and(
                      eq(warehouseStock.id, stockRecord.id),
                      eq(warehouseStock.tenantId, session.user.tenantId),
                    ))

                  await tx.insert(stockMovements).values(stockMovementInsert({
                    tenantId: session.user.tenantId,
                    warehouseId: stockRecord.warehouseId,
                    // Station 1.8: the movement carries the branch of its own
                    // stock location.
                    branchId: stockRow.warehouseBranchId,
                    itemId: ingredient.ingredientItemId,
                    type: 'out',
                    quantity: String(deductQty),
                    referenceType: 'restaurant_order',
                    referenceId: id,
                    notes: `Auto-deducted for order ${currentOrder.orderNo} (recipe: ${recipe.name})`,
                    createdBy: userId,
                  }))

                  logAndBroadcast(session.user.tenantId, 'item', 'updated', ingredient.ingredientItemId, { branchIds: [orderBranchId] })
                }
              }
            } catch (stockError) {
              // Station 1.8: a site conflict is not a soft failure. The whole
              // completion rolls back, so the order is never completed against
              // a stock location of another branch.
              if (stockError instanceof HierarchyConflictError) throw stockError
              // Station 1.9: a refusal of the branch scope is not a soft
              // failure either. Swallowing it would complete the order with
              // the stock of a branch outside the scope deducted, and without
              // the movement that explains it (fix round 2, item 4).
              if (stockError instanceof BranchScopeError) throw stockError
              logError('api/restaurant-orders/[id]', stockError)
              // Don't fail the order completion if stock deduction fails
            }
          }
        }

        // Update the order (WSR-012: the tenant is filtered explicitly)
        const [updated] = await tx.update(restaurantOrders)
          .set(updateData)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .returning()

        return updated
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'updated', id, { branchIds: [result.branchId] })

      // Fire-and-forget notification triggers for delivery status changes
      if (deliveryStatus === 'dispatched') {
        triggerNotification(session.user.tenantId, 'delivery_dispatched', {
          tenantId: session.user.tenantId,
          customerId: result.customerId,
        }).catch(() => {})
      }
      if (deliveryStatus === 'delivered') {
        triggerNotification(session.user.tenantId, 'delivery_delivered', {
          tenantId: session.user.tenantId,
          customerId: result.customerId,
        }).catch(() => {})
      }

      return NextResponse.json(result)
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/restaurant-orders/[id]', error)

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This order was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    // Owner decision A: the cash of the invoice needs the open shift of the
    // cashier (fix round 2, P0-1).
    if (message === 'OPEN_SHIFT_REQUIRED') {
      return NextResponse.json({
        error: 'A cash sale needs an open shift: open a shift before you sell',
        code: 'OPEN_SHIFT_REQUIRED',
      }, { status: 400 })
    }
    if (message.startsWith('INVALID_TRANSITION:')) {
      return NextResponse.json({ error: message.replace('INVALID_TRANSITION:', '') }, { status: 400 })
    }
    if (message === 'INVALID_TIP') {
      return NextResponse.json({ error: 'Tip amount must be a non-negative number' }, { status: 400 })
    }
    if (message === 'CANCELLATION_REASON_REQUIRED') {
      return NextResponse.json({ error: 'Cancellation reason is required' }, { status: 400 })
    }
    if (message === 'CANNOT_COMPLETE_EMPTY_ORDER') {
      return NextResponse.json({ error: 'Cannot complete an order with no items' }, { status: 400 })
    }
    if (message === 'SALE_DOES_NOT_BELONG_TO_ORDER') {
      return NextResponse.json({ error: 'The sale does not belong to this order' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to update restaurant order' }, { status: 500 })
  }
}

// DELETE restaurant order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      const deletedBranchId = await db.transaction(async (tx) => {
        // Lock and get current order
        const [currentOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the restaurant order before any read/write.
        assertRowFoundInScope(scopeOf(session), currentOrder)

        // Only allow deletion if status is 'open' and no items
        if (currentOrder.status !== 'open') {
          throw new Error('CANNOT_DELETE_NON_OPEN')
        }

        // Check if there are any items
        const items = await tx.query.restaurantOrderItems.findMany({
          where: and(
            eq(restaurantOrderItems.orderId, id),
            eq(restaurantOrderItems.tenantId, session.user.tenantId),
          ),
          limit: 1,
        })

        if (items.length > 0) {
          throw new Error('CANNOT_DELETE_WITH_ITEMS')
        }

        // Delete kitchen order first (cascade)
        const kitchenOrder = await tx.query.kitchenOrders.findFirst({
          where: and(
            eq(kitchenOrders.restaurantOrderId, id),
            eq(kitchenOrders.tenantId, session.user.tenantId),
          ),
        })

        if (kitchenOrder) {
          // Delete kitchen order items first
          await tx.delete(kitchenOrderItems)
            .where(and(
              eq(kitchenOrderItems.kitchenOrderId, kitchenOrder.id),
              eq(kitchenOrderItems.tenantId, session.user.tenantId),
            ))

          // Delete kitchen order
          await tx.delete(kitchenOrders)
            .where(and(
              eq(kitchenOrders.id, kitchenOrder.id),
              eq(kitchenOrders.tenantId, session.user.tenantId),
            ))
        }

        // Set table back to available if needed
        if (currentOrder.tableId && currentOrder.orderType === 'dine_in') {
          await tx.update(restaurantTables)
            .set({ status: 'available' })
            .where(and(
              eq(restaurantTables.id, currentOrder.tableId),
              eq(restaurantTables.tenantId, session.user.tenantId),
            ))

          logAndBroadcast(session.user.tenantId, 'table', 'updated', currentOrder.tableId)
        }

        // Delete the order
        await tx.delete(restaurantOrders)
          .where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, session.user.tenantId),
          ))

        return currentOrder.branchId
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'deleted', id, { branchIds: [deletedBranchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope and a missing row are
    // answered with their own status, never with a 500. The mapping comes
    // before the log (B14, station 1.9b backlog item 4).
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/restaurant-orders/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
    }
    if (message === 'CANNOT_DELETE_NON_OPEN') {
      return NextResponse.json({ error: 'Only open orders can be deleted' }, { status: 400 })
    }
    if (message === 'CANNOT_DELETE_WITH_ITEMS') {
      return NextResponse.json({ error: 'Cannot delete order that has items' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to delete restaurant order' }, { status: 500 })
  }
}
