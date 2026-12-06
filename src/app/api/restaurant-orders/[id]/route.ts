import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { restaurantOrders, restaurantOrderItems, kitchenOrders, kitchenOrderItems, restaurantTables, sales, saleItems, payments, recipes, warehouseStock, stockMovements, customers } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { eq, and, ne } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { logError } from '@/lib/ai/error-logger'
import { addMoney, mulMoney, parseMoneyInput, roundMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { roundDecimalValue } from '@/lib/utils/round'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'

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

    return await withTenant(session.user.tenantId, async (db) => {
      const order = await db.query.restaurantOrders.findFirst({
        where: eq(restaurantOrders.id, id),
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

      if (!order) {
        return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
      }

      return NextResponse.json(order)
    })
  } catch (error) {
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

    return await withTenant(session.user.tenantId, async (db) => {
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
        // Lock and get current order
        const [currentOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(eq(restaurantOrders.id, id))
          .for('update')

        if (!currentOrder) {
          throw new Error('NOT_FOUND')
        }

        // Optimistic locking check
        if (expectedUpdatedAt) {
          const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
          const serverUpdatedAt = currentOrder.updatedAt ? new Date(currentOrder.updatedAt).getTime() : 0
          if (serverUpdatedAt > clientUpdatedAt) {
            throw new Error('CONFLICT')
          }
        }

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        // Handle tip amount update
        if (tipAmountText !== undefined) {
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
          let linkedSaleCompletion = false
          if (status === 'completed' && skipSaleCreation && providedSaleId) {
            const [providedSale] = await tx
              .select({ id: sales.id, restaurantOrderId: sales.restaurantOrderId })
              .from(sales)
              .where(and(
                eq(sales.id, providedSaleId),
                eq(sales.tenantId, session.user.tenantId),
              ))
              .limit(1)

            const belongsToThisOrder =
              !!providedSale &&
              (providedSale.restaurantOrderId === id || currentOrder.saleId === providedSaleId)

            if (!belongsToThisOrder) {
              throw new Error('SALE_DOES_NOT_BELONG_TO_ORDER')
            }

            // The order points at that sale: the completion belongs to it.
            linkedSaleCompletion = currentOrder.saleId === providedSaleId
          }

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

            // Set table back to available if it's a dine_in order
            if (currentOrder.tableId && currentOrder.orderType === 'dine_in') {
              await tx.update(restaurantTables)
                .set({ status: 'available' })
                .where(eq(restaurantTables.id, currentOrder.tableId))

              logAndBroadcast(session.user.tenantId, 'table', 'updated', currentOrder.tableId)
            }

            // Update kitchen order status to cancelled
            await tx.update(kitchenOrders)
              .set({
                status: 'cancelled',
                updatedAt: new Date(),
              })
              .where(eq(kitchenOrders.restaurantOrderId, id))
          }

          // When status = completed: create sale record and set table to available
          if (status === 'completed') {
            // Get all order items
            const orderItems = await tx.query.restaurantOrderItems.findMany({
              where: eq(restaurantOrderItems.orderId, id),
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
              if (orderItems.length === 0) {
                // F8: the order carries no lines, so the totals of the sale are the
                // totals of the order (the POS paid the cart).
                const [linkedSale] = await tx
                  .select({ subtotal: sales.subtotal, taxAmount: sales.taxAmount, total: sales.total })
                  .from(sales)
                  .where(and(
                    eq(sales.id, linkedSaleId),
                    eq(sales.tenantId, session.user.tenantId),
                  ))
                  .limit(1)

                if (linkedSale) {
                  updateData.subtotal = linkedSale.subtotal
                  updateData.taxAmount = linkedSale.taxAmount
                  updateData.total = linkedSale.total
                }
              } else {
                updateData.subtotal = toDbAmount(subtotalStr, currency, { integerDigits: 11 })
                updateData.taxAmount = toDbAmount(taxAmountStr, currency, { integerDigits: 11 })
                updateData.total = toDbAmount(totalStr, currency, { integerDigits: 11 })
              }
            } else {
              // Default flow: auto-create sale record (standalone restaurant orders page)
              //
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

              // Create sale record with tax template data
              const saleResult = await tx.insert(sales).values({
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
              }).returning()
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
              await tx.insert(payments).values({
                tenantId: session.user.tenantId,
                saleId: sale.id,
                amount: toDbAmount(totalStr, currency, { integerDigits: 11 }),
                method: 'cash',
                receivedBy: userId,
              })

              // Update order with sale reference and final totals
              updateData.saleId = sale.id
              updateData.subtotal = toDbAmount(subtotalStr, currency, { integerDigits: 11 })
              updateData.taxAmount = toDbAmount(taxAmountStr, currency, { integerDigits: 11 })
              updateData.total = toDbAmount(totalStr, currency, { integerDigits: 11 })

              // Broadcast sale creation
              logAndBroadcast(session.user.tenantId, 'sale', 'created', sale.id)
            }

            // Set table back to available
            if (currentOrder.tableId && currentOrder.orderType === 'dine_in') {
              await tx.update(restaurantTables)
                .set({ status: 'available' })
                .where(eq(restaurantTables.id, currentOrder.tableId))

              logAndBroadcast(session.user.tenantId, 'table', 'updated', currentOrder.tableId)
            }

            // Deduct recipe ingredient stock for completed order
            try {
              for (const orderItem of orderItems) {
                if (!orderItem.itemId) continue

                const recipe = await tx.query.recipes.findFirst({
                  where: and(
                    eq(recipes.itemId, orderItem.itemId),
                    eq(recipes.isActive, true)
                  ),
                  with: { ingredients: true },
                })

                if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) continue

                for (const ingredient of recipe.ingredients) {
                  const deductQty = parseFloat(String(ingredient.quantity)) * orderItem.quantity

                  // Find warehouse stock record for this ingredient with FOR UPDATE lock
                  const [stockRecord] = await tx
                    .select()
                    .from(warehouseStock)
                    .where(eq(warehouseStock.itemId, ingredient.ingredientItemId))
                    .for('update')

                  if (stockRecord) {
                    const newStock = Math.max(0, parseFloat(String(stockRecord.currentStock)) - deductQty)
                    await tx.update(warehouseStock)
                      .set({ currentStock: String(newStock), updatedAt: new Date() })
                      .where(eq(warehouseStock.id, stockRecord.id))

                    // Create stock movement record
                    await tx.insert(stockMovements).values({
                      tenantId: session.user.tenantId,
                      warehouseId: stockRecord.warehouseId,
                      itemId: ingredient.ingredientItemId,
                      type: 'out',
                      quantity: String(deductQty),
                      referenceType: 'restaurant_order',
                      referenceId: id,
                      notes: `Auto-deducted for order ${currentOrder.orderNo} (recipe: ${recipe.name})`,
                      createdBy: userId,
                    })

                    logAndBroadcast(session.user.tenantId, 'item', 'updated', ingredient.ingredientItemId)
                  }
                }
              }
            } catch (stockError) {
              logError('api/restaurant-orders/[id]', stockError)
              // Don't fail the order completion if stock deduction fails
            }
          }
        }

        // Update the order
        const [updated] = await tx.update(restaurantOrders)
          .set(updateData)
          .where(eq(restaurantOrders.id, id))
          .returning()

        return updated
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'updated', id)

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

    return await withTenant(session.user.tenantId, async (db) => {
      await db.transaction(async (tx) => {
        // Lock and get current order
        const [currentOrder] = await tx
          .select()
          .from(restaurantOrders)
          .where(eq(restaurantOrders.id, id))
          .for('update')

        if (!currentOrder) {
          throw new Error('NOT_FOUND')
        }

        // Only allow deletion if status is 'open' and no items
        if (currentOrder.status !== 'open') {
          throw new Error('CANNOT_DELETE_NON_OPEN')
        }

        // Check if there are any items
        const items = await tx.query.restaurantOrderItems.findMany({
          where: eq(restaurantOrderItems.orderId, id),
          limit: 1,
        })

        if (items.length > 0) {
          throw new Error('CANNOT_DELETE_WITH_ITEMS')
        }

        // Delete kitchen order first (cascade)
        const kitchenOrder = await tx.query.kitchenOrders.findFirst({
          where: eq(kitchenOrders.restaurantOrderId, id),
        })

        if (kitchenOrder) {
          // Delete kitchen order items first
          await tx.delete(kitchenOrderItems)
            .where(eq(kitchenOrderItems.kitchenOrderId, kitchenOrder.id))

          // Delete kitchen order
          await tx.delete(kitchenOrders)
            .where(eq(kitchenOrders.id, kitchenOrder.id))
        }

        // Set table back to available if needed
        if (currentOrder.tableId && currentOrder.orderType === 'dine_in') {
          await tx.update(restaurantTables)
            .set({ status: 'available' })
            .where(eq(restaurantTables.id, currentOrder.tableId))

          logAndBroadcast(session.user.tenantId, 'table', 'updated', currentOrder.tableId)
        }

        // Delete the order
        await tx.delete(restaurantOrders)
          .where(eq(restaurantOrders.id, id))
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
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
