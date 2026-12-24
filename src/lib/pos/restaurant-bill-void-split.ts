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
 * The replacement is written with the money the voided part already carries.
 * A void never prices the bill again: the catalogue, the tax templates and
 * the customer of the order may have changed since the invoice was issued,
 * and the money of an issued invoice is the money of that invoice. The
 * replacement therefore copies the stored amounts and the stored lines of the
 * voided part, and the fee of the delivery is allocated again among the live
 * parts of the bill.
 */
import { and, eq } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { restaurantBillPartLines, restaurantBillParts, restaurantOrders, sales } from '@/lib/db/schema'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import type { Bill } from './restaurant-bill'
import { allocateDeliveryFee, splitDeliveryFee, SplitError } from './restaurant-bill-split'
import { hasServiceSnapshot } from './restaurant-service-charge'
import {
  insertSplitParts, replacementPartId, splitAllocationDigest, type SplitPartPayload,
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

  // The money of the split is the money of its currency: the amounts of the
  // parts are stored in it, and the fee of the delivery is counted in it.
  const currency = order.splitCurrency
  if (!currency) throw new SplitError('SPLIT_CURRENCY')

  const lines = await db.select().from(restaurantBillPartLines).where(and(
    eq(restaurantBillPartLines.tenantId, tenantId), eq(restaurantBillPartLines.branchId, branchId),
    eq(restaurantBillPartLines.orderId, order.id), eq(restaurantBillPartLines.partId, partId),
  )).orderBy(restaurantBillPartLines.id)
  const invoices = await db.select({ part: sales.restaurantBillPartId, status: sales.status }).from(sales).where(and(
    eq(sales.tenantId, tenantId), eq(sales.branchId, branchId),
    eq(sales.restaurantOrderId, order.id), eq(sales.isReturn, false),
  ))
  const voidedParts = new Set(invoices.filter(row => row.status === 'void').map(row => row.part))

  // The fee of the delivery is counted once: every part that is not voided
  // keeps its own fee, and the fee of the voided part moves to the part that
  // replaces it.
  const fee = splitDeliveryFee(order)
  const issued = parts
    .filter(part => part.id !== partId && !voidedParts.has(part.id))
    .map(part => ({ deliveryFee: part.deliveryFee }))
  // The merchandise of the voided part is its total without the fee it
  // carried: the fee is allocated again, the rest of the money is kept.
  const [allocation] = allocateDeliveryFee(currency, fee, issued, [{
    total: voided.total, tipAmount: voided.tipAmount, deliveryFee: voided.deliveryFee,
  }], order.splitMode === 'equal')

  if (allocation.deliveryFee !== voided.deliveryFee) throw new SplitError('SPLIT_DELIVERY_FEE')
  const replacement: SplitPartPayload = {
    id, partNo: 0, mode: 'remaining',
    subtotal: voided.subtotal, discountAmount: voided.discountAmount, taxAmount: voided.taxAmount,
    tipAmount: voided.tipAmount, deliveryFee: allocation.deliveryFee, serviceAmount: voided.serviceAmount,
    total: allocation.total, allocatedTotal: allocation.total,
    lines: lines.map(line => ({
      restaurantOrderItemId: line.restaurantOrderItemId, quantityNumerator: line.quantityNumerator,
      quantityDenominator: line.quantityDenominator, postingQuantity: line.postingQuantity,
      grossAmount: line.grossAmount, discountAmount: line.discountAmount, taxAmount: line.taxAmount,
      taxBreakdown: line.taxBreakdown, total: line.total, allocatedCost: line.allocatedCost,
      serviceEligibleBase: line.serviceEligibleBase,
    })),
  }
  // The number of the voided part stays with it, so the replacement takes the
  // next free number of the bill.
  replacement.partNo = parts.reduce((highest, part) => Math.max(highest, part.partNo), 0) + 1
  await insertSplitParts(db, {
    tenantId, branchId, orderId: order.id, actor, currency, parts: [replacement], scope,
  })

  // The digest of the allocation is written again: the allocation of the bill
  // changed, so the client collects the new part with the new digest.
  await writeReplacementDigest(db, { tenantId, branchId, order, version, currency })

  return {
    partId: replacement.id, partNo: replacement.partNo,
    total: replacement.total, deliveryFee: replacement.deliveryFee,
  }
}

/**
 * Write the digest of the allocation of a bill whose parts changed.
 *
 * The digest is built from the stored rows of the bill: the parts, their
 * lines and the header of the order. A void never prices the bill again, so
 * the digest of the replacement carries the money the bill already carries.
 */
async function writeReplacementDigest(db: TenantDb, input: {
  tenantId: string
  branchId: string
  order: Bill
  version: string
  currency: string
}): Promise<void> {
  const { tenantId, branchId, order, version, currency } = input
  const storedParts = await db.select().from(restaurantBillParts).where(and(
    eq(restaurantBillParts.tenantId, tenantId), eq(restaurantBillParts.branchId, branchId),
    eq(restaurantBillParts.orderId, order.id),
  )).orderBy(restaurantBillParts.partNo)
  const storedLines = await db.select().from(restaurantBillPartLines).where(and(
    eq(restaurantBillPartLines.tenantId, tenantId), eq(restaurantBillPartLines.branchId, branchId),
    eq(restaurantBillPartLines.orderId, order.id),
  )).orderBy(restaurantBillPartLines.id)
  const tracked = hasServiceSnapshot(order)
  const digest = splitAllocationDigest({
    tenantId, branchId, orderId: order.id, operation: 'confirmed', version, edit: 'void-replacement',
    previousDigest: order.splitAllocationDigest, tableId: order.tableId, customerId: order.customerId,
    currency,
    // The sources and the header of the digest are the stored ones: the money
    // of the bill is the money the bill already carries.
    sources: storedLines.map(line => ({
      id: line.restaurantOrderItemId, partId: line.partId,
      quantityNumerator: line.quantityNumerator, quantityDenominator: line.quantityDenominator,
      postingQuantity: line.postingQuantity, grossAmount: line.grossAmount,
      discountAmount: line.discountAmount, taxAmount: line.taxAmount, total: line.total,
      ...(line.serviceEligibleBase != null ? { serviceEligibleBase: line.serviceEligibleBase } : {}),
    })),
    header: {
      subtotal: order.subtotal, discountAmount: order.discountAmount, taxAmount: order.taxAmount,
      total: order.total, tipAmount: order.tipAmount,
      ...(tracked ? {
        servicePolicyRevision: order.servicePolicyRevision, serviceRateBps: order.serviceRateBps,
        serviceBase: order.serviceBase, serviceAmount: order.serviceAmount, serviceCurrency: order.serviceCurrency,
      } : {}),
    },
    ...(tracked ? { service: {
      policyRevision: order.servicePolicyRevision, rateBps: order.serviceRateBps,
      base: order.serviceBase, amount: order.serviceAmount, currency: order.serviceCurrency,
      removed: order.serviceRemovedAt !== null && order.serviceRemovalId !== null,
      removalId: order.serviceRemovalId,
    } } : {}),
    tip: order.tipAmount,
    parts: storedParts.map(part => ({
      partNo: part.partNo, mode: part.mode, subtotal: part.subtotal, discountAmount: part.discountAmount,
      taxAmount: part.taxAmount, tipAmount: part.tipAmount, deliveryFee: part.deliveryFee,
      ...(part.serviceAmount != null ? { serviceAmount: part.serviceAmount } : {}), total: part.total,
      allocatedTotal: part.total,
      lines: storedLines.filter(line => line.partId === part.id).map(line => ({
        restaurantOrderItemId: line.restaurantOrderItemId, quantityNumerator: line.quantityNumerator,
        quantityDenominator: line.quantityDenominator, postingQuantity: line.postingQuantity,
        grossAmount: line.grossAmount, discountAmount: line.discountAmount, taxAmount: line.taxAmount,
        total: line.total, allocatedCost: line.allocatedCost, taxBreakdown: line.taxBreakdown,
        ...(line.serviceEligibleBase != null ? { serviceEligibleBase: line.serviceEligibleBase } : {}),
      })),
    })),
    discountType: order.discountType, discountValue: order.discountValue, discountReason: order.discountReason,
  })
  await db.update(restaurantOrders).set({ splitAllocationDigest: digest }).where(and(
    eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, order.id),
    eq(restaurantOrders.branchId, branchId),
  ))
}
