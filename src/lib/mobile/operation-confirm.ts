import crypto from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { mobileOperations, posPaymentAttempts, payments, saleItems, sales } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { openPaymentAttempt, type AttemptResults } from '@/lib/pos/payment-attempts'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import type { MobileOperationConfirmInput } from './operation-schemas'
import type { MobileActor } from './company-access'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import {
  computeOperationTermsFingerprint, lockMobileOperation, reauthorizeMobileOperation,
  type MobileOperationErrorCode, type MobileOperationResult, type MobileOperationRow, type MobileOperationScope,
} from './operations'
import { lockDemoShift, type MobileDemoReceipt } from './pos'
import type { MobilePosBinding } from './pos'
import { persistOriginalPrintJobs } from './print'
import { formatKwdMills, parseKwdMills } from './pos-money'
import { demoItems, demoCustomers, demoOutputIntents, demoSaleLines, demoSaleTenders, demoSales, demoShifts } from './pos-schema'
import { demoCustomerExists, demoReceiptNo, mergeCartLines } from './pos-sale'
import type { MobileSession } from './session'

// 037-D T025: the transactionally fenced confirmation of one reserved sale
// operation (FR-008, FR-009, FR-012, FR-013). Every confirm runs in the one
// tenant transaction of the bound context, in the shared lock order
// (docs/pospay/LOCK_ORDER.md): the request authorizes first, then takes the
// scoped operation row FOR UPDATE (slot 0) through lockMobileOperation,
// re-reads the live membership, branch and createSales permission AFTER that
// wait (requireFreshPermission inside reauthorizeMobileOperation), and only
// then locks the demo shift (the slot-1 analogue), the catalog items in
// ascending id order and — on the settlement path — the linked attempt row
// FOR UPDATE. After every wait the fresh permission is read once more, and
// only then the writes begin. The commit is atomic: the authoritative demo
// receipt (demo sale, lines and tender legs), the cash actually kept and the
// change returned, the stock deduction, the durable receivable of a credit
// tender, the deduplicated receipt output intent, the committed operation
// result and — for the settlement of a verified approved external collection
// — the matched attempt row TOGETHER with the canonical real sale record its
// foreign key demands (drizzle/0180: pos_payment_attempts_sale_fk →
// sales(tenant_id, id)), its lines and its terminal payment rows. No real
// gateway, no real payment. The demo store carries no ledger, no customer
// advances and no auto-posting configuration: those FR-013 effects remain the
// shared /api/sales writer's domain and are reported as unsupported in the
// isolated demo. A repeated matching confirmation returns the stored result
// even after a lost response; a changed cart, a changed tender presentation,
// a stale revision or a closed generation is refused.
//
// The demo catalog carries no configured-tender table: the tender set of the
// contract is cash, knet, card and credit (on account of a validated scoped
// demo customer), all simulated, and a knet/card leg never touches the
// drawer. The tender legs balance the authoritative total by their NET
// amount — cash contributes what the drawer keeps (tendered less change) —
// never by the gross handed over.

export interface MobileConfirmInput {
  session: MobileSession
  actor: MobileActor
  binding: MobilePosBinding
  operationId: string
  /** The scoped person of the route callback, for the writer's own branch check. */
  person: TenantSessionContext
  input: MobileOperationConfirmInput
}

/** One committed tender leg of a confirmed sale, in contract KWD strings. */
export interface ConfirmTenderView {
  method: string
  amount: string
  change: string
}

export interface MobileOperationConfirmView {
  operationId: string
  state: 'committed'
  revision: number
  generation: number
  /** The canonical result reference — the demo sale id. */
  resultRef: string
  /** The authoritative receipt; identical on every replay of the same confirmation. */
  receipt: MobileDemoReceipt
  /** The tender legs as committed, in the order they were collected. */
  tenders: ConfirmTenderView[]
  /** The cash that stayed in the drawer: cash tendered minus change returned. */
  cashKept: string
  /** The total change handed back to the customer. */
  change: string
  /** The deduplicated automatic output intent committed beside the receipt. */
  outputIntent: { kind: 'receipt'; documentId: string; revision: number; state: string; created: boolean }
  /** The external attempt this settlement closed, when one was settled. */
  settledAttempt: { attemptKey: string; state: string; attemptRevision: number } | null
}

interface ConfirmedTender {
  method: 'cash' | 'knet' | 'card' | 'credit'
  amountMills: bigint
  changeMills: bigint
}

interface PricedLine {
  itemId: string
  name: string
  quantity: number
  priceMills: bigint
  subtotalMills: bigint
}

/** One verified external leg of a settlement, ready for the canonical record. */
interface SettleLeg {
  method: 'knet' | 'card'
  amountMills: bigint
  terminalId: string
  businessDate: string
  reference: string
}

/** The attempt columns the confirm settlement reads. */
const SETTLE_ATTEMPT_COLUMNS = {
  id: posPaymentAttempts.id,
  attemptKey: posPaymentAttempts.attemptKey,
  state: posPaymentAttempts.state,
  amount: posPaymentAttempts.amount,
  currency: posPaymentAttempts.currency,
  terms: posPaymentAttempts.terms,
  results: posPaymentAttempts.results,
  saleId: posPaymentAttempts.saleId,
  version: posPaymentAttempts.version,
}

type SettleAttemptRow = {
  id: string
  attemptKey: string
  state: string
  amount: string
  currency: string
  terms: unknown
  results: unknown
  saleId: string | null
  version: number
}

/** The frozen terms an external start wrote on its attempt (037-D T024). */
interface MobileExternalAttemptTerms {
  operation?: unknown
  operationId?: unknown
  termsFingerprint?: unknown
  currency?: unknown
  payments?: Array<{ method?: unknown; amount?: unknown; terminalId?: unknown; businessDate?: unknown }>
}

/**
 * Validates the presented tenders against the server-computed total by their
 * NET amounts in bigint mills: every amount and change parses, the legs
 * balance the total EXACTLY (cash contributes what the drawer keeps —
 * tendered less change — a non-cash leg contributes its amount), cash change
 * never exceeds the cash tendered, a non-cash leg carries no change and an
 * on-account leg names a customer. The gross a customer handed over is never
 * an input of the balance.
 */
function validateTenders(
  tenders: MobileOperationConfirmInput['tenders'],
  totalMills: bigint,
  customerId: string | null,
): { ok: true; confirmed: ConfirmedTender[]; cashKeptMills: bigint } | { ok: false } {
  if (!tenders || tenders.length === 0) return { ok: false }
  const confirmed: ConfirmedTender[] = []
  let netMills = BigInt(0)
  let cashKeptMills = BigInt(0)
  for (const tender of tenders) {
    const amountMills = parseKwdMills(tender.amount)
    if (amountMills === null) return { ok: false }
    let changeMills = BigInt(0)
    if (tender.change !== undefined) {
      const parsedChange = parseKwdMills(tender.change)
      if (parsedChange === null) return { ok: false }
      changeMills = parsedChange
    }
    if (tender.method === 'cash') {
      if (changeMills > amountMills) return { ok: false }
      cashKeptMills += amountMills - changeMills
    } else if (changeMills !== BigInt(0)) {
      return { ok: false }
    }
    if (tender.method === 'credit' && !customerId) return { ok: false }
    confirmed.push({ method: tender.method, amountMills, changeMills })
    netMills += tender.method === 'cash' ? amountMills - changeMills : amountMills
  }
  if (netMills !== totalMills) return { ok: false }
  return { ok: true, confirmed, cashKeptMills }
}

/**
 * Locks the catalog rows of the frozen cart in ascending id order and prices
 * the sale from the locked rows: the presented price of every item must
 * still be the current catalog price (a moved price is a material change the
 * confirmation refuses) and the current stock must still cover the merged
 * quantity. The total is the server's own figure — the client total of the
 * frozen terms is a consequence of the same arithmetic, never an input.
 */
async function priceFrozenCart(
  tx: TenantDb,
  scope: MobileOperationScope,
  input: MobileOperationConfirmInput,
): Promise<{ ok: true; priced: PricedLine[]; totalMills: bigint } | { ok: false; code: MobileOperationErrorCode }> {
  const quantities = mergeCartLines(input.lines)
  const items = await tx.select({
    id: demoItems.id,
    name: demoItems.name,
    price: demoItems.price,
    stock: demoItems.stock,
  }).from(demoItems).where(and(
    eq(demoItems.tenantId, scope.tenantId),
    eq(demoItems.branchId, scope.branchId),
    inArray(demoItems.id, [...quantities.keys()]),
    eq(demoItems.isActive, true),
  )).orderBy(asc(demoItems.id)).for('update')
  const byId = new Map(items.map((item) => [item.id, item]))
  // The price each line was reviewed at: the first occurrence of the item in
  // the frozen lines, the same figure the reserve quoted and fingerprinted.
  const presentedPrice = new Map<string, string>()
  for (const line of input.lines) {
    if (!presentedPrice.has(line.itemId)) presentedPrice.set(line.itemId, line.price)
  }
  const priced: PricedLine[] = []
  let totalMills = BigInt(0)
  for (const [itemId, quantity] of quantities) {
    const item = byId.get(itemId)
    if (!item) return { ok: false, code: 'OPERATION_STALE' }
    const reviewedMills = parseKwdMills(presentedPrice.get(itemId) ?? '')
    const priceMills = parseKwdMills(item.price)
    if (reviewedMills === null || priceMills === null) return { ok: false, code: 'OPERATION_STALE' }
    if (priceMills !== reviewedMills) return { ok: false, code: 'OPERATION_STALE' }
    if (item.stock < quantity) return { ok: false, code: 'INSUFFICIENT_STOCK' }
    const subtotalMills = priceMills * BigInt(quantity)
    priced.push({ itemId, name: item.name, quantity, priceMills, subtotalMills })
    totalMills += subtotalMills
  }
  return { ok: true, priced, totalMills }
}

/**
 * Commits the sale of one confirmed operation: the authoritative demo
 * receipt (demo sale and lines), the tender legs, the stock deduction, the
 * drawer movement of the cash actually kept, the durable receivable of a
 * credit tender and the deduplicated receipt output intent, in one
 * transaction. The sale's idempotency key IS the operation id, so the stable
 * operation identity runs through the existing demo writer's uniqueness too.
 */
async function commitConfirmedSale(
  tx: TenantDb,
  scope: MobileOperationScope,
  params: {
    operationId: string
    fingerprint: string
    shiftId: string
    customerId: string | null
    priced: PricedLine[]
    totalMills: bigint
    tenders: ConfirmedTender[]
    cashKeptMills: bigint
  },
): Promise<{ saleId: string; intentCreated: boolean }> {
  const saleId = crypto.randomUUID()
  await tx.insert(demoSales).values({
    id: saleId,
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    userId: scope.userId,
    shiftId: params.shiftId,
    customerId: params.customerId,
    receiptNo: demoReceiptNo(saleId),
    idempotencyKey: params.operationId,
    fingerprint: params.fingerprint,
    total: formatKwdMills(params.totalMills),
    payment: 'simulated',
  })
  await tx.insert(demoSaleLines).values(params.priced.map((line) => ({
    tenantId: scope.tenantId,
    saleId,
    itemId: line.itemId,
    name: line.name,
    quantity: line.quantity,
    unitPrice: formatKwdMills(line.priceMills),
    subtotal: formatKwdMills(line.subtotalMills),
  })))
  await tx.insert(demoSaleTenders).values(params.tenders.map((tender, index) => ({
    tenantId: scope.tenantId,
    saleId,
    method: tender.method,
    amount: formatKwdMills(tender.amountMills),
    change: formatKwdMills(tender.changeMills),
    sortOrder: index,
  })))
  for (const line of params.priced) {
    await tx.update(demoItems)
      .set({ stock: sql`${demoItems.stock} - ${line.quantity}` })
      .where(and(eq(demoItems.tenantId, scope.tenantId), eq(demoItems.id, line.itemId)))
  }
  // The durable receivable of an on-account tender: the demo customer's debt
  // grows in the same transaction as the sale and survives every restart.
  for (const tender of params.tenders) {
    if (tender.method !== 'credit' || !params.customerId) continue
    await tx.update(demoCustomers)
      .set({ receivable: sql`${demoCustomers.receivable} + ${formatKwdMills(tender.amountMills)}::numeric` })
      .where(and(
        eq(demoCustomers.tenantId, scope.tenantId),
        eq(demoCustomers.branchId, scope.branchId),
        eq(demoCustomers.id, params.customerId),
      ))
  }
  if (params.cashKeptMills > BigInt(0)) {
    await tx.update(demoShifts)
      .set({ expectedCash: sql`${demoShifts.expectedCash} + ${formatKwdMills(params.cashKeptMills)}::numeric` })
      .where(eq(demoShifts.id, params.shiftId))
  }
  // The deduplicated output intent: one original receipt per tenant, branch,
  // document kind, document and revision. A replayed confirmation finds the
  // row already present and creates nothing (created: false).
  const [intent] = await tx.insert(demoOutputIntents).values({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    documentKind: 'receipt',
    documentId: saleId,
    revision: 1,
    state: 'unclaimed',
  }).onConflictDoNothing({
    target: [
      demoOutputIntents.tenantId, demoOutputIntents.branchId, demoOutputIntents.documentKind,
      demoOutputIntents.documentId, demoOutputIntents.revision,
    ],
  }).returning({ id: demoOutputIntents.id })
  // The durable mobile print jobs of the same commit (037-G T044, FR-020):
  // one original per active receipt destination of the branch, coordinated
  // with the same deduplication vocabulary — a replayed confirmation finds
  // every row already present and creates nothing.
  await persistOriginalPrintJobs(tx, scope, 'receipt', saleId)
  return { saleId, intentCreated: Boolean(intent) }
}

/**
 * Writes the canonical real sale record of one settled external collection —
 * the record drizzle/0180 demands (`pos_payment_attempts_sale_fk` references
 * `sales (tenant_id, id)`), with its lines and one payment row per verified
 * terminal leg. The demo store has no real catalog or customer rows, so the
 * lines carry their reviewed names and prices with no catalog reference and
 * the invoice names no customer: connected, scoped records of the real
 * schema, never fabricated placeholders. The invoice number comes from the
 * tenant's own 'INV' counter (the document-counter advisory lock, slot 10).
 */
async function writeCanonicalSettledSale(
  tx: TenantDb,
  scope: MobileOperationScope,
  params: {
    priced: PricedLine[]
    totalMills: bigint
    legs: SettleLeg[]
    attempt: SettleAttemptRow
  },
): Promise<void> {
  const invoiceNo = await nextCounterNumber(tx, scope.tenantId, 'INV')
  const total = formatKwdMills(params.totalMills)
  const [saleRow] = await tx.insert(sales).values({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    invoiceNo,
    status: 'completed',
    subtotal: total,
    taxAmount: '0',
    total,
    paidAmount: total,
    paymentMethod: params.legs[0]?.method,
    isReturn: false,
    createdBy: scope.userId,
  }).returning({ id: sales.id })
  await tx.insert(saleItems).values(params.priced.map((line) => ({
    tenantId: scope.tenantId,
    saleId: saleRow.id,
    itemName: line.name,
    quantity: String(line.quantity),
    unitPrice: formatKwdMills(line.priceMills),
    total: formatKwdMills(line.subtotalMills),
  })))
  // The terminal payment guard checks the settled attempt and invoice link on INSERT.
  await tx.update(posPaymentAttempts).set({
    state: 'settled',
    saleId: saleRow.id,
    version: params.attempt.version + 1,
    updatedAt: new Date(),
  }).where(and(
    eq(posPaymentAttempts.tenantId, scope.tenantId),
    eq(posPaymentAttempts.attemptKey, params.attempt.attemptKey),
  ))
  await tx.insert(payments).values(params.legs.map((leg, index) => ({
    tenantId: scope.tenantId,
    saleId: saleRow.id,
    branchId: scope.branchId,
    amount: formatKwdMills(leg.amountMills),
    method: leg.method,
    reference: leg.reference,
    terminalId: leg.terminalId,
    terminalBusinessDate: leg.businessDate,
    receivedBy: scope.userId,
    sortOrder: index,
  })))
}

async function readAttemptById(tx: TenantDb, tenantId: string, attemptId: string, lock = false): Promise<SettleAttemptRow | null> {
  const where = and(
    eq(posPaymentAttempts.tenantId, tenantId),
    eq(posPaymentAttempts.id, attemptId),
  )
  const [row] = lock
    ? await tx.select(SETTLE_ATTEMPT_COLUMNS).from(posPaymentAttempts).where(where).for('update').limit(1)
    : await tx.select(SETTLE_ATTEMPT_COLUMNS).from(posPaymentAttempts).where(where).limit(1)
  return (row as SettleAttemptRow | undefined) ?? null
}

/**
 * Rebuilds the committed answer of one already-committed operation from the
 * stored rows: the receipt, the tender legs, the cash figures and the output
 * intent. Nothing is written on this path, so a confirmation that lost its
 * response answers identically after a restart, a reconnect or a closed
 * shift.
 */
async function readCommittedView(
  tx: TenantDb,
  scope: MobileOperationScope,
  row: MobileOperationRow,
  settledAttempt: MobileOperationConfirmView['settledAttempt'],
): Promise<MobileOperationResult<MobileOperationConfirmView>> {
  if (!row.resultRef) return { kind: 'invalid', code: 'OPERATION_STALE' }
  const [sale] = await tx.select({
    id: demoSales.id,
    receiptNo: demoSales.receiptNo,
    total: demoSales.total,
  }).from(demoSales).where(and(
    eq(demoSales.tenantId, scope.tenantId),
    eq(demoSales.id, row.resultRef),
  )).limit(1)
  if (!sale) {
    // The registry and the sale commit in one transaction; a committed
    // operation without its sale is corruption the writer refuses to answer.
    return { kind: 'unavailable' }
  }
  const lines = await tx.select({
    itemId: demoSaleLines.itemId,
    name: demoSaleLines.name,
    quantity: demoSaleLines.quantity,
    unitPrice: demoSaleLines.unitPrice,
    subtotal: demoSaleLines.subtotal,
  }).from(demoSaleLines).where(and(
    eq(demoSaleLines.tenantId, scope.tenantId),
    eq(demoSaleLines.saleId, sale.id),
  )).orderBy(asc(demoSaleLines.itemId))
  const tenderRows = await tx.select({
    method: demoSaleTenders.method,
    amount: demoSaleTenders.amount,
    change: demoSaleTenders.change,
  }).from(demoSaleTenders).where(and(
    eq(demoSaleTenders.tenantId, scope.tenantId),
    eq(demoSaleTenders.saleId, sale.id),
  )).orderBy(asc(demoSaleTenders.sortOrder), asc(demoSaleTenders.id))
  let cashKeptMills = BigInt(0)
  let changeMills = BigInt(0)
  const tenders: ConfirmTenderView[] = []
  for (const tender of tenderRows) {
    const amountMills = parseKwdMills(tender.amount)
    const tenderChangeMills = parseKwdMills(tender.change)
    if (amountMills === null || tenderChangeMills === null) return { kind: 'unavailable' }
    if (tender.method === 'cash') cashKeptMills += amountMills - tenderChangeMills
    changeMills += tenderChangeMills
    tenders.push({ method: tender.method, amount: tender.amount, change: tender.change })
  }
  const [intent] = await tx.select({ state: demoOutputIntents.state }).from(demoOutputIntents).where(and(
    eq(demoOutputIntents.tenantId, scope.tenantId),
    eq(demoOutputIntents.branchId, scope.branchId),
    eq(demoOutputIntents.documentKind, 'receipt'),
    eq(demoOutputIntents.documentId, sale.id),
    eq(demoOutputIntents.revision, 1),
  )).limit(1)
  return {
    kind: 'ok',
    value: {
      operationId: row.id,
      state: 'committed',
      revision: row.revision,
      generation: row.generation,
      resultRef: sale.id,
      receipt: {
        saleId: sale.id,
        receiptNo: sale.receiptNo,
        total: sale.total,
        payment: 'simulated',
        lines: lines.map(({ itemId, name, quantity, unitPrice, subtotal }) => ({
          itemId, name, quantity, price: unitPrice, subtotal,
        })),
      },
      tenders,
      cashKept: formatKwdMills(cashKeptMills),
      change: formatKwdMills(changeMills),
      outputIntent: {
        kind: 'receipt',
        documentId: sale.id,
        revision: 1,
        state: intent?.state ?? 'unclaimed',
        created: false,
      },
      settledAttempt: settledAttempt ?? null,
    },
  }
}

/**
 * Confirms one reserved sale operation (037-D T025). The caller has already
 * opened the tenant transaction and checked the branch scope; this function
 * takes the slot-0 row lock, re-reads the fresh permission after the wait,
 * refuses a stale, closed or changed request, re-reads the fresh permission
 * once more after the shift, item and attempt waits, and commits the sale
 * once.
 */
export async function confirmMobileOperation(
  tx: TenantDb,
  input: MobileConfirmInput,
): Promise<MobileOperationResult<MobileOperationConfirmView>> {
  const scope: MobileOperationScope = {
    tenantId: input.binding.tenantId,
    branchId: input.binding.branchId,
    userId: input.actor.userId,
  }
  // The writer's own branch check over the scoped person the route callback
  // passed: the bound branch must be inside the live branch scope before the
  // writer touches any row. The route keeps its own check; this one guards
  // every direct call of the writer.
  requireBranchAccess(scopeOf(input.person), scope.branchId)
  // Slot 0: the scoped operation row, before every other row of the request.
  const row = await lockMobileOperation(tx, scope, input.operationId, 'sale')
  if (!row) return { kind: 'missing' }
  if (row.userId !== input.actor.userId) return { kind: 'missing' }
  // The fresh permission read AFTER the slot-0 wait: a member or permission
  // revoked while the request waited cannot confirm.
  const fresh = await reauthorizeMobileOperation(tx, input.session, input.actor, input.binding)
  if (fresh.kind !== 'ok') return fresh
  // The presented terms must be exactly the frozen ones: the recomputed
  // DraftStore digest, the accepted revision and the active generation.
  const fingerprint = computeOperationTermsFingerprint(
    input.input.shiftId,
    input.input.customerId ?? null,
    input.input.lines,
  )
  if (input.input.termsFingerprint !== fingerprint) return { kind: 'invalid', code: 'INVALID_REQUEST' }
  if (input.input.revision !== row.revision || fingerprint !== row.termsFingerprint ||
    input.input.generation !== row.generation) {
    return { kind: 'invalid', code: 'OPERATION_STALE' }
  }
  // The canonical answer of an already committed matching confirmation. No
  // business row is locked and no shift is required to be open: a lost
  // response must stay answerable after a restart. A replay that restates
  // different tenders under the same operation key is a reused key with
  // changed terms and is refused.
  if (row.state === 'committed') {
    if (!row.resultRef) return { kind: 'invalid', code: 'OPERATION_STALE' }
    const tenderRows = await tx.select({
      method: demoSaleTenders.method,
      amount: demoSaleTenders.amount,
      change: demoSaleTenders.change,
    }).from(demoSaleTenders).where(and(
      eq(demoSaleTenders.tenantId, scope.tenantId),
      eq(demoSaleTenders.saleId, row.resultRef),
    )).orderBy(asc(demoSaleTenders.sortOrder), asc(demoSaleTenders.id))
    if (input.input.tenders) {
      if (input.input.tenders.length !== tenderRows.length) {
        return { kind: 'invalid', code: 'IDEMPOTENCY_CONFLICT' }
      }
      for (const [index, presented] of input.input.tenders.entries()) {
        const stored = tenderRows[index]
        const presentedAmount = parseKwdMills(presented.amount)
        const presentedChange = parseKwdMills(presented.change ?? '0.000')
        const storedAmount = parseKwdMills(stored?.amount ?? '')
        const storedChange = parseKwdMills(stored?.change ?? '')
        if (!stored || presented.method !== stored.method || presentedAmount === null || storedAmount === null ||
          presentedAmount !== storedAmount || presentedChange === null || storedChange === null ||
          presentedChange !== storedChange) {
          return { kind: 'invalid', code: 'IDEMPOTENCY_CONFLICT' }
        }
      }
    }
    let replayAttempt: MobileOperationConfirmView['settledAttempt'] = null
    if (row.paymentAttemptId) {
      const attempt = await readAttemptById(tx, scope.tenantId, row.paymentAttemptId)
      if (attempt) {
        replayAttempt = { attemptKey: attempt.attemptKey, state: attempt.state, attemptRevision: attempt.version }
      }
    }
    return readCommittedView(tx, scope, row, replayAttempt)
  }
  if (row.state === 'closed_no_effect') {
    // A sealed generation is never revived; a fresh attempt is a new
    // operation under a new reserve and a fresh eligibility check.
    return { kind: 'invalid', code: 'OPERATION_STALE' }
  }
  const settling = row.state === 'manual_review'

  // Slot-1 analogue: the demo shift row, then the catalog rows.
  const locked = await lockDemoShift(tx, {
    tenantId: scope.tenantId, branchId: scope.branchId, userId: scope.userId,
  }, input.input.shiftId)
  if (!locked.ok) {
    if (locked.kind === 'denied') return { kind: 'denied' }
    if (locked.code === 'SHIFT_NOT_OPEN' || locked.code === 'INSUFFICIENT_STOCK') {
      return { kind: 'invalid', code: locked.code }
    }
    return { kind: 'invalid', code: 'INVALID_REQUEST' }
  }
  if (locked.value.status !== 'open') return { kind: 'invalid', code: 'SHIFT_NOT_OPEN' }

  const priced = await priceFrozenCart(tx, scope, input.input)
  if (!priced.ok) return { kind: 'invalid', code: priced.code }
  const customerId = input.input.customerId ?? null
  // The scoped, active demo customer of the cart, validated with the same
  // rule the demo writer uses; a credit leg requires it.
  if (customerId && !(await demoCustomerExists(tx, {
    tenantId: scope.tenantId, branchId: scope.branchId, userId: scope.userId,
  }, customerId))) {
    return { kind: 'invalid', code: 'INVALID_REQUEST' }
  }

  let tenders: ConfirmedTender[]
  let cashKeptMills: bigint
  let settledAttempt: MobileOperationConfirmView['settledAttempt']
  let settledAttemptRow: SettleAttemptRow | null = null
  let settleLegs: SettleLeg[] = []
  if (settling) {
    // The settlement of a verified approved external collection. The linked
    // attempt row is locked FOR UPDATE under the operation fence; the
    // settlement runs only for an attempt that carries the RECORDED
    // verified_approved disposition, an approved reference per leg and the
    // same frozen terms and tender amount, and that has not settled before.
    if (!row.paymentAttemptId) return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    const attempt = await readAttemptById(tx, scope.tenantId, row.paymentAttemptId, true)
    if (!attempt || attempt.saleId || attempt.state === 'settled') {
      return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    }
    if (attempt.state !== 'approved') {
      return openPaymentAttempt(attempt.state)
        ? { kind: 'invalid', code: 'EXTERNAL_COLLECTION_BLOCKED' }
        : { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    }
    const stored = (attempt.results ?? {}) as AttemptResults
    if (stored.resolution?.decision !== 'verified_approved') {
      return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    }
    const terms = (attempt.terms ?? null) as MobileExternalAttemptTerms | null
    if (terms?.operation !== 'mobile_external' || terms.operationId !== row.id ||
      terms.termsFingerprint !== row.termsFingerprint) {
      return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    }
    const currency = await getTenantCurrency(tx, scope.tenantId)
    if (attempt.currency !== currency) return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    const totalMills = priced.totalMills
    if (parseKwdMills(attempt.amount) !== totalMills) {
      return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    }
    const legs = terms.payments ?? []
    if (legs.length === 0) return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    let legSumMills = BigInt(0)
    settleLegs = []
    for (const [index, leg] of legs.entries()) {
      const amountMills = parseKwdMills(String(leg.amount ?? ''))
      const terminalId = typeof leg.terminalId === 'string' ? leg.terminalId.trim() : ''
      const businessDate = typeof leg.businessDate === 'string' ? leg.businessDate : ''
      const evidence = stored.evidence?.[index]
      const reference = typeof evidence?.reference === 'string' ? evidence.reference.trim() : ''
      // Every leg must be a verified card/KNET collection with an approved
      // reference for exactly the amount the attempt protected; anything
      // else is an unverified collection the settlement refuses.
      if (!leg.method || amountMills === null || (leg.method !== 'knet' && leg.method !== 'card') ||
        !terminalId || !businessDate || !evidence || evidence.outcome !== 'approved' ||
        evidence.currency !== attempt.currency || !reference ||
        parseKwdMills(evidence.actualAmount) !== amountMills) {
        return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
      }
      settleLegs.push({ method: leg.method, amountMills, terminalId, businessDate, reference })
      legSumMills += amountMills
    }
    // The legs of the verified approval must collect the exact total, and a
    // presented tender list may only restate that approval verbatim.
    if (legSumMills !== totalMills) {
      return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
    }
    if (input.input.tenders) {
      if (input.input.tenders.length !== legs.length) {
        return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
      }
      for (const [index, presented] of input.input.tenders.entries()) {
        const leg = legs[index]
        const presentedAmount = parseKwdMills(presented.amount)
        const legAmount = parseKwdMills(String(leg?.amount ?? ''))
        if (!leg || presented.method !== leg.method || presentedAmount === null || legAmount === null ||
          presentedAmount !== legAmount ||
          (presented.change !== undefined && parseKwdMills(presented.change) !== BigInt(0))) {
          return { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
        }
      }
    }
    tenders = settleLegs.map((leg) => ({ method: leg.method, amountMills: leg.amountMills, changeMills: BigInt(0) }))
    cashKeptMills = BigInt(0)
    settledAttempt = null
    settledAttemptRow = attempt
  } else {
    if (row.paymentAttemptId) {
      // An exposure recorded on this generation must be resolved first: the
      // confirm refuses while an external collection is possible or open.
      const attempt = await readAttemptById(tx, scope.tenantId, row.paymentAttemptId)
      if (attempt) {
        return openPaymentAttempt(attempt.state)
          ? { kind: 'invalid', code: 'EXTERNAL_COLLECTION_BLOCKED' }
          : { kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' }
      }
    }
    const validated = validateTenders(input.input.tenders, priced.totalMills, customerId)
    if (!validated.ok) return { kind: 'invalid', code: 'INVALID_REQUEST' }
    tenders = validated.confirmed
    cashKeptMills = validated.cashKeptMills
    settledAttempt = null
  }

  // Every wait of this request is behind it: the fresh permission is read
  // once more before the first write, so a revocation during any wait cannot
  // confirm.
  const freshAfterWaits = await reauthorizeMobileOperation(tx, input.session, input.actor, input.binding)
  if (freshAfterWaits.kind !== 'ok') return freshAfterWaits
  if (!settling) {
    // The observed contention state while this transaction holds the fence;
    // written only when no refusal can follow.
    await tx.update(mobileOperations).set({ state: 'in_progress', updatedAt: new Date() }).where(and(
      eq(mobileOperations.tenantId, scope.tenantId),
      eq(mobileOperations.id, row.id),
    ))
  }

  const committed = await commitConfirmedSale(tx, scope, {
    operationId: row.id,
    fingerprint: row.termsFingerprint,
    shiftId: input.input.shiftId,
    customerId,
    priced: priced.priced,
    totalMills: priced.totalMills,
    tenders,
    cashKeptMills,
  })
  if (settledAttemptRow) {
    // The canonical real sale record the settled attempt's foreign key
    // demands (drizzle/0180), written in the same transaction as the demo
    // receipt and the attempt's terminal marker.
    await writeCanonicalSettledSale(tx, scope, {
      priced: priced.priced,
      totalMills: priced.totalMills,
      legs: settleLegs,
      attempt: settledAttemptRow,
    })
    settledAttempt = {
      attemptKey: settledAttemptRow.attemptKey,
      state: 'settled',
      attemptRevision: settledAttemptRow.version + 1,
    }
  }
  await tx.update(mobileOperations).set({
    state: 'committed',
    resultRef: committed.saleId,
    updatedAt: new Date(),
  }).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, row.id),
  ))
  const committedRow: MobileOperationRow = {
    ...row,
    state: 'committed',
    resultRef: committed.saleId,
    updatedAt: new Date(),
  }
  const view = await readCommittedView(tx, scope, committedRow, settledAttempt)
  if (view.kind !== 'ok') return view
  return { kind: 'ok', value: { ...view.value, outputIntent: { ...view.value.outputIntent, created: committed.intentCreated } } }
}
