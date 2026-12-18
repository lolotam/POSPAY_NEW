/**
 * The part that replaces a voided delivery part.
 *
 * A paid delivery part is voided when its invoice is voided. The void leaves
 * the part in the history of the bill: it is settled and void, it is never
 * unsettled again and it never gets a second invoice (the unique index
 * `sale_split_original` forbids one).
 *
 * The amount of the voided part is still owed by the customer, so the void
 * writes ONE new part for it in the same transaction: the part carries the
 * amount of the voided part, the fee of the delivery of the voided part moves
 * to it, and the digest of the allocation is written again, so the new part
 * can be collected like any other part of the bill.
 *
 * The replacement is written with the "remaining" allocation of the split
 * route: the residual of the lines of the voided part, allocated to one part.
 */
import { and, eq } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { restaurantBillPartLines, restaurantBillParts, restaurantOrders, sales } from '@/lib/db/schema'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { priceBill, type Bill } from './restaurant-bill'
import { SplitError } from './restaurant-bill-split'
import {
  allocateRemainingPart, insertSplitParts, replacementPartId, splitAllocationDigest, splitBillSources,
  type SplitPartPayload,
} from './restaurant-bill-split-apply'

/** The part that took the place of the voided part. */
export interface VoidedSplitPartReplacement {
  partId: string
  partNo: number
  total: string
  deliveryFee: string
}

/**
 * Write the part that replaces a voided part of a delivery bill.
 *
 * The call runs inside the transaction of the void. The rows of the parts of
 * the bill are locked, so a retry of the void finds the part it already wrote
 * instead of writing a second one: the identity of the replacement is derived
 * from the voided invoice.
 *
 * The function returns null when the order is not a split of a bill, or when
 * the invoice does not belong to a part of the order.
 */
export async function replaceVoidedSplitPart(
  db: TenantDb,
  input: {
    tenantId: string
    branchId: string
    order: Bill
    /** The invoice that was voided. */
    saleId: string
    /** The part the voided invoice carried. */
    partId: string
    actor: string
    /** The version of the order the void wrote. */
    version: string
    scope: BranchScope
  },
): Promise<VoidedSplitPartReplacement | null> {
  const { tenantId, branchId, order, saleId, partId, actor, version, scope } = input
  requireBranchAccess(scope, branchId)
  if (!order.splitMode) return null

  const parts = await db.select().from(restaurantBillParts).where(and(
    eq(restaurantBillParts.tenantId, tenantId), eq(restaurantBillParts.branchId, branchId),
    eq(restaurantBillParts.orderId, order.id),
  )).orderBy(restaurantBillParts.partNo).for('update')
  const voided = parts.find(part => part.id === partId)
  if (!voided) return null

  const id = replacementPartId(tenantId, saleId)
  const existing = parts.find(part => part.id === id)
  if (existing) {
    // An earlier void of the same invoice already wrote the replacement: a
    // retry never writes a second part.
    return {
      partId: existing.id, partNo: existing.partNo,
      total: existing.total, deliveryFee: existing.deliveryFee,
    }
  }

  const lines = await db.select().from(restaurantBillPartLines).where(and(
    eq(restaurantBillPartLines.tenantId, tenantId), eq(restaurantBillPartLines.branchId, branchId),
    eq(restaurantBillPartLines.orderId, order.id), eq(restaurantBillPartLines.partId, partId),
  ))
  const invoices = await db.select({ part: sales.restaurantBillPartId, status: sales.status }).from(sales).where(and(
    eq(sales.tenantId, tenantId), eq(sales.branchId, branchId),
    eq(sales.restaurantOrderId, order.id), eq(sales.isReturn, false),
  ))
  const voidedParts = new Set(invoices.filter(row => row.status === 'void').map(row => row.part))

  const priced = await priceBill(db, order)
  const sources = await splitBillSources(db, order, priced)
  const fee = order.orderType === 'delivery' ? order.deliveryFee ?? '0' : '0'
  // The fee of the delivery is counted once: every part that is not voided
  // keeps its own fee, and the fee of the voided part moves to the part that
  // replaces it.
  const issued = parts
    .filter(part => part.id !== partId && !voidedParts.has(part.id))
    .map(part => ({ deliveryFee: part.deliveryFee }))

  let replacement: SplitPartPayload
  try {
    replacement = allocateRemainingPart({
      currency: priced.currency, sources, lines, tip: voided.tipAmount, fee, issued,
      equal: order.splitMode === 'equal',
    })
  } catch (error) {
    if (!(error instanceof SplitError)) throw error
    // A split that carries a gift card cannot be allocated a second time (the
    // card is whole), so the replacement carries the numbers the voided part
    // already carries: the amount of the bill stays the same either way.
    replacement = {
      id: '', partNo: 0, mode: 'remaining',
      subtotal: voided.subtotal, discountAmount: voided.discountAmount, taxAmount: voided.taxAmount,
      tipAmount: voided.tipAmount, deliveryFee: voided.deliveryFee, total: voided.total,
      allocatedTotal: voided.total,
      lines: lines.map(line => ({
        restaurantOrderItemId: line.restaurantOrderItemId, quantityNumerator: line.quantityNumerator,
        quantityDenominator: line.quantityDenominator, postingQuantity: line.postingQuantity,
        grossAmount: line.grossAmount, discountAmount: line.discountAmount, taxAmount: line.taxAmount,
        taxBreakdown: line.taxBreakdown, total: line.total, allocatedCost: line.allocatedCost,
      })),
    }
  }
  // The number of the voided part stays with it, so the replacement takes the
  // next free number of the bill.
  replacement.id = id
  replacement.partNo = parts.reduce((highest, part) => Math.max(highest, part.partNo), 0) + 1
  replacement.mode = 'remaining'
  await insertSplitParts(db, {
    tenantId, branchId, orderId: order.id, actor, currency: priced.currency, parts: [replacement], scope,
  })

  // The digest of the allocation is written again: the allocation of the bill
  // changed, so the client collects the new part with the new digest.
  const storedParts = await db.select().from(restaurantBillParts).where(and(
    eq(restaurantBillParts.tenantId, tenantId), eq(restaurantBillParts.branchId, branchId),
    eq(restaurantBillParts.orderId, order.id),
  )).orderBy(restaurantBillParts.partNo)
  const storedLines = await db.select().from(restaurantBillPartLines).where(and(
    eq(restaurantBillPartLines.tenantId, tenantId), eq(restaurantBillPartLines.branchId, branchId),
    eq(restaurantBillPartLines.orderId, order.id),
  ))
  const digest = splitAllocationDigest({
    tenantId, branchId, orderId: order.id, operation: 'confirmed', version, edit: 'void-replacement',
    previousDigest: order.splitAllocationDigest, tableId: order.tableId, customerId: order.customerId,
    currency: priced.currency, sources, header: priced.header, tip: order.tipAmount,
    parts: storedParts.map(part => ({
      partNo: part.partNo, mode: part.mode, subtotal: part.subtotal, discountAmount: part.discountAmount,
      taxAmount: part.taxAmount, tipAmount: part.tipAmount, deliveryFee: part.deliveryFee, total: part.total,
      allocatedTotal: part.total,
      lines: storedLines.filter(line => line.partId === part.id).map(line => ({
        restaurantOrderItemId: line.restaurantOrderItemId, quantityNumerator: line.quantityNumerator,
        quantityDenominator: line.quantityDenominator, postingQuantity: line.postingQuantity,
        grossAmount: line.grossAmount, discountAmount: line.discountAmount, taxAmount: line.taxAmount,
        total: line.total, allocatedCost: line.allocatedCost, taxBreakdown: line.taxBreakdown,
      })),
    })),
    discountType: order.discountType, discountValue: order.discountValue, discountReason: order.discountReason,
  })
  await db.update(restaurantOrders).set({ splitAllocationDigest: digest }).where(and(
    eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, order.id),
    eq(restaurantOrders.branchId, branchId),
  ))

  return {
    partId: replacement.id, partNo: replacement.partNo,
    total: replacement.total, deliveryFee: replacement.deliveryFee,
  }
}
