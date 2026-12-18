/**
 * The shared writes of the split of a restaurant bill.
 *
 * The split route and the void of a paid delivery part write the same rows:
 * the parts of the bill, their lines and the digest of the allocation. The
 * code lives here so that both paths hold the same invariants:
 *
 * - the parts of a bill add up to the bill, and the fee of a delivery is
 *   counted once,
 * - the digest of the allocation changes whenever the allocation changes,
 * - the lines of a part are valid lines of the order the part belongs to.
 *
 * The allocation of a part is the one of the split route: the residual of the
 * lines that are not settled yet, allocated with the "remaining" code of
 * `restaurant-bill-split.ts` (one part that carries the rest of the bill).
 */
import { and, eq, inArray } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import type { TenantDb } from '@/lib/db/tenant-context'
import { items, restaurantBillPartLines, restaurantBillParts } from '@/lib/db/schema'
import { restaurantBillPartInsert, restaurantBillPartLineInsert } from '@/lib/branches/inserts'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import { aggregateTaxBreakdownForCurrency, type TaxBreakdownJson } from '@/lib/utils/tax-template'
import { hashRequest } from '@/lib/idempotency'
import { mulMoney } from '@/lib/money'
import { priceBill, refuse, type Bill } from './restaurant-bill'
import {
  allocateBill, allocateDeliveryFee, residualSources, type ResidualLine, type SplitSource,
} from './restaurant-bill-split'

/** The priced bill of an order: the lines of the order with their money. */
export type SplitPricedBill = Awaited<ReturnType<typeof priceBill>>

/** A source of a split: a line of the bill with the money that belongs to it. */
export type SplitBillSource = SplitSource & { itemId: string | null }

/**
 * The sources of a split: the lines of the bill with the money of every line.
 *
 * The split route and the void of a part build them the same way, so the
 * residual of a part is the residual of the same numbers in both paths.
 */
export async function splitBillSources(
  db: TenantDb,
  order: Bill,
  priced: SplitPricedBill,
): Promise<SplitBillSource[]> {
  const { tenantId } = order
  const { lines, shares, tax, currency } = priced
  const products = await db.select({
    id: items.id, costPrice: items.costPrice, trackStock: items.trackStock, trackSerialNumbers: items.trackSerialNumbers,
    isGiftCard: items.isGiftCard,
  }).from(items).where(and(eq(items.tenantId, tenantId),
    inArray(items.id, lines.flatMap(line => line.itemId ? [line.itemId] : []))))
  const byId = new Map(products.map(item => [item.id, item]))
  return lines.map((line, i) => {
    const product = line.itemId ? byId.get(line.itemId) : undefined
    if (line.itemId && !product) refuse('SPLIT_SOURCE_CHANGED', 409)
    return {
      id: line.id, itemId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice,
      notes: line.notes, modifiers: line.modifiers, performers: line.performers,
      trackStock: product?.trackStock ?? false, trackSerialNumbers: product?.trackSerialNumbers ?? false,
      ...(product?.isGiftCard && { isGiftCard: true }),
      discount: shares[i],
      cost: product?.trackStock ? mulMoney(product.costPrice ?? '0', String(line.quantity), currency) : null,
      taxes: (tax.perItemTax[i].taxBreakdown ?? []).map((t, k) => ({
        ...t, id: [tax.perItemTax[i].taxTemplateId, k].join('/'),
        amount: String(t.amount), included: Boolean(t.includedInPrice),
      })),
    }
  })
}

/** The way an allocation was changed. */
export type SplitEdit = 'confirm' | 'replace' | 'merge' | 'resplit' | 'void-replacement'

export interface SplitDigestInput {
  tenantId: string
  branchId: string
  orderId: string
  /** The operation the digest belongs to: a preview and a confirmation differ. */
  operation: string
  /** The version of the order the allocation was written with. */
  version: string
  edit: SplitEdit
  previousDigest: string | null
  tableId: string | null
  customerId: string | null
  currency: string
  sources: unknown
  header: unknown
  tip: string
  parts: unknown[]
  discountType: string | null
  discountValue: string | null
  discountReason: string | null
}

/**
 * The digest of an allocation: the fingerprint the client and the server agree
 * on. It carries the digest before it, so the chain of the allocations of a
 * bill can be walked, and the parts of the allocation, so a change of a part
 * changes the digest.
 */
export function splitAllocationDigest(input: SplitDigestInput): string {
  return hashRequest(input.operation, { tenantId: input.tenantId, branchId: input.branchId, id: input.orderId }, {
    format: 'restaurant-split-v1', edit: input.edit,
    previousDigest: input.previousDigest, tableId: input.tableId, customerId: input.customerId,
    expectedUpdatedAt: input.version, currency: input.currency, sources: input.sources, header: input.header,
    tip: input.tip, parts: input.parts,
    discountType: input.discountType, discountValue: input.discountValue, discountReason: input.discountReason,
  })
}

/** A part of a bill, with the lines that belong to it. */
export interface SplitPartPayload {
  id: string
  partNo: number
  mode: string
  subtotal: string
  discountAmount: string
  taxAmount: string
  tipAmount: string
  deliveryFee: string
  total: string
  /** The total the part carries, the fee of the delivery included. */
  allocatedTotal: string
  lines: Array<{
    restaurantOrderItemId: string
    quantityNumerator: string
    quantityDenominator: string
    postingQuantity: string
    grossAmount: string
    discountAmount: string
    taxAmount: string
    taxBreakdown: unknown
    total: string
    allocatedCost: string | null
  }>
}

/**
 * Write the parts of a bill and their lines.
 *
 * The rows are written with the branch of the order, the tax of a part is the
 * tax of its lines and the lines of a part are the lines of the order the part
 * belongs to.
 */
export async function insertSplitParts(db: TenantDb, input: {
  tenantId: string
  branchId: string
  orderId: string
  actor: string
  currency: string
  parts: SplitPartPayload[]
  scope: BranchScope
}): Promise<Map<string, string>> {
  const { tenantId, branchId, orderId, actor, currency, parts, scope } = input
  requireBranchAccess(scope, branchId)
  await db.insert(restaurantBillParts).values(parts.map(p => restaurantBillPartInsert({
    tenantId, branchId, orderId, id: p.id, partNo: p.partNo, mode: p.mode, createdBy: actor,
    subtotal: p.subtotal, discountAmount: p.discountAmount, taxAmount: p.taxAmount,
    taxBreakdown: aggregateTaxBreakdownForCurrency(
      p.lines.map(line => line.taxBreakdown as unknown as TaxBreakdownJson[]), currency, 'exact'),
    tipAmount: p.tipAmount, deliveryFee: p.deliveryFee, total: p.total,
  })))
  const storedLines = await db.insert(restaurantBillPartLines).values(parts.flatMap(p => p.lines.map(line =>
    restaurantBillPartLineInsert({
      tenantId, branchId, orderId, partId: p.id, restaurantOrderItemId: line.restaurantOrderItemId,
      quantityNumerator: line.quantityNumerator, quantityDenominator: line.quantityDenominator,
      allocatedCost: line.allocatedCost, postingQuantity: line.postingQuantity, grossAmount: line.grossAmount,
      discountAmount: line.discountAmount, taxAmount: line.taxAmount, taxBreakdown: line.taxBreakdown,
      total: line.total,
    })))).returning()
  return new Map(storedLines.map(row => [row.partId + ':' + row.restaurantOrderItemId, row.id]))
}

/**
 * The "remaining" allocation of a part: the rest of the bill in one part.
 *
 * This is the allocation the split route writes when the unpaid parts of a
 * bill are merged: the residual of the lines of the part, allocated to one
 * part, with the fee of the delivery that is left over.
 *
 * `issued` carries the parts that keep their fee: the fee of a part that is
 * voided moves to the part that replaces it, so the fee of the delivery is
 * counted once.
 */
export function allocateRemainingPart(input: {
  currency: string
  sources: SplitBillSource[]
  lines: ResidualLine[]
  tip: string
  fee: string
  issued: Array<{ deliveryFee: string }>
  equal: boolean
}): SplitPartPayload {
  const basis = residualSources(input.currency, input.sources, input.lines)
  const [part] = allocateBill(input.currency, basis, input.tip, { mode: 'equal', partCount: 1 }, true)
  const [fee] = allocateDeliveryFee(input.currency, input.fee, input.issued, [part], input.equal)
  return {
    id: '', partNo: 0, mode: 'remaining',
    subtotal: part.subtotal, discountAmount: part.discountAmount, taxAmount: part.taxAmount,
    tipAmount: part.tipAmount, deliveryFee: fee.deliveryFee, total: fee.total, allocatedTotal: fee.total,
    lines: part.lines,
  }
}

/**
 * The identity of the part that replaces a voided part.
 *
 * The id is derived from the voided invoice, so a retry of the void finds the
 * part it already wrote instead of writing a second one.
 */
export function replacementPartId(tenantId: string, saleId: string): string {
  const hash = createHash('sha256').update(tenantId + ':' + saleId + ':replacement-part', 'utf8').digest()
  const bytes = Buffer.from(hash.subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [
    hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32),
  ].join('-')
}
