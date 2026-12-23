import { assertComponents, projectedPrice } from './cost'
import { hasUomMetadata } from './snapshot'
import { randomUUID } from 'node:crypto'
import { and, eq, inArray, ne } from 'drizzle-orm'
import type { z } from 'zod'
import type { TenantDb } from '@/lib/db'
import { purchaseOrderItems, purchaseOrders, purchaseReceiptItems as ri, purchaseReceipts,
  purchaseItems as pi, purchases } from '@/lib/db/schema'
import type { receivePurchaseOrderSchema } from '@/lib/validation/schemas/purchases'
import { allocate, assertAmount, check, evidence, mills, zero, type Share } from './cost'
import { minorFromAmount as minor } from './money'
import { money } from './cost'
import { parseConversionFactor } from './decimal'
import { uomError } from './errors'
import { formatBaseQuantity as qty, parseQuantity, exactRatioOfDecimal, requireInventoryQuantity } from './quantity'
import { resolveItemUnits, type UomQueryable } from './resolve'
import { assertBaseQuantityAssertion, assertFactorAssertion, buildStructuredSnapshot, parseStructuredLineSelection,
  validateAcceptedSnapshot } from './snapshot'
import { postStock, type Posting, type prepareStock } from './purchase-stock'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'

export type Order = typeof purchaseOrders.$inferSelect
export type ReceiptEntry = z.infer<typeof receivePurchaseOrderSchema>['items'][number]
type Receipt = typeof ri.$inferSelect
type Line = typeof purchaseOrderItems.$inferSelect
type Locks = Awaited<ReturnType<typeof prepareStock>>

export async function sources(db: TenantDb, order: Order, allowLegacy = false) {
  const { tenantId: t, id } = order
  const lines = await db.select().from(purchaseOrderItems).where(and(eq(purchaseOrderItems.tenantId, t), eq(purchaseOrderItems.purchaseOrderId, id))).orderBy(purchaseOrderItems.id).for('update')
  const headers = await db.select().from(purchaseReceipts).where(and(eq(purchaseReceipts.tenantId, t), eq(purchaseReceipts.purchaseOrderId, id),
    eq(purchaseReceipts.status, 'completed'))).orderBy(purchaseReceipts.id).for('update')
  for (const h of headers) check(h.warehouseId === order.warehouseId && h.supplierId === order.supplierId)
  const receipts = await db.select().from(ri).where(and(eq(ri.tenantId, t),
    inArray(ri.receiptId, headers.map(h => h.id)))).orderBy(ri.id).for('update')
  const invoices = await db.select().from(purchases).where(and(eq(purchases.tenantId, t), eq(purchases.purchaseOrderId, id),
    eq(purchases.branchId, order.branchId), ne(purchases.status, 'cancelled'), eq(purchases.isReturn, false))).orderBy(purchases.id).for('update')
  const billed = await db.select().from(pi).where(and(eq(pi.tenantId, t),
    inArray(pi.purchaseId, invoices.map(h => h.id)))).orderBy(pi.id).for('update')
  if (allowLegacy && !lines.some(l => l.itemUnitId || l.orderedComponents)) {
    return { lines, receipts, billed, invoices }
  }
  for (const h of invoices) check(billed.some(b => b.purchaseId === h.id))
  for (const b of billed) check(receipts.some(r => r.id === b.purchaseReceiptItemId && r.itemId === b.itemId &&
    b.purchaseOrderItemId === r.purchaseOrderItemId) && b.allocatedComponents && (b.baseQuantity || !b.itemId))
  return { lines, receipts, billed, invoices }
}
export type Sources = Awaited<ReturnType<typeof sources>>

export function shares(rows: Sources['billed'], r: Receipt, c: string): Share[] {
  return rows.filter(b => b.purchaseReceiptItemId === r.id).map(b => ({
    quantity: b.baseQuantity ?? b.quantity, value: evidence(b.allocatedComponents, c, b.total),
  }))
}
export function remaining(q: string, prior: Share[]) {
  const left = prior.reduce((n, row) => n - mills(row.quantity), mills(q))
  check(left >= zero)
  return left
}

export function projection(base: bigint, factor: string) {
  const scaled = base * BigInt(1000000000)
  const divisor = parseConversionFactor(factor).scaled9
  return scaled % divisor === zero ? qty(scaled / divisor) : null
}

function received(rows: Receipt[], line: Line, c: string): Share[] {
  const prior = rows.filter(r => r.purchaseOrderItemId === line.id).map(r => {
    check(r.itemId === line.itemId && r.baseQuantityReceived && r.stockPosted !== null)
    return { quantity: r.baseQuantityReceived, value: evidence(r.receivedComponents, c, r.receivedValue) }
  })
  const ordered = line.baseQuantity ?? line.quantity
  check(line.receivedBaseQuantity && mills(ordered) - remaining(ordered, prior) === mills(line.receivedBaseQuantity))
  return prior
}

export async function receive(db: TenantDb, scope: BranchScope, client: UomQueryable, order: Order, actor: string, c: string,
  state: Sources, locks: Locks, receiptNo: string, entries: ReceiptEntry[], versioned: boolean,
  options: { updateStock: boolean; notes?: string; supplierInvoiceNo?: string; supplierBillDate?: string }) {
  const { tenantId, warehouseId, supplierId } = order
  requireBranchAccess(scope, order.branchId)
  const receiptId = randomUUID()
  const posted: Posting[] = []
  const created: Receipt[] = []
  const changed = new Set<Line>()
  await db.insert(purchaseReceipts).values({ id: receiptId, tenantId, receiptNo, purchaseOrderId: order.id, warehouseId, supplierId,
    status: 'completed', receiptDate: new Date().toISOString().slice(0, 10), receivedBy: actor,
    supplierInvoiceNo: options.supplierInvoiceNo, supplierBillDate: options.supplierBillDate || null, notes: options.notes })
  for (const entry of entries) {
    const line = state.lines.find(l => l.id === entry.itemId)
    if (!line) throw uomError('UOM_REFERENCE_INVALID')
    check(line.receivedBaseQuantity && (line.itemId ? line.baseQuantity : !hasUomMetadata(entry)))
    const orderedQuantity = line.baseQuantity ?? line.quantity
    const original = line.itemId ? validateAcceptedSnapshot(line, { quantity: line.quantity }).snapshot : null
    const selection = original && versioned ? parseStructuredLineSelection({ unitVersion: original.unitVersion, ...entry }) : null
    let unit = original
    if (line.itemId && selection && selection.itemUnitId !== line.itemUnitId) {
      check(entry.unitVersion !== undefined)
      const [alternate] = await resolveItemUnits(client, [{ tenantId, context: 'purchase', itemId: line.itemId,
        itemUnitId: selection.itemUnitId, expectedVersion: selection.unitVersion }])
      unit = { ...alternate, baseQuantity: '0' }
    }
    if (unit) assertFactorAssertion(selection?.conversionFactor, parseConversionFactor(unit.conversionFactor))
    const item = line.itemId ? locks.catalogue.get(line.itemId) : undefined
    const whole = !!(item?.trackSerialNumbers || item?.requiresWholeQuantity)
    const convert = (q: string) => !unit || mills(q) === zero ? mills(q) :
      mills(buildStructuredSnapshot({ ...unit, quantity: q, whole }).baseQuantity)
    const commercial = (q: string) => requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(q, { allowZero: true }))).mills
    const count = commercial(entry.receivedQuantity)
    if (!count && !versioned) continue
    if (!count) throw uomError('UOM_QTY_INVALID')
    const accepted = entry.acceptedQuantity === undefined ? count - commercial(entry.rejectedQuantity ?? '0') : commercial(entry.acceptedQuantity)
    const rejected = entry.rejectedQuantity === undefined ? count - accepted : commercial(entry.rejectedQuantity)
    if (accepted < zero || rejected < zero || accepted + rejected !== count) throw uomError('UOM_RECEIPT_MISMATCH')
    const base = convert(qty(count)), good = convert(qty(accepted)), bad = convert(qty(rejected))
    assertBaseQuantityAssertion(selection?.baseQuantity, base)
    if (good + bad !== base || (entry.baseQuantityReceived && mills(entry.baseQuantityReceived) !== base) ||
      (entry.baseQuantityAccepted && mills(entry.baseQuantityAccepted) !== good) ||
      (entry.baseQuantityRejected && mills(entry.baseQuantityRejected) !== bad)) throw uomError('UOM_RECEIPT_MISMATCH')
    const prior = received(state.receipts, line, c)
    if (base > remaining(orderedQuantity, prior)) throw uomError('UOM_RECEIPT_OVER_QUANTITY')
    const ordered = evidence(line.orderedComponents, c, line.total)
    const receivedComponents = allocate(ordered, orderedQuantity, prior, qty(base))
    const acceptedComponents = good ? allocate(ordered, orderedQuantity, prior, qty(good)) : allocate(ordered, orderedQuantity, [], '0')
    assertAmount(entry.receivedValue, receivedComponents.total, c)
    assertAmount(entry.total, receivedComponents.total, c)
    assertAmount(entry.acceptedValue, acceptedComponents.total, c)
    assertComponents(entry.receivedAssertion, receivedComponents)
    assertComponents(entry.acceptedAssertion, acceptedComponents)
    const stockPosted = options.updateStock && good > zero && !!item?.trackStock
    if (!stockPosted && (entry.serialNumbers?.length || entry.serialIds?.length)) throw uomError('UOM_SERIAL_INVALID')
    const [row] = await db.insert(ri).values({ tenantId, receiptId, purchaseOrderItemId: line.id, itemId: line.itemId,
      itemName: line.itemName, itemUnitId: unit?.itemUnitId, unitCode: unit?.unitCode, unitVersion: unit?.unitVersion,
      conversionFactor: unit?.conversionFactor, quantityIncrement: unit?.quantityIncrement, baseUnitCode: unit?.baseUnitCode,
      quantityReceived: qty(count), quantityAccepted: qty(accepted), quantityRejected: qty(rejected),
      baseQuantityReceived: qty(base), baseQuantityAccepted: qty(good), baseQuantityRejected: qty(bad),
      stockPosted, receivedComponents, acceptedComponents, receivedValue: receivedComponents.total,
      acceptedValue: acceptedComponents.total, unitPrice: projectedPrice(line, unit?.conversionFactor ?? '1', c),
      notes: entry.notes, rejectionReason: entry.rejectionReason,
    }).returning()
    created.push(row)
    state.receipts.push(row)
    if (stockPosted) posted.push({ itemId: line.itemId, purchaseReceiptItemId: row.id, quantity: qty(good), value: acceptedComponents,
      serialNumbers: entry.serialNumbers, serialIds: entry.serialIds })
    const progress = mills(line.receivedBaseQuantity) + base
    line.receivedBaseQuantity = qty(progress)
    line.receivedQuantity = projection(progress, original?.conversionFactor ?? '1')
    changed.add(line)
  }
  if (!created.length) throw uomError('UOM_QTY_INVALID')
  for (const line of changed) await db.update(purchaseOrderItems).set({ receivedBaseQuantity: line.receivedBaseQuantity,
    receivedQuantity: line.receivedQuantity }).where(and(eq(purchaseOrderItems.tenantId, tenantId), eq(purchaseOrderItems.id, line.id), eq(purchaseOrderItems.purchaseOrderId, order.id)))
  // The movement keeps the purchase order as its document reference; the cost history keeps this receipt.
  await postStock(db, scope, order, locks, posted, receiptId, receiptNo, actor, order.id)
  return { receiptId, receiptNo, receivedItems: created }
}

export async function progress(db: TenantDb, scope: BranchScope, order: Order, state: Sources, c: string) {
  requireBranchAccess(scope, order.branchId)
  const open = state.lines.some(l => mills(l.receivedBaseQuantity ?? '0') < mills(l.baseQuantity ?? l.quantity))
  const accepted = state.receipts.filter(r => r.baseQuantityAccepted && mills(r.baseQuantityAccepted) > zero)
  const unpaid = accepted.some(r => {
    const prior = shares(state.billed, r, c)
    if (remaining(r.baseQuantityAccepted!, prior) > zero) return true
    check(r.acceptedValue && prior.reduce((n, s) => n + minor(s.value.total, c), zero) === minor(r.acceptedValue, c))
    return false
  })
  const status = open ? 'partially_received' : unpaid || !accepted.length ? 'fully_received' : 'invoice_created'
  await db.update(purchaseOrders).set({ status, updatedAt: new Date() }).where(and(eq(purchaseOrders.tenantId, order.tenantId),
    eq(purchaseOrders.id, order.id), eq(purchaseOrders.branchId, order.branchId)))
  return status
}

export async function balances<T extends Line>(db: TenantDb, tenantId: string, orderId: string, branch: string, c: string, lines: T[]) {
  const receipts = (await db.select({ line: ri }).from(ri).innerJoin(purchaseReceipts, and(eq(purchaseReceipts.tenantId, tenantId),
    eq(purchaseReceipts.id, ri.receiptId), eq(purchaseReceipts.purchaseOrderId, orderId), eq(purchaseReceipts.status, 'completed')))
    .where(and(eq(ri.tenantId, tenantId), inArray(ri.purchaseOrderItemId, lines.map(l => l.id))))).map(r => r.line)
  const bills = (await db.select({ line: pi }).from(pi).innerJoin(purchases, and(eq(purchases.tenantId, tenantId),
    eq(purchases.id, pi.purchaseId), eq(purchases.branchId, branch), eq(purchases.purchaseOrderId, orderId),
    ne(purchases.status, 'cancelled'), eq(purchases.isReturn, false))).where(eq(pi.tenantId, tenantId))).map(r => r.line)
  return lines.map(line => {
    if (!line.orderedComponents || (line.itemId && !line.baseQuantity)) return line
    const rows = receipts.filter(r => r.purchaseOrderItemId === line.id)
    const amount = (s: string | null) => minor(s ?? '0', c)
    const open = mills(line.baseQuantity ?? line.quantity) - mills(line.receivedBaseQuantity ?? '0')
    const billable = rows.map(r => {
      const prior = shares(bills, r, c)
      const left = remaining(r.baseQuantityAccepted!, prior)
      const value = prior.reduce((n, s) => n - amount(s.value.total), amount(r.acceptedValue))
      return { ...r, billableBaseQuantity: qty(left), billableValue: money(value, c) }
    })
    return { ...line, receivableBaseQuantity: qty(open), receivableQuantity: projection(open, line.conversionFactor ?? '1'),
      receivableValue: money(rows.reduce((n, r) => n - amount(r.receivedValue), amount(line.total)), c),
      billableBaseQuantity: qty(billable.reduce((n, r) => n + mills(r.billableBaseQuantity), zero)),
      billableValue: money(billable.reduce((n, r) => n + amount(r.billableValue), zero), c), receipts: billable }
  })
}
