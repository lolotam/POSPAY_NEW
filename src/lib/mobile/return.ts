import crypto from 'node:crypto'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { customerCreditTransactions, payments, refunds, saleItems, sales } from '@/lib/db/schema'
import { computeRefundableTenders } from '@/lib/sales/tenders'
import { paymentRowsInTenderOrder } from '@/lib/sales/payment-order'
import { formatKwdMills, parseKwdMills } from './pos-money'
import {
  demoReturnLines, demoReturnRefunds, demoReturns, demoSaleLines, demoSaleTenders, demoSales,
} from './pos-schema'
import type { MobileOperationScope } from './operations'

// 037-D T029: the shared read side of the mobile linked returns (FR-013/
// FR-014). One original invoice of the bound branch — a T025 demo invoice or
// a shared web record of the isolated demo database — is resolved into its
// returnable lines and tenders with their REMAINING amounts: what prior
// partial returns already took back is never returnable again, per line and
// per original tender. The preview answers this view read-only; the confirm
// re-reads it under the original-invoice lock in the shared order and
// validates the presented intent against it before any effect. The demo
// store carries one currency (KWD, scale 3); every amount travels as bigint
// mills and leaves as an exactly-three-fraction-digit string.

/** One returnable line of the original invoice: what is still there to take back. */
export interface ReturnableLine {
  lineId: string
  itemId: string | null
  name: string
  /** The original quantity of the line, as a number of units. */
  originalQuantity: number
  /** The quantity no prior return took back yet. */
  remainingQuantity: number
  /** The unit price of the original line, in contract KWD string form. */
  unitPrice: string
  unitPriceMills: bigint
  /**
   * The stored tax of a shared web record's line, which the return line
   * mirrors proportionally (the demo invoices carry no tax).
   */
  canonical?: {
    taxRate: string
    /** The stored tax amount of the whole original line, in mills. */
    taxAmountMills: bigint
  }
}

/**
 * One refundable tender of the original invoice, with its remaining
 * balance: what was received on it, less what prior returns already paid
 * back over it. `tenderId` names the demo tender leg, or — for a shared web
 * record — the first payment row of the method channel the web writer
 * computes (its refunds are per method, so the channel is the tender).
 */
export interface ReturnableTender {
  tenderId: string
  method: string
  /** The net amount the tender settled, in contract KWD string form. */
  amount: string
  /** What prior returns already refunded over this tender. */
  refunded: string
  /** What is still refundable over this tender, in contract KWD string form. */
  remaining: string
  remainingMills: bigint
}

/** The resolved returnable invoice, ready for a preview answer or a confirm validation. */
export interface ReturnableInvoice {
  kind: 'demo' | 'canonical'
  id: string
  branchId: string
  invoiceNo: string
  customerId: string | null
  lines: ReturnableLine[]
  tenders: ReturnableTender[]
  demo?: {
    shiftId: string
  }
  canonical?: {
    warehouseId: string | null
  }
}

export type MobileReturnReadResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'missing' }
  | { kind: 'invalid'; code: 'INVALID_REQUEST' | 'RETURN_EXCEEDS_REMAINING' }
  | { kind: 'unavailable' }

/**
 * The canonical fingerprint of one return intent (037-D T029): the original
 * invoice, the shift that pays the refund out of its drawer, every returned
 * line with its quantity and every refund leg with its amount, in a stable
 * order, SHA-256 over the UTF-8 text. The server computes it from the
 * submitted intent and freezes it on the operation row, so a repeat of the
 * same confirmation is recognized as the same intent and any changed intent
 * under the same operation id is refused.
 */
export function computeReturnIntentFingerprint(
  invoiceId: string,
  shiftId: string,
  lines: ReadonlyArray<{ lineId: string; quantity: number }>,
  refunds: ReadonlyArray<{ tenderId: string; amount: string }>,
): string {
  const canonical = `return\n${invoiceId}\n${shiftId}\n${[...lines]
    .sort((left, right) => (left.lineId < right.lineId ? -1 : left.lineId > right.lineId ? 1 : 0))
    .map((line) => `${line.lineId}|${line.quantity}\n`)
    .join('')}${[...refunds]
    .sort((left, right) => (left.tenderId < right.tenderId ? -1 : left.tenderId > right.tenderId ? 1 : 0))
    .map((refund) => `${refund.tenderId}|${refund.amount}\n`)
    .join('')}`
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex')
}

/** Rounds a quantity float to three decimals, the precision of the sale_items column. */
function quantity3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * The transaction-scoped advisory key of one original demo invoice (037-D
 * T029 correction): the demo store grants app_user SELECT and INSERT only on
 * demo_sales, so the immutable original invoice cannot be taken FOR UPDATE
 * and no write grant is broadened for it. The shared order's original-invoice
 * serialization is instead taken as `pg_advisory_xact_lock` keyed by the
 * tenant and the invoice id — held to the end of the confirming transaction
 * and released with it — so two confirmations of the same original invoice
 * serialize on the lock, and every read that follows it sees the committed
 * remaining balances of the winner.
 */
function returnInvoiceLockKey(tenantId: string, invoiceId: string): string {
  const digest = crypto.createHash('sha256').update(`demo-return\n${tenantId}\n${invoiceId}`).digest('hex')
  // 60 bits of the digest: inside the signed int8 range of the advisory lock.
  return BigInt(`0x${digest.slice(0, 15)}`).toString()
}

/**
 * Resolves one original invoice of the bound branch into its returnable
 * view. A demo invoice is resolved first; a shared web record of the
 * isolated demo database is resolved with the writer semantics of the
 * shared /api/sales return path — the payment rows in tender order, the
 * change that came out of the cash, the refunds that were already made per
 * method and the overpayment that was credited to the customer, run through
 * the same computeRefundableTenders the web screen and writer share. With
 * `lock` the original row is taken FOR UPDATE in the shared order before
 * any child row is read, so the confirm validates against the locked
 * invoice; the preview reads the same view without any lock. An invoice of
 * another branch, an unknown invoice and an invoice that is itself a return
 * answer `missing` / `invalid` without disclosing anything else.
 */
export async function readReturnableInvoice(
  tx: TenantDb,
  scope: MobileOperationScope,
  invoiceId: string,
  lock = false,
): Promise<MobileReturnReadResult<ReturnableInvoice>> {
  const demo = await readDemoReturnableInvoice(tx, scope, invoiceId, lock)
  if (demo.kind !== 'absent') return demo.value
  const canonical = await readCanonicalReturnableInvoice(tx, scope, invoiceId, lock)
  if (canonical.kind !== 'absent') return canonical.value
  return { kind: 'missing' }
}

type InvoiceRead =
  | { kind: 'absent' }
  | { kind: 'found'; value: MobileReturnReadResult<ReturnableInvoice> }

/** The demo invoice of the bound branch, with its returnable lines and tender legs. */
async function readDemoReturnableInvoice(
  tx: TenantDb,
  scope: MobileOperationScope,
  invoiceId: string,
  lock: boolean,
): Promise<InvoiceRead> {
  const selection = {
    id: demoSales.id,
    receiptNo: demoSales.receiptNo,
    customerId: demoSales.customerId,
    shiftId: demoSales.shiftId,
  }
  const baseWhere = and(
    eq(demoSales.tenantId, scope.tenantId),
    eq(demoSales.branchId, scope.branchId),
    eq(demoSales.id, invoiceId),
  )
  // The original-invoice serialization of the shared order, taken before any
  // row of the invoice is read (037-D T029 correction): app_user holds no
  // UPDATE on demo_sales, so the lock is the transaction-scoped advisory key
  // of the tenant and the immutable invoice, never a row lock.
  if (lock) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${returnInvoiceLockKey(scope.tenantId, invoiceId)}::bigint)`)
  }
  const [sale] = await tx.select(selection).from(demoSales).where(baseWhere).limit(1)
  if (!sale) return { kind: 'absent' }

  const lines = await tx.select({
    id: demoSaleLines.id,
    itemId: demoSaleLines.itemId,
    name: demoSaleLines.name,
    quantity: demoSaleLines.quantity,
    unitPrice: demoSaleLines.unitPrice,
  }).from(demoSaleLines).where(and(
    eq(demoSaleLines.tenantId, scope.tenantId),
    eq(demoSaleLines.saleId, invoiceId),
  )).orderBy(asc(demoSaleLines.itemId), asc(demoSaleLines.id))

  const tenders = await tx.select({
    id: demoSaleTenders.id,
    method: demoSaleTenders.method,
    amount: demoSaleTenders.amount,
    change: demoSaleTenders.change,
  }).from(demoSaleTenders).where(and(
    eq(demoSaleTenders.tenantId, scope.tenantId),
    eq(demoSaleTenders.saleId, invoiceId),
  )).orderBy(asc(demoSaleTenders.sortOrder), asc(demoSaleTenders.id))

  // What prior returns of this invoice already took back, per line and per
  // tender leg: the demo returns are never rewritten or voided, so their
  // rows are the full prior take.
  const priorLines = await tx.select({
    lineId: demoReturnLines.lineId,
    quantity: demoReturnLines.quantity,
  }).from(demoReturnLines).innerJoin(
    demoReturns,
    and(eq(demoReturns.id, demoReturnLines.returnId), eq(demoReturns.tenantId, scope.tenantId)),
  ).where(and(
    eq(demoReturnLines.tenantId, scope.tenantId),
    eq(demoReturns.saleId, invoiceId),
  ))
  const priorRefunds = await tx.select({
    tenderId: demoReturnRefunds.tenderId,
    amount: demoReturnRefunds.amount,
  }).from(demoReturnRefunds).innerJoin(
    demoReturns,
    and(eq(demoReturns.id, demoReturnRefunds.returnId), eq(demoReturns.tenantId, scope.tenantId)),
  ).where(and(
    eq(demoReturnRefunds.tenantId, scope.tenantId),
    eq(demoReturns.saleId, invoiceId),
  ))

  const returnedByLine = new Map<string, number>()
  for (const row of priorLines) {
    returnedByLine.set(row.lineId, (returnedByLine.get(row.lineId) ?? 0) + row.quantity)
  }
  const refundedByTenderMills = new Map<string, bigint>()
  for (const row of priorRefunds) {
    const mills = parseKwdMills(row.amount)
    if (mills === null) return { kind: 'found', value: { kind: 'unavailable' } }
    refundedByTenderMills.set(row.tenderId, (refundedByTenderMills.get(row.tenderId) ?? BigInt(0)) + mills)
  }

  const returnableLines: ReturnableLine[] = []
  for (const line of lines) {
    const unitPriceMills = parseKwdMills(line.unitPrice)
    if (unitPriceMills === null) return { kind: 'found', value: { kind: 'unavailable' } }
    returnableLines.push({
      lineId: line.id,
      itemId: line.itemId,
      name: line.name,
      originalQuantity: line.quantity,
      remainingQuantity: quantity3(line.quantity - (returnedByLine.get(line.id) ?? 0)),
      unitPrice: line.unitPrice,
      unitPriceMills,
    })
  }

  const returnableTenders: ReturnableTender[] = []
  for (const tender of tenders) {
    const amountMills = parseKwdMills(tender.amount)
    const changeMills = parseKwdMills(tender.change)
    if (amountMills === null || changeMills === null) {
      return { kind: 'found', value: { kind: 'unavailable' } }
    }
    // The demo tender legs already split the change onto the cash row: the
    // drawer kept amount - change, and only what the drawer kept can come
    // back over the leg.
    const netMills = tender.method === 'cash' ? amountMills - changeMills : amountMills
    const remainingMills = netMills - (refundedByTenderMills.get(tender.id) ?? BigInt(0))
    if (remainingMills <= BigInt(0)) continue
    returnableTenders.push({
      tenderId: tender.id,
      method: tender.method,
      amount: formatKwdMills(netMills),
      refunded: formatKwdMills(netMills - remainingMills),
      remaining: formatKwdMills(remainingMills),
      remainingMills,
    })
  }

  return {
    kind: 'found',
    value: {
      kind: 'ok',
      value: {
        kind: 'demo',
        id: sale.id,
        branchId: scope.branchId,
        invoiceNo: sale.receiptNo,
        customerId: sale.customerId,
        lines: returnableLines,
        tenders: returnableTenders,
        demo: { shiftId: sale.shiftId },
      },
    },
  }
}

/**
 * The shared web record of the isolated demo database, resolved with the
 * writer semantics of the shared /api/sales return path: the original row
 * (locked first when `lock`, in the shared order), its lines, its payment
 * rows in tender order, the refunds that were already made against it and
 * the overpayment that was credited to the customer. The refundable tenders
 * are the method channels computeRefundableTenders derives — the very
 * function the web screen and writer share — and each channel is named by
 * the id of its first payment row.
 */
async function readCanonicalReturnableInvoice(
  tx: TenantDb,
  scope: MobileOperationScope,
  invoiceId: string,
  lock: boolean,
): Promise<InvoiceRead> {
  const selection = {
    id: sales.id,
    branchId: sales.branchId,
    invoiceNo: sales.invoiceNo,
    customerId: sales.customerId,
    total: sales.total,
    status: sales.status,
    isReturn: sales.isReturn,
    warehouseId: sales.warehouseId,
  }
  const baseWhere = and(
    eq(sales.tenantId, scope.tenantId),
    eq(sales.branchId, scope.branchId),
    eq(sales.id, invoiceId),
  )
  const [origin] = lock
    ? await tx.select(selection).from(sales).where(baseWhere).for('update').limit(1)
    : await tx.select(selection).from(sales).where(baseWhere).limit(1)
  if (!origin) return { kind: 'absent' }
  // A return cannot be made against another return, and a voided sale has no
  // goods or money to give back — the same refusals the shared writer answers.
  if (origin.isReturn || origin.status === 'void') {
    return { kind: 'found', value: { kind: 'invalid', code: 'INVALID_REQUEST' } }
  }

  const originLines = await tx.select({
    id: saleItems.id,
    itemId: saleItems.itemId,
    itemName: saleItems.itemName,
    quantity: saleItems.quantity,
    unitPrice: saleItems.unitPrice,
    taxRate: saleItems.taxRate,
    taxAmount: saleItems.taxAmount,
  }).from(saleItems).where(and(
    eq(saleItems.tenantId, scope.tenantId),
    eq(saleItems.saleId, invoiceId),
  )).orderBy(asc(saleItems.id))

  const priorReturnIds = (await tx.select({ id: sales.id }).from(sales).where(and(
    eq(sales.tenantId, scope.tenantId),
    eq(sales.returnAgainst, invoiceId),
    eq(sales.isReturn, true),
    ne(sales.status, 'void'),
  ))).map((row) => row.id)
  const priorLines = priorReturnIds.length > 0
    ? await tx.select({
      originalSaleItemId: saleItems.originalSaleItemId,
      quantity: saleItems.quantity,
    }).from(saleItems).where(and(
      eq(saleItems.tenantId, scope.tenantId),
      inArray(saleItems.saleId, priorReturnIds),
    ))
    : []

  const returnedByLine = new Map<string, number>()
  for (const row of priorLines) {
    if (!row.originalSaleItemId) continue
    const taken = Math.abs(Number(row.quantity))
    if (!Number.isFinite(taken)) return { kind: 'found', value: { kind: 'unavailable' } }
    returnedByLine.set(row.originalSaleItemId, (returnedByLine.get(row.originalSaleItemId) ?? 0) + taken)
  }

  const returnableLines: ReturnableLine[] = []
  for (const line of originLines) {
    const unitPriceMills = parseKwdMills(line.unitPrice)
    if (unitPriceMills === null) return { kind: 'found', value: { kind: 'unavailable' } }
    const originalQuantity = Number(line.quantity)
    if (!Number.isFinite(originalQuantity)) return { kind: 'found', value: { kind: 'unavailable' } }
    const taxAmountMills = parseKwdMills(line.taxAmount)
    if (taxAmountMills === null) return { kind: 'found', value: { kind: 'unavailable' } }
    returnableLines.push({
      lineId: line.id,
      itemId: line.itemId,
      name: line.itemName,
      originalQuantity: quantity3(originalQuantity),
      remainingQuantity: quantity3(originalQuantity - (returnedByLine.get(line.id) ?? 0)),
      unitPrice: line.unitPrice,
      unitPriceMills,
      canonical: { taxRate: String(line.taxRate), taxAmountMills },
    })
  }

  // The refundable tenders: the shared writer's own computation over the
  // payment rows, the prior refunds per method and the credited overpayment.
  const paymentRows = await tx.select({
    id: payments.id,
    method: payments.method,
    amount: payments.amount,
    appliedAmount: payments.appliedAmount,
    voidedAt: payments.voidedAt,
  }).from(payments).where(and(
    eq(payments.tenantId, scope.tenantId),
    eq(payments.saleId, invoiceId),
  )).orderBy(...paymentRowsInTenderOrder)

  const overpaymentRows = await tx.select({ amount: customerCreditTransactions.amount })
    .from(customerCreditTransactions).where(and(
      eq(customerCreditTransactions.tenantId, scope.tenantId),
      eq(customerCreditTransactions.referenceType, 'sale'),
      eq(customerCreditTransactions.referenceId, invoiceId),
      eq(customerCreditTransactions.type, 'overpayment'),
    ))

  const refundRows = await tx.select({ method: refunds.method, amount: refunds.amount })
    .from(refunds)
    .innerJoin(sales, and(eq(sales.id, refunds.saleId), eq(sales.tenantId, scope.tenantId)))
    .where(and(
      eq(refunds.tenantId, scope.tenantId),
      eq(refunds.originalSaleId, invoiceId),
      ne(sales.status, 'void'),
    ))
    .orderBy(asc(refunds.createdAt), asc(refunds.id))

  // The demo database carries one currency (KWD); the shared money helpers
  // round at its three fractional digits.
  const refundable = computeRefundableTenders({
    rows: paymentRows,
    saleTotal: origin.total,
    creditedOverpayment: overpaymentRows.reduce((sum, row) => sum + Number(row.amount), 0)
      .toFixed(3),
    refundedByMethod: refundRows,
    currency: 'KWD',
  })
  if (!refundable.ok) return { kind: 'found', value: { kind: 'unavailable' } }

  const firstRowIdByMethod = new Map<string, string>()
  for (const row of paymentRows) {
    if (row.voidedAt) continue
    if (!firstRowIdByMethod.has(row.method)) firstRowIdByMethod.set(row.method, row.id)
  }
  const returnableTenders: ReturnableTender[] = []
  for (const tender of refundable.tenders) {
    const tenderId = firstRowIdByMethod.get(tender.method)
    const remainingMills = parseKwdMills(tender.refundable)
    if (!tenderId || remainingMills === null) return { kind: 'found', value: { kind: 'unavailable' } }
    returnableTenders.push({
      tenderId,
      method: tender.method,
      amount: tender.amount,
      refunded: tender.refunded,
      remaining: tender.refundable,
      remainingMills,
    })
  }

  return {
    kind: 'found',
    value: {
      kind: 'ok',
      value: {
        kind: 'canonical',
        id: origin.id,
        branchId: origin.branchId,
        invoiceNo: origin.invoiceNo,
        customerId: origin.customerId,
        lines: returnableLines,
        tenders: returnableTenders,
        canonical: { warehouseId: origin.warehouseId },
      },
    },
  }
}

export interface MobileReturnPreview {
  invoiceId: string
  lines: Array<{ lineId: string; itemId: string | null; remainingQuantity: number; price: string }>
  tenders: Array<{ tenderId: string; method: string; remaining: string }>
}

/**
 * The read-only preview of one in-scope invoice (037-D T029, FR-013): the
 * remaining quantity of every line and the remaining refundable balance of
 * every tender, prior partial returns included. No row is locked and
 * nothing is written; the confirm re-reads the same view under the
 * original-invoice lock and refuses any intent the preview could not have
 * promised.
 */
export async function previewMobileReturn(
  tx: TenantDb,
  scope: MobileOperationScope,
  invoiceId: string,
): Promise<MobileReturnReadResult<MobileReturnPreview>> {
  const invoice = await readReturnableInvoice(tx, scope, invoiceId)
  if (invoice.kind !== 'ok') return invoice
  return {
    kind: 'ok',
    value: {
      invoiceId: invoice.value.id,
      lines: invoice.value.lines.map((line) => ({
        lineId: line.lineId,
        itemId: line.itemId,
        remainingQuantity: line.remainingQuantity,
        price: line.unitPrice,
      })),
      tenders: invoice.value.tenders.map((tender) => ({
        tenderId: tender.tenderId,
        method: tender.method,
        remaining: tender.remaining,
      })),
    },
  }
}
