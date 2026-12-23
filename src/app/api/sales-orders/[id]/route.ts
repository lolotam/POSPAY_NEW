import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { salesOrders, salesOrderItems, warehouses, users, items as itemsTable, sales, branches } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateSalesOrderSchema } from '@/lib/validation/schemas/sales'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { addMoney, mulMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { uomErrorResponse } from '@/lib/uom/http'
import { uomError } from '@/lib/uom/errors'
import {
  lockReservationWarehouses,
  releaseSalesOrderStock,
  reserveSalesOrderStock,
  resolveSalesOrderLineSnapshots,
  salesOrderBodyOptions,
  type LockedWarehouse,
  type SalesOrderPhysicalLine,
} from '@/lib/uom/sales-order-reservations'
import type { StructuredUnitSnapshot } from '@/lib/uom/types'
import type { UomQueryable } from '@/lib/uom/resolve'

// Valid status transitions
const validTransitions: Record<string, string[]> = {
  'draft': ['confirmed', 'cancelled'],
  'confirmed': ['partially_fulfilled', 'fulfilled', 'cancelled'],
  'partially_fulfilled': ['fulfilled', 'cancelled'],
  'fulfilled': [],
  'cancelled': [],
}

// GET single sales order with items
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    const { tenantId } = session.user

    // Station 1.9b, B1a: a sales order reaches a branch through its stock
    // location, so an order of another branch does not exist for a scoped
    // person: the answer is the answer of an order that does not exist.
    const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)

    // Get sales order with joins (RLS filters by tenant)
    const [order] = await db
      .select({
        id: salesOrders.id,
        orderNo: salesOrders.orderNo,
        customerId: salesOrders.customerId,
        customerName: salesOrders.customerName,
        vehicleId: salesOrders.vehicleId,
        vehiclePlate: salesOrders.vehiclePlate,
        vehicleDescription: salesOrders.vehicleDescription,
        warehouseId: salesOrders.warehouseId,
        warehouseName: warehouses.name,
        branchTimeZone: branches.timezone,
        expectedDeliveryDate: salesOrders.expectedDeliveryDate,
        deliveryAddress: salesOrders.deliveryAddress,
        subtotal: salesOrders.subtotal,
        discountAmount: salesOrders.discountAmount,
        discountType: salesOrders.discountType,
        taxAmount: salesOrders.taxAmount,
        total: salesOrders.total,
        status: salesOrders.status,
        notes: salesOrders.notes,
        createdBy: salesOrders.createdBy,
        createdByName: users.fullName,
        confirmedBy: salesOrders.confirmedBy,
        confirmedAt: salesOrders.confirmedAt,
        cancellationReason: salesOrders.cancellationReason,
        cancelledAt: salesOrders.cancelledAt,
        createdAt: salesOrders.createdAt,
        updatedAt: salesOrders.updatedAt,
      })
      .from(salesOrders)
      .leftJoin(warehouses, and(eq(salesOrders.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
      .leftJoin(branches, and(eq(warehouses.branchId, branches.id), eq(branches.tenantId, tenantId)))
      .leftJoin(users, and(eq(salesOrders.createdBy, users.id), eq(users.tenantId, tenantId)))
      .where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, tenantId), scoped ?? undefined))

    if (!order) {
      return { error: NextResponse.json({ error: 'Sales order not found' }, { status: 404 }) }
    }

    // Get items
    const items = await db
      .select({
        id: salesOrderItems.id,
        itemId: salesOrderItems.itemId,
        itemName: salesOrderItems.itemName,
        itemSku: itemsTable.sku,
        itemBarcode: itemsTable.barcode,
        itemOemPartNumber: itemsTable.oemPartNumber,
        itemPluCode: itemsTable.pluCode,
        quantity: salesOrderItems.quantity,
        fulfilledQuantity: salesOrderItems.fulfilledQuantity,
        unitPrice: salesOrderItems.unitPrice,
        discount: salesOrderItems.discount,
        discountType: salesOrderItems.discountType,
        tax: salesOrderItems.tax,
        taxAmount: salesOrderItems.taxAmount,
        taxRate: salesOrderItems.taxRate,
        total: salesOrderItems.total,
      })
      .from(salesOrderItems)
      .leftJoin(itemsTable, and(eq(salesOrderItems.itemId, itemsTable.id), eq(itemsTable.tenantId, tenantId)))
      .where(and(eq(salesOrderItems.salesOrderId, id), eq(salesOrderItems.tenantId, tenantId)))

    // Get linked invoices (sales with salesOrderId)
    const linkedInvoices = await db
      .select({
        id: sales.id,
        invoiceNo: sales.invoiceNo,
        total: sales.total,
        status: sales.status,
        createdAt: sales.createdAt,
        voidReason: sales.voidReason,
      })
      .from(sales)
      .where(and(eq(sales.salesOrderId, id), eq(sales.tenantId, tenantId)))

    const currencyCode = await getTenantCurrency(db, tenantId)
    return { data: { ...order, items, linkedInvoices, currencyCode } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    throw error
  }
}

// PUT update sales order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, updateSalesOrderSchema, salesOrderBodyOptions)
  if (!parsed.success) return parsed.response

  const {
    customerId,
    customerName,
    vehicleId,
    vehiclePlate,
    vehicleDescription,
    warehouseId,
    expectedDeliveryDate,
    deliveryAddress,
    notes,
    status,
    cancellationReason,
    expectedUpdatedAt,
    items,
    changesSummary,
  } = parsed.data

  const result = await withAuthTenantTransaction(async (session, tx, client) => {
    const permError = requirePermission(session, 'manageSales')
    if (permError) return { error: permError }

    // The publishes of this handler fire only after the transaction commits:
    // a rollback must never leave the clients hearing about a change it took
    // back. The payloads are collected here and broadcast below, after
    // withAuthTenantTransaction resolves with data.
    const broadcast = {
      tenantId: session.user.tenantId,
      reservedStockBranchId: null as string | null,
      releasedStockBranchId: null as string | null,
      salesOrder: null as null | {
        userId: string
        entityName: string
        activityAction: 'cancel' | 'update'
        description: string
      },
    }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Get current order with lock (RLS filters by tenant)
    const [currentOrder] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, session.user.tenantId)))
      .for('update')

    if (!currentOrder) {
      return { error: NextResponse.json({ error: 'Sales order not found' }, { status: 404 }) }
    }

    // Station 1.9b: the order belongs to the branch of its stock location, so
    // that branch has to be inside the scope of the person. The check runs
    // before the first write of this handler.
    const scope = scopeOf(session)
    const [orderWarehouse] = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.id, currentOrder.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))

    requireBranchAccess(scope, orderWarehouse?.branchId)

    // The stored lines are read once under the lock of the order: they are
    // the accepted demand of a confirmation and the remaining reservation of
    // a cancellation.
    const storedOrderLines = await tx
      .select()
      .from(salesOrderItems)
      .where(and(eq(salesOrderItems.salesOrderId, id), eq(salesOrderItems.tenantId, session.user.tenantId)))

    // The location a confirmation reserves on and the location a release
    // reads: a draft that moves keeps confirming on the new location.
    const isDraftOrder = currentOrder.status === 'draft'
    const willConfirm = status === 'confirmed' && status !== currentOrder.status
    const willRelease = status === 'cancelled' && status !== currentOrder.status
      && (currentOrder.status === 'confirmed' || currentOrder.status === 'partially_fulfilled')
    const effectiveWarehouseId = isDraftOrder && warehouseId !== undefined
      ? warehouseId
      : currentOrder.warehouseId

    // A new stock location moves the order to another branch, so that branch
    // has to be inside the scope of the person too. This preflight stays
    // nonlocking: the writer pins the applicable rows FOR SHARE again before
    // its first lock, so a concurrent reassignment never moves the write out
    // of scope behind this check.
    if (warehouseId !== undefined && warehouseId !== currentOrder.warehouseId) {
      const [newWarehouse] = await tx
        .select({ branchId: warehouses.branchId })
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.tenantId, session.user.tenantId)))

      requireBranchAccess(scope, newWarehouse?.branchId)
    }

    // Optimistic locking check
    if (expectedUpdatedAt) {
      const clientTime = new Date(expectedUpdatedAt).getTime()
      const serverTime = currentOrder.updatedAt ? new Date(currentOrder.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return { error: NextResponse.json({
          error: 'This record was modified by another user. Please refresh and try again.',
          code: 'CONFLICT'
        }, { status: 409 }) }
      }
    }

    // Validate status transitions
    if (status !== undefined && status !== currentOrder.status) {
      const allowedTransitions = validTransitions[currentOrder.status] || []
      if (!allowedTransitions.includes(status)) {
        return { error: NextResponse.json({
          error: `Cannot change status from "${currentOrder.status}" to "${status}". Allowed: ${allowedTransitions.join(', ') || 'none'}`
        }, { status: 400 }) }
      }

      // Validate items exist before confirming
      if (status === 'confirmed' && currentOrder.status === 'draft') {
        // A simultaneous edit decides the lines of the confirmation: an empty
        // replacement confirms nothing, whatever the draft used to hold.
        if (items !== undefined && items.length === 0) {
          return { error: NextResponse.json({
            error: 'Cannot confirm a sales order with no items. Please add at least one item.'
          }, { status: 400 }) }
        }

        // The stored lines decide only when the request carries no replacement:
        // a simultaneous edit that supplies its items in the same request
        // confirms those lines, whatever the draft used to hold.
        if (items === undefined) {
          const itemCount = await tx
            .select({ count: sql<number>`count(*)` })
            .from(salesOrderItems)
            .where(and(eq(salesOrderItems.salesOrderId, id), eq(salesOrderItems.tenantId, session.user.tenantId)))

          if (Number(itemCount[0].count) === 0) {
            return { error: NextResponse.json({
              error: 'Cannot confirm a sales order with no items. Please add at least one item.'
            }, { status: 400 }) }
          }
        }
      }

      // Validate cancellation reason
      if (status === 'cancelled' && !cancellationReason) {
        return { error: NextResponse.json({
          error: 'Cancellation reason is required'
        }, { status: 400 }) }
      }
    }

    // Fields can only be changed on draft orders
    if (currentOrder.status !== 'draft') {
      if (warehouseId !== undefined || customerId !== undefined || vehicleId !== undefined) {
        // Allow these changes only in draft
        if (status === undefined || status === currentOrder.status) {
          return { error: NextResponse.json({ error: 'Order details can only be changed on draft orders' }, { status: 400 }) }
        }
      }
    }

    // Station 6.1 (T075): an actual reservation or release pins its
    // applicable warehouse rows FOR SHARE — tenant-filtered, in identifier
    // order — before the first item lock of the snapshot resolution below, so
    // no warehouse lock is ever taken after an item lock and the writer sees
    // the branch the location really belongs to at lock time.
    let reserveWarehouse: LockedWarehouse | undefined
    let releaseWarehouse: LockedWarehouse | undefined
    if (willConfirm || willRelease) {
      const locked = await lockReservationWarehouses(
        tx,
        session.user.tenantId,
        [currentOrder.warehouseId, effectiveWarehouseId],
        scope,
      )
      if (willConfirm) reserveWarehouse = locked.get(effectiveWarehouseId.toLowerCase())
      if (willRelease) releaseWarehouse = locked.get(currentOrder.warehouseId.toLowerCase())
    }

    // Station 6.1 (T074): a draft edit revalidates the UOM contract of every
    // catalogue line and rebuilds its accepted snapshot before anything is
    // written, so a refused request leaves the order and its lines untouched.
    // A legacy metadata-free request re-resolves its lines at factor one.
    let itemUomSnapshots: Array<StructuredUnitSnapshot | null> = []
    if (items !== undefined && isDraftOrder && items.length > 0) {
      try {
        itemUomSnapshots = await resolveSalesOrderLineSnapshots(tx, client as unknown as UomQueryable, session.user.tenantId, parsed.data, items)
      } catch (error) {
        const uomRefusal = uomErrorResponse(error)
        if (uomRefusal) return { error: uomRefusal }
        throw error
      }
    }

    // Build update data
    const updateData: Record<string, unknown> = { updatedAt: new Date() }

    if (currentOrder.status === 'draft') {
      if (customerId !== undefined) updateData.customerId = customerId || null
      if (customerName !== undefined) updateData.customerName = customerName || null
      if (vehicleId !== undefined) updateData.vehicleId = vehicleId || null
      if (vehiclePlate !== undefined) updateData.vehiclePlate = vehiclePlate || null
      if (vehicleDescription !== undefined) updateData.vehicleDescription = vehicleDescription || null
      if (warehouseId !== undefined) updateData.warehouseId = warehouseId
      if (expectedDeliveryDate !== undefined) updateData.expectedDeliveryDate = expectedDeliveryDate || null
      if (deliveryAddress !== undefined) updateData.deliveryAddress = deliveryAddress || null
    }

    if (notes !== undefined) updateData.notes = notes || null

    // Handle status transitions
    if (status !== undefined && status !== currentOrder.status) {
      updateData.status = status

      if (status === 'confirmed') {
        updateData.confirmedBy = session.user.id
        updateData.confirmedAt = new Date()

        // Station 6.1 (T075): the reservation covers the effective final
        // lines of the order, so a simultaneous edit confirms what the order
        // will hold and never the quantities of an older draft. The demand
        // is grouped by item, locked in the canonical order ahead of any
        // write and validated exactly: a shortage refuses with
        // INSUFFICIENT_STOCK and no mutation, and a replayed confirmation
        // never reserves a second time.
        const confirmLines: SalesOrderPhysicalLine[] = items !== undefined && isDraftOrder
          ? items.map((item, index) => ({
              itemId: item.itemId || null,
              quantity: String(item.quantity),
              baseQuantity: itemUomSnapshots[index]?.baseQuantity ?? null,
            }))
          : storedOrderLines

        if (!reserveWarehouse) {
          throw uomError('UOM_REFERENCE_INVALID', 'The stock location of the order was not pinned for the reservation')
        }

        try {
          await reserveSalesOrderStock(tx, client as unknown as UomQueryable, {
            tenantId: session.user.tenantId,
            warehouseId: effectiveWarehouseId,
            scope,
            warehouse: reserveWarehouse,
            lines: confirmLines,
          })
        } catch (error) {
          const uomRefusal = uomErrorResponse(error)
          if (uomRefusal) return { error: uomRefusal }
          throw error
        }

        // The broadcast announces the branch of the pinned location, never a
        // preflight read a concurrent reassignment may have moved. It fires
        // after the commit, from the payload collected here.
        broadcast.reservedStockBranchId = reserveWarehouse.branchId
      }

      if (status === 'cancelled') {
        updateData.cancellationReason = cancellationReason || null
        updateData.cancelledAt = new Date()

        // Station 6.1 (T075): only the remaining physical reservation of the
        // order is released — the fulfilled share of a partially fulfilled
        // line and the reservations of other orders stay untouched, the
        // quantities are exact base units from the accepted snapshots, and a
        // replayed cancellation releases nothing a second time.
        if (currentOrder.status === 'confirmed' || currentOrder.status === 'partially_fulfilled') {
          if (!releaseWarehouse) {
            throw uomError('UOM_REFERENCE_INVALID', 'The stock location of the order was not pinned for the release')
          }

          try {
            await releaseSalesOrderStock(tx, client as unknown as UomQueryable, {
              tenantId: session.user.tenantId,
              warehouseId: currentOrder.warehouseId,
              scope,
              warehouse: releaseWarehouse,
              lines: storedOrderLines,
            })
          } catch (error) {
            const uomRefusal = uomErrorResponse(error)
            if (uomRefusal) return { error: uomRefusal }
            throw error
          }

          // The broadcast announces the branch of the pinned location. It
          // fires after the commit, from the payload collected here.
          broadcast.releasedStockBranchId = releaseWarehouse.branchId
        }
      }
    }

    // Handle item updates (only in draft status)
    if (items !== undefined && currentOrder.status === 'draft') {
      // Delete existing items
      await tx.delete(salesOrderItems)
        .where(and(eq(salesOrderItems.salesOrderId, id), eq(salesOrderItems.tenantId, session.user.tenantId)))

      if (items.length > 0) {
        const lineSubtotals: string[] = []
        const itemDiscounts: string[] = []
        const itemTaxes: string[] = []

        const orderItems = items.map((item, index) => {
          const unitSnapshot = itemUomSnapshots[index]
          const unitPriceText = toAmountText(item.unitPrice)
          const itemSubtotal = mulMoney(unitPriceText, item.quantity, currency)
          const itemDiscount = roundMoney(toAmountText(Math.max(0, item.discount || 0)), currency)
          const itemTaxAmount = roundMoney(toAmountText(Math.max(0, item.taxAmount || item.tax || 0)), currency)
          lineSubtotals.push(itemSubtotal)
          itemDiscounts.push(itemDiscount)
          itemTaxes.push(itemTaxAmount)
          const itemTotal = addMoney(subMoney(itemSubtotal, itemDiscount, currency), itemTaxAmount, currency)

          return {
            tenantId: session.user.tenantId,
            salesOrderId: id,
            itemId: item.itemId || null,
            itemName: item.itemName,
            quantity: item.quantity.toString(),
            // Station 6.1: the accepted snapshot of the replacement is
            // complete or absent, and it is written together with the line.
            ...(unitSnapshot ? {
              itemUnitId: unitSnapshot.itemUnitId,
              unitCode: unitSnapshot.unitCode,
              baseUnitCode: unitSnapshot.baseUnitCode,
              conversionFactor: unitSnapshot.conversionFactor,
              quantityIncrement: unitSnapshot.quantityIncrement,
              unitVersion: unitSnapshot.unitVersion,
              baseQuantity: unitSnapshot.baseQuantity,
              fulfilledBaseQuantity: '0',
            } : {}),
            unitPrice: toDbAmount(unitPriceText, currency, { integerDigits: 11 }),
            discount: toDbAmount(itemDiscount, currency, { integerDigits: 11 }),
            discountType: item.discountType || null,
            tax: toDbAmount(toAmountText(item.tax || 0), currency, { integerDigits: 11 }),
            taxAmount: toDbAmount(itemTaxAmount, currency, { integerDigits: 13 }),
            taxRate: (item.taxRate || 0).toString(),
            total: toDbAmount(itemTotal, currency, { integerDigits: 11 }),
          }
        })

        await tx.insert(salesOrderItems).values(orderItems)

        const subtotal = sumMoney(lineSubtotals, currency)
        const totalDiscount = sumMoney(itemDiscounts, currency)
        const totalTax = sumMoney(itemTaxes, currency)
        const total = addMoney(subMoney(subtotal, totalDiscount, currency), totalTax, currency)

        updateData.subtotal = toDbAmount(subtotal, currency, { integerDigits: 11 })
        updateData.discountAmount = toDbAmount(totalDiscount, currency, { integerDigits: 11 })
        updateData.taxAmount = toDbAmount(totalTax, currency, { integerDigits: 11 })
        updateData.total = toDbAmount(total, currency, { integerDigits: 11 })
      } else {
        updateData.subtotal = toDbAmount('0', currency, { integerDigits: 11 })
        updateData.discountAmount = toDbAmount('0', currency, { integerDigits: 11 })
        updateData.taxAmount = toDbAmount('0', currency, { integerDigits: 11 })
        updateData.total = toDbAmount('0', currency, { integerDigits: 11 })
      }
    }

    const [updated] = await tx.update(salesOrders)
      .set(updateData)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, session.user.tenantId)))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Sales order not found' }, { status: 404 }) }
    }

    // Build change description for activity log
    const changes: string[] = []
    if (status !== undefined && status !== currentOrder.status) {
      changes.push(`status → ${status}`)
    }
    if (customerId !== undefined && customerId !== currentOrder.customerId) {
      changes.push('customer changed')
    }
    if (warehouseId !== undefined && warehouseId !== currentOrder.warehouseId) {
      changes.push('warehouse changed')
    }
    if (expectedDeliveryDate !== undefined && expectedDeliveryDate !== currentOrder.expectedDeliveryDate) {
      changes.push('delivery date changed')
    }
    if (deliveryAddress !== undefined && deliveryAddress !== currentOrder.deliveryAddress) {
      changes.push('delivery address updated')
    }
    if (notes !== undefined && notes !== currentOrder.notes) {
      changes.push('notes updated')
    }
    if (changesSummary) {
      changes.push(changesSummary)
    }

    const entityName = updated.orderNo || id
    const description = changes.length > 0
      ? `${entityName}: ${changes.join('; ')}`
      : `Saved ${entityName}`

    broadcast.salesOrder = {
      userId: session.user.id,
      entityName,
      activityAction: status === 'cancelled' ? 'cancel' : 'update',
      description,
    }

    return { data: updated, broadcast }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  // The publishes run only after the transaction above committed cleanly.
  if (result.broadcast.reservedStockBranchId) {
    logAndBroadcast(result.broadcast.tenantId, 'warehouse-stock', 'updated', 'bulk', { branchIds: [result.broadcast.reservedStockBranchId] })
  }
  if (result.broadcast.releasedStockBranchId) {
    logAndBroadcast(result.broadcast.tenantId, 'warehouse-stock', 'updated', 'bulk', { branchIds: [result.broadcast.releasedStockBranchId] })
  }
  if (result.broadcast.salesOrder) {
    logAndBroadcast(result.broadcast.tenantId, 'sales-order', 'updated', id, {
      userId: result.broadcast.salesOrder.userId,
      entityName: result.broadcast.salesOrder.entityName,
      activityAction: result.broadcast.salesOrder.activityAction,
      description: result.broadcast.salesOrder.description,
    })
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 6.1: a refused unit contract answers with its stable code.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    throw error
  }
}

// DELETE sales order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'manageSales')
    if (permError) return { error: permError }

    // Get current order (RLS filters by tenant)
    const [currentOrder] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, session.user.tenantId)))

    if (!currentOrder) {
      return { error: NextResponse.json({ error: 'Sales order not found' }, { status: 404 }) }
    }

    // Station 1.9b: the order belongs to the branch of its stock location, so
    // that branch has to be inside the scope of the person. The check runs
    // before the first write of this handler.
    const [orderWarehouse] = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.id, currentOrder.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))

    requireBranchAccess(scopeOf(session), orderWarehouse?.branchId)

    // Can only delete draft orders
    if (currentOrder.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Only draft orders can be deleted. Cancel the order instead.' }, { status: 400 }) }
    }

    // Delete items first
    await tx.delete(salesOrderItems)
      .where(and(eq(salesOrderItems.salesOrderId, id), eq(salesOrderItems.tenantId, session.user.tenantId)))

    // Delete order
    await tx.delete(salesOrders)
      .where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, session.user.tenantId)))

    // The publish fires after the commit, from the payload collected here.
    return { data: { success: true }, broadcast: { tenantId: session.user.tenantId } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  logAndBroadcast(result.broadcast.tenantId, 'sales-order', 'deleted', id)
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    throw error
  }
}
