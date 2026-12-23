import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseOrders, purchaseReceipts, purchaseReceiptItems, users, items as itemsTable } from '@/lib/db/schema'
import { and, getTableColumns, eq, desc } from 'drizzle-orm'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET - List all purchase receipts (GRN) for a purchase order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Station 1.9b, disposition P: the receipts are the children of the order,
    // so the parent is checked first and a hidden parent answers like a
    // missing one.
    const [order] = await db
      .select({ id: purchaseOrders.id, branchId: purchaseOrders.branchId })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id)))

    if (!visibleRow(scopeOf(session), order)) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    const receipts = await db
      .select({
        id: purchaseReceipts.id,
        receiptNo: purchaseReceipts.receiptNo,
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
      })
      .from(purchaseReceipts)
      .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(purchaseReceipts.receivedBy, users.id)))
      .where(and(eq(purchaseReceipts.tenantId, session.user.tenantId), eq(purchaseReceipts.purchaseOrderId, id)))
      .orderBy(desc(purchaseReceipts.createdAt))

    // Fetch items for each receipt
    const receiptsWithItems = await Promise.all(
      receipts.map(async (receipt) => {
        const items = await db
          .select({
            ...getTableColumns(purchaseReceiptItems),
            itemId: purchaseReceiptItems.itemId,
            itemName: purchaseReceiptItems.itemName,
            itemSku: itemsTable.sku,
            itemBarcode: itemsTable.barcode,
            itemOemPartNumber: itemsTable.oemPartNumber,
            itemPluCode: itemsTable.pluCode,
            quantityReceived: purchaseReceiptItems.quantityReceived,
            quantityAccepted: purchaseReceiptItems.quantityAccepted,
            quantityRejected: purchaseReceiptItems.quantityRejected,
            rejectionReason: purchaseReceiptItems.rejectionReason,
            notes: purchaseReceiptItems.notes,
          })
          .from(purchaseReceiptItems)
          .leftJoin(itemsTable, and(eq(itemsTable.tenantId, session.user.tenantId), eq(purchaseReceiptItems.itemId, itemsTable.id)))
          .where(and(eq(purchaseReceiptItems.tenantId, session.user.tenantId), eq(purchaseReceiptItems.receiptId, receipt.id)))

        const totalQtyReceived = items.reduce((sum, i) => sum + parseFloat(i.quantityReceived), 0)

        return {
          ...receipt,
          items,
          totalItems: items.length,
          totalQtyReceived,
        }
      })
    )

    return { data: receiptsWithItems }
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
