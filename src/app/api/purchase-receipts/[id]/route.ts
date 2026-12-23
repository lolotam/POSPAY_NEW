import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseReceipts, purchaseReceiptItems, purchaseOrderItems, purchaseOrders, purchaseItems, purchases, warehouseStock, stockMovements, warehouses, users } from '@/lib/db/schema'
import { getTableColumns, eq, and, sql, ne, inArray } from 'drizzle-orm'
import { purchaseTransaction, uomErrorResponse } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { deletePurchaseReceiptSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { currentBranchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { mills, zero } from '@/lib/uom/cost'
import { formatBaseQuantity } from '@/lib/uom/quantity'
import { reverseReceiptStock } from '@/lib/uom/purchase-stock'
import { projection, remaining, shares, sources } from '@/lib/uom/receiving'

// GET - Single purchase receipt detail
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    // QA-022/035: the receipt of a purchase is a purchasing read, like the
    // list of receipts and the receipts of an order.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const conditions = [eq(purchaseReceipts.tenantId, session.user.tenantId), eq(purchaseReceipts.id, id)]

    // Station 1.9b, disposition W: a receipt carries a stock location and no
    // branch of its own, so it is visible only when the branch of that stock
    // location is inside the scope of the person (B1a). A receipt of another
    // branch answers like a receipt that does not exist.
    const scope = scopeOf(session)
    const scopedReceipt = warehouseBranchFilter(scope, warehouses.branchId)
    if (scopedReceipt) conditions.push(scopedReceipt)

    const [receipt] = await db
      .select({
        id: purchaseReceipts.id,
        receiptNo: purchaseReceipts.receiptNo,
        purchaseOrderId: purchaseReceipts.purchaseOrderId,
        warehouseId: purchaseReceipts.warehouseId,
        supplierId: purchaseReceipts.supplierId,
        receiptDate: purchaseReceipts.receiptDate,
        status: purchaseReceipts.status,
        supplierInvoiceNo: purchaseReceipts.supplierInvoiceNo,
        supplierBillDate: purchaseReceipts.supplierBillDate,
        notes: purchaseReceipts.notes,
        receivedBy: purchaseReceipts.receivedBy,
        receivedByName: users.fullName,
        cancellationReason: purchaseReceipts.cancellationReason,
        cancelledAt: purchaseReceipts.cancelledAt,
        createdAt: purchaseReceipts.createdAt,
        updatedAt: purchaseReceipts.updatedAt,
      })
      .from(purchaseReceipts)
      .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(purchaseReceipts.receivedBy, users.id)))
      .leftJoin(warehouses, and(eq(warehouses.tenantId, session.user.tenantId), eq(purchaseReceipts.warehouseId, warehouses.id)))
      .where(and(...conditions))

    if (!receipt) return { notFound: true }

    const items = await db
      .select({
        ...getTableColumns(purchaseReceiptItems),
        purchaseOrderItemId: purchaseReceiptItems.purchaseOrderItemId,
        itemId: purchaseReceiptItems.itemId,
        itemName: purchaseReceiptItems.itemName,
        quantityReceived: purchaseReceiptItems.quantityReceived,
        quantityAccepted: purchaseReceiptItems.quantityAccepted,
        quantityRejected: purchaseReceiptItems.quantityRejected,
        rejectionReason: purchaseReceiptItems.rejectionReason,
        notes: purchaseReceiptItems.notes,
      })
      .from(purchaseReceiptItems)
      .where(and(eq(purchaseReceiptItems.tenantId, session.user.tenantId), eq(purchaseReceiptItems.receiptId, id)))

    return { data: { ...receipt, items } }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  if ('notFound' in result) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 })

  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/purchase-receipts/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch purchase receipt' }, { status: 500 })
  }
}

// DELETE - Cancel a purchase receipt (reverses stock and receivedQuantity)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, deletePurchaseReceiptSchema)
  if (!parsed.success) return parsed.response
  const body = parsed.data

  const result = await purchaseTransaction(async (session, tx, _client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Probe the receipt without a lock to learn which purchase order must be
    // locked first (LOCK_ORDER: order before receipt).
    const [probe] = await tx
      .select({ purchaseOrderId: purchaseReceipts.purchaseOrderId })
      .from(purchaseReceipts)
      .where(and(
        eq(purchaseReceipts.id, id),
        eq(purchaseReceipts.tenantId, session.user.tenantId)
      ))

    if (!probe) {
      return { error: NextResponse.json({ error: 'Receipt not found' }, { status: 404 }) }
    }

    let lockedOrder: typeof purchaseOrders.$inferSelect | undefined
    if (probe.purchaseOrderId) {
      const [order] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(
          eq(purchaseOrders.id, probe.purchaseOrderId),
          eq(purchaseOrders.tenantId, session.user.tenantId)
        ))
        .for('update')
      lockedOrder = order
    }

    // Lock the receipt (explicit tenant predicate, WSR-012)
    const [receipt] = await tx
      .select()
      .from(purchaseReceipts)
      .where(and(
        eq(purchaseReceipts.id, id),
        eq(purchaseReceipts.tenantId, session.user.tenantId)
      ))
      .for('update')

    if (!receipt) {
      return { error: NextResponse.json({ error: 'Receipt not found' }, { status: 404 }) }
    }

    // Station 1.8: this reversal puts the goods back into the stock location
    // of the receipt, and that stock location has to sit on the branch of
    // the receipt. When the receipt belongs to a purchase order, the branch
    // of that order has to agree as well.
    let reversalBranchId: string | null = null
    let orderBranchId: string | null = null
    try {
      if (receipt.warehouseId) {
        // Station 1.8: a historical receipt is reversed on the branch it
        // was stamped with. A branch that was deactivated in the meantime
        // does not stop the reversal (spec section 5).
        const warehouseBranchId = await currentBranchOfWarehouse(
          tx,
          session.user.tenantId,
          receipt.warehouseId
        )
        reversalBranchId = warehouseBranchId

        if (receipt.purchaseOrderId) {
          if (receipt.purchaseOrderId !== probe.purchaseOrderId) {
            return { error: NextResponse.json({ error: 'Purchase order link changed; please retry.', code: 'CONFLICT' }, { status: 409 }) }
          }
          const linkedOrder = lockedOrder
          if (!linkedOrder) {
            return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
          }

          assertStampsAgree(
            linkedOrder.branchId,
            warehouseBranchId,
            'The stock location of this receipt is on another branch than its purchase order.'
          )
          reversalBranchId = linkedOrder.branchId
          orderBranchId = linkedOrder.branchId
        }
      }
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    // Station 1.9, K6: the reversal lands in the branch of the stock location
    // of the receipt, so that branch has to be inside the scope of the person
    // BEFORE the first row is written.
    requireBranchAccess(scopeOf(session), reversalBranchId)

    if (receipt.status === 'cancelled') {
      return { error: NextResponse.json({ error: 'Receipt is already cancelled' }, { status: 400 }) }
    }

    // Get receipt items with a row lock
    const receiptItems = await tx
      .select()
      .from(purchaseReceiptItems)
      .where(and(eq(purchaseReceiptItems.tenantId, session.user.tenantId), eq(purchaseReceiptItems.receiptId, id)))
      .orderBy(purchaseReceiptItems.id)
      .for('update')

    const isStructured = receiptItems.some(item =>
      item.baseQuantityReceived != null ||
      item.baseQuantityAccepted != null ||
      item.stockPosted !== null ||
      item.receivedComponents != null ||
      item.acceptedComponents != null)

    type POStatus = 'draft' | 'confirmed' | 'submitted' | 'partially_received' | 'fully_received' | 'invoice_created' | 'cancelled'
    type PoItemMutation =
      | { id: string; kind: 'structured'; receivedBaseQuantity: string | null; receivedQuantity: string | null }
      | { id: string; kind: 'legacy'; quantityReceived: string }

    const applyPoItemMutation = async (mutation: PoItemMutation) => {
      await tx.update(purchaseOrderItems)
        .set(mutation.kind === 'structured'
          ? {
              receivedBaseQuantity: mutation.receivedBaseQuantity,
              receivedQuantity: mutation.receivedQuantity,
            }
          : {
              receivedQuantity: sql`GREATEST(0, ${purchaseOrderItems.receivedQuantity}::numeric - ${parseFloat(mutation.quantityReceived)})`,
            })
        .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.id, mutation.id)))
    }

    let poStatusUpdate: { purchaseOrderId: string; status: POStatus } | null = null

    if (isStructured) {
      // Active invoice guard BEFORE ANY WRITE: a receipt that still backs an
      // active purchase invoice cannot be cancelled.
      const receiptItemIds = receiptItems.map(item => item.id)
      if (receiptItemIds.length > 0) {
        const [activeInvoice] = await tx
          .select({ id: purchaseItems.id })
          .from(purchaseItems)
          .innerJoin(purchases, and(
            eq(purchases.tenantId, session.user.tenantId),
            eq(purchases.id, purchaseItems.purchaseId)
          ))
          .where(and(
            eq(purchaseItems.tenantId, session.user.tenantId),
            inArray(purchaseItems.purchaseReceiptItemId, receiptItemIds),
            ne(purchases.status, 'cancelled')
          ))
          .limit(1)
        if (activeInvoice) {
          return {
            error: NextResponse.json(
              { error: 'Cannot cancel a receipt that has an active purchase invoice. Cancel the invoice first.' },
              { status: 400 }
            ),
          }
        }
      }

      // Phase 1 PO sources lock BEFORE stock & tenant_usage (12)
      const structuredPoState = (lockedOrder && lockedOrder.id === receipt.purchaseOrderId)
        ? await sources(tx, lockedOrder, false)
        : null
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      const postedLines = receiptItems.flatMap(item => {
        if (item.stockPosted !== true || item.itemId == null) return []
        if (mills(item.baseQuantityAccepted ?? item.quantityAccepted) <= zero) return []
        return [{
          id: item.id,
          itemId: item.itemId,
          quantityAccepted: item.quantityAccepted,
          baseQuantityAccepted: item.baseQuantityAccepted,
          unitPrice: item.unitPrice ?? '0',
          acceptedValue: item.acceptedValue,
          acceptedComponents: item.acceptedComponents,
          stockPosted: item.stockPosted,
        }]
      })

      if (receipt.warehouseId && reversalBranchId && postedLines.length > 0) {
        await reverseReceiptStock(
          tx,
          scopeOf(session),
          {
            tenantId: session.user.tenantId,
            branchId: reversalBranchId,
            warehouseId: receipt.warehouseId,
            supplierId: receipt.supplierId,
          },
          postedLines,
          receipt.id,
          receipt.receiptNo,
          receipt.purchaseOrderId ?? receipt.id,
          session.user.id,
          currency,
        )
      }

      for (const item of receiptItems) {
        if (!item.purchaseOrderItemId) continue
        const poLine = structuredPoState?.lines.find(line => line.id === item.purchaseOrderItemId)
        if (!poLine) continue
        const prevBase = mills(poLine.receivedBaseQuantity ?? '0')
        const subtractBase = mills(item.baseQuantityReceived ?? item.quantityReceived)
        const newBase = prevBase > subtractBase ? prevBase - subtractBase : zero
        poLine.receivedBaseQuantity = formatBaseQuantity(newBase)
        poLine.receivedQuantity = projection(newBase, poLine.conversionFactor ?? '1')
        await applyPoItemMutation({
          id: item.purchaseOrderItemId,
          kind: 'structured',
          receivedBaseQuantity: poLine.receivedBaseQuantity,
          receivedQuantity: poLine.receivedQuantity,
        })
      }

      if (structuredPoState) {
        structuredPoState.receipts = structuredPoState.receipts.filter(r => r.receiptId !== id)
        let newStatus: POStatus
        if (!structuredPoState.lines.some(line => mills(line.receivedBaseQuantity ?? '0') > zero)) {
          newStatus = 'confirmed'
        } else {
          const open = structuredPoState.lines.some(line =>
            mills(line.receivedBaseQuantity ?? '0') < mills(line.baseQuantity ?? line.quantity))
          const accepted = structuredPoState.receipts.filter(r =>
            r.baseQuantityAccepted && mills(r.baseQuantityAccepted) > zero)
          const unpaid = accepted.some(r =>
            remaining(r.baseQuantityAccepted!, shares(structuredPoState.billed, r, currency)) > zero)
          newStatus = open ? 'partially_received' : unpaid || !accepted.length ? 'fully_received' : 'invoice_created'
        }
        if (receipt.purchaseOrderId) {
          poStatusUpdate = { purchaseOrderId: receipt.purchaseOrderId, status: newStatus }
        }
      }
    } else {
      // Legacy receipt: reverse receivedQuantity on PO items and deduct stock.
      for (const item of receiptItems) {
        if (item.purchaseOrderItemId) {
          await applyPoItemMutation({
            id: item.purchaseOrderItemId,
            kind: 'legacy',
            quantityReceived: item.quantityReceived,
          })
        }

        // Reverse stock if warehouse was set
        if (receipt.warehouseId && item.itemId && reversalBranchId) {
          const [existingStock] = await tx
            .select()
            .from(warehouseStock)
            .where(and(
              eq(warehouseStock.tenantId, session.user.tenantId),
              eq(warehouseStock.warehouseId, receipt.warehouseId),
              eq(warehouseStock.itemId, item.itemId)
            ))
            .for('update')

          if (existingStock) {
            await tx.update(warehouseStock)
              .set({
                currentStock: sql`GREATEST(0, ${warehouseStock.currentStock}::numeric - ${parseFloat(item.quantityAccepted)})`,
                updatedAt: new Date(),
              })
              .where(and(eq(warehouseStock.tenantId, session.user.tenantId), eq(warehouseStock.id, existingStock.id)))
          }

          // Create reversal stock movement
          await tx.insert(stockMovements).values(stockMovementInsert({
            tenantId: session.user.tenantId,
            warehouseId: receipt.warehouseId,
            itemId: item.itemId,
            type: 'out',
            quantity: item.quantityAccepted,
            // Station 1.8: the movement carries the branch of its own stock
            // location.
            branchId: reversalBranchId,
            referenceType: 'purchase_receipt_cancel',
            referenceId: id,
            notes: `Cancelled receipt ${receipt.receiptNo}`,
            createdBy: session.user.id,
          }))
        }
      }

      if (receipt.purchaseOrderId) {
        const poItems = await tx
          .select({
            quantity: purchaseOrderItems.quantity,
            receivedQuantity: purchaseOrderItems.receivedQuantity,
          })
          .from(purchaseOrderItems)
          .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.purchaseOrderId, receipt.purchaseOrderId)))

        let totalOrdered = 0
        let totalReceived = 0
        for (const pi of poItems) {
          totalOrdered += parseFloat(pi.quantity)
          totalReceived += parseFloat(pi.receivedQuantity || '0')
        }

        let newStatus: POStatus
        if (totalReceived === 0) {
          newStatus = 'confirmed'
        } else if (totalReceived >= totalOrdered) {
          newStatus = 'fully_received'
        } else {
          newStatus = 'partially_received'
        }
        poStatusUpdate = { purchaseOrderId: receipt.purchaseOrderId, status: newStatus }
      }
    }

    // Update receipt status
    await tx.update(purchaseReceipts)
      .set({
        status: 'cancelled',
        cancellationReason: body.cancellationReason || null,
        cancelledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseReceipts.tenantId, session.user.tenantId), eq(purchaseReceipts.id, id)))

    // Recalculate PO status if linked
    if (poStatusUpdate) {
      await tx.update(purchaseOrders)
        .set({ status: poStatusUpdate.status, updatedAt: new Date() })
        .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, poStatusUpdate.purchaseOrderId)))

      // Station 1.9b, review round 2: the order event is published only when
      // the branch of the order is known, so no event of a branch-bound type
      // is ever sent with an empty branch list (B17).
      if (orderBranchId) {
        const purchaseOrderId = poStatusUpdate.purchaseOrderId
        const branchId = orderBranchId
        afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', purchaseOrderId, { branchIds: [branchId] }))
      }
    }

    // Broadcast changes
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-receipt', 'updated', id))
    if (receipt.warehouseId && reversalBranchId) {
      const warehouseId = receipt.warehouseId
      const branchId = reversalBranchId
      afterCommit(() => logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds: [branchId] }))
    }

    return {
      data: { success: true, message: `Receipt ${receipt.receiptNo} cancelled` }
    }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error

  return NextResponse.json(result.data)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
