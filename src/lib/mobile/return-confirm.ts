import crypto from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import {
  mobileOperations, payments, refunds, saleItems, sales, type PaymentMethod,
} from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { paymentInsert, refundInsert, salesInsert } from '@/lib/branches/inserts'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { finaliseSaleStock, prelockSaleStock, type SaleStockPrelock } from '@/lib/sales/sale-finalisation'
import { formatKwdMills, parseKwdMills } from './pos-money'
import {
  demoCustomers, demoItems, demoReturnLines, demoReturnRefunds, demoReturns, demoShifts,
} from './pos-schema'
import {
  findPendingMobileOperation, lockMobileOperation, readMobileOperationById,
  reauthorizeMobileOperation, refuseMobileOperation,
  type MobileOperationResult, type MobileOperationRow, type MobileOperationScope,
} from './operations'
import { lockDemoShift, type MobilePosBinding } from './pos'
import {
  computeReturnIntentFingerprint, readReturnableInvoice,
  type ReturnableInvoice, type ReturnableLine, type ReturnableTender,
} from './return'
import type { MobileReturnConfirmInput } from './return-schemas'
import type { MobileActor } from './company-access'
import type { MobileSession } from './session'

// 037-D T029: the transactionally fenced confirmation of one linked return
// (FR-009/FR-013/FR-014). Every confirm runs in the one tenant transaction
// of the bound context, in the shared lock order (docs/pospay/LOCK_ORDER.md):
// the request authorizes first, then takes the scoped mobile_operations row
// FOR UPDATE (slot 0) — reserving it with the recomputed intent fingerprint
// when it does not exist yet — re-reads the live membership, branch and
// processReturns permission AFTER that wait, locks the open demo shift of
// the cashier (slot 1, the drawer the refund is paid out of), then the
// original invoice — the transaction-scoped advisory key of the tenant and
// the immutable demo invoice, or the shared sales row FOR UPDATE — then the
// inventory the returned goods restock, and only then re-reads the fresh
// permission once more and validates the intent against the locked remaining
// amounts, so a revocation during any wait of the request cannot commit.
// The commit is atomic: the return record with its lines and refund legs,
// the stock restock, the drawer movement of the cash that leaves, the
// durable receivable reduction of a credit leg and the committed operation
// result. A repeated matching confirmation returns the stored answer even
// after a lost response; a changed intent under the same operation id is
// refused; a fresh partial return after a committed one is a new operation
// under a fresh validation. A refused intent rolls its reservation back
// with the transaction, so nothing of it stays behind.
//
// Two invoice kinds are answered: the T025 demo invoices (mobile_demo) and
// the shared web records of the isolated demo database, the latter with the
// writer semantics of the shared /api/sales return path — its own
// refundable-tender computation, its record shapes, its per-method refund
// audit rows with negative payment rows and its stock finalisation. The
// drawer of the demo store is the demo shift of the cashier for both kinds;
// no canonical shift row exists in the demo flow and no customer-credit or
// ledger subsystem runs where the demo store carries none — those FR-013
// effects remain the shared /api/sales writer's domain in the connected
// product.

export interface MobileReturnConfirmParams {
  session: MobileSession
  actor: MobileActor
  binding: MobilePosBinding
  /** The scoped person of the route callback, for the writer's own branch check. */
  person: TenantSessionContext
  input: MobileReturnConfirmInput
}

/** The committed answer of one confirmed return, in contract vocabulary. */
export interface MobileReturnConfirmView {
  operationId: string
  state: 'committed'
  /** The canonical result reference — the return record id. */
  resultRef: string
  invoiceId: string
  /** The value that went back to the customer, as a positive scale-3 string. */
  total: string
}

/** One validated return line: the original line and the quantity that comes back. */
interface ValidatedLine {
  line: ReturnableLine
  quantity: number
  subtotalMills: bigint
}

/** One validated refund leg: the original tender and the amount that goes back over it. */
interface ValidatedRefund {
  tender: ReturnableTender
  amountMills: bigint
}

/** The validated intent, ready for the commit. */
interface ValidatedIntent {
  lines: ValidatedLine[]
  refunds: ValidatedRefund[]
  totalMills: bigint
  cashRefundMills: bigint
  creditRefundMills: bigint
}

/** Merges duplicate line entries of one intent into one entry per line, keeping first-seen order. */
function mergeLines(lines: MobileReturnConfirmInput['lines']): Map<string, number> {
  const merged = new Map<string, number>()
  for (const line of lines) {
    merged.set(line.lineId, (merged.get(line.lineId) ?? 0) + line.quantity)
  }
  return merged
}

/**
 * Validates and merges the refund legs of one intent. EVERY leg is checked
 * on its own before it is merged: an amount that does not parse and a leg of
 * ZERO amount are refused individually — a zero leg is not a silent no-op
 * — so a merged allocation can never smuggle one in. The refusal throws and
 * rolls the reservation back, so nothing is written.
 */
function mergeRefunds(refunds: MobileReturnConfirmInput['refunds']): Map<string, bigint> {
  const merged = new Map<string, bigint>()
  for (const refund of refunds) {
    const mills = parseKwdMills(refund.amount)
    if (mills === null || mills === BigInt(0)) {
      refuseMobileOperation({ kind: 'invalid', code: 'INVALID_REQUEST' })
    }
    merged.set(refund.tenderId, (merged.get(refund.tenderId) ?? BigInt(0)) + mills)
  }
  return merged
}

/**
 * The share of an original line's stored tax that the returned quantity
 * takes back, in mills: the exact proportional part of the line's tax, so a
 * full return of the line takes its whole tax back (037-D T029 correction —
 * the share is `tax x quantity / original quantity`, both sides carried at
 * the column's three-decimal precision). The demo invoices carry no tax; the
 * shared web records of the demo database carry the tax their writer stored
 * on the line.
 */
function taxShareMills(line: ReturnableLine, quantity: number): bigint | null {
  const canonical = line.canonical
  if (!canonical) return null
  const quantityMills = BigInt(quantity) * BigInt(1000)
  const wholeMills = BigInt(Math.max(1, Math.round(line.originalQuantity * 1000)))
  return (canonical.taxAmountMills * quantityMills) / wholeMills
}

/**
 * Validates the presented intent against the locked invoice: every line
 * belongs to it and stays within its remaining quantity, every refund
 * belongs to it and stays within its remaining refundable balance, and the
 * refunds collect the server-computed value of the returned lines exactly.
 * The server's own figures are the only inputs — the client total is a
 * consequence of the arithmetic, never an input. Every refusal rolls the
 * reservation back with the transaction.
 */
function validateReturnIntent(invoice: ReturnableInvoice, input: MobileReturnConfirmInput): ValidatedIntent {
  const linesById = new Map(invoice.lines.map((line) => [line.lineId, line]))
  const tendersById = new Map(invoice.tenders.map((tender) => [tender.tenderId, tender]))

  const lines: ValidatedLine[] = []
  let totalMills = BigInt(0)
  for (const [lineId, quantity] of mergeLines(input.lines)) {
    const line = linesById.get(lineId)
    if (!line) refuseMobileOperation({ kind: 'invalid', code: 'INVALID_REQUEST' })
    // An excess over what prior returns left of the line is refused before
    // any effect (FR-014).
    if (line.remainingQuantity < quantity) {
      refuseMobileOperation({ kind: 'invalid', code: 'RETURN_EXCEEDS_REMAINING' })
    }
    const subtotalMills = line.unitPriceMills * BigInt(quantity)
    lines.push({ line, quantity, subtotalMills })
    totalMills += subtotalMills
  }

  const validated: ValidatedRefund[] = []
  let refundMills = BigInt(0)
  let cashRefundMills = BigInt(0)
  let creditRefundMills = BigInt(0)
  for (const [tenderId, amountMills] of mergeRefunds(input.refunds)) {
    const tender = tendersById.get(tenderId)
    if (!tender) refuseMobileOperation({ kind: 'invalid', code: 'INVALID_REQUEST' })
    // An excess over one tender's remaining balance is refused before any
    // effect, even when the combined balances would cover it (FR-014).
    if (amountMills > tender.remainingMills) {
      refuseMobileOperation({ kind: 'invalid', code: 'RETURN_EXCEEDS_REMAINING' })
    }
    validated.push({ tender, amountMills })
    refundMills += amountMills
    if (tender.method === 'cash') cashRefundMills += amountMills
    if (tender.method === 'credit') creditRefundMills += amountMills
  }
  // The refund legs collect the value of the returned goods exactly: a
  // different total is a malformed intent, not a partial allocation.
  if (refundMills !== totalMills) {
    refuseMobileOperation({ kind: 'invalid', code: 'INVALID_REQUEST' })
  }
  // A credit leg pays the durable receivable of the sale's customer back;
  // without that customer there is nothing to reduce.
  if (creditRefundMills > BigInt(0) && !invoice.customerId) {
    refuseMobileOperation({ kind: 'invalid', code: 'INVALID_REQUEST' })
  }
  return { lines, refunds: validated, totalMills, cashRefundMills, creditRefundMills }
}

/**
 * Confirms one linked return (037-D T029). The caller has already opened the
 * tenant transaction and checked the branch scope; this function reserves
 * and takes the slot-0 row lock, re-reads the fresh processReturns permission
 * after the wait, refuses a stale, closed or changed request, locks the
 * shift, the original invoice and the restocked inventory in the shared
 * order, re-reads the fresh permission once more after every wait and
 * commits the return once.
 */
export async function confirmMobileReturn(
  tx: TenantDb,
  params: MobileReturnConfirmParams,
): Promise<MobileOperationResult<MobileReturnConfirmView>> {
  const { session, actor, binding, input } = params
  const scope: MobileOperationScope = {
    tenantId: binding.tenantId,
    branchId: binding.branchId,
    userId: actor.userId,
  }
  // The writer's own branch check over the scoped person the route callback
  // passed: the bound branch must be inside the live branch scope before the
  // writer touches any row. The route keeps its own check; this one guards
  // every direct call of the writer.
  requireBranchAccess(scopeOf(params.person), scope.branchId)
  // The canonical fingerprint of the presented intent: the original invoice,
  // the paying shift, the returned lines and the refund legs.
  const fingerprint = computeReturnIntentFingerprint(
    input.invoiceId, input.shiftId, input.lines, input.refunds,
  )

  // Slot 0: the scoped operation row, before every other row of the request.
  // The confirm reserves the row itself (the return flow has no separate
  // reserve): the proposed id and the work binding — the original invoice —
  // are frozen with the fingerprint before any business lock is taken, and
  // the scoped pending uniqueness of the registry serializes competing
  // intents for the same invoice. From here on every refusal travels as a
  // MobileOperationRefused, so a refused intent rolls its reservation back
  // with the transaction and nothing of it stays behind.
  const reserved = await reserveReturnOperation(tx, scope, input, fingerprint)
  if (reserved.kind === 'missing') return { kind: 'missing' }
  if (reserved.kind === 'conflict') return { kind: 'invalid', code: 'OPERATION_CONFLICT' }
  const row = reserved.row
  // The fresh permission read AFTER the slot-0 wait: a member or a
  // processReturns permission revoked while the request waited cannot confirm.
  const fresh = await reauthorizeMobileOperation(tx, session, actor, binding, 'processReturns')
  if (fresh.kind !== 'ok') refuseMobileOperation(fresh)

  // The canonical answer of an already committed matching confirmation. No
  // business row is locked and no shift is required to be open: a lost
  // response must stay answerable after a restart.
  if (row.state === 'committed') {
    if (row.termsFingerprint !== fingerprint) {
      refuseMobileOperation({ kind: 'invalid', code: 'IDEMPOTENCY_CONFLICT' })
    }
    if (!row.resultRef) return { kind: 'invalid', code: 'OPERATION_STALE' }
    return readCommittedReturnView(tx, scope, row, input.invoiceId)
  }
  if (row.state === 'closed_no_effect') {
    // A sealed generation is never revived; a fresh partial return is a new
    // operation under a new intent and a fresh validation.
    refuseMobileOperation({ kind: 'invalid', code: 'OPERATION_STALE' })
  }
  if (row.state === 'manual_review') {
    refuseMobileOperation({ kind: 'invalid', code: 'OPERATION_RESOLUTION_REFUSED' })
  }
  if (row.termsFingerprint !== fingerprint) {
    // A reused operation key with a changed intent is refused, the same way
    // the sale confirm refuses a reused key with changed terms.
    refuseMobileOperation({ kind: 'invalid', code: 'IDEMPOTENCY_CONFLICT' })
  }

  // Slot 1: the demo shift whose drawer pays the refund out. It must be the
  // bound cashier's open shift of the bound branch.
  const locked = await lockDemoShift(tx, {
    tenantId: scope.tenantId, branchId: scope.branchId, userId: scope.userId,
  }, input.shiftId)
  if (!locked.ok) {
    if (locked.kind === 'denied') refuseMobileOperation({ kind: 'denied' })
    refuseMobileOperation({ kind: 'invalid', code: 'SHIFT_NOT_OPEN' })
  }
  if (locked.value.status !== 'open') {
    refuseMobileOperation({ kind: 'invalid', code: 'SHIFT_NOT_OPEN' })
  }

  // The original invoice, locked in the shared order before any child row is
  // read. A wrong branch, an unknown invoice and an invoice that cannot be
  // returned are refused before any effect.
  const invoice = await readReturnableInvoice(tx, scope, input.invoiceId, true)
  if (invoice.kind === 'missing') refuseMobileOperation({ kind: 'missing' })
  if (invoice.kind === 'invalid') refuseMobileOperation(invoice)
  if (invoice.kind === 'unavailable') refuseMobileOperation({ kind: 'unavailable' })

  const intent = validateReturnIntent(invoice.value, input)

  // The prelocked stock rows of a shared web record's stock location, taken
  // below before the last fresh permission read and handed to the commit.
  let prelockedStock: SaleStockPrelock | null = null

  // The cash that leaves the drawer of this shift cannot exceed the cash the
  // shift holds — the same refusal the shared writer answers before it pays
  // a cash refund out.
  const expectedCashMills = parseKwdMills(locked.value.expectedCash)
  if (expectedCashMills === null) refuseMobileOperation({ kind: 'unavailable' })
  if (intent.cashRefundMills > expectedCashMills) {
    refuseMobileOperation({ kind: 'invalid', code: 'REFUND_CASH_EXCEEDS_DRAWER' })
  }

  // The inventory the returned goods restock, locked BEFORE the last fresh
  // permission read (037-D T029 correction): the stock rows are a contention
  // point of the shared order, so a member or a processReturns permission
  // revoked while this request waited on them cannot commit. The demo items
  // are locked in ascending id order, the order the sale writer uses; the
  // stock rows of a shared web record are prelocked by the shared
  // finalisation's own prelock, which the commit below reuses so it writes
  // without taking any lock of its own.
  const stockLines = intent.lines.map((entry) => ({
    itemId: entry.line.itemId,
    name: entry.line.name,
    quantity: -entry.quantity,
    baseMills: BigInt(entry.quantity) * BigInt(1000) * BigInt(-1),
  }))
  if (invoice.value.kind === 'demo') {
    const itemIds = [...new Set(intent.lines.map((entry) => entry.line.itemId as string))].sort()
    if (itemIds.length > 0) {
      await tx.select({ id: demoItems.id }).from(demoItems).where(and(
        eq(demoItems.tenantId, scope.tenantId),
        eq(demoItems.branchId, scope.branchId),
        inArray(demoItems.id, itemIds),
      )).orderBy(asc(demoItems.id)).for('update')
    }
  } else {
    const warehouseId = invoice.value.canonical?.warehouseId ?? null
    if (warehouseId) {
      prelockedStock = await prelockSaleStock({
        tx,
        tenantId: scope.tenantId,
        warehouseId,
        lines: stockLines,
      })
    }
  }

  // Every wait of this request is behind it: the fresh permission is read
  // once more before the first write, so a revocation during any wait — the
  // operation fence, the shift, the original invoice and the stock rows —
  // cannot confirm.
  const freshAfterWaits = await reauthorizeMobileOperation(tx, session, actor, binding, 'processReturns')
  if (freshAfterWaits.kind !== 'ok') refuseMobileOperation(freshAfterWaits)
  // The observed contention state while this transaction holds the fence;
  // written only when no refusal can follow.
  await tx.update(mobileOperations).set({ state: 'in_progress', updatedAt: new Date() }).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, row.id),
  ))

  const committed = invoice.value.kind === 'demo'
    ? await commitDemoReturn(tx, scope, row, input.shiftId, invoice.value, intent)
    : await commitCanonicalReturn(tx, scope, input.shiftId, invoice.value, intent, stockLines, prelockedStock)

  await tx.update(mobileOperations).set({
    state: 'committed',
    resultRef: committed.resultRef,
    updatedAt: new Date(),
  }).where(and(
    eq(mobileOperations.tenantId, scope.tenantId),
    eq(mobileOperations.id, row.id),
  ))
  return {
    kind: 'ok',
    value: {
      operationId: row.id,
      state: 'committed',
      resultRef: committed.resultRef,
      invoiceId: input.invoiceId,
      total: formatKwdMills(intent.totalMills),
    },
  }
}

/**
 * Reserves the scoped return operation of one original invoice and takes its
 * slot-0 row lock. An existing row of the proposed id must belong to the
 * bound branch and user, carry the return kind and answer the same original
 * invoice: a matching repeat returns the locked row (the lost-response
 * path), a foreign id answers `missing` without disclosing anything and a
 * kind or work reference the presented intent does not match is refused. A
 * fresh id inserts its reservation — the scoped pending uniqueness
 * arbitrates a race — and a reservation that lost the race to another
 * unresolved intent of the same invoice answers `conflict`.
 */
async function reserveReturnOperation(
  tx: TenantDb,
  scope: MobileOperationScope,
  input: MobileReturnConfirmInput,
  fingerprint: string,
): Promise<{ kind: 'found'; row: MobileOperationRow } | { kind: 'missing' } | { kind: 'conflict' }> {
  const existing = await readExistingReturnOperation(tx, scope, input)
  if (existing.kind === 'found') return existing
  if (existing.kind === 'foreign') return { kind: 'missing' }
  const [inserted] = await tx.insert(mobileOperations).values({
    tenantId: scope.tenantId,
    id: input.operationId,
    branchId: scope.branchId,
    userId: scope.userId,
    kind: 'return',
    workRef: input.invoiceId,
    revision: 1,
    termsFingerprint: fingerprint,
  }).onConflictDoNothing().returning({ id: mobileOperations.id })
  if (inserted) {
    const row = await lockMobileOperation(tx, scope, input.operationId, 'return')
    if (row) return { kind: 'found', row }
    return { kind: 'missing' }
  }
  // The insert lost a race: either the same id was reserved concurrently
  // (the replay path) or another unresolved intent of the same invoice holds
  // the scoped pending slot. The pending row may also have vanished between
  // the conflict and this read, so one retry of the reservation follows.
  const raced = await readExistingReturnOperation(tx, scope, input)
  if (raced.kind === 'found') return raced
  if (raced.kind === 'foreign') return { kind: 'missing' }
  const pending = await findPendingMobileOperation(tx, scope, 'return', input.invoiceId)
  if (pending) return { kind: 'conflict' }
  const [retried] = await tx.insert(mobileOperations).values({
    tenantId: scope.tenantId,
    id: input.operationId,
    branchId: scope.branchId,
    userId: scope.userId,
    kind: 'return',
    workRef: input.invoiceId,
    revision: 1,
    termsFingerprint: fingerprint,
  }).onConflictDoNothing().returning({ id: mobileOperations.id })
  if (retried) {
    const row = await lockMobileOperation(tx, scope, input.operationId, 'return')
    if (row) return { kind: 'found', row }
  }
  return { kind: 'conflict' }
}

/**
 * Reads the tenant-wide row of one proposed operation id and checks it
 * against the bound scope and the return work binding. `foreign` marks an id
 * of another branch or user (answered as missing, nothing disclosed) and a
 * kind or work reference the presented intent does not match is refused with
 * a rollback.
 */
async function readExistingReturnOperation(
  tx: TenantDb,
  scope: MobileOperationScope,
  input: MobileReturnConfirmInput,
): Promise<{ kind: 'absent' } | { kind: 'foreign' } | { kind: 'found'; row: MobileOperationRow }> {
  const existing = await readMobileOperationById(tx, scope.tenantId, input.operationId)
  if (!existing) return { kind: 'absent' }
  if (existing.branchId !== scope.branchId || existing.userId !== scope.userId) return { kind: 'foreign' }
  if (existing.kind !== 'return' || existing.workRef !== input.invoiceId) {
    refuseMobileOperation({ kind: 'invalid', code: 'OPERATION_CONFLICT' })
  }
  const row = await lockMobileOperation(tx, scope, input.operationId, 'return')
  if (!row) return { kind: 'absent' }
  return { kind: 'found', row }
}

/**
 * Rebuilds the committed answer of one already-committed return from its
 * stored record: nothing is written on this path, so a confirmation that
 * lost its response answers identically after a restart or a closed shift.
 */
async function readCommittedReturnView(
  tx: TenantDb,
  scope: MobileOperationScope,
  row: MobileOperationRow,
  invoiceId: string,
): Promise<MobileOperationResult<MobileReturnConfirmView>> {
  const resultRef = row.resultRef
  if (!resultRef) return { kind: 'invalid', code: 'OPERATION_STALE' }
  const [demoReturn] = await tx.select({ total: demoReturns.total }).from(demoReturns)
    .where(and(eq(demoReturns.tenantId, scope.tenantId), eq(demoReturns.id, resultRef))).limit(1)
  if (demoReturn) {
    return {
      kind: 'ok',
      value: { operationId: row.id, state: 'committed', resultRef, invoiceId, total: demoReturn.total },
    }
  }
  const [canonicalReturn] = await tx.select({ total: sales.total }).from(sales)
    .where(and(eq(sales.tenantId, scope.tenantId), eq(sales.id, resultRef))).limit(1)
  if (!canonicalReturn) {
    // The registry and the return commit in one transaction; a committed
    // operation without its record is corruption the writer refuses to answer.
    return { kind: 'unavailable' }
  }
  const totalMills = parseKwdMills(canonicalReturn.total)
  if (totalMills === null) return { kind: 'unavailable' }
  return {
    kind: 'ok',
    value: {
      operationId: row.id,
      state: 'committed',
      resultRef,
      invoiceId,
      // The shared writer stores the value of a return as a negative total;
      // the contract answers its magnitude.
      total: formatKwdMills(-totalMills),
    },
  }
}

interface CommittedReturn {
  resultRef: string
}

/**
 * Commits the return of one T025 demo invoice: the demo return record with
 * its lines and refund legs, the stock restock of the returned items, the
 * drawer movement of the cash that leaves the shift and the durable
 * receivable reduction of a credit leg — once, in the caller's transaction.
 */
async function commitDemoReturn(
  tx: TenantDb,
  scope: MobileOperationScope,
  row: MobileOperationRow,
  shiftId: string,
  invoice: ReturnableInvoice,
  intent: ValidatedIntent,
): Promise<CommittedReturn> {
  const returnId = crypto.randomUUID()
  const invoiceNo = `DEMO-RTN-${returnId.replace(/-/g, '').slice(0, 8).toUpperCase()}`
  await tx.insert(demoReturns).values({
    id: returnId,
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    shiftId,
    saleId: invoice.id,
    invoiceNo,
    // The idempotency key IS the operation id: one operation commits one
    // return, and the unique key of the demo store repeats the writer's
    // discipline.
    idempotencyKey: row.id,
    fingerprint: row.termsFingerprint,
    total: formatKwdMills(intent.totalMills),
  })
  await tx.insert(demoReturnLines).values(intent.lines.map((entry) => ({
    tenantId: scope.tenantId,
    returnId,
    lineId: entry.line.lineId,
    itemId: entry.line.itemId as string,
    quantity: entry.quantity,
    unitPrice: entry.line.unitPrice,
    subtotal: formatKwdMills(entry.subtotalMills),
  })))
  await tx.insert(demoReturnRefunds).values(intent.refunds.map((entry, index) => ({
    tenantId: scope.tenantId,
    returnId,
    tenderId: entry.tender.tenderId,
    method: entry.tender.method,
    amount: formatKwdMills(entry.amountMills),
    sortOrder: index,
  })))
  // The goods go back: the stock of every returned item grows once. The
  // items themselves were locked before the last fresh permission read (the
  // shared order), so this write only applies the restock.
  for (const entry of intent.lines) {
    await tx.update(demoItems)
      .set({ stock: sql`${demoItems.stock} + ${entry.quantity}` })
      .where(and(
        eq(demoItems.tenantId, scope.tenantId),
        eq(demoItems.id, entry.line.itemId as string),
      ))
  }
  // The cash that leaves the drawer of the shift the return happens in.
  if (intent.cashRefundMills > BigInt(0)) {
    await tx.update(demoShifts)
      .set({ expectedCash: sql`${demoShifts.expectedCash} - ${formatKwdMills(intent.cashRefundMills)}::numeric` })
      .where(eq(demoShifts.id, shiftId))
  }
  // The credit that goes back to the customer: the durable receivable the
  // original credit tender built shrinks once.
  if (intent.creditRefundMills > BigInt(0)) {
    await tx.update(demoCustomers)
      .set({ receivable: sql`${demoCustomers.receivable} - ${formatKwdMills(intent.creditRefundMills)}::numeric` })
      .where(and(
        eq(demoCustomers.tenantId, scope.tenantId),
        eq(demoCustomers.branchId, scope.branchId),
        eq(demoCustomers.id, invoice.customerId as string),
      ))
  }
  return { resultRef: returnId }
}

/**
 * Commits the return of one shared web record of the isolated demo database
 * with the record shapes and semantics of the shared /api/sales writer: the
 * return invoice (negative total, linked to the original through
 * returnAgainst and the original branch), its negative lines that identify
 * the original lines they answer, the per-method refund audit rows, the
 * negative payment rows of the money that went back, the drawer movement on
 * the demo shift the refund is paid out of and the stock finalisation of the
 * original stock location over the prelocked rows. No canonical shift row
 * exists in the demo flow and no customer-credit or ledger subsystem runs
 * where the demo store carries none.
 */
async function commitCanonicalReturn(
  tx: TenantDb,
  scope: MobileOperationScope,
  shiftId: string,
  invoice: ReturnableInvoice,
  intent: ValidatedIntent,
  stockLines: Array<{ itemId: string | null; name: string; quantity: number; baseMills: bigint }>,
  prelockedStock: SaleStockPrelock | null,
): Promise<CommittedReturn> {
  const invoiceNo = await nextCounterNumber(tx, scope.tenantId, 'RTN')
  const totalMills = intent.totalMills
  const taxMills = intent.lines.reduce((sum, entry) => {
    const share = taxShareMills(entry.line, entry.quantity)
    return share === null ? sum : sum + share
  }, BigInt(0))
  // The shares of the refund per method, in the order the legs were
  // presented: the audit rows and the payment rows follow the shared writer.
  const shares: Array<{ method: string; amountMills: bigint }> = []
  for (const entry of intent.refunds) {
    const existing = shares.find((share) => share.method === entry.tender.method)
    if (existing) existing.amountMills += entry.amountMills
    else shares.push({ method: entry.tender.method, amountMills: entry.amountMills })
  }
  const largestShare = [...shares].sort((left, right) =>
    (left.amountMills < right.amountMills ? 1 : left.amountMills > right.amountMills ? -1 : 0))[0]
  const [returnRow] = await tx.insert(sales).values(salesInsert({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    originalBranchId: invoice.branchId,
    customerId: invoice.customerId,
    warehouseId: invoice.canonical?.warehouseId ?? null,
    invoiceNo,
    status: 'completed',
    subtotal: formatKwdMills(-totalMills),
    discountAmount: '0',
    taxAmount: formatKwdMills(-taxMills),
    total: formatKwdMills(-totalMills),
    paidAmount: '0',
    // The method of the return is the method of the money that was paid
    // back: the method of its largest share (the shared writer's rule).
    paymentMethod: (largestShare?.method ?? 'cash') as PaymentMethod,
    isReturn: true,
    returnAgainst: invoice.id,
    createdBy: scope.userId,
  })).returning({ id: sales.id })
  const returnId = returnRow.id
  const insertedLines = await tx.insert(saleItems).values(intent.lines.map((entry) => ({
    tenantId: scope.tenantId,
    saleId: returnId,
    itemId: entry.line.itemId,
    itemName: entry.line.name,
    // Negative for returns; a quantity is not money. The line identifies the
    // original line it answers, so the remaining quantities of the next
    // partial return read what this one took.
    quantity: String(-entry.quantity),
    unitPrice: entry.line.unitPrice,
    taxRate: entry.line.canonical?.taxRate ?? '0',
    taxAmount: formatKwdMills(-(taxShareMills(entry.line, entry.quantity) ?? BigInt(0))),
    total: formatKwdMills(-entry.subtotalMills),
    originalSaleItemId: entry.line.lineId,
  }))).returning({ id: saleItems.id, originalSaleItemId: saleItems.originalSaleItemId })
  await tx.insert(refunds).values(shares.map((share) => refundInsert({
    tenantId: scope.tenantId,
    saleId: returnId,
    branchId: scope.branchId,
    originalSaleId: invoice.id,
    amount: formatKwdMills(share.amountMills),
    method: share.method,
    processedBy: scope.userId,
    reason: `Return ${invoiceNo} against original sale`,
  })))
  // The money a refund takes out: one negative payment row per money share,
  // the audit trail the shared writer keeps. A credit share is not money of
  // a drawer and writes no payment row.
  const moneyShares = shares.filter((share) => share.method !== 'credit')
  if (moneyShares.length > 0) {
    await tx.insert(payments).values(moneyShares.map((share, index) => paymentInsert({
      tenantId: scope.tenantId,
      saleId: returnId,
      branchId: scope.branchId,
      posOpeningEntryId: null,
      amount: formatKwdMills(-share.amountMills),
      method: share.method as PaymentMethod,
      receivedBy: scope.userId,
      sortOrder: index,
    })))
  }
  // The cash that leaves the drawer of the shift the return happens in —
  // the demo shift of the cashier is the drawer of the isolated demo store,
  // the same movement the demo-invoice return writes (037-D T029 correction:
  // the canonical return moves the drawer too, never leaves it stale).
  if (intent.cashRefundMills > BigInt(0)) {
    await tx.update(demoShifts)
      .set({ expectedCash: sql`${demoShifts.expectedCash} - ${formatKwdMills(intent.cashRefundMills)}::numeric` })
      .where(eq(demoShifts.id, shiftId))
  }
  // The goods go back to the stock location of the original sale, through
  // the shared finalisation the writer uses: the movement rows and the stock
  // of the tracked items, once, over the rows that were prelocked before the
  // last fresh permission read.
  const warehouseId = invoice.canonical?.warehouseId ?? null
  if (warehouseId) {
    await finaliseSaleStock({
      tx,
      tenantId: scope.tenantId,
      userId: scope.userId,
      warehouseId,
      warehouseBranchId: invoice.branchId,
      referenceType: 'return',
      referenceId: returnId,
      isReturn: true,
      movementCreatedBy: scope.userId,
      notes: `Mobile return ${invoiceNo}`,
      prelock: prelockedStock,
      lines: intent.lines.map((entry) => ({
        itemId: entry.line.itemId,
        name: entry.line.name,
        quantity: -entry.quantity,
        baseMills: BigInt(entry.quantity) * BigInt(1000) * BigInt(-1),
        saleItemId: insertedLines.find((line) => line.originalSaleItemId === entry.line.lineId)?.id,
      })),
    })
  }
  return { resultRef: returnId }
}
