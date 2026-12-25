import { linkedDraft, submitLinked } from '@/lib/uom/purchase-invoice'
import { costCenters } from '@/lib/db/schema'
import { postStock, prepareStock, reversePurchaseStock, reverseSupplierReturnStock, supplierCosts } from '@/lib/uom/purchase-stock'
import { progress, sources } from '@/lib/uom/receiving'
import { basis, check } from '@/lib/uom/cost'
import { uomError } from '@/lib/uom/errors'
import { commercial, totals, historical, parents, purchaseTransaction, uomErrorResponse } from '@/lib/uom/purchase'
import { getTableColumns } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchases, purchaseItems, purchasePayments, purchaseReceiptItems, purchaseReceipts, suppliers, warehouses, users, purchaseOrders, purchaseOrderItems, items as itemsTable, warehouseStock, stockMovements, supplierBalanceAudit, itemSerialNumbers, serialNumberMovements, itemSupplierCosts, itemCostHistory, glEntries, branches } from '@/lib/db/schema'
import { eq, and, sql, ne, inArray, or, asc } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPurchaseToGL, postVoidToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { logError } from '@/lib/ai/error-logger'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { parseSerialNumberInput, checkDuplicateSerials } from '@/lib/inventory/serial-numbers'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePurchaseSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { addMoney, compareMoney, subMoney, toDbAmount } from '@/lib/money'
import { purchaseReturnBalanceDue } from '@/lib/purchases/balance'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { branchOfWarehouse, currentBranchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'

// GET single purchase with items
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const id = paramsParsed.data.id.toLowerCase()

  const result = await withAuthTenant(async (session, db) => {
    const { tenantId } = session.user

    // QA-022/035: a purchase invoice is a purchasing read.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Get purchase with joins (RLS filters by tenant)
    const [purchase] = await db
      .select({
        id: purchases.id,
        branchId: purchases.branchId,
        branchTimeZone: branches.timezone,
        purchaseNo: purchases.purchaseNo,
        purchaseOrderId: purchases.purchaseOrderId,
        purchaseOrderNo: purchaseOrders.orderNo,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        warehouseId: purchases.warehouseId,
        warehouseName: warehouses.name,
        supplierInvoiceNo: purchases.supplierInvoiceNo,
        supplierBillDate: purchases.supplierBillDate,
        paymentTerm: purchases.paymentTerm,
        subtotal: purchases.subtotal,
        taxAmount: purchases.taxAmount,
        total: purchases.total,
        paidAmount: purchases.paidAmount,
        status: purchases.status,
        notes: purchases.notes,
        isReturn: purchases.isReturn,
        returnAgainst: purchases.returnAgainst,
        createdBy: purchases.createdBy,
        createdByName: users.fullName,
        cancellationReason: purchases.cancellationReason,
        cancelledAt: purchases.cancelledAt,
        tags: purchases.tags,
        costCenterId: purchases.costCenterId,
        createdAt: purchases.createdAt,
        updatedAt: purchases.updatedAt,
      })
      .from(purchases)
      .leftJoin(branches, and(eq(purchases.branchId, branches.id), eq(branches.tenantId, tenantId)))
      .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.tenantId, tenantId)))
      .leftJoin(warehouses, and(eq(purchases.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
      .leftJoin(users, and(eq(purchases.createdBy, users.id), eq(users.tenantId, tenantId)))
      .leftJoin(purchaseOrders, and(eq(purchases.purchaseOrderId, purchaseOrders.id), eq(purchaseOrders.tenantId, tenantId)))
      .where(and(eq(purchases.id, id), eq(purchases.tenantId, tenantId)))

    // Station 1.9b, disposition D: an invoice of a branch outside the scope of
    // the person answers like an invoice that does not exist.
    if (!visibleRow(scopeOf(session), purchase)) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    // Get items
    const items = await db
      .select({
        ...getTableColumns(purchaseItems),
        itemName: purchaseItems.itemName,
        catalogItemName: itemsTable.name,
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
      .leftJoin(itemsTable, and(eq(purchaseItems.itemId, itemsTable.id), eq(itemsTable.tenantId, tenantId)))
      .where(and(eq(purchaseItems.purchaseId, id), eq(purchaseItems.tenantId, tenantId)))

    // Get payments
    const payments = await db
      .select({
        id: purchasePayments.id,
        amount: purchasePayments.amount,
        paymentMethod: purchasePayments.paymentMethod,
        paymentReference: purchasePayments.paymentReference,
        notes: purchasePayments.notes,
        paidAt: purchasePayments.paidAt,
        createdByName: users.fullName,
      })
      .from(purchasePayments)
      .leftJoin(users, and(eq(purchasePayments.createdBy, users.id), eq(users.tenantId, tenantId)))
      .where(and(eq(purchasePayments.purchaseId, id), eq(purchasePayments.tenantId, tenantId)))

    // Supplier returns posted against this purchase, with their lines.
    const returnHeaders = await db
      .select({
        id: purchases.id,
        purchaseNo: purchases.purchaseNo,
        status: purchases.status,
        total: purchases.total,
      })
      .from(purchases)
      .where(and(
        eq(purchases.tenantId, tenantId),
        eq(purchases.returnAgainst, id),
        eq(purchases.isReturn, true),
        ne(purchases.status, 'cancelled'),
      ))
      .orderBy(asc(purchases.createdAt))

    const returnLines: Array<{
      id: string
      purchaseId: string
      originalPurchaseItemId: string | null
      itemId: string | null
      quantity: string
      baseQuantity: string | null
      unitCode: string | null
      total: string
    }> = returnHeaders.length > 0
      ? await db
        .select({
          id: purchaseItems.id,
          purchaseId: purchaseItems.purchaseId,
          originalPurchaseItemId: purchaseItems.originalPurchaseItemId,
          itemId: purchaseItems.itemId,
          quantity: purchaseItems.quantity,
          baseQuantity: purchaseItems.baseQuantity,
          unitCode: purchaseItems.unitCode,
          total: purchaseItems.total,
        })
        .from(purchaseItems)
        .where(and(
          eq(purchaseItems.tenantId, tenantId),
          inArray(purchaseItems.purchaseId, returnHeaders.map((row) => row.id)),
        ))
      : []

    const linesByPurchase = new Map<string, typeof returnLines>()
    for (const line of returnLines) {
      const key = line.purchaseId.toLowerCase()
      const bucket = linesByPurchase.get(key)
      if (bucket) bucket.push(line)
      else linesByPurchase.set(key, [line])
    }
    const returns = returnHeaders.map((header) => ({
      ...header,
      items: linesByPurchase.get(header.id.toLowerCase()) ?? [],
    }))

    const currencyCode = await getTenantCurrency(db, tenantId)
    return { data: { ...purchase, items, payments, returns, currencyCode } }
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

// PUT update purchase
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const id = paramsParsed.data.id.toLowerCase()

  const parsed = await validateBody(request, updatePurchaseSchema)
  if (!parsed.success) return parsed.response
  const {
    supplierId,
    warehouseId,
    supplierInvoiceNo,
    supplierBillDate,
    paymentTerm,
    notes,
    tags,
    costCenterId,
    status,
    cancellationReason,
    expectedUpdatedAt,
    itemSerials = {},
    changesSummary,
  } = parsed.data

  // Handle cancellation with transaction
  if (status === 'cancelled') {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // Lock-order probe (review round 3, HIGH #3): read the invoice WITHOUT a
      // lock first, so a linked purchase order is locked before the invoice row.
      const [probe] = await tx
        .select({
          purchaseOrderId: purchases.purchaseOrderId,
          branchId: purchases.branchId,
          isReturn: purchases.isReturn,
          returnAgainst: purchases.returnAgainst,
        })
        .from(purchases)
        .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
      assertRowFoundInScope(scopeOf(session), probe)
      if (!probe) {
        return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
      }
      let lockedOrder: typeof purchaseOrders.$inferSelect | undefined
      let lockedOriginal: typeof purchases.$inferSelect | undefined
      let lockedPoIdSet = new Set<string>()
      let lockedReceiptIdSet = new Set<string>()
      let discoveredOriginalPurchaseOrderId: string | null = null
      let discoveredPoItemIds: string[] = []
      let discoveredReceiptIds: string[] = []
      const lockedReceiptPoById = new Map<string, string | null>()
      const discoveredOriginalLineLinks = new Map<string, {
        purchaseOrderItemId: string | null
        purchaseReceiptItemId: string | null
      }>()
      const discoveredReturnLineLinks = new Map<string, {
        purchaseOrderItemId: string | null
        purchaseReceiptItemId: string | null
      }>()
      if (probe.isReturn && probe.returnAgainst) {
        const tenantId = session.user.tenantId
        // Non-locking discovery of the return parent, receipts and purchase
        // orders, then FOR UPDATE in the shared LOCK_ORDER: purchaseOrders ->
        // purchaseReceipts -> original purchase -> current return purchase.
        const [discoveredOriginal] = await tx
          .select({
            id: purchases.id,
            purchaseOrderId: purchases.purchaseOrderId,
          })
          .from(purchases)
          .where(and(eq(purchases.id, probe.returnAgainst), eq(purchases.tenantId, tenantId)))
        const returnLineRows = await tx
          .select({
            id: purchaseItems.id,
            purchaseReceiptItemId: purchaseItems.purchaseReceiptItemId,
            purchaseOrderItemId: purchaseItems.purchaseOrderItemId,
          })
          .from(purchaseItems)
          .where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, id)))
        const originalLineRows = discoveredOriginal
          ? await tx
            .select({
              id: purchaseItems.id,
              purchaseReceiptItemId: purchaseItems.purchaseReceiptItemId,
              purchaseOrderItemId: purchaseItems.purchaseOrderItemId,
            })
            .from(purchaseItems)
            .where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, probe.returnAgainst)))
          : []
        for (const row of originalLineRows) {
          discoveredOriginalLineLinks.set(row.id, {
            purchaseOrderItemId: row.purchaseOrderItemId ?? null,
            purchaseReceiptItemId: row.purchaseReceiptItemId ?? null,
          })
        }
        for (const row of returnLineRows) {
          discoveredReturnLineLinks.set(row.id, {
            purchaseOrderItemId: row.purchaseOrderItemId ?? null,
            purchaseReceiptItemId: row.purchaseReceiptItemId ?? null,
          })
        }
        const receiptItemIds = Array.from(new Set([
          ...returnLineRows.map((row) => row.purchaseReceiptItemId),
          ...originalLineRows.map((row) => row.purchaseReceiptItemId),
        ].filter((value): value is string => typeof value === 'string' && value.length > 0))).sort()
        const purchaseOrderItemIds = Array.from(new Set([
          ...returnLineRows.map((row) => row.purchaseOrderItemId),
          ...originalLineRows.map((row) => row.purchaseOrderItemId),
        ].filter((value): value is string => typeof value === 'string' && value.length > 0))).sort()
        const receiptItemRows = receiptItemIds.length > 0
          ? await tx
            .select({
              id: purchaseReceiptItems.id,
              receiptId: purchaseReceiptItems.receiptId,
              purchaseOrderItemId: purchaseReceiptItems.purchaseOrderItemId,
            })
            .from(purchaseReceiptItems)
            .where(and(
              eq(purchaseReceiptItems.tenantId, tenantId),
              inArray(purchaseReceiptItems.id, receiptItemIds),
            ))
          : []
        const poItemIds = Array.from(new Set([
          ...purchaseOrderItemIds,
          ...receiptItemRows.map((row) => row.purchaseOrderItemId),
        ].filter((value): value is string => typeof value === 'string' && value.length > 0))).sort()
        const poItemRows = poItemIds.length > 0
          ? await tx
            .select({ id: purchaseOrderItems.id, purchaseOrderId: purchaseOrderItems.purchaseOrderId })
            .from(purchaseOrderItems)
            .where(and(eq(purchaseOrderItems.tenantId, tenantId), inArray(purchaseOrderItems.id, poItemIds)))
          : []
        const receiptIds = Array.from(new Set(
          receiptItemRows
            .map((row) => row.receiptId)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        )).sort()
        const receiptHeaders = receiptIds.length > 0
          ? await tx
            .select({ id: purchaseReceipts.id, purchaseOrderId: purchaseReceipts.purchaseOrderId })
            .from(purchaseReceipts)
            .where(and(eq(purchaseReceipts.tenantId, tenantId), inArray(purchaseReceipts.id, receiptIds)))
          : []
        const parentPoIds = Array.from(new Set([
          ...(probe.purchaseOrderId ? [probe.purchaseOrderId] : []),
          ...(discoveredOriginal?.purchaseOrderId ? [discoveredOriginal.purchaseOrderId] : []),
          ...receiptHeaders.map((row) => row.purchaseOrderId),
          ...poItemRows.map((row) => row.purchaseOrderId),
        ].filter((value): value is string => typeof value === 'string' && value.length > 0))).sort()
        discoveredOriginalPurchaseOrderId = discoveredOriginal?.purchaseOrderId ?? null
        discoveredPoItemIds = [...poItemIds]
        discoveredReceiptIds = [...receiptIds]
        if (parentPoIds.length > 0) {
          const lockedPoRows = await tx
            .select()
            .from(purchaseOrders)
            .where(and(eq(purchaseOrders.tenantId, tenantId), inArray(purchaseOrders.id, parentPoIds)))
            .orderBy(asc(purchaseOrders.id))
            .for('update')
          lockedPoIdSet = new Set(lockedPoRows.map((row) => row.id))
          if (probe.purchaseOrderId) {
            lockedOrder = lockedPoRows.find((row) => row.id === probe.purchaseOrderId)
          }
        }
        if (receiptIds.length > 0) {
          const lockedReceiptRows = await tx
            .select({ id: purchaseReceipts.id, purchaseOrderId: purchaseReceipts.purchaseOrderId })
            .from(purchaseReceipts)
            .where(and(eq(purchaseReceipts.tenantId, tenantId), inArray(purchaseReceipts.id, receiptIds)))
            .orderBy(asc(purchaseReceipts.id))
            .for('update')
          lockedReceiptIdSet = new Set(lockedReceiptRows.map((row) => row.id))
          for (const row of lockedReceiptRows) {
            lockedReceiptPoById.set(row.id, row.purchaseOrderId ?? null)
          }
        }
        const [lockedOriginalRow] = await tx
          .select()
          .from(purchases)
          .where(and(eq(purchases.id, probe.returnAgainst), eq(purchases.tenantId, tenantId)))
          .for('update')
        lockedOriginal = lockedOriginalRow
        assertRowFoundInScope(scopeOf(session), lockedOriginal)
        if (!lockedOriginal) {
          return { error: NextResponse.json({ error: 'Original purchase not found' }, { status: 404 }) }
        }
      } else if (probe.purchaseOrderId) {
        const [orderRow] = await tx
          .select()
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.id, probe.purchaseOrderId), eq(purchaseOrders.tenantId, session.user.tenantId)))
          .for('update')
        lockedOrder = orderRow
      }

      // Get current purchase with lock to prevent concurrent cancellation (RLS filters by tenant)
      const [currentPurchase] = await tx
        .select()
        .from(purchases)
        .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
        .for('update')

      // Station 1.9, K6: the invoice is a row of a branch, so the branch it
      // carries has to be inside the scope of the person before it is written.
      assertRowFoundInScope(scopeOf(session), currentPurchase)

      if (
        currentPurchase
        && ((currentPurchase.isReturn ?? false) !== (probe.isReturn ?? false)
          || (currentPurchase.returnAgainst ?? null)?.toLowerCase() !== (probe.returnAgainst ?? null)?.toLowerCase())
      ) {
        return { error: NextResponse.json({
          error: 'This purchase was changed by another user. Please refresh and try again.',
          code: 'CONFLICT',
        }, { status: 409 }) }
      }

      if (!currentPurchase) {
        return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
      }

      if (
        !currentPurchase.isReturn
        && (currentPurchase.purchaseOrderId ?? null)?.toLowerCase() !== (probe.purchaseOrderId ?? null)?.toLowerCase()
      ) {
        return { error: NextResponse.json({
          error: 'This purchase was changed by another user. Please refresh and try again.',
          code: 'CONFLICT',
        }, { status: 409 }) }
      }

      if (currentPurchase.status === 'cancelled') {
        return { error: NextResponse.json({ error: 'Purchase is already cancelled' }, { status: 400 }) }
      }

      if (probe.isReturn && probe.returnAgainst) {
        if (!lockedOriginal) {
          return { error: NextResponse.json({ error: 'Original purchase not found' }, { status: 404 }) }
        }
        if (lockedOriginal.branchId !== currentPurchase.branchId) {
          return { error: NextResponse.json({
            error: 'This purchase was changed by another user. Please refresh and try again.',
            code: 'CONFLICT',
          }, { status: 409 }) }
        }
      }

      // Optimistic locking check
      if (expectedUpdatedAt) {
        const clientTime = new Date(expectedUpdatedAt).getTime()
        const serverTime = currentPurchase.updatedAt ? new Date(currentPurchase.updatedAt).getTime() : 0
        if (serverTime > clientTime) {
          return { error: NextResponse.json({
            error: 'This record was modified by another user. Please refresh and try again.',
            code: 'CONFLICT'
          }, { status: 409 }) }
        }
      }

      // Station 1.8: the reversal movements of this cancellation come from
      // the stock location the goods went in. That stock location has to sit
      // on the branch of the invoice itself: a stock location that was moved
      // to another branch makes this cancellation fail before anything is
      // written (spec section 5).
      let cancellationBranchId: string | null = currentPurchase.branchId
      try {
        if (currentPurchase.warehouseId) {
          // Station 1.8: a historical invoice is cancelled or deleted on
          // the branch it was stamped with. A branch that was deactivated
          // in the meantime does not stop the reversal (spec section 5).
          const warehouseBranchId = await currentBranchOfWarehouse(
            tx,
            session.user.tenantId,
            currentPurchase.warehouseId
          )
          assertStampsAgree(
            currentPurchase.branchId,
            warehouseBranchId,
            'The stock location of this invoice is on another branch than the invoice itself.'
          )
          cancellationBranchId = currentPurchase.branchId
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }

      const updateData: Record<string, unknown> = {
        status: 'cancelled',
        cancellationReason: cancellationReason || null,
        cancelledAt: new Date(),
        updatedAt: new Date(),
      }

      // Lock the invoice lines and run every non-mutating guard BEFORE any write.
      const purchaseItemsList = await tx
        .select()
        .from(purchaseItems)
        .where(and(eq(purchaseItems.purchaseId, id), eq(purchaseItems.tenantId, session.user.tenantId)))
        .orderBy(purchaseItems.id)
        .for('update')

      if (probe.isReturn && probe.returnAgainst) {
        const conflictResponse = () => ({
          error: NextResponse.json({
            error: 'This purchase was changed by another user. Please refresh and try again.',
            code: 'CONFLICT',
          }, { status: 409 }),
        })
        if (!lockedOriginal) return conflictResponse()
        const lockedOriginalPurchaseOrderId = lockedOriginal.purchaseOrderId ?? null
        if (
          lockedOriginalPurchaseOrderId !== discoveredOriginalPurchaseOrderId
          || (lockedOriginalPurchaseOrderId !== null && !lockedPoIdSet.has(lockedOriginalPurchaseOrderId))
        ) {
          return conflictResponse()
        }
        if ((currentPurchase.purchaseOrderId ?? null)?.toLowerCase() !== (probe.purchaseOrderId ?? null)?.toLowerCase()) {
          return conflictResponse()
        }
        const originalItems = await tx
          .select()
          .from(purchaseItems)
          .where(and(
            eq(purchaseItems.tenantId, session.user.tenantId),
            eq(purchaseItems.purchaseId, lockedOriginal.id),
          ))
          .orderBy(asc(purchaseItems.id))
          .for('update')
        if (
          originalItems.length !== discoveredOriginalLineLinks.size
          || originalItems.some((row) => {
            const prev = discoveredOriginalLineLinks.get(row.id)
            return prev === undefined
              || prev.purchaseOrderItemId !== (row.purchaseOrderItemId ?? null)
              || prev.purchaseReceiptItemId !== (row.purchaseReceiptItemId ?? null)
          })
        ) {
          return conflictResponse()
        }
        if (
          purchaseItemsList.length !== discoveredReturnLineLinks.size
          || purchaseItemsList.some((row) => {
            const prev = discoveredReturnLineLinks.get(row.id)
            return prev === undefined
              || prev.purchaseOrderItemId !== (row.purchaseOrderItemId ?? null)
              || prev.purchaseReceiptItemId !== (row.purchaseReceiptItemId ?? null)
          })
        ) {
          return conflictResponse()
        }
        const allLockedLines = [...originalItems, ...purchaseItemsList]
        const linePoItemIds = Array.from(new Set(
          allLockedLines
            .map((line) => line.purchaseOrderItemId)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ))
        const lineReceiptItemIds = Array.from(new Set(
          allLockedLines
            .map((line) => line.purchaseReceiptItemId)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ))
        const receiptItemRows = lineReceiptItemIds.length > 0
          ? await tx
            .select({
              id: purchaseReceiptItems.id,
              receiptId: purchaseReceiptItems.receiptId,
              purchaseOrderItemId: purchaseReceiptItems.purchaseOrderItemId,
            })
            .from(purchaseReceiptItems)
            .where(and(
              eq(purchaseReceiptItems.tenantId, session.user.tenantId),
              inArray(purchaseReceiptItems.id, lineReceiptItemIds),
            ))
          : []
        const receiptItemById = new Map(receiptItemRows.map((row) => [row.id, row]))
        const allPoItemIds = Array.from(new Set([
          ...discoveredPoItemIds,
          ...linePoItemIds,
          ...receiptItemRows
            .map((row) => row.purchaseOrderItemId)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ]))
        const poItemRows = allPoItemIds.length > 0
          ? await tx
            .select({ id: purchaseOrderItems.id, purchaseOrderId: purchaseOrderItems.purchaseOrderId })
            .from(purchaseOrderItems)
            .where(and(
              eq(purchaseOrderItems.tenantId, session.user.tenantId),
              inArray(purchaseOrderItems.id, allPoItemIds),
            ))
          : []
        const poItemParentById = new Map(poItemRows.map((row) => [row.id, row.purchaseOrderId]))
        for (const poItemId of allPoItemIds) {
          const parentPoId = poItemParentById.get(poItemId)
          if (!parentPoId || !lockedPoIdSet.has(parentPoId)) return conflictResponse()
        }
        for (const receiptItemId of lineReceiptItemIds) {
          const row = receiptItemById.get(receiptItemId)
          if (!row) return conflictResponse()
          if (!lockedReceiptIdSet.has(row.receiptId)) return conflictResponse()
          const receiptPoId = lockedReceiptPoById.get(row.receiptId)
          if (!receiptPoId || !lockedPoIdSet.has(receiptPoId)) return conflictResponse()
        }
        if (discoveredReceiptIds.some((receiptId) => !lockedReceiptIdSet.has(receiptId))) {
          return conflictResponse()
        }
      }

      const isStructured = currentPurchase.poCommandId != null || purchaseItemsList.some((line) =>
        line.itemUnitId != null || line.baseQuantity != null || line.allocatedComponents != null
        || line.stockPosted !== null || line.purchaseReceiptItemId != null
      )

      if (!currentPurchase.isReturn) {
        const [activeReturn] = await tx
          .select({ id: purchases.id })
          .from(purchases)
          .where(and(
            eq(purchases.tenantId, session.user.tenantId),
            eq(purchases.returnAgainst, id),
            ne(purchases.status, 'cancelled'),
          ))
          .orderBy(asc(purchases.id))
          .limit(1)
          .for('update')
        if (activeReturn) {
          return { error: NextResponse.json({ error: 'Cannot cancel a purchase that has active supplier returns. Cancel the returns first.' }, { status: 400 }) }
        }
      }

      // Check if stock movements exist for this purchase
      const existingMovements = await tx
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, session.user.tenantId),
          eq(stockMovements.referenceType, 'purchase'),
          eq(stockMovements.referenceId, id),
          eq(stockMovements.type, 'in')
        ))
        .limit(1)

      // Pre-lock linked PO lines and structured PO sources BEFORE suppliers,
      // stock locks (11a-11d), and any INSERT that fires track_storage (12),
      // so no FOR UPDATE lock is acquired after tenant_usage.
      const purchaseOrderId: string | null = currentPurchase.purchaseOrderId
      let linkedOrder: typeof purchaseOrders.$inferSelect | undefined
      let poItems: Array<{
        id: string
        itemId: string | null
        quantity: string
        receivedQuantity: string | null
        itemUnitId: string | null
        orderedComponents: unknown
      }> = []
      let structuredPoState: Awaited<ReturnType<typeof sources>> | null = null
      if (
        currentPurchase.isReturn
        && currentPurchase.purchaseOrderId
        && !lockedPoIdSet.has(currentPurchase.purchaseOrderId)
      ) {
        return { error: NextResponse.json({
          error: 'This purchase was changed by another user. Please refresh and try again.',
          code: 'CONFLICT',
        }, { status: 409 }) }
      }
      if (!currentPurchase.isReturn && purchaseOrderId) {
        linkedOrder = (lockedOrder && lockedOrder.id === purchaseOrderId)
          ? lockedOrder
          : (await tx
              .select()
              .from(purchaseOrders)
              .where(and(eq(purchaseOrders.id, purchaseOrderId), eq(purchaseOrders.tenantId, session.user.tenantId)))
              .for('update'))[0]

        poItems = await tx
          .select({
            id: purchaseOrderItems.id,
            itemId: purchaseOrderItems.itemId,
            quantity: purchaseOrderItems.quantity,
            receivedQuantity: purchaseOrderItems.receivedQuantity,
            itemUnitId: purchaseOrderItems.itemUnitId,
            orderedComponents: purchaseOrderItems.orderedComponents,
          })
          .from(purchaseOrderItems)
          .where(and(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId), eq(purchaseOrderItems.tenantId, session.user.tenantId)))
          .orderBy(purchaseOrderItems.id)
          .for('update')

        if (linkedOrder && poItems.some((l) => l.itemUnitId != null || l.orderedComponents != null)) {
          structuredPoState = await sources(tx, linkedOrder, false)
        }
      }

      // Lock the supplier before the stock locks, but defer the balance UPDATE
      // and the audit INSERT (track_storage / tenant_usage, slot 12) until all
      // stock locks of 11a-11d are held (review round 3, HIGH #2).
      const unpaidStr = subMoney(currentPurchase.total, currentPurchase.paidAmount, currency)
      let supplierReversal: {
        supplierId: string
        unpaidStr: string
        previousBalanceStr: string
        newBalanceStr: string
        isReturnRestore: boolean
      } | null = null
      if (
        currentPurchase.status !== 'draft'
        && currentPurchase.supplierId
      ) {
        if (currentPurchase.isReturn === true) {
          const restoreAmountStr = purchaseReturnBalanceDue(
            { total: currentPurchase.total, paidAmount: currentPurchase.paidAmount },
            currency,
          )
          if (compareMoney(restoreAmountStr, '0', currency) > 0) {
            const [currentSupplier] = await tx
              .select({ balance: suppliers.balance })
              .from(suppliers)
              .where(and(eq(suppliers.id, currentPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
              .for('update')
            const previousBalanceStr = currentSupplier?.balance || '0'
            supplierReversal = {
              supplierId: currentPurchase.supplierId,
              unpaidStr: restoreAmountStr,
              previousBalanceStr,
              newBalanceStr: addMoney(previousBalanceStr, restoreAmountStr, currency),
              isReturnRestore: true,
            }
          }
        } else if (compareMoney(unpaidStr, '0', currency) > 0) {
          // Get current supplier balance BEFORE update
          const [currentSupplier] = await tx
            .select({ balance: suppliers.balance })
            .from(suppliers)
            .where(and(eq(suppliers.id, currentPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
            .for('update')
          const previousBalanceStr = currentSupplier?.balance || '0'
          supplierReversal = {
            supplierId: currentPurchase.supplierId,
            unpaidStr,
            previousBalanceStr,
            newBalanceStr: subMoney(previousBalanceStr, unpaidStr, currency),
            isReturnRestore: false,
          }
        }
      }
      if (currentPurchase.isReturn === true) {
        if (currentPurchase.status !== 'draft' && currentPurchase.warehouseId) {
          await reverseSupplierReturnStock(
            tx,
            scopeOf(session),
            {
              tenantId: session.user.tenantId,
              branchId: cancellationBranchId ?? currentPurchase.branchId,
              warehouseId: currentPurchase.warehouseId,
              supplierId: currentPurchase.supplierId,
            },
            purchaseItemsList,
            currentPurchase.id,
            currentPurchase.purchaseNo,
            session.user.id,
          )
        }
      } else if (isStructured) {
        const lineIds = purchaseItemsList.map((line) => line.id)
        const linkedMovementScope = lineIds.length > 0
          ? or(
              and(eq(stockMovements.referenceType, 'purchase'), eq(stockMovements.referenceId, id)),
              inArray(stockMovements.purchaseItemId, lineIds),
            )
          : and(eq(stockMovements.referenceType, 'purchase'), eq(stockMovements.referenceId, id))
        if (currentPurchase.status === 'draft') {
          const [movement] = await tx
            .select({ id: stockMovements.id })
            .from(stockMovements)
            .where(and(
              eq(stockMovements.tenantId, session.user.tenantId),
              linkedMovementScope,
            ))
            .limit(1)
          if (purchaseItemsList.some((line) => line.stockPosted === true) || movement) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'A draft purchase carries stock posting evidence')
          }
        } else {
          const warehouseId = currentPurchase.warehouseId
          const branchId = cancellationBranchId ?? currentPurchase.branchId
          const stockLines = purchaseItemsList.map((line) => ({
            id: line.id,
            itemId: line.itemId,
            quantity: line.quantity,
            baseQuantity: line.baseQuantity,
            unitPrice: line.unitPrice,
            total: line.total,
            allocatedComponents: line.allocatedComponents,
            stockPosted: line.stockPosted,
          }))
          await reversePurchaseStock(
            tx,
            scopeOf(session),
            {
              tenantId: session.user.tenantId,
              branchId,
              warehouseId,
              supplierId: warehouseId == null ? null : currentPurchase.supplierId,
            },
            stockLines,
            currentPurchase.id,
            currentPurchase.purchaseNo,
            session.user.id,
            currency,
          )
        }
      } else if (existingMovements.length > 0) {
        if (currentPurchase.warehouseId) {
          const legacyItemIds = [...new Set(purchaseItemsList.map((i) => i.itemId).filter((v): v is string => Boolean(v)))].sort()
          const lockedItemMap = new Map<string, { costPrice: string }>()
          const lockedStockMap = new Map<string, { id: string; currentStock: string }>()
          if (legacyItemIds.length > 0) {
            // 11a: items FOR UPDATE, sorted by id.
            const lockedItems = await tx
              .select({ id: itemsTable.id, costPrice: itemsTable.costPrice })
              .from(itemsTable)
              .where(and(
                eq(itemsTable.tenantId, session.user.tenantId),
                inArray(itemsTable.id, legacyItemIds),
              ))
              .orderBy(asc(itemsTable.id))
              .for('update')
            for (const row of lockedItems) {
              lockedItemMap.set(row.id, { costPrice: row.costPrice })
            }
            // 11c: warehouse_stock FOR UPDATE, sorted by item id.
            const lockedStocks = await tx
              .select({
                id: warehouseStock.id,
                itemId: warehouseStock.itemId,
                currentStock: warehouseStock.currentStock,
              })
              .from(warehouseStock)
              .where(and(
                eq(warehouseStock.tenantId, session.user.tenantId),
                eq(warehouseStock.warehouseId, currentPurchase.warehouseId),
                inArray(warehouseStock.itemId, legacyItemIds),
              ))
              .orderBy(asc(warehouseStock.itemId))
              .for('update')
            for (const row of lockedStocks) {
              lockedStockMap.set(row.itemId, { id: row.id, currentStock: row.currentStock })
            }
          }
          for (const item of purchaseItemsList) {
            if (item.itemId) {
              const qty = parseFloat(item.quantity)
              const existingStock = lockedStockMap.get(item.itemId)

              let updatedStock: { currentStock: string } | undefined
              if (existingStock) {
                const [row] = await tx.update(warehouseStock)
                  .set({
                    currentStock: sql`GREATEST(0, ${warehouseStock.currentStock} - ${qty})`,
                    updatedAt: new Date(),
                  })
                  .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session.user.tenantId)))
                  .returning({ currentStock: warehouseStock.currentStock })
                updatedStock = row
              }

              // Station 1.9, K6: the movement lands in the branch of its own
              // stock location, so that branch has to be inside the scope of the
              // person.
              requireBranchAccess(scopeOf(session), cancellationBranchId)

              await tx.insert(stockMovements).values(stockMovementInsert({
                tenantId: session.user.tenantId,
                warehouseId: currentPurchase.warehouseId,
                itemId: item.itemId,
                type: 'out',
                quantity: qty.toString(),
                // Station 1.8: the reversal carries the branch of its own stock
                // location.
                branchId: cancellationBranchId,
                notes: `Purchase ${currentPurchase.purchaseNo} cancelled - reversal`,
                referenceType: 'purchase',
                referenceId: currentPurchase.id,
                createdBy: session.user.id,
              }))

              // Cost reversal: reverse weighted average cost
              const currentStockBeforeReversal = existingStock ? parseFloat(existingStock.currentStock) : 0
              const newStockAfterReversal = updatedStock
                ? parseFloat(updatedStock.currentStock)
                : Math.max(0, currentStockBeforeReversal - qty)
              if (existingStock) {
                existingStock.currentStock = updatedStock ? updatedStock.currentStock : newStockAfterReversal.toString()
              }

              const currentItem = lockedItemMap.get(item.itemId)

              if (currentItem) {
                const currentCost = parseFloat(currentItem.costPrice || '0')
                const purchasePrice = parseFloat(item.unitPrice)

                let reversedCost: number
                if (newStockAfterReversal > 0) {
                  reversedCost = Math.max(0,
                    moneyNumber(((currentCost * currentStockBeforeReversal) - (purchasePrice * qty)) / newStockAfterReversal, currency)
                  )
                } else {
                  reversedCost = 0
                }

                await tx.update(itemsTable)
                  .set({ costPrice: reversedCost.toString() })
                  .where(and(eq(itemsTable.id, item.itemId), eq(itemsTable.tenantId, session.user.tenantId)))
                currentItem.costPrice = reversedCost.toString()

                // Log cost reversal history
                await tx.insert(itemCostHistory).values({
                  tenantId: session.user.tenantId,
                  itemId: item.itemId,
                  supplierId: currentPurchase.supplierId,
                  source: 'purchase_cancellation',
                  previousCostPrice: currentCost.toString(),
                  newCostPrice: reversedCost.toString(),
                  purchasePrice: item.unitPrice,
                  quantity: item.quantity,
                  stockBefore: currentStockBeforeReversal.toString(),
                  stockAfter: newStockAfterReversal.toString(),
                  referenceId: currentPurchase.id,
                  referenceNo: currentPurchase.purchaseNo,
                  notes: `Cost reversed due to cancellation of ${currentPurchase.purchaseNo}`,
                  createdBy: session.user.id,
                })

                // Update supplier cost record - decrement total purchased qty
                if (currentPurchase.supplierId) {
                  await tx.update(itemSupplierCosts)
                    .set({
                      totalPurchasedQty: sql`GREATEST(0, ${itemSupplierCosts.totalPurchasedQty} - ${qty})`,
                      updatedAt: new Date(),
                    })
                    .where(and(
                      eq(itemSupplierCosts.tenantId, session.user.tenantId),
                      eq(itemSupplierCosts.itemId, item.itemId),
                      eq(itemSupplierCosts.supplierId, currentPurchase.supplierId)
                    ))
                }
              }
            }
          }
        }
      }

      // Write the supplier balance reversal AFTER the stock reversal, so the
      // stock locks of 11a-11d are already held before this INSERT touches
      // tenant_usage (LOCK_ORDER 12) (review round 3, HIGH #2).
      if (supplierReversal) {
        await tx.update(suppliers)
          .set({ balance: toDbAmount(supplierReversal.newBalanceStr, currency, { integerDigits: 11 }) })
          .where(and(eq(suppliers.id, supplierReversal.supplierId), eq(suppliers.tenantId, session.user.tenantId)))

        await tx.insert(supplierBalanceAudit).values({
          tenantId: session.user.tenantId,
          supplierId: supplierReversal.supplierId,
          type: 'cancel',
          amount: toDbAmount(
            supplierReversal.isReturnRestore
              ? supplierReversal.unpaidStr
              : subMoney('0', supplierReversal.unpaidStr, currency),
            currency,
            { integerDigits: 11 },
          ),
          previousBalance: toDbAmount(supplierReversal.previousBalanceStr, currency, { integerDigits: 11 }),
          newBalance: toDbAmount(supplierReversal.newBalanceStr, currency, { integerDigits: 11 }),
          referenceType: 'purchase',
          referenceId: currentPurchase.id,
          notes: supplierReversal.isReturnRestore
            ? `Purchase return ${currentPurchase.purchaseNo} cancelled - balance restored`
            : `Purchase ${currentPurchase.purchaseNo} cancelled - unpaid balance reversed`,
          createdBy: session.user.id,
        })
      }

      const [updated] = await tx.update(purchases)
        .set(updateData)
        .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
        .returning()

      // Revert linked PO: reverse received quantities and update status
      let purchaseOrderBranchId: string | null = null
      if (!currentPurchase.isReturn && purchaseOrderId) {
        if (linkedOrder && structuredPoState) {
          structuredPoState.invoices = structuredPoState.invoices.filter((h) => h.id !== id)
          structuredPoState.billed = structuredPoState.billed.filter((b) => b.purchaseId !== id)
          await progress(tx, scopeOf(session), linkedOrder, structuredPoState, currency)
          purchaseOrderBranchId = linkedOrder.branchId
        } else {
          // Build a map of itemId → total invoice qty to reverse using locked lines
          const reverseMap = new Map<string, number>()
          for (const ii of purchaseItemsList) {
            if (ii.itemId) {
              reverseMap.set(ii.itemId, (reverseMap.get(ii.itemId) || 0) + parseFloat(ii.quantity))
            }
          }

          let totalOrdered = 0
          let totalReceived = 0

          for (const poItem of poItems) {
            const reverseQty = poItem.itemId ? (reverseMap.get(poItem.itemId) || 0) : 0
            const currentReceived = parseFloat(poItem.receivedQuantity || '0')
            const newReceived = Math.max(0, currentReceived - reverseQty)

            // Update the PO item's receivedQuantity
            if (reverseQty > 0) {
              await tx.update(purchaseOrderItems)
                .set({ receivedQuantity: newReceived.toString() })
                .where(and(eq(purchaseOrderItems.id, poItem.id), eq(purchaseOrderItems.tenantId, session.user.tenantId)))

              // Remove used qty from map so duplicate itemIds are handled one at a time
              const remaining = reverseQty - (currentReceived - newReceived)
              if (remaining > 0 && poItem.itemId) {
                reverseMap.set(poItem.itemId, remaining)
              } else if (poItem.itemId) {
                reverseMap.delete(poItem.itemId)
              }
            }

            totalOrdered += parseFloat(poItem.quantity)
            totalReceived += newReceived
          }

          let revertStatus: 'confirmed' | 'partially_received' | 'fully_received'
          if (totalReceived >= totalOrdered && totalOrdered > 0) {
            revertStatus = 'fully_received'
          } else if (totalReceived > 0) {
            revertStatus = 'partially_received'
          } else {
            revertStatus = 'confirmed'
          }

          const [revertedOrder] = await tx.update(purchaseOrders)
            .set({ status: revertStatus, updatedAt: new Date() })
            .where(and(eq(purchaseOrders.id, purchaseOrderId), eq(purchaseOrders.tenantId, session.user.tenantId)))
            .returning({ branchId: purchaseOrders.branchId })
          purchaseOrderBranchId = revertedOrder?.branchId ?? null
        }
      }

      // Reverse GL entries for this purchase (non-blocking). Strictly last, so
      // chart_of_accounts (LOCK_ORDER 13) is always acquired after every stock
      // lock (review round 3, HIGH #3).
      if (currentPurchase.status !== 'draft') {
        if (currentPurchase.isReturn === true) {
          await postVoidToGL(tx, session.user.tenantId, 'purchase', id)
        } else {
          try {
            await postVoidToGL(tx, session.user.tenantId, 'purchase', id)
          } catch (glError) {
            logError('api/purchases/[id]', glError)
          }
        }
      }

      return { data: updated, tenantId: session.user.tenantId, userId: session.user.id, supplierId: currentPurchase.supplierId, purchaseOrderId, purchaseOrderBranchId }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    logAndBroadcast(result.tenantId, 'purchase', 'updated', id, {
      userId: result.userId,
      activityAction: 'cancel',
      entityName: result.data.purchaseNo,
      description: `Cancelled ${result.data.purchaseNo}`,
      branchIds: [result.data.branchId],
    })
    if (result.supplierId) {
      logAndBroadcast(result.tenantId, 'supplier', 'updated', result.supplierId, { userId: result.userId })
    }
    // Station 1.9b, review round 2: the order event is published only when
    // the branch of the order is known, so no event of a branch-bound type is
    // ever sent with an empty branch list (B17).
    if (result.purchaseOrderId && result.purchaseOrderBranchId) {
      logAndBroadcast(result.tenantId, 'purchase-order', 'updated', result.purchaseOrderId, { userId: result.userId, branchIds: [result.purchaseOrderBranchId] })
    }
    logAndBroadcast(result.tenantId, 'warehouse-stock', 'updated', 'bulk', { userId: result.userId, branchIds: [result.data.branchId] })

    return NextResponse.json(result.data)
  }

  // Handle submit (draft Ã¢â€ â€™ pending): update supplier balance + stock
  if (status === 'pending') {
    let result
    try {
      result = await purchaseTransaction(async (session, tx, client) => {
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }
      requestTenantId = session.user.tenantId

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // Pre-validate accounting config before GL posting.
      //
      // The settings are read THROUGH the transaction of this route: a check
      // that opens a transaction of its own commits the transaction of the
      // caller (the check ends before the writes of the route begin), and a
      // refusal of the ledger would then not roll them back (R36).
      const acctError = await requireAccountingConfig(tx, session.user.tenantId, 'purchase', { readThroughHandle: true })
      if (acctError) return { error: acctError }

      const linked = await linkedDraft(tx, session, id)
      // Issue #39: Lock purchase row with FOR UPDATE to prevent race conditions
      const [currentPurchase] = await tx
        .select()
        .from(purchases)
        .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
        .for('update')

      // Station 1.9, K6: the invoice is a row of a branch, so the branch it
      // carries has to be inside the scope of the person before it is written.
      assertRowFoundInScope(scopeOf(session), currentPurchase)

      if (!currentPurchase) {
        return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
      }

      if (expectedUpdatedAt) {
        const clientTime = new Date(expectedUpdatedAt).getTime()
        const serverTime = currentPurchase.updatedAt ? new Date(currentPurchase.updatedAt).getTime() : 0
        if (serverTime > clientTime) {
          return { error: NextResponse.json({
            error: 'This record was modified by another user. Please refresh and try again.',
            code: 'CONFLICT'
          }, { status: 409 }) }
        }
      }

      if (currentPurchase.status !== 'draft') {
        return { error: NextResponse.json({ error: 'Only draft purchases can be submitted' }, { status: 400 }) }
      }

      check(!currentPurchase.purchaseOrderId || linked)
      await parents(tx, session.user.tenantId, session.user.id, currentPurchase.supplierId)
      // Station 1.8: the movements of this submission come from the stock
      // location that receives the goods, and that stock location has to sit
      // on the branch of the invoice itself.
      let submissionBranchId: string | null = currentPurchase.branchId
      try {
        if (currentPurchase.warehouseId) {
          const warehouseBranchId = await branchOfWarehouse(
            tx,
            session.user.tenantId,
            currentPurchase.warehouseId
          )
          assertStampsAgree(
            currentPurchase.branchId,
            warehouseBranchId,
            'The stock location of this invoice is on another branch than the invoice itself.'
          )
          submissionBranchId = currentPurchase.branchId
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }

      if (linked) {
        check(!Object.keys(itemSerials).length && (!supplierId || supplierId === currentPurchase.supplierId)
          && (!warehouseId || warehouseId === currentPurchase.warehouseId))
        const data = await submitLinked(tx, scopeOf(session), linked, session.user.id, currency)
        return { data, tenantId: session.user.tenantId, userId: session.user.id, supplierId: data.supplierId }
      }

      // Recalculate totals from items (dual mode: template or manual flat tax)
      const purchaseItemsList = await tx
        .select()
        .from(purchaseItems)
        .where(and(eq(purchaseItems.purchaseId, id), eq(purchaseItems.tenantId, session.user.tenantId)))
        .orderBy(purchaseItems.id).for('update')

      // Salon 4.2: services carry no stock.
      const purchasedItemIds = purchaseItemsList
        .map((item) => item.itemId)
        .filter((value): value is string => Boolean(value))

      const serviceItems = await findServiceItems(tx, session.user.tenantId, purchasedItemIds)
      if (serviceItems.length > 0) {
        return { error: NextResponse.json(serviceItemResponse(
          `A purchase cannot put a service into the stock: ${serviceItems.map((item) => item.name).join(', ')}.`
        ), { status: 400 }) }
      }

      // Try template-based tax calculation
      const lineItems = purchaseItemsList.map(item => ({
        itemId: item.itemId,
        lineTotal: commercial(item, item.quantity, currency),
      }))
      const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'purchase', result: 'exact' })

      const { tenantId, id: actor } = session.user
      const direct = purchaseItemsList.map((line, index) => {
        historical(line)
        const tax = taxResult.perItemTax[index]
        const serialNumbers = (itemSerials[line.id] || (line.itemId && itemSerials[line.itemId]) || '')
          .split(/[,\n]/).flatMap(parseSerialNumberInput)
        const value = basis(commercial(line, line.quantity, currency), currency,
          tax.taxTemplateId != null ? tax.taxAmount : line.tax, tax.taxBreakdown)
        return { itemId: line.itemId, purchaseItemId: line.id, quantity: line.baseQuantity ?? line.quantity, value, serialNumbers }
      })
      const { subtotal, taxAmount, total, taxBreakdown } = totals(direct.map(row => row.value), currency)
      const structured = purchaseItemsList.some(l => l.itemUnitId)
      if (currentPurchase.warehouseId && structured) {
        const site = { ...currentPurchase, warehouseId: currentPurchase.warehouseId }
        const locks = await prepareStock(tx, client, site, purchasedItemIds, direct.flatMap(l => l.serialNumbers), [])
        const posted = direct.filter(l => l.itemId && locks.catalogue.get(l.itemId)?.trackStock)
        for (const line of direct) {
          const amounts = totals([line.value], currency)
          await tx.update(purchaseItems).set({ stockPosted: posted.includes(line), allocatedComponents: line.value,
            total: line.value.total, taxAmount: amounts.taxAmount, taxBreakdown: amounts.taxBreakdown }).where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.id, line.purchaseItemId)))
        }
        await postStock(tx, scopeOf(session), site, locks, posted, id, currentPurchase.purchaseNo, actor)
        await supplierCosts(tx, tenantId, currentPurchase.supplierId, id, direct)
      }
      // Update supplier balance with audit trail (increase what we owe them)
      if (currentPurchase.supplierId && compareMoney(total, '0', currency) > 0) {
        // Get current supplier balance BEFORE update
        const [currentSupplier] = await tx
          .select({ balance: suppliers.balance })
          .from(suppliers)
          .where(and(eq(suppliers.id, currentPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
          .for('update')

        const previousBalanceStr = currentSupplier?.balance || '0'
        const totalStr = moneyText(total, currency)
        const newBalanceStr = addMoney(previousBalanceStr, totalStr, currency)

        await tx.update(suppliers)
          .set({ balance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }) })
          .where(and(eq(suppliers.id, currentPurchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))

        // Create audit record
        await tx.insert(supplierBalanceAudit).values({
          tenantId: session.user.tenantId,
          supplierId: currentPurchase.supplierId,
          type: 'purchase',
          amount: toDbAmount(totalStr, currency, { integerDigits: 11 }),
          previousBalance: toDbAmount(previousBalanceStr, currency, { integerDigits: 11 }),
          newBalance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
          referenceType: 'purchase',
          referenceId: currentPurchase.id,
          notes: `Purchase ${currentPurchase.purchaseNo} submitted`,
          createdBy: session.user.id,
        })
      }

      // Update warehouse stock for each item
      const effectiveWarehouseId = currentPurchase.warehouseId
      if (effectiveWarehouseId && !structured) {
        for (const item of purchaseItemsList) {
          if (item.itemId) {
            const qty = parseFloat(item.quantity)

            // Issue #68: Lock stock row with FOR UPDATE before updating
            const [existingStock] = await tx
              .select()
              .from(warehouseStock)
              .where(and(
                eq(warehouseStock.tenantId, session.user.tenantId),
                eq(warehouseStock.warehouseId, effectiveWarehouseId),
                eq(warehouseStock.itemId, item.itemId)
              ))
              .for('update')

            if (existingStock) {
              await tx.update(warehouseStock)
                .set({
                  currentStock: sql`${warehouseStock.currentStock} + ${qty}`,
                  updatedAt: new Date(),
                })
                .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session.user.tenantId)))
            } else {
              await tx.insert(warehouseStock).values({
                tenantId: session.user.tenantId,
                warehouseId: effectiveWarehouseId,
                itemId: item.itemId,
                currentStock: qty.toString(),
              })
            }

            // Create stock movement record
            // Station 1.9, K6: the movement lands in the branch of its own
            // stock location, so that branch has to be inside the scope of the
            // person.
            requireBranchAccess(scopeOf(session), submissionBranchId)

            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId: session.user.tenantId,
              warehouseId: effectiveWarehouseId,
              itemId: item.itemId,
              type: 'in',
              quantity: qty.toString(),
              // Station 1.8: the movement carries the branch of its own stock
              // location.
              branchId: submissionBranchId,
              notes: `Purchase Invoice ${currentPurchase.purchaseNo} submitted`,
              referenceType: 'purchase',
              referenceId: currentPurchase.id,
              createdBy: session.user.id,
            }))

            // Serial number tracking: create serial numbers for serialized items
            const [itemRecord] = await tx.select({ trackSerialNumbers: itemsTable.trackSerialNumbers })
              .from(itemsTable)
              .where(and(eq(itemsTable.id, item.itemId), eq(itemsTable.tenantId, session.user.tenantId)))
              .limit(1)

            if (itemRecord?.trackSerialNumbers && itemSerials[item.itemId]) {
              const parsedSerials = parseSerialNumberInput(itemSerials[item.itemId])

              if (parsedSerials.length > 0) {
                // Check for duplicates
                const duplicates = await checkDuplicateSerials(scopeOf(session), tx, item.itemId, parsedSerials)
                if (duplicates.length > 0) {
                  throw new Error(`DUPLICATE_SERIALS:Duplicate serial numbers for ${item.itemName || item.itemId}: ${duplicates.join(', ')}`)
                }

                // Create serial number records
                const serialValues = parsedSerials.map(sn => ({
                  tenantId: session.user.tenantId,
                  itemId: item.itemId!,
                  serialNumber: sn,
                  status: 'available' as const,
                  warehouseId: effectiveWarehouseId,
                  createdBy: session.user.id,
                }))

                const created = await tx.insert(itemSerialNumbers).values(serialValues).returning()

                // Create movement records
                const movementValues = created.map(sn => ({
                  tenantId: session.user.tenantId,
                  serialNumberId: sn.id,
                  fromStatus: null as null,
                  toStatus: 'available' as const,
                  fromWarehouseId: null as null,
                  toWarehouseId: effectiveWarehouseId,
                  referenceType: 'purchase',
                  referenceId: currentPurchase.id,
                  changedBy: session.user.id,
                  notes: `Purchase ${currentPurchase.purchaseNo}`,
                }))

                if (movementValues.length > 0) {
                  await tx.insert(serialNumberMovements).values(movementValues)
                }
              }
            }

            // Fix #3: Update item costPrice using weighted average
            // Use old stock from warehouseStock (read before increment above)
            const [currentItem] = await tx
              .select({ costPrice: itemsTable.costPrice })
              .from(itemsTable)
              .where(and(eq(itemsTable.id, item.itemId), eq(itemsTable.tenantId, session.user.tenantId)))
              .for('update')

            if (currentItem) {
              const oldCostPrice = parseFloat(currentItem.costPrice || '0')
              const newPurchasePrice = parseFloat(item.unitPrice)
              const oldStock = existingStock ? parseFloat(existingStock.currentStock) : 0
              // Weighted average: (oldCost * oldStock + newCost * newQty) / (oldStock + newQty)
              const totalStock = oldStock + qty
              const totalValue = moneyNumber(((oldCostPrice * oldStock) + (newPurchasePrice * qty)), currency)
              const weightedAvgCost = totalStock > 0
                ? moneyNumber(totalValue / totalStock, currency)
                : newPurchasePrice

              await tx.update(itemsTable)
                .set({ costPrice: weightedAvgCost.toString() })
                .where(and(eq(itemsTable.id, item.itemId), eq(itemsTable.tenantId, session.user.tenantId)))

              // Log cost change history
              await tx.insert(itemCostHistory).values({
                tenantId: session.user.tenantId,
                itemId: item.itemId,
                supplierId: currentPurchase.supplierId,
                source: 'purchase',
                previousCostPrice: oldCostPrice.toString(),
                newCostPrice: weightedAvgCost.toString(),
                purchasePrice: item.unitPrice,
                quantity: item.quantity,
                stockBefore: oldStock.toString(),
                stockAfter: totalStock.toString(),
                referenceId: currentPurchase.id,
                referenceNo: currentPurchase.purchaseNo,
                createdBy: session.user.id,
              })

              // Upsert item-supplier cost record
              if (currentPurchase.supplierId) {
                const [existingSupplierCost] = await tx
                  .select()
                  .from(itemSupplierCosts)
                  .where(and(
                    eq(itemSupplierCosts.tenantId, session.user.tenantId),
                    eq(itemSupplierCosts.itemId, item.itemId),
                    eq(itemSupplierCosts.supplierId, currentPurchase.supplierId)
                  ))

                if (existingSupplierCost) {
                  await tx.update(itemSupplierCosts)
                    .set({
                      lastCostPrice: item.unitPrice,
                      lastPurchaseDate: new Date(),
                      lastPurchaseId: currentPurchase.id,
                      totalPurchasedQty: sql`${itemSupplierCosts.totalPurchasedQty} + ${qty}`,
                      updatedAt: new Date(),
                    })
                    .where(and(eq(itemSupplierCosts.id, existingSupplierCost.id), eq(itemSupplierCosts.tenantId, session.user.tenantId)))
                } else {
                  await tx.insert(itemSupplierCosts).values({
                    tenantId: session.user.tenantId,
                    itemId: item.itemId,
                    supplierId: currentPurchase.supplierId,
                    lastCostPrice: item.unitPrice,
                    lastPurchaseDate: new Date(),
                    lastPurchaseId: currentPurchase.id,
                    totalPurchasedQty: qty.toString(),
                  })
                }
              }
            }
          }
        }
      }

      // Update purchase status to pending and set recalculated totals
      const [updated] = await tx.update(purchases)
        .set({
          status: 'pending',
          subtotal: toDbAmount(moneyText(subtotal, currency), currency, { integerDigits: 11 }),
          taxAmount: toDbAmount(moneyText(taxAmount, currency), currency, { integerDigits: 11 }),
          taxBreakdown,
          total: toDbAmount(moneyText(total, currency), currency, { integerDigits: 11 }),
          updatedAt: new Date(),
        })
        .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
        .returning()

      // Auto-post to General Ledger
      await postPurchaseToGL(tx, session.user.tenantId, {
        purchaseId: currentPurchase.id,
        invoiceNumber: currentPurchase.purchaseNo,
        purchaseDate: new Date().toISOString().split('T')[0],
        subtotal,
        tax: taxAmount,
        taxBreakdown: taxBreakdown ?? undefined,
        discount: 0,
        total,
        amountPaid: 0,
        supplierId: currentPurchase.supplierId || null,
        costCenterId: currentPurchase.costCenterId || null,
      })

      return { data: updated, tenantId: session.user.tenantId, userId: session.user.id, supplierId: currentPurchase.supplierId }
    })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.startsWith('DUPLICATE_SERIALS:')) {
        return NextResponse.json({ error: message.replace('DUPLICATE_SERIALS:', '') }, { status: 400 })
      }
      throw err
    }

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    logAndBroadcast(result.tenantId, 'purchase', 'updated', id, {
      userId: result.userId,
      activityAction: 'submit',
      entityName: result.data.purchaseNo,
      description: `Submitted ${result.data.purchaseNo}`,
      branchIds: [result.data.branchId],
    })
    if (result.supplierId) {
      logAndBroadcast(result.tenantId, 'supplier', 'updated', result.supplierId, { userId: result.userId })
    }
    if (result.data.purchaseOrderId) {
      logAndBroadcast(result.tenantId, 'purchase-order', 'updated', result.data.purchaseOrderId, { branchIds: [result.data.branchId] })
    } else logAndBroadcast(result.tenantId, 'warehouse-stock', 'updated', 'bulk', { userId: result.userId, branchIds: [result.data.branchId] })

    return NextResponse.json(result.data)
  }

  // Non-cancellation, non-submit update (editing draft)
  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Lock the invoice, so a submit or a cancellation cannot race with this
    // edit.
    const [currentPurchase] = await tx
      .select()
      .from(purchases)
      .where(and(
        eq(purchases.id, id),
        eq(purchases.tenantId, session.user.tenantId)
      ))
      .for('update')

    // Station 1.9, K6: the invoice is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), currentPurchase)

    if (!currentPurchase) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    if (expectedUpdatedAt) {
      const clientTime = new Date(expectedUpdatedAt).getTime()
      const serverTime = currentPurchase.updatedAt ? new Date(currentPurchase.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return { error: NextResponse.json({
          error: 'This record was modified by another user. Please refresh and try again.',
          code: 'CONFLICT'
        }, { status: 409 }) }
      }
    }

    if (currentPurchase.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Only draft purchases can be edited' }, { status: 400 }) }
    }

    if (currentPurchase.purchaseOrderId) check((!supplierId || supplierId === currentPurchase.supplierId) &&
      (!warehouseId || warehouseId === currentPurchase.warehouseId))
    if (supplierId) await parents(tx, session.user.tenantId, session.user.id, supplierId)
    if (costCenterId) {
      const [center] = await tx.select().from(costCenters).where(and(eq(costCenters.tenantId, session.user.tenantId),
        eq(costCenters.id, costCenterId)))
      check(center)
    }
    // Station 1.8: a stock location may only be replaced by one on the
    // branch of the invoice itself. A draft cannot be moved to another
    // branch either: the invoice keeps the site it was stamped with.
    if (warehouseId !== undefined && warehouseId !== currentPurchase.warehouseId) {
      try {
        const warehouseBranchId = await branchOfWarehouse(
          tx,
          session.user.tenantId,
          warehouseId
        )
        assertStampsAgree(
          currentPurchase.branchId,
          warehouseBranchId,
          'The stock location of this invoice belongs to another branch than the invoice itself.'
        )
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() }
    if (supplierId !== undefined) updateData.supplierId = supplierId
    if (warehouseId !== undefined) updateData.warehouseId = warehouseId
    if (supplierInvoiceNo !== undefined) updateData.supplierInvoiceNo = supplierInvoiceNo || null
    if (supplierBillDate !== undefined) updateData.supplierBillDate = supplierBillDate || null
    if (paymentTerm !== undefined) updateData.paymentTerm = paymentTerm || 'cash'
    if (notes !== undefined) updateData.notes = notes || null
    if (tags !== undefined) updateData.tags = tags.length > 0 ? JSON.stringify(tags) : null
    if (costCenterId !== undefined) updateData.costCenterId = costCenterId || null

    const [updated] = await tx.update(purchases)
      .set(updateData)
      .where(and(
        eq(purchases.id, id),
        eq(purchases.tenantId, session.user.tenantId)
      ))
      .returning()

    // Build change description
    const changes: string[] = []
    if (supplierId !== undefined && supplierId !== currentPurchase.supplierId) {
      changes.push('supplier changed')
    }
    if (warehouseId !== undefined && warehouseId !== currentPurchase.warehouseId) {
      changes.push('warehouse changed')
    }
    if (supplierInvoiceNo !== undefined && supplierInvoiceNo !== currentPurchase.supplierInvoiceNo) {
      changes.push('supplier invoice # updated')
    }
    if (supplierBillDate !== undefined && supplierBillDate !== currentPurchase.supplierBillDate) {
      changes.push('bill date changed')
    }
    if (notes !== undefined && notes !== currentPurchase.notes) {
      changes.push('notes updated')
    }
    if (tags !== undefined) {
      changes.push('tags updated')
    }
    if (costCenterId !== undefined && costCenterId !== currentPurchase.costCenterId) {
      changes.push('cost center changed')
    }
    if (changesSummary) {
      changes.push(changesSummary)
    }

    const description = changes.length > 0
      ? `${updated.purchaseNo}: ${changes.join(', ')}`
      : `Saved ${updated.purchaseNo}`

    return { data: updated, tenantId: session.user.tenantId, userId: session.user.id, description, purchaseNo: updated.purchaseNo }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  logAndBroadcast(result.tenantId, 'purchase', 'updated', id, {
    userId: result.userId,
    entityName: result.purchaseNo,
    description: result.description,
    branchIds: [result.data.branchId],
  })
  return NextResponse.json(result.data)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // invoice is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/purchases/[id]', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// DELETE purchase
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const id = paramsParsed.data.id.toLowerCase()

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Get current purchase with lock (RLS filters by tenant)
    const [currentPurchase] = await tx
      .select()
      .from(purchases)
      .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
      .for('update')

    // Station 1.9, K6: the invoice is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), currentPurchase)

    if (!currentPurchase) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    if (currentPurchase.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Only draft purchases can be deleted. Cancel the purchase instead.' }, { status: 400 }) }
    }

    if (compareMoney(currentPurchase.paidAmount, '0', currency) > 0) {
      return { error: NextResponse.json({ error: 'Cannot delete purchase with payments. Cancel the purchase instead.' }, { status: 400 }) }
    }

    const draftItems = await tx
      .select()
      .from(purchaseItems)
      .where(and(eq(purchaseItems.purchaseId, id), eq(purchaseItems.tenantId, session.user.tenantId)))
      .orderBy(purchaseItems.id)
      .for('update')

    const itemIds = draftItems.map((line) => line.id)
    const refuseNonStandalone = () => ({
      error: NextResponse.json({ error: 'Only standalone unposted draft purchases can be deleted. Cancel the purchase instead.' }, { status: 400 }),
    })

    if (
      currentPurchase.purchaseOrderId != null
      || currentPurchase.poCommandId != null
      || currentPurchase.isReturn
      || currentPurchase.returnAgainst != null
    ) {
      return refuseNonStandalone()
    }

    if (draftItems.some((line) =>
      line.stockPosted === true
      || line.purchaseOrderItemId != null
      || line.purchaseReceiptItemId != null
      || line.allocatedComponents != null
    )) {
      return refuseNonStandalone()
    }

    const tenantId = session.user.tenantId

    const [payment] = await tx
      .select({ id: purchasePayments.id })
      .from(purchasePayments)
      .where(and(eq(purchasePayments.tenantId, tenantId), eq(purchasePayments.purchaseId, id)))
      .limit(1)
    if (payment) return refuseNonStandalone()

    const [movement] = await tx
      .select({ id: stockMovements.id })
      .from(stockMovements)
      .where(and(
        eq(stockMovements.tenantId, tenantId),
        itemIds.length > 0
          ? or(
              and(eq(stockMovements.referenceType, 'purchase'), eq(stockMovements.referenceId, id)),
              inArray(stockMovements.purchaseItemId, itemIds),
            )
          : and(eq(stockMovements.referenceType, 'purchase'), eq(stockMovements.referenceId, id)),
      ))
      .limit(1)
    if (movement) return refuseNonStandalone()

    const [cost] = await tx
      .select({ id: itemCostHistory.id })
      .from(itemCostHistory)
      .where(and(
        eq(itemCostHistory.tenantId, tenantId),
        itemIds.length > 0
          ? or(eq(itemCostHistory.referenceId, id), inArray(itemCostHistory.purchaseItemId, itemIds))
          : eq(itemCostHistory.referenceId, id),
      ))
      .limit(1)
    if (cost) return refuseNonStandalone()

    const [serialMovement] = await tx
      .select({ id: serialNumberMovements.id })
      .from(serialNumberMovements)
      .where(and(
        eq(serialNumberMovements.tenantId, tenantId),
        itemIds.length > 0
          ? or(
              and(eq(serialNumberMovements.referenceType, 'purchase'), eq(serialNumberMovements.referenceId, id)),
              inArray(serialNumberMovements.purchaseItemId, itemIds),
            )
          : and(eq(serialNumberMovements.referenceType, 'purchase'), eq(serialNumberMovements.referenceId, id)),
      ))
      .limit(1)
    if (serialMovement) return refuseNonStandalone()

    const [audit] = await tx
      .select({ id: supplierBalanceAudit.id })
      .from(supplierBalanceAudit)
      .where(and(
        eq(supplierBalanceAudit.tenantId, tenantId),
        eq(supplierBalanceAudit.referenceType, 'purchase'),
        eq(supplierBalanceAudit.referenceId, id),
      ))
      .limit(1)
    if (audit) return refuseNonStandalone()

    const [glEntry] = await tx
      .select({ id: glEntries.id })
      .from(glEntries)
      .where(and(
        eq(glEntries.tenantId, tenantId),
        eq(glEntries.voucherType, 'purchase'),
        eq(glEntries.voucherId, id),
      ))
      .limit(1)
    if (glEntry) return refuseNonStandalone()

    const [childPurchase] = await tx
      .select({ id: purchases.id })
      .from(purchases)
      .where(and(
        eq(purchases.tenantId, tenantId),
        eq(purchases.returnAgainst, id),
      ))
      .limit(1)
    if (childPurchase) return refuseNonStandalone()

    const [supplierCost] = await tx
      .select({ id: itemSupplierCosts.id })
      .from(itemSupplierCosts)
      .where(and(
        eq(itemSupplierCosts.tenantId, tenantId),
        eq(itemSupplierCosts.lastPurchaseId, id),
      ))
      .limit(1)
    if (supplierCost) return refuseNonStandalone()

    // Delete items
    await tx.delete(purchaseItems)
      .where(and(eq(purchaseItems.purchaseId, id), eq(purchaseItems.tenantId, session.user.tenantId)))

    // Delete purchase
    await tx.delete(purchases)
      .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))

    return { data: { success: true }, tenantId: session.user.tenantId, branchId: currentPurchase.branchId }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  logAndBroadcast(result.tenantId, 'purchase', 'deleted', id, { branchIds: [result.branchId] })

  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
