/** @jest-environment node */

/**
 * Owner decision (sale-batch reconciliation, station P06 split): POST
 * /api/accounting/payment-reconciliation/reconcile must refuse the WHOLE
 * request — with no persisted effect — when any allocation of the batch
 * exceeds the real live outstanding of its target sale, or would consume the
 * pending terminal amount of a protected split part. A refusal must leave the
 * unallocated receipts reusable and the pending marker of the split part
 * intact.
 *
 * The proofs of this file:
 * 1. A first valid allocation rolls back when a later line of the SAME sale
 *    exceeds the live outstanding by one fils (KWD 0.001).
 * 2. A first valid allocation rolls back when a later line assigns AVAILABLE
 *    money to a sale that is already paid (its live outstanding is zero).
 *    An exhausted receipt is NOT a refusal: the exact replay of a drained
 *    receipt stays a silent success with reconciled 0 and no effects, as the
 *    real PG and offline-credit contracts require.
 * 3. A positive EXACT payment against a sale whose split part is protected
 *    with a pending later_collection terminal attempt is refused; the prior
 *    valid allocation row of that sale survives, the pending marker survives,
 *    and the receipts stay usable for a retry.
 * 4. A batch of positive exact payments with no protection still settles —
 *    the refusal must never be broader than the two owner reasons.
 * 5. The journal-entry-backed path (sourceJeItemId) enforces the same refusal
 *    and the same rollback.
 * 6. A voided sale and a return are never a target: 400 SALE_NOT_PAYABLE,
 *    no resurrection of the voided invoice, no effects, retry still works.
 * 7. A legacy header-only payment is subtracted ONCE from the live
 *    outstanding, the one-fils over is detected on the FIRST line across a
 *    two-line batch whose repeated ids are spelled in mixed case, and each
 *    written reference carries the outstanding snapshot of its own moment.
 * 8. A mixed payment-entry + journal-entry batch against the SAME legacy
 *    invoice is refused on its second line (one fils over), and the exact
 *    retry writes two references, consumes the receipt delta exactly and
 *    writes both ledger rows.
 * 9. The screen flow GET → allocate FIFO → execute settles only the
 *    return-reduced due (10 invoiced, 2 paid, 3 credit note ⇒ 5 due, not the
 *    stale 8), leaves the extra 3.000 of an 8.000 receipt unallocated,
 *    reloads the settled invoice as absent, keeps the credit note a negative
 *    row, and suggests nothing positive for a sale whose split part is
 *    pending its terminal amount.
 *
 * Every refusal carries the contracted status and code — 400 SALE_NOT_PAYABLE,
 * 400 AMOUNT_OVER_OUTSTANDING, 409 PAYMENT_VERIFICATION_PENDING — with a
 * non-empty human-readable error. The exhausted-receipt replay keeps its
 * contracted silent success.
 */

import crypto from 'node:crypto'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { POST as reconcilePayments } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as planAllocations } from '@/app/api/accounting/payment-reconciliation/allocate/route'
import { GET as reconciliationSnapshot } from '@/app/api/accounting/payment-reconciliation/route'
import { POST as submitW02Journal } from '@/app/api/accounting/journal-entries/[id]/submit/route'

type Row = Record<string, unknown>
type Rows = (sql: string, args?: unknown[]) => Promise<Row[]>
type SplitDb = Awaited<ReturnType<typeof freshSplitScenario>>['db']

const RECEIPT_URL = 'http://localhost/api/accounting/payment-reconciliation/reconcile'

function reconcileRequest(allocations: unknown[], key?: string) {
  return new NextRequest(RECEIPT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify({ allocations }),
  })
}

/**
 * A client refusal — never a 5xx, never a missing reason, and when a contract
 * is passed, exactly the contracted status and code.
 */
async function expectWholeBatchRefused(response: Response, because: string,
  contract?: { status: number; code?: string }) {
  const status = response.status
  if (status < 400 || status >= 500) {
    let body: unknown = null
    try { body = await response.json() } catch { /* the body may already be consumed */ }
    throw new Error(
      `${because}: expected a client refusal (4xx), got ${status}: ${JSON.stringify(body)}`)
  }
  if (contract && status !== contract.status) {
    let body: unknown = null
    try { body = await response.json() } catch { /* the body may already be consumed */ }
    throw new Error(
      `${because}: expected status ${contract.status}, got ${status}: ${JSON.stringify(body)}`)
  }
  const body = (await response.json()) as Record<string, unknown> | null
  const reason = body && ['error', 'message', 'reason'].map((key) => body[key])
    .find((value) => typeof value === 'string' && value)
  if (!reason) {
    throw new Error(
      `${because}: the ${status} response must carry a human-readable reason, got ${JSON.stringify(body)}`)
  }
  if (contract && body?.code !== contract.code) {
    throw new Error(
      `${because}: expected code ${contract.code}, got ${JSON.stringify(body)}`)
  }
}

/** The broadcast count is compared as a delta, so earlier setup calls never interfere. */
function broadcastCount(): number {
  const broadcast = jest.requireMock('@/lib/websocket/broadcast') as { logAndBroadcast: jest.Mock }
  return broadcast.logAndBroadcast.mock.calls.length
}

function expectNoBroadcastSince(before: number, because: string) {
  const after = broadcastCount()
  if (after !== before) {
    throw new Error(`${because}: a refused batch must not broadcast, got ${after - before} new calls`)
  }
}

describe('POST /api/accounting/payment-reconciliation/reconcile refuses a whole sale batch (owner decision)', () => {
  /** A submitted customer receipt paid in cash at the header (company-level accounting screen). */
  async function cashReceipt(rows: Rows, tenantId: string, customerId: string, cashier: string,
    receivable: string, cash: string, amount: string) {
    const id = crypto.randomUUID()
    await rows(
      `insert into payment_entries(id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date,
        paid_amount,received_amount,unallocated_amount,total_allocated_amount,status,created_by,
        paid_from_account_id,paid_to_account_id)
       values($1,$2,$3,'receive','customer',$4,current_date,$5,$5,$5,'0.000','submitted',$6,$7,$8)`,
      [id, tenantId, 'PE-SALEBATCH-' + id.slice(0, 8), customerId, amount, cashier, receivable, cash],
    )
    return { id, amount }
  }

  async function openSale(db: SplitDb, tenantId: string, branchId: string, customerId: string | null, total: string) {
    const [row] = await db.insert(schema.sales).values({
      id: crypto.randomUUID(),
      tenantId,
      invoiceNo: 'INV-SALEBATCH-' + crypto.randomUUID().slice(0, 8),
      branchId,
      customerId,
      subtotal: total,
      total,
      paidAmount: '0.000',
      status: 'pending',
    }).returning()
    return row
  }

  const saleOf = (rows: Rows, id: string) => rows(
    'select total::text as total, paid_amount::text as paid, status from sales where id=$1', [id])
  const receiptOf = (rows: Rows, id: string) => rows(
    'select unallocated_amount::text as unallocated, total_allocated_amount::text as allocated ' +
    'from payment_entries where id=$1', [id])

  /**
   * The order of the stored references is ours, not the product's: no read
   * path of the reconciliation orders payment_entry_references (the screen,
   * the snapshot and the outstanding reader none of them do), so the rows
   * carry no contractual order. Both sides of a comparison are sorted with
   * this one deterministic key — the stored amount, then the snapshot — so
   * every field of every row still compares exactly, and only the incidental
   * row order is normalized.
   */
  const byAllocatedThenOutstanding = (a: Row, b: Row) =>
    (Number(a.allocated) - Number(b.allocated)) ||
    (Number(a.outstanding) - Number(b.outstanding))

  /** A submitted journal entry carrying money received from a customer on its credit side. */
  async function customerJournalReceipt(db: SplitDb, tenantId: string, cashier: string, fiscalYearId: string,
    receivable: string, cash: string, customerId: string | null, amount: string, entryNumber: string) {
    const entryId = crypto.randomUUID()
    await db.insert(schema.journalEntries).values({
      id: entryId, tenantId, entryNumber, postingDate: '2026-12-16',
      totalDebit: amount, totalCredit: amount, status: 'submitted',
      fiscalYearId, createdBy: cashier, submittedAt: new Date(), submittedBy: cashier,
    })
    await db.insert(schema.journalEntryItems).values({
      tenantId, journalEntryId: entryId, accountId: cash, debit: amount, credit: '0',
    })
    const [source] = await db.insert(schema.journalEntryItems).values({
      tenantId, journalEntryId: entryId, accountId: receivable, debit: '0', credit: amount,
      partyType: 'customer', partyId: customerId,
    }).returning()
    return { entryId, sourceJeItemId: source.id }
  }

  it('rolls back a first valid allocation when a later line of the same sale exceeds the live outstanding by one fils', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '2.250')
    const first = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')
    const second = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '2.000')

    // 1.000 + 1.251 = 2.251: the second line is one fils over the 1.250 that
    // remains of the live outstanding after the first line of the same batch.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: first.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
      { paymentEntryId: second.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.251' },
    ]))
    await expectWholeBatchRefused(response, 'one fils over the live outstanding',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'one fils over the live outstanding')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '2.250', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, first.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await receiptOf(rows, second.id)).toEqual([{ unallocated: '2.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id in ($1,$2)', [first.id, second.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id in ($1,$2)', [first.id, second.id]))
      .toEqual([])

    // The receipts are unharmed: the valid first allocation succeeds on retry.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: first.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '2.250', paid: '1.000', status: 'partial' }])
    expect(await receiptOf(rows, first.id)).toEqual([{ unallocated: '0.000', allocated: '1.000' }])
    expect(await receiptOf(rows, second.id)).toEqual([{ unallocated: '2.000', allocated: '0.000' }])
  }, 120000)

  it('rolls back a first valid allocation when available money is assigned to an already paid sale', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const paidSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '0.500')
    const openSaleRow = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.000')
    const available = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500')
    const spare = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500')

    // Pay the first sale in full with its own receipt, so the live
    // outstanding the batch later sees is exactly zero.
    const paid = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500')
    const settlePaidSale = await reconcilePayments(reconcileRequest([
      { paymentEntryId: paid.id, referenceType: 'sale', referenceId: paidSale.id, allocatedAmount: '0.500' },
    ]))
    expect(settlePaidSale.status).toBe(200)
    expect(await settlePaidSale.json()).toMatchObject({ success: true, reconciled: 1 })

    // The second line carries AVAILABLE money, so the only violation is its
    // target: an already paid sale owes nothing, and any allocation against
    // it exceeds the live outstanding.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: spare.id, referenceType: 'sale', referenceId: openSaleRow.id, allocatedAmount: '0.500' },
      { paymentEntryId: available.id, referenceType: 'sale', referenceId: paidSale.id, allocatedAmount: '0.500' },
    ]))
    await expectWholeBatchRefused(response, 'allocation against an already paid sale',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'allocation against an already paid sale')

    expect(await saleOf(rows, openSaleRow.id)).toEqual([{ total: '1.000', paid: '0.000', status: 'pending' }])
    expect(await saleOf(rows, paidSale.id)).toEqual([{ total: '0.500', paid: '0.500', status: 'completed' }])
    expect(await receiptOf(rows, spare.id)).toEqual([{ unallocated: '0.500', allocated: '0.000' }])
    expect(await receiptOf(rows, available.id)).toEqual([{ unallocated: '0.500', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id in ($1,$2)', [spare.id, available.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id in ($1,$2)', [spare.id, available.id]))
      .toEqual([])

    // The receipts are unharmed: the valid first allocation succeeds on retry.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: spare.id, referenceType: 'sale', referenceId: openSaleRow.id, allocatedAmount: '0.500' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, openSaleRow.id)).toEqual([{ total: '1.000', paid: '0.500', status: 'partial' }])
  }, 120000)

  it('keeps an exact replay of an exhausted receipt a silent success with reconciled 0 and no effects', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const settledSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '0.500')
    const otherSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.000')
    const drained = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500')
    const positive = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.250')

    // The receipt is drained by a valid earlier batch.
    const settled = await reconcilePayments(reconcileRequest([
      { paymentEntryId: drained.id, referenceType: 'sale', referenceId: settledSale.id, allocatedAmount: '0.500' },
    ]))
    expect(settled.status).toBe(200)
    expect(await settled.json()).toMatchObject({ success: true, reconciled: 1 })

    // A positive payment succeeds after the drain.
    const payment = await reconcilePayments(reconcileRequest([
      { paymentEntryId: positive.id, referenceType: 'sale', referenceId: otherSale.id, allocatedAmount: '0.250' },
    ]))
    expect(payment.status).toBe(200)

    // The exact replay of the drained receipt stays a silent success with
    // nothing reconciled and nothing changed.
    const quiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest([
      { paymentEntryId: drained.id, referenceType: 'sale', referenceId: settledSale.id, allocatedAmount: '0.500' },
    ]))
    expect(replay.status).toBe(200)
    expect(await replay.json()).toMatchObject({ success: true, reconciled: 0 })
    expectNoBroadcastSince(quiet, 'exhausted receipt replay')

    expect(await saleOf(rows, settledSale.id)).toEqual([{ total: '0.500', paid: '0.500', status: 'completed' }])
    expect(await receiptOf(rows, drained.id)).toEqual([{ unallocated: '0.000', allocated: '0.500' }])
    // The replay wrote no second reference row for the drained receipt.
    expect(await rows(
      'select allocated_amount::text as allocated from payment_entry_references where payment_entry_id=$1',
      [drained.id]))
      .toEqual([{ allocated: '0.500' }])
  }, 120000)

  it('refuses an exact payment that would consume a protected split part pending its terminal amount', async () => {
    // The sale was paid 1.000 in cash at the header of the checkout, so the
    // part it belongs to still owes 2.250 through the accounting screen.
    const { db, f, rows, t7, confirm, sale, split } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { body } = await confirm(f.unlimited.id)
    const invoice = await (await sale({ ...body, amountPaid: '1.000' })).json()

    // A prior valid allocation row, committed before the part got protected.
    const prior = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.250')
    expect((await reconcilePayments(reconcileRequest([
      { paymentEntryId: prior.id, referenceType: 'sale', referenceId: invoice.id, referenceNumber: invoice.invoiceNo, allocatedAmount: '0.250' },
    ]))).status).toBe(200)

    // The part of the invoice is protected with a pending later_collection
    // terminal attempt for the exact outstanding of 2.000.
    const attemptKey = crypto.randomUUID()
    const protect = await split({
      action: 'protect_payment', operation: 'later_collection', attemptKey, saleId: invoice.id,
      currency: 'KWD', allocationDigest: body.allocationDigest, expectedOutstanding: '2.000', total: '2.000',
      posOpeningEntryId: f.openings[0].id,
      payments: [{ method: 'card', terminalId: 'T7-SALEBATCH', businessDate: '2026-12-16', amount: '2.000' }],
    })
    expect(protect.status).toBe(200)

    const plainSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.000')
    const valid = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')
    const exact = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '2.000')

    // The second line is a positive EXACT payment of the live outstanding —
    // refused only because it would consume the protected pending amount.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: valid.id, referenceType: 'sale', referenceId: plainSale.id, allocatedAmount: '1.000' },
      { paymentEntryId: exact.id, referenceType: 'sale', referenceId: invoice.id, allocatedAmount: '2.000' },
    ]))
    await expectWholeBatchRefused(response, 'exact payment against a protected split part',
      { status: 409, code: 'PAYMENT_VERIFICATION_PENDING' })
    expectNoBroadcastSince(quiet, 'exact payment against a protected split part')

    expect(await saleOf(rows, invoice.id)).toEqual([{ total: '3.250', paid: '1.250', status: 'partial' }])
    expect(await saleOf(rows, plainSale.id)).toEqual([{ total: '1.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, valid.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await receiptOf(rows, exact.id)).toEqual([{ unallocated: '2.000', allocated: '0.000' }])
    // The prior valid row of the protected sale survives the conflict.
    expect(await rows(
      'select allocated_amount::text as allocated from payment_entry_references ' +
      'where payment_entry_id=$1 and reference_type=$2', [prior.id, 'sale']))
      .toEqual([{ allocated: '0.250' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id in ($1,$2)', [valid.id, exact.id]))
      .toEqual([])
    // The pending marker of the part survives: the terminal collection can
    // still proceed exactly as the cashier planned it.
    expect(await rows(
      "select pending_attempt_key as key, pending_attempt->>'state' as state, " +
      "pending_attempt->'terms'->>'expectedOutstanding' as expected " +
      'from restaurant_bill_parts where tenant_id=$1 and order_id=$2 and pending_attempt_key is not null',
      [f.a.tenantId, t7.order.id]))
      .toEqual([{ key: attemptKey, state: 'pending', expected: '2.000' }])

    // The receipts are reusable: the unprotected line settles on retry.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: valid.id, referenceType: 'sale', referenceId: plainSale.id, allocatedAmount: '1.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, plainSale.id)).toEqual([{ total: '1.000', paid: '1.000', status: 'completed' }])
    expect(await receiptOf(rows, exact.id)).toEqual([{ unallocated: '2.000', allocated: '0.000' }])
  }, 120000)

  it('still settles a batch of positive exact payments when nothing is protected', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.750')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.750')

    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.750' },
    ]))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '1.750', paid: '1.750', status: 'completed' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '1.750' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([{ amount: '-1.750' }])
  }, 120000)

  it('applies the same refusal and rollback on the journal-entry-backed path', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.500')

    // Two submitted customer receipts posted as journal entries (credit side
    // of the customer), each with 1.000 to allocate.
    const sourceOf = await Promise.all(['JE-SALEBATCH-1', 'JE-SALEBATCH-2'].map(entryNumber =>
      customerJournalReceipt(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
        receivable, cash, f.unlimited.id, '1.000', entryNumber)))

    // 1.000 + 0.501 = 1.501: the second line is one fils over the 0.500 that
    // remains after the first line of the same batch.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: sourceOf[0].sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
      { sourceJeItemId: sourceOf[1].sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '0.501' },
    ]))
    await expectWholeBatchRefused(response, 'one fils over the live outstanding (JE-backed)',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'one fils over the live outstanding (JE-backed)')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '1.500', paid: '0.000', status: 'pending' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id in ($1,$2)',
      [sourceOf[0].sourceJeItemId, sourceOf[1].sourceJeItemId])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id in ($1,$2)',
      [sourceOf[0].entryId, sourceOf[1].entryId])).toEqual([])

    const retry = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: sourceOf[0].sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '1.500', paid: '1.000', status: 'partial' }])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [sourceOf[0].entryId]))
      .toHaveLength(1)
  }, 120000)

  it('refuses a voided sale or a return as a target with SALE_NOT_PAYABLE and never resurrects them', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const payableSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.000')
    const voidedSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '1.000')
    await rows(`update sales set status='void', voided_at=now() where id=$1`, [voidedSale.id])
    const returnedSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '0.500')
    await rows(`update sales set is_return=true where id=$1`, [returnedSale.id])
    const spare = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')
    const bad = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')

    // The voided target is the second line of the batch.
    const quiet = broadcastCount()
    const voidedBatch = await reconcilePayments(reconcileRequest([
      { paymentEntryId: spare.id, referenceType: 'sale', referenceId: payableSale.id, allocatedAmount: '1.000' },
      { paymentEntryId: bad.id, referenceType: 'sale', referenceId: voidedSale.id, allocatedAmount: '1.000' },
    ]))
    await expectWholeBatchRefused(voidedBatch, 'voided sale target', { status: 400, code: 'SALE_NOT_PAYABLE' })
    expectNoBroadcastSince(quiet, 'voided sale target')

    expect(await saleOf(rows, payableSale.id)).toEqual([{ total: '1.000', paid: '0.000', status: 'pending' }])
    // No resurrection: the voided invoice keeps its status and its paid amount.
    expect(await saleOf(rows, voidedSale.id)).toEqual([{ total: '1.000', paid: '0.000', status: 'void' }])
    expect(await receiptOf(rows, spare.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await receiptOf(rows, bad.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id in ($1,$2)', [spare.id, bad.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id in ($1,$2)', [spare.id, bad.id]))
      .toEqual([])

    // The return target is refused as the FIRST line of its own batch.
    const quietReturn = broadcastCount()
    const returnBatch = await reconcilePayments(reconcileRequest([
      { paymentEntryId: bad.id, referenceType: 'sale', referenceId: returnedSale.id, allocatedAmount: '0.500' },
    ]))
    await expectWholeBatchRefused(returnBatch, 'return target', { status: 400, code: 'SALE_NOT_PAYABLE' })
    expectNoBroadcastSince(quietReturn, 'return target')

    expect(await saleOf(rows, returnedSale.id)).toEqual([{ total: '0.500', paid: '0.000', status: 'pending' }])

    // The retry without the not-payable lines settles normally.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: spare.id, referenceType: 'sale', referenceId: payableSale.id, allocatedAmount: '1.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, payableSale.id)).toEqual([{ total: '1.000', paid: '1.000', status: 'completed' }])
    expect(await saleOf(rows, voidedSale.id)).toEqual([{ total: '1.000', paid: '0.000', status: 'void' }])
    expect(await saleOf(rows, returnedSale.id)).toEqual([{ total: '0.500', paid: '0.000', status: 'pending' }])
  }, 120000)

  it('subtracts a legacy header-only payment once, detects a one-fils over on the first line across mixed-case repeated ids, and snapshots the outstanding per reference', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    // A legacy header-only payment: the money of the sale lives on its header
    // (paid_amount), with no payment row and no reference row carrying it.
    const legacySale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '2.000')
    await rows(`update sales set paid_amount='1.000', status='partial' where id=$1`, [legacySale.id])
    const exactSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '0.500')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '2.000')

    // Two lines against the SAME sale with its id spelled in mixed case, and
    // the same receipt id spelled differently per line. The live outstanding
    // is 2.000 minus the legacy 1.000 subtracted once, so the FIRST line
    // alone is one fils over what is still due.
    const upperId = (id: string) => id.toUpperCase()
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      {
        paymentEntryId: upperId(receipt.id), referenceType: 'sale',
        referenceId: upperId(legacySale.id), allocatedAmount: '1.001',
      },
      {
        paymentEntryId: receipt.id, referenceType: 'sale',
        referenceId: legacySale.id, allocatedAmount: '0.999',
      },
    ]))
    await expectWholeBatchRefused(response, 'one fils over the legacy-adjusted outstanding on the first line',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'one fils over the legacy-adjusted outstanding on the first line')

    expect(await saleOf(rows, legacySale.id)).toEqual([{ total: '2.000', paid: '1.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '2.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([])

    // The valid exact retry: the legacy money was subtracted once, so exactly
    // 1.000 fits the first sale and 0.500 completes the second one.
    const retry = await reconcilePayments(reconcileRequest([
      {
        paymentEntryId: upperId(receipt.id), referenceType: 'sale',
        referenceId: upperId(legacySale.id), allocatedAmount: '1.000',
      },
      {
        paymentEntryId: receipt.id, referenceType: 'sale',
        referenceId: exactSale.id, allocatedAmount: '0.500',
      },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, legacySale.id)).toEqual([{ total: '2.000', paid: '2.000', status: 'completed' }])
    expect(await saleOf(rows, exactSale.id)).toEqual([{ total: '0.500', paid: '0.500', status: 'completed' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.500', allocated: '1.500' }])
    // Each reference carries the outstanding snapshot of its own moment: the
    // legacy-adjusted remaining before its line was applied.
    expect(await rows(
      'select reference_id as ref, outstanding_amount::text as outstanding ' +
      'from payment_entry_references where payment_entry_id=$1 order by outstanding_amount desc',
      [receipt.id]))
      .toEqual([
        { ref: legacySale.id, outstanding: '1.000' },
        { ref: exactSale.id, outstanding: '0.500' },
      ])
  }, 120000)

  it('rejects a mixed PE and JE batch one fils over the same legacy invoice, then retries with exact deltas, snapshots and ledger rows', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    // The legacy invoice owes exactly 1.000: 2.000 total minus the 1.000 of
    // header-only money no row carries.
    const legacySale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '2.000')
    await rows(`update sales set paid_amount='1.000', status='partial' where id=$1`, [legacySale.id])
    const pe = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.400')
    const { entryId, sourceJeItemId } = await customerJournalReceipt(
      db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId, receivable, cash,
      f.unlimited.id, '0.601', 'JE-SALEBATCH-3')

    // 0.400 + 0.601 = 1.001: the second line, against the SAME sale spelled
    // in the other letter case, is one fils over what is still due.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: pe.id, referenceType: 'sale', referenceId: legacySale.id, allocatedAmount: '0.400' },
      {
        sourceJeItemId: sourceJeItemId.toUpperCase(), referenceType: 'sale',
        referenceId: legacySale.id.toUpperCase(), allocatedAmount: '0.601',
      },
    ]))
    await expectWholeBatchRefused(response, 'mixed sources one fils over the same legacy invoice',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'mixed sources one fils over the same legacy invoice')

    expect(await saleOf(rows, legacySale.id)).toEqual([{ total: '2.000', paid: '1.000', status: 'partial' }])
    expect(await receiptOf(rows, pe.id)).toEqual([{ unallocated: '0.400', allocated: '0.000' }])
    expect(await rows(
      'select id from payment_entry_references where payment_entry_id=$1 or source_je_item_id=$2',
      [pe.id, sourceJeItemId]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id in ($1,$2)', [pe.id, entryId]))
      .toEqual([])

    // The exact retry settles the same invoice from both sources: two
    // references, each carrying the outstanding of its own moment.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: pe.id, referenceType: 'sale', referenceId: legacySale.id, allocatedAmount: '0.400' },
      {
        sourceJeItemId: sourceJeItemId.toUpperCase(), referenceType: 'sale',
        referenceId: legacySale.id.toUpperCase(), allocatedAmount: '0.600',
      },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, legacySale.id)).toEqual([{ total: '2.000', paid: '2.000', status: 'completed' }])
    // The receipt delta is exact: the 0.400 is fully consumed.
    expect(await receiptOf(rows, pe.id)).toEqual([{ unallocated: '0.000', allocated: '0.400' }])
    expect(await rows(
      'select allocated_amount::text as allocated, outstanding_amount::text as outstanding ' +
      'from payment_entry_references where reference_id=$1 order by allocated_amount',
      [legacySale.id]))
      .toEqual([
        { allocated: '0.400', outstanding: '1.000' },
        { allocated: '0.600', outstanding: '0.600' },
      ])
    expect(await rows(
      'select voucher_id::text as voucher, amount::text as amount from payment_ledger ' +
      'where voucher_id in ($1,$2) order by payment_ledger.amount desc',
      [pe.id, entryId]))
      .toEqual([
        { voucher: pe.id, amount: '-0.400' },
        { voucher: entryId, amount: '-0.600' },
      ])
  }, 120000)

  it('flows GET → allocate FIFO → execute and settles only the return-reduced due, leaving the extra receipt money unallocated', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    // 10.000 invoiced, 2.000 paid at the header, and a 3.000 credit-note
    // return: only 5.000 is still due. The customer's receipt carries 8.000 —
    // exactly the stale amount the header alone would suggest — so a stale
    // FIFO demonstrably proposes too much, and after the real due is loaded
    // the settled invoice reloads as absent with 3.000 of the receipt left.
    const mainSale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '10.000')
    await rows(`update sales set paid_amount='2.000', status='partial' where id=$1`, [mainSale.id])
    const creditNote = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '3.000')
    await rows('update sales set is_return=true, return_against=$1, original_branch_id=$2 where id=$3',
      [mainSale.id, f.a1.branchId, creditNote.id])
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '8.000')

    const snapshotResponse = await reconciliationSnapshot(new NextRequest(
      `http://localhost/api/accounting/payment-reconciliation?partyType=customer&partyId=${f.unlimited.id}`))
    expect(snapshotResponse.status).toBe(200)
    const snapshot = await snapshotResponse.json() as {
      payments: Array<{ id: string; sourceType: string; unallocatedAmount: string; postingDate: string }>
      invoices: Array<{
        referenceType: string; referenceId: string; referenceNumber: string
        postingDate: string; totalAmount: number; outstandingAmount: number
      }>
    }

    // The suggested due carries the credit note: 5.000, not the stale 8.000.
    const mainRow = snapshot.invoices.find(row => row.referenceId === mainSale.id)
    expect(mainRow).toBeDefined()
    expect(mainRow!.outstandingAmount).toBe(5)
    // The credit note is still reported as a negative row.
    const creditRow = snapshot.invoices.find(row => row.referenceId === creditNote.id)
    expect(creditRow).toBeDefined()
    expect(creditRow).toMatchObject({ totalAmount: -3, outstandingAmount: -3 })

    // The screen plans the FIFO allocation from exactly what GET returned…
    const paymentRow = snapshot.payments.find(row => row.id === receipt.id)
    expect(paymentRow).toBeDefined()
    const planResponse = await planAllocations(new NextRequest(
      'http://localhost/api/accounting/payment-reconciliation/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payments: [{
            id: paymentRow!.id,
            sourceType: paymentRow!.sourceType,
            unallocatedAmount: paymentRow!.unallocatedAmount,
            postingDate: paymentRow!.postingDate,
          }],
          // The real screen submits the loaded rows verbatim: the credit note
          // travels with the invoice into the FIFO plan.
          invoices: [
            {
              referenceId: mainRow!.referenceId,
              referenceType: mainRow!.referenceType,
              referenceNumber: mainRow!.referenceNumber,
              outstandingAmount: mainRow!.outstandingAmount,
              postingDate: mainRow!.postingDate,
            },
            {
              referenceId: creditRow!.referenceId,
              referenceType: creditRow!.referenceType,
              referenceNumber: creditRow!.referenceNumber,
              outstandingAmount: creditRow!.outstandingAmount,
              postingDate: creditRow!.postingDate,
            },
          ],
        }),
      }))
    expect(planResponse.status).toBe(200)
    const plan = await planResponse.json() as { allocations: Array<Record<string, unknown>> }
    // The FIFO plan is capped at the real due — never the stale 8.000.
    expect(plan.allocations).toEqual([{
      paymentEntryId: receipt.id,
      sourceJeItemId: null,
      referenceType: 'sale',
      referenceId: mainSale.id,
      referenceNumber: mainRow!.referenceNumber,
      allocatedAmount: 5,
    }])

    // …and the execution settles exactly the return-reduced due.
    const executed = await reconcilePayments(reconcileRequest(plan.allocations))
    expect(executed.status).toBe(200)
    expect(await executed.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, mainSale.id)).toEqual([{ total: '10.000', paid: '7.000', status: 'completed' }])
    // The 3.000 the customer paid beyond the due stays on the receipt.
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '3.000', allocated: '5.000' }])
    expect(await rows(
      'select outstanding_amount::text as outstanding from payment_entry_references where payment_entry_id=$1',
      [receipt.id]))
      .toEqual([{ outstanding: '5.000' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([{ amount: '-5.000' }])

    // A reload of the screen no longer suggests the settled invoice.
    const reloaded = await reconciliationSnapshot(new NextRequest(
      `http://localhost/api/accounting/payment-reconciliation?partyType=customer&partyId=${f.unlimited.id}`))
    expect(reloaded.status).toBe(200)
    const reloadedSnapshot = await reloaded.json() as typeof snapshot
    expect(reloadedSnapshot.invoices.some(row => row.referenceId === mainSale.id)).toBe(false)
  }, 120000)

  it('suggests nothing positive for a sale whose split part is pending its terminal amount', async () => {
    const { f, confirm, sale, split } = await freshSplitScenario()
    const { body } = await confirm(f.unlimited.id)
    const invoice = await (await sale({ ...body, amountPaid: '1.000' })).json()
    const attemptKey = crypto.randomUUID()
    const protect = await split({
      action: 'protect_payment', operation: 'later_collection', attemptKey, saleId: invoice.id,
      currency: 'KWD', allocationDigest: body.allocationDigest, expectedOutstanding: '2.250', total: '2.250',
      posOpeningEntryId: f.openings[0].id,
      payments: [{ method: 'card', terminalId: 'T7-SALEBATCH', businessDate: '2026-12-16', amount: '2.250' }],
    })
    expect(protect.status).toBe(200)

    const snapshotResponse = await reconciliationSnapshot(new NextRequest(
      `http://localhost/api/accounting/payment-reconciliation?partyType=customer&partyId=${f.unlimited.id}`))
    expect(snapshotResponse.status).toBe(200)
    const snapshot = await snapshotResponse.json() as {
      invoices: Array<{ referenceId: string; outstandingAmount: number }>
    }
    expect(snapshot.invoices.some(row =>
      row.referenceId === invoice.id && Number(row.outstandingAmount) > 0)).toBe(false)
  }, 120000)

  // Owner rule P1 (R2 evidence probe): a line the TARGET cannot cover aborts
  // the whole request with 400 AMOUNT_OVER_OUTSTANDING even when the SOURCE
  // also cannot cover it, as long as the source still holds money (it is not
  // an exact replay of a drained source — that contract above stays 200
  // reconciled 0). A silent skip of the over-target line commits the earlier
  // lines of the batch and is exactly the leak these cases pin.

  it('aborts a batch whose second line exceeds the due on the same receipt with 4.000 still on the source', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '8.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')

    // 6.000 + 5.000 = 11.000 against a due of 8.000: after the first line the
    // target owes 2.000 and the source still holds 4.000 — the second line is
    // neither satisfiable by the source nor by the target, and the target
    // violation must abort the whole batch.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'second line over the due with source money left',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'second line over the due with source money left')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '10.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([])

    // The valid first line settles on retry: nothing of the refused batch leaked.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '6.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '4.000', allocated: '6.000' }])
    expect(await rows(
      'select outstanding_amount::text as outstanding from payment_entry_references where payment_entry_id=$1',
      [receipt.id]))
      .toEqual([{ outstanding: '8.000' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([{ amount: '-6.000' }])
  }, 120000)

  it('aborts a journal-entry-backed batch whose second line exceeds the due with source money left', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '8.000')
    const { entryId, sourceJeItemId } = await customerJournalReceipt(
      db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId, receivable, cash,
      f.unlimited.id, '10.000', 'JE-R3-DUE')

    // The same probe on the journal-entry path: after 6.000 the target owes
    // 2.000, the source still carries 4.000, and 5.000 must abort the batch.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'JE second line over the due with source money left',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'JE second line over the due with source money left')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '0.000', status: 'pending' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [sourceJeItemId]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [entryId]))
      .toEqual([])

    const retry = await reconcilePayments(reconcileRequest([
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '6.000', status: 'partial' }])
    expect(await rows(
      'select outstanding_amount::text as outstanding from payment_entry_references where source_je_item_id=$1',
      [sourceJeItemId]))
      .toEqual([{ outstanding: '8.000' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1', [entryId]))
      .toEqual([{ amount: '-6.000' }])
  }, 120000)

  it('aborts a batch that drains the due to zero and then allocates more to the same target', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '8.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')

    // The first line drains the due to exactly zero, the second line still
    // has source money (2.000 left) and asks for more: nothing is due any
    // more, so the batch must abort.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '8.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ]))
    await expectWholeBatchRefused(response, 'allocation after the due was drained to zero',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'allocation after the due was drained to zero')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '10.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([])

    // The exact full settlement succeeds on retry.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '8.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '8.000', status: 'completed' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '2.000', allocated: '8.000' }])
    expect(await rows(
      'select outstanding_amount::text as outstanding from payment_entry_references where payment_entry_id=$1',
      [receipt.id]))
      .toEqual([{ outstanding: '8.000' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([{ amount: '-8.000' }])
  }, 120000)

  it('aborts a batch whose second line asks more than a source the SAME request drained, instead of skipping it', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '8.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '6.000')

    // The first line drains the receipt to exactly zero inside this request
    // and the second line asks 5.000 of the 2.000 still due. A drained source
    // is only a silent replay across PRIOR batches: within one request the
    // over-target line must abort the batch, not be skipped as exhausted.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'second line over the due after the same request drained the source',
      { status: 400, code: 'AMOUNT_OVER_OUTSTANDING' })
    expectNoBroadcastSince(quiet, 'second line over the due after the same request drained the source')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '6.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([])

    // The valid first line settles on retry: the drained receipt is reusable
    // up to exactly what it carried.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '8.000', paid: '6.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '6.000' }])
    expect(await rows(
      'select outstanding_amount::text as outstanding from payment_entry_references where payment_entry_id=$1',
      [receipt.id]))
      .toEqual([{ outstanding: '8.000' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([{ amount: '-6.000' }])
  }, 120000)

  // Owner rule (no partial allocation, R3 #564): a batch whose source cannot
  // cover every line must fail ENTIRELY — a line that asks more than the
  // source still holds may never be silently skipped while its earlier lines
  // commit. The two probes below keep the TARGET legal on purpose (the second
  // line fits the outstanding), so the refusal is purely about the source
  // being over-consumed. The exact status and code for a source-only
  // over-consumption are not contracted yet, so the regression asserts a
  // meaningful 4xx refusal without inventing a key. At 1aefc42f both cases
  // partially commit (200, reconciled 1) and are expected red.
  //
  // The retry of the exact fit 6 + 4 proves the rollback: the source carries
  // exactly 10.000, the due 12.000, and the valid pair settles in one request.

  it('fails a whole batch when the second line over-consumes the receipt the target could still cover', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')

    // 6.000 leaves 4.000 on the receipt and 6.000 due; the second line asks
    // 5.000 — it fits the due but not the source, so nothing may commit.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'second line over-consumes the receipt')
    expectNoBroadcastSince(quiet, 'second line over-consumes the receipt')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '10.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([])

    // The exact fit 6 + 4 consumes the source completely and succeeds.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '10.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])
    expect((await rows(
      'select allocated_amount::text as allocated, outstanding_amount::text as outstanding ' +
      'from payment_entry_references where payment_entry_id=$1 order by allocated_amount',
      [receipt.id])).sort(byAllocatedThenOutstanding))
      .toEqual([
        { allocated: '6.000', outstanding: '12.000' },
        { allocated: '4.000', outstanding: '6.000' },
      ].sort(byAllocatedThenOutstanding))
    expect(await rows(
      'select amount::text as amount from payment_ledger where voucher_id=$1 order by payment_ledger.amount',
      [receipt.id]))
      .toEqual([
        { amount: '-6.000' },
        { amount: '-4.000' },
      ])
  }, 120000)

  it('fails a whole journal-entry-backed batch when the second line over-consumes the source', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const { entryId, sourceJeItemId } = await customerJournalReceipt(
      db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId, receivable, cash,
      f.unlimited.id, '10.000', 'JE-R4-OVERCONSUME')

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'JE second line over-consumes the source')
    expectNoBroadcastSince(quiet, 'JE second line over-consumes the source')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [sourceJeItemId]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [entryId]))
      .toEqual([])

    const retry = await reconcilePayments(reconcileRequest([
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '10.000', status: 'partial' }])
    expect((await rows(
      'select allocated_amount::text as allocated, outstanding_amount::text as outstanding ' +
      'from payment_entry_references where source_je_item_id=$1 order by allocated_amount',
      [sourceJeItemId])).sort(byAllocatedThenOutstanding))
      .toEqual([
        { allocated: '6.000', outstanding: '12.000' },
        { allocated: '4.000', outstanding: '6.000' },
      ].sort(byAllocatedThenOutstanding))
    expect(await rows(
      'select amount::text as amount from payment_ledger where voucher_id=$1 order by payment_ledger.amount',
      [entryId]))
      .toEqual([
        { amount: '-6.000' },
        { amount: '-4.000' },
      ])
  }, 120000)

  it('fails a whole batch whose source is drained by an earlier line of the same request while the due remains', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')

    // The first line consumes the whole receipt (10.000 of the 12.000 due)
    // and the second line asks 1.000 more: the source was drained DURING this
    // request, which is not the preserved prior-batch replay, so the batch
    // must fail entirely instead of committing the first line alone.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '10.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ]))
    await expectWholeBatchRefused(response, 'second line after the same request drained the source')
    expectNoBroadcastSince(quiet, 'second line after the same request drained the source')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '10.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id]))
      .toEqual([])

    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '10.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])
    expect((await rows(
      'select allocated_amount::text as allocated, outstanding_amount::text as outstanding ' +
      'from payment_entry_references where payment_entry_id=$1 order by allocated_amount',
      [receipt.id])).sort(byAllocatedThenOutstanding))
      .toEqual([
        { allocated: '6.000', outstanding: '12.000' },
        { allocated: '4.000', outstanding: '6.000' },
      ].sort(byAllocatedThenOutstanding))
    expect(await rows(
      'select amount::text as amount from payment_ledger where voucher_id=$1 order by payment_ledger.amount',
      [receipt.id]))
      .toEqual([
        { amount: '-6.000' },
        { amount: '-4.000' },
      ])
  }, 120000)

  it('fails a whole journal-entry-backed batch whose source is drained by an earlier line of the same request', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const { entryId, sourceJeItemId } = await customerJournalReceipt(
      db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId, receivable, cash,
      f.unlimited.id, '10.000', 'JE-R4-DRAINED')

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '10.000' },
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ]))
    await expectWholeBatchRefused(response, 'JE second line after the same request drained the source')
    expectNoBroadcastSince(quiet, 'JE second line after the same request drained the source')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [sourceJeItemId]))
      .toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [entryId]))
      .toEqual([])

    const retry = await reconcilePayments(reconcileRequest([
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '10.000', status: 'partial' }])
    expect((await rows(
      'select allocated_amount::text as allocated, outstanding_amount::text as outstanding ' +
      'from payment_entry_references where source_je_item_id=$1 order by allocated_amount',
      [sourceJeItemId])).sort(byAllocatedThenOutstanding))
      .toEqual([
        { allocated: '6.000', outstanding: '12.000' },
        { allocated: '4.000', outstanding: '6.000' },
      ].sort(byAllocatedThenOutstanding))
    expect(await rows(
      'select amount::text as amount from payment_ledger where voucher_id=$1 order by payment_ledger.amount',
      [entryId]))
      .toEqual([
        { amount: '-6.000' },
        { amount: '-4.000' },
      ])
  }, 120000)

  // Sol R4 P1 #1: a mixed batch (sale + journal_entry) that draws twice on
  // the SAME payment entry must refuse atomically. The JE target below is a
  // 12.000 receivable the customer owes, posted as a submitted debit-side
  // journal-entry item — the shape the journal-entry target branch reads.
  /** A submitted journal entry that posts an amount the customer OWES on its debit side. */
  async function receivableJournalTarget(db: SplitDb, tenantId: string, cashier: string, fiscalYearId: string,
    receivable: string, customerId: string | null, amount: string, entryNumber: string) {
    const entryId = crypto.randomUUID()
    await db.insert(schema.journalEntries).values({
      id: entryId, tenantId, entryNumber, postingDate: '2026-12-16',
      totalDebit: amount, totalCredit: amount, status: 'submitted',
      fiscalYearId, createdBy: cashier, submittedAt: new Date(), submittedBy: cashier,
    })
    const [item] = await db.insert(schema.journalEntryItems).values({
      tenantId, journalEntryId: entryId, accountId: receivable, debit: amount, credit: '0',
      partyType: 'customer', partyId: customerId,
    }).returning()
    return { entryId, targetItemId: item.id }
  }

  it('refuses a mixed sale and journal-entry batch that over-consumes the same payment entry, with no partial commit', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')
    const target = await receivableJournalTarget(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, f.unlimited.id, '12.000', 'JE-R564-PE-TARGET')

    const quiet = broadcastCount()
    // 6.000 + 5.000 = 11.000 from the same 10.000 source: the second line
    // asks 1.000 more than the receipt still holds, and the refusal must
    // cover the whole batch — the valid first line commits nothing.
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'journal_entry', referenceId: target.targetItemId, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'mixed batch over-consumes the shared payment entry')
    expectNoBroadcastSince(quiet, 'mixed batch over-consumes the shared payment entry')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '10.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id])).toEqual([])

    // The exact fit 6 + 4 settles both targets in one request.
    const retry = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { paymentEntryId: receipt.id, referenceType: 'journal_entry', referenceId: target.targetItemId, allocatedAmount: '4.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '6.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])
    expect(await rows(
      'select reference_type::text as type, allocated_amount::text as allocated from payment_entry_references where payment_entry_id=$1',
      [receipt.id]))
      .toEqual(expect.arrayContaining([
        { type: 'sale', allocated: '6.000' },
        { type: 'journal_entry', allocated: '4.000' },
      ]))
  }, 120000)

  it('refuses the same mixed over-consumption when the journal-entry line runs first', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')
    const target = await receivableJournalTarget(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, f.unlimited.id, '12.000', 'JE-R564-PE-REV')

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'journal_entry', referenceId: target.targetItemId, allocatedAmount: '5.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
    ]))
    await expectWholeBatchRefused(response, 'mixed batch over-consumes the shared payment entry in reverse order')
    expectNoBroadcastSince(quiet, 'mixed batch over-consumes the shared payment entry in reverse order')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '10.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id])).toEqual([])
  }, 120000)

  it('refuses a mixed batch that over-consumes the same journal-entry source, with no partial commit', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    // The SOURCE: a 10.000 customer receipt posted as a journal entry (money
    // the company collected, credit side of the customer).
    const source = await customerJournalReceipt(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, cash, f.unlimited.id, '10.000', 'JE-R564-SRC')
    // The TARGET: a 12.000 receivable the customer owes, debit side.
    const target = await receivableJournalTarget(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, f.unlimited.id, '12.000', 'JE-R564-JE-TARGET')

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: source.sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { sourceJeItemId: source.sourceJeItemId, referenceType: 'journal_entry', referenceId: target.targetItemId, allocatedAmount: '5.000' },
    ]))
    await expectWholeBatchRefused(response, 'mixed batch over-consumes the shared journal-entry source')
    expectNoBroadcastSince(quiet, 'mixed batch over-consumes the shared journal-entry source')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [source.sourceJeItemId])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [source.entryId])).toEqual([])

    const retry = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: source.sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
      { sourceJeItemId: source.sourceJeItemId, referenceType: 'journal_entry', referenceId: target.targetItemId, allocatedAmount: '4.000' },
    ]))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '6.000', status: 'partial' }])
    expect(await rows(
      'select reference_type::text as type, allocated_amount::text as allocated from payment_entry_references where source_je_item_id=$1',
      [source.sourceJeItemId]))
      .toEqual(expect.arrayContaining([
        { type: 'sale', allocated: '6.000' },
        { type: 'journal_entry', allocated: '4.000' },
      ]))
  }, 120000)

  // Sol R4 P1 #2: the exhausted-source replay exception skips ONLY a true
  // replay of the SAME prior (source, target) pair. A new target on the
  // exhausted source inside a mixed batch must refuse the whole batch — the
  // valid line that follows commits nothing.
  it('refuses a mixed batch that sends an exhausted receipt to a new target, and still honors the true replay', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const saleA = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '10.000')
    const saleB = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '5.000')
    const saleC = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const exhausted = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')
    const fresh = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '4.000')

    const first = await reconcilePayments(reconcileRequest([
      { paymentEntryId: exhausted.id, referenceType: 'sale', referenceId: saleA.id, allocatedAmount: '10.000' },
    ]))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ success: true, reconciled: 1 })

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: exhausted.id, referenceType: 'sale', referenceId: saleB.id, allocatedAmount: '5.000' },
      { paymentEntryId: fresh.id, referenceType: 'sale', referenceId: saleC.id, allocatedAmount: '4.000' },
    ]))
    await expectWholeBatchRefused(response, 'an exhausted receipt sent to a NEW target in a mixed batch')
    expectNoBroadcastSince(quiet, 'an exhausted receipt sent to a NEW target in a mixed batch')

    expect(await saleOf(rows, saleB.id)).toEqual([{ total: '5.000', paid: '0.000', status: 'pending' }])
    expect(await saleOf(rows, saleC.id)).toEqual([{ total: '4.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, fresh.id)).toEqual([{ unallocated: '4.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [fresh.id])).toEqual([])
    // The exhausted receipt keeps exactly its prior allocation: one reference
    // and one ledger row, both from Request 1 alone.
    expect(await rows('select count(*)::int as n from payment_entry_references where payment_entry_id=$1', [exhausted.id]))
      .toEqual([{ n: 1 }])
    expect(await rows('select count(*)::int as n from payment_ledger where voucher_id=$1', [exhausted.id]))
      .toEqual([{ n: 1 }])

    // The true replay of the same prior allocation stays a silent success
    // with reconciled 0 and no new rows.
    const replayQuiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest([
      { paymentEntryId: exhausted.id, referenceType: 'sale', referenceId: saleA.id, allocatedAmount: '10.000' },
    ]))
    expect(replay.status).toBe(200)
    expect(await replay.json()).toMatchObject({ success: true, reconciled: 0 })
    expect(await rows('select count(*)::int as n from payment_entry_references where payment_entry_id=$1', [exhausted.id]))
      .toEqual([{ n: 1 }])
    expect(await rows('select count(*)::int as n from payment_ledger where voucher_id=$1', [exhausted.id]))
      .toEqual([{ n: 1 }])
    expectNoBroadcastSince(replayQuiet, 'the silent replay')
  }, 120000)

  it('refuses a mixed batch that sends an exhausted journal receipt to a new target, and still honors the true replay', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const saleA = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '10.000')
    const saleB = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '5.000')
    const saleC = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const exhausted = await customerJournalReceipt(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, cash, f.unlimited.id, '10.000', 'JE-R564-EXH')
    const fresh = await customerJournalReceipt(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, cash, f.unlimited.id, '4.000', 'JE-R564-FRESH')

    const first = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: exhausted.sourceJeItemId, referenceType: 'sale', referenceId: saleA.id, allocatedAmount: '10.000' },
    ]))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ success: true, reconciled: 1 })

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: exhausted.sourceJeItemId, referenceType: 'sale', referenceId: saleB.id, allocatedAmount: '5.000' },
      { sourceJeItemId: fresh.sourceJeItemId, referenceType: 'sale', referenceId: saleC.id, allocatedAmount: '4.000' },
    ]))
    await expectWholeBatchRefused(response, 'an exhausted journal receipt sent to a NEW target in a mixed batch')
    expectNoBroadcastSince(quiet, 'an exhausted journal receipt sent to a NEW target in a mixed batch')

    expect(await saleOf(rows, saleB.id)).toEqual([{ total: '5.000', paid: '0.000', status: 'pending' }])
    expect(await saleOf(rows, saleC.id)).toEqual([{ total: '4.000', paid: '0.000', status: 'pending' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [fresh.sourceJeItemId])).toEqual([])
    expect(await rows('select count(*)::int as n from payment_entry_references where source_je_item_id=$1', [exhausted.sourceJeItemId]))
      .toEqual([{ n: 1 }])
    expect(await rows('select count(*)::int as n from payment_ledger where voucher_id=$1', [exhausted.entryId]))
      .toEqual([{ n: 1 }])

    const replayQuiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest([
      { sourceJeItemId: exhausted.sourceJeItemId, referenceType: 'sale', referenceId: saleA.id, allocatedAmount: '10.000' },
    ]))
    expect(replay.status).toBe(200)
    expect(await replay.json()).toMatchObject({ success: true, reconciled: 0 })
    expect(await rows('select count(*)::int as n from payment_entry_references where source_je_item_id=$1', [exhausted.sourceJeItemId]))
      .toEqual([{ n: 1 }])
    expect(await rows('select count(*)::int as n from payment_ledger where voucher_id=$1', [exhausted.entryId]))
      .toEqual([{ n: 1 }])
    expectNoBroadcastSince(replayQuiet, 'the silent journal replay')
  }, 120000)

  // Neon R4 P3: the manual precision guard at the KWD boundary — a
  // sub-currency 0.0005 is refused with no writes, the 0.001 fils is
  // accepted and persisted exactly.
  it('refuses a 0.0005 allocation and accepts the 0.001 fils on a 3-decimal KWD tenant', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')

    const quiet = broadcastCount()
    const halfFils = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '0.0005' },
    ]))
    await expectWholeBatchRefused(halfFils, 'a 0.0005 allocation on a 3-decimal KWD tenant')
    expectNoBroadcastSince(quiet, 'the 0.0005 allocation')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id])).toEqual([])

    const fils = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '0.001' },
    ]))
    expect(fils.status).toBe(200)
    expect(await fils.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '0.001', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.999', allocated: '0.001' }])
    expect(await rows(
      'select allocated_amount::text as allocated from payment_entry_references where payment_entry_id=$1',
      [receipt.id]))
      .toEqual([{ allocated: '0.001' }])
  }, 120000)

  // Sol R5 P1: a line whose journal source is MISSING or UNPOSTED (a draft
  // parent) may never be silently skipped while a valid sale line of the same
  // batch commits — the whole batch must be refused with zero effects. The
  // same holds for a line that pairs a missing source with an INVALID target:
  // the invalid target must not escape validation behind the missing source.

  it('rejects a mixed sale and journal batch whose journal source is missing, leaving no partial commit', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')
    const missingSource = crypto.randomUUID()
    const requestKey = crypto.randomUUID()

    const walletBefore = (await rows('select balance::text as balance from customers where id=$1',
      [f.unlimited.id]))[0].balance
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
      { sourceJeItemId: missingSource, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ], requestKey))
    await expectWholeBatchRefused(response, 'a journal line whose source does not exist')
    expectNoBroadcastSince(quiet, 'a journal line whose source does not exist')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '4.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id])).toEqual([])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [missingSource])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id])).toEqual([])
    expect((await rows('select balance::text as balance from customers where id=$1',
      [f.unlimited.id]))[0].balance).toBe(walletBefore)
    expect(await rows('select key from idempotency_keys where tenant_id=$1 and key=$2',
      [f.a.tenantId, requestKey])).toEqual([])
  }, 120000)

  it('rejects a mixed batch whose journal source is unposted, so the silent skip cannot split a batch', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')
    // The journal source exists but was never posted: its parent entry is a
    // draft, so the money it names is not collectable yet.
    const draftEntryId = crypto.randomUUID()
    await db.insert(schema.journalEntries).values({
      id: draftEntryId, tenantId: f.a.tenantId, entryNumber: 'JE-R564-DRAFT', postingDate: '2026-12-16',
      totalDebit: '1.000', totalCredit: '1.000', status: 'draft',
      fiscalYearId: f.accounts.fiscalYearId, createdBy: f.cashier,
    })
    await db.insert(schema.journalEntryItems).values({
      tenantId: f.a.tenantId, journalEntryId: draftEntryId, accountId: cash, debit: '1.000', credit: '0',
    })
    const [draftSource] = await db.insert(schema.journalEntryItems).values({
      tenantId: f.a.tenantId, journalEntryId: draftEntryId, accountId: receivable, debit: '0', credit: '1.000',
      partyType: 'customer', partyId: f.unlimited.id,
    }).returning()

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
      { sourceJeItemId: draftSource.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
    ]))
    await expectWholeBatchRefused(response, 'a journal line whose source entry is an unposted draft')
    expectNoBroadcastSince(quiet, 'a journal line whose source entry is an unposted draft')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '4.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [receipt.id])).toEqual([])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1', [draftSource.id])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id])).toEqual([])
  }, 120000)

  it('rejects a batch whose missing-source line hides an invalid target, so it cannot escape validation', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '1.000')
    const missingSource = crypto.randomUUID()
    const invalidTarget = crypto.randomUUID()

    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
      { sourceJeItemId: missingSource, referenceType: 'sale', referenceId: invalidTarget, allocatedAmount: '1.000' },
    ]))
    await expectWholeBatchRefused(response, 'a missing-source line hiding an invalid target')
    expectNoBroadcastSince(quiet, 'a missing-source line hiding an invalid target')

    expect(await saleOf(rows, sale.id)).toEqual([{ total: '4.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '1.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1 or source_je_item_id=$2',
      [receipt.id, missingSource])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.id])).toEqual([])
    expect(await rows('select id from sales where id=$1', [invalidTarget])).toEqual([])
  }, 120000)

  // Sol R5 P1: the exhausted-source replay exception matches only the SAME
  // prior (source, target) allocation amount. A different amount on the same
  // pair is a fresh request that the source cannot cover — it must refuse the
  // whole batch together with the fresh-sale line behind it, never be
  // silently swallowed as a replay while the fresh line commits.

  it('rejects a different-amount same-pair request as a fresh allocation, never an exact replay', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const settled = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '10.000')
    const fresh = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const drained = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')
    const spare = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '4.000')

    const prior = await reconcilePayments(reconcileRequest([
      { paymentEntryId: drained.id, referenceType: 'sale', referenceId: settled.id, allocatedAmount: '10.000' },
    ]))
    expect(prior.status).toBe(200)
    expect(await prior.json()).toMatchObject({ success: true, reconciled: 1 })

    // The same pair asked for 4.000 more is NOT a replay of the 10.000: the
    // source is drained and the pair is settled, so the whole batch — the
    // fresh-sale line included — must refuse with zero effects.
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      { paymentEntryId: drained.id, referenceType: 'sale', referenceId: settled.id, allocatedAmount: '4.000' },
      { paymentEntryId: spare.id, referenceType: 'sale', referenceId: fresh.id, allocatedAmount: '4.000' },
    ]))
    await expectWholeBatchRefused(response, 'a different amount on the settled pair is not an exact replay')
    expectNoBroadcastSince(quiet, 'a different amount on the settled pair is not an exact replay')

    expect(await saleOf(rows, settled.id)).toEqual([{ total: '10.000', paid: '10.000', status: 'completed' }])
    expect(await saleOf(rows, fresh.id)).toEqual([{ total: '4.000', paid: '0.000', status: 'pending' }])
    expect(await receiptOf(rows, drained.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])
    expect(await receiptOf(rows, spare.id)).toEqual([{ unallocated: '4.000', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id=$1', [spare.id])).toEqual([])
    expect(await rows('select id from payment_ledger where voucher_id=$1', [spare.id])).toEqual([])
  }, 120000)

  async function reconciliationEffects(
    rows: Rows,
    scope: { tenantId: string; saleId: string; receiptId: string; key: string; customerIds: string[] },
    journal?: { entryId: string; sourceJeItemId: string },
  ) {
    const { tenantId, saleId, receiptId, key, customerIds } = scope
    return {
      sale: await saleOf(rows, saleId),
      receipt: await receiptOf(rows, receiptId),
      references: await rows(
        `select id, payment_entry_id, source_je_item_id, reference_type, reference_id,
          allocated_amount::text as amount, total_amount::text as total, outstanding_amount::text as outstanding
         from payment_entry_references
         where tenant_id=$1 and (reference_id=$2 or payment_entry_id=$3 or source_je_item_id=$4)
         order by id`, [tenantId, saleId, receiptId, journal?.sourceJeItemId ?? null]),
      ledger: await rows(
        `select id, party_type, party_id, voucher_id, against_voucher_type, against_voucher_id, amount::text as amount
         from payment_ledger
         where tenant_id=$1 and (against_voucher_id=$2 or voucher_id in ($3,$4))
         order by id`, [tenantId, saleId, receiptId, journal?.entryId ?? null]),
      wallet: await rows(
        'select id, balance::text as balance from customers where tenant_id=$1 and id=any($2::uuid[]) order by id',
        [tenantId, customerIds]),
      walletTransactions: await rows(
        'select id from customer_credit_transactions where tenant_id=$1 and customer_id=any($2::uuid[]) order by id',
        [tenantId, customerIds]),
      replay: await rows('select key from idempotency_keys where tenant_id=$1 and key=$2', [tenantId, key]),
    }
  }

  it('rejects the entire batch when a payment entry references an unsupported target type', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const { receivable, cash } = f.accounts.accounts
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '4.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '2.000')
    const key = crypto.randomUUID()
    const valid = {
      paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000',
    }

    const scope = { tenantId: f.a.tenantId, saleId: sale.id, receiptId: receipt.id, key, customerIds: [f.unlimited.id] }
    const before = await reconciliationEffects(rows, scope)
    const quiet = broadcastCount()
    const response = await reconcilePayments(reconcileRequest([
      valid,
      { ...valid, referenceType: 'unsupported', referenceId: crypto.randomUUID() },
    ], key))

    expect({ status: String(response.status), ...await reconciliationEffects(rows, scope) })
      .toEqual({ status: expect.stringMatching(/^4\d\d$/), ...before })
    await expectWholeBatchRefused(response, 'a payment allocation with an unsupported target type')
    expectNoBroadcastSince(quiet, 'an unsupported target type')

    const corrected = await reconcilePayments(reconcileRequest([valid], key))
    expect(corrected.status).toBe(200)
    expect(await corrected.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '4.000', paid: '1.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '1.000', allocated: '1.000' }])

    const replayQuiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest([valid], key))
    expect(replay.status).toBe(200)
    expectNoBroadcastSince(replayQuiet, 'an exact retry of the corrected batch')
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '4.000', paid: '1.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '1.000', allocated: '1.000' }])
    expect(await rows(
      'select reference_type, reference_id, allocated_amount::text as amount from payment_entry_references where payment_entry_id=$1',
      [receipt.id],
    )).toEqual([{ reference_type: 'sale', reference_id: sale.id, amount: '1.000' }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1 and against_voucher_id=$2',
      [receipt.id, sale.id])).toEqual([{ amount: '-1.000' }])
  }, 120000)

  it.each([
    { label: 'an untagged debit', party: null, account: 'cash', side: 'debit', target: 'sale' },
    { label: 'a customer debit', party: 'saleCustomer', account: 'receivable', side: 'debit', target: 'sale' },
    { label: 'another customer credit', party: 'otherCustomer', account: 'receivable', side: 'credit', target: 'sale' },
    { label: 'a supplier debit', party: 'supplier', account: 'payable', side: 'debit', target: 'sale' },
    { label: 'an unsupported target type', party: 'saleCustomer', account: 'receivable', side: 'credit', target: 'unsupported' },
  ] as const)('rejects the entire journal-backed batch with $label', async ({ label, party, account, side, target }) => {
    const { db, f, rows } = await freshSplitScenario()
    const { tenantId } = f.a
    const { cash, receivable } = f.accounts.accounts
    const { fiscalYearId } = f.accounts
    const sale = await openSale(db, tenantId, f.a1.branchId, f.member.id, '4.000')
    const receipt = await cashReceipt(rows, tenantId, f.member.id, f.cashier, receivable, cash, '1.000')
    const [supplier] = party === 'supplier'
      ? await db.insert(schema.suppliers).values({ tenantId, name: 'R564 journal supplier' }).returning()
      : []
    const partyIds = { saleCustomer: f.member.id, otherCustomer: f.limited.id, supplier: supplier?.id }
    const entryId = crypto.randomUUID()
    const amount = '1.000'
    await db.insert(schema.journalEntries).values({
      id: entryId, tenantId, entryNumber: 'JE-R564-' + entryId.slice(0, 8), postingDate: '2026-12-16',
      totalDebit: amount, totalCredit: amount, status: 'submitted', fiscalYearId,
      createdBy: f.cashier, submittedAt: new Date(), submittedBy: f.cashier,
    })
    const [source] = await db.insert(schema.journalEntryItems).values([
      {
        tenantId, journalEntryId: entryId, accountId: f.accounts.accounts[account],
        debit: side === 'debit' ? amount : '0', credit: side === 'credit' ? amount : '0',
        partyType: party && (party === 'supplier' ? 'supplier' : 'customer'),
        partyId: party ? partyIds[party] : null,
      },
      {
        tenantId, journalEntryId: entryId, accountId: account === 'cash' ? receivable : cash,
        debit: side === 'credit' ? amount : '0', credit: side === 'debit' ? amount : '0',
        ...(account === 'cash' ? { partyType: 'customer' as const, partyId: f.member.id } : {}),
      },
    ]).returning()

    const suggestions = await reconciliationSnapshot(new NextRequest(
      `http://localhost/api/accounting/payment-reconciliation?partyType=customer&partyId=${f.member.id}`,
    ))
    expect(suggestions.status).toBe(200)
    const snapshot = await suggestions.json() as { payments: Array<{ id: string }> }
    expect(snapshot.payments.some(payment => payment.id === receipt.id)).toBe(true)
    expect(snapshot.payments.some(payment => payment.id === source.id)).toBe(target === 'unsupported')

    const key = crypto.randomUUID()
    const scope = { tenantId, saleId: sale.id, receiptId: receipt.id, key, customerIds: [f.member.id, f.limited.id] }
    const journal = { entryId, sourceJeItemId: source.id }
    const before = await reconciliationEffects(rows, scope, journal)
    const quiet = broadcastCount()
    const receiptAllocation = {
      paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: amount,
    }
    const response = await reconcilePayments(reconcileRequest([
      receiptAllocation,
      {
        sourceJeItemId: source.id, referenceType: target,
        referenceId: target === 'sale' ? sale.id : crypto.randomUUID(), allocatedAmount: amount,
      },
    ], key))

    expect({ status: String(response.status), ...await reconciliationEffects(rows, scope, journal) })
      .toEqual({ status: expect.stringMatching(/^4\d\d$/), ...before })
    await expectWholeBatchRefused(response, label)
    expectNoBroadcastSince(quiet, label)

    const corrected = await reconcilePayments(reconcileRequest([receiptAllocation], key))
    expect(corrected.status).toBe(200)
    expect(await corrected.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '4.000', paid: '1.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '1.000' }])
  }, 120000)

  it.each(['sale', 'journal_entry'] as const)(
    'rejects a %s allocation when the customer IDs on both the source and target are missing',
    async referenceType => {
      const { db, f, rows } = await freshSplitScenario()
      const { tenantId } = f.a
      const { receivable, cash } = f.accounts.accounts
      const { fiscalYearId } = f.accounts
      const sale = await openSale(db, tenantId, f.a1.branchId, f.member.id, '4.000')
      const receipt = await cashReceipt(rows, tenantId, f.member.id, f.cashier, receivable, cash, '1.000')
      const source = await customerJournalReceipt(db, tenantId, f.cashier, fiscalYearId,
        receivable, cash, null, '1.000', 'JE-R564-NO-PARTY-' + referenceType)
      let referenceId: string
      if (referenceType === 'sale') {
        referenceId = (await openSale(db, tenantId, f.a1.branchId, null, '4.000')).id
      } else {
        const target = await receivableJournalTarget(db, tenantId, f.cashier, fiscalYearId,
          receivable, null, '4.000', 'JE-R564-NO-PARTY-TARGET')
        await db.insert(schema.journalEntryItems).values({
          tenantId, journalEntryId: target.entryId, accountId: cash, debit: '0', credit: '4.000',
        })
        referenceId = target.targetItemId
      }

      const key = crypto.randomUUID()
      const scope = { tenantId, saleId: sale.id, receiptId: receipt.id, key, customerIds: [f.member.id] }
      const effects = async () => ({
        ...await reconciliationEffects(rows, scope, source),
        targetSale: referenceType === 'sale' ? await saleOf(rows, referenceId) : null,
      })
      const before = await effects()
      const quiet = broadcastCount()
      const valid = {
        paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000',
      }
      const response = await reconcilePayments(reconcileRequest([
        valid,
        { sourceJeItemId: source.sourceJeItemId, referenceType, referenceId, allocatedAmount: '1.000' },
      ], key))

      expect({ status: String(response.status), ...await effects() })
        .toEqual({ status: expect.stringMatching(/^4\d\d$/), ...before })
      await expectWholeBatchRefused(response, 'the customer IDs are missing from the source and target')
      expectNoBroadcastSince(quiet, 'missing source and target customer IDs')

      const corrected = await reconcilePayments(reconcileRequest([valid], key))
      expect(corrected.status).toBe(200)
      expect(await corrected.json()).toMatchObject({ success: true, reconciled: 1 })
      expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '1.000' }])
    },
    120000,
  )

  it('matches an eligible journal credit and replays the exact mixed batch without a second effect', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const { tenantId } = f.a
    const { receivable, cash } = f.accounts.accounts
    const sale = await openSale(db, tenantId, f.a1.branchId, f.member.id, '4.000')
    const receipt = await cashReceipt(rows, tenantId, f.member.id, f.cashier, receivable, cash, '2.000')
    const journal = await customerJournalReceipt(db, tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, cash, f.member.id, '3.000', 'JE-R564-ELIGIBLE-CREDIT')
    const suggestions = await reconciliationSnapshot(new NextRequest(
      `http://localhost/api/accounting/payment-reconciliation?partyType=customer&partyId=${f.member.id}`,
    ))
    expect(suggestions.status).toBe(200)
    expect((await suggestions.json()).payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: journal.sourceJeItemId, sourceType: 'journal_entry_item', unallocatedAmount: '3.000' }),
    ]))

    const key = crypto.randomUUID()
    const scope = { tenantId, saleId: sale.id, receiptId: receipt.id, key, customerIds: [f.member.id] }
    const before = await reconciliationEffects(rows, scope, journal)
    const allocations = [
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '1.000' },
      { sourceJeItemId: journal.sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '2.000' },
    ]
    const first = await reconcilePayments(reconcileRequest(allocations, key))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ success: true, reconciled: 2 })
    const settled = await reconciliationEffects(rows, scope, journal)
    expect(settled.sale).toEqual([{ total: '4.000', paid: '3.000', status: 'partial' }])
    expect(settled.receipt).toEqual([{ unallocated: '1.000', allocated: '1.000' }])
    expect(settled.references).toHaveLength(2)
    expect(settled.references).toEqual(expect.arrayContaining([
      expect.objectContaining({ payment_entry_id: receipt.id, reference_id: sale.id, amount: '1.000' }),
      expect.objectContaining({ source_je_item_id: journal.sourceJeItemId, reference_id: sale.id, amount: '2.000' }),
    ]))
    expect(settled.ledger).toHaveLength(2)
    expect(settled.ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ voucher_id: receipt.id, against_voucher_id: sale.id, party_id: f.member.id, amount: '-1.000' }),
      expect.objectContaining({ voucher_id: journal.entryId, against_voucher_id: sale.id, party_id: f.member.id, amount: '-2.000' }),
    ]))
    expect(settled.wallet).toEqual(before.wallet)
    expect(settled.walletTransactions).toEqual(before.walletTransactions)

    const quiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest(allocations, key))
    expect(replay.status).toBe(200)
    expectNoBroadcastSince(quiet, 'an exact retry of the matching journal credit')
    expect(await reconciliationEffects(rows, scope, journal)).toEqual(settled)
  }, 120000)

  // The reconciliation route keys nothing itself: its idempotency contract is
  // the batch logic — a refused request records nothing (so the same key
  // executes a corrected batch fresh), and a committed batch replays as a
  // no-op under any key. Both halves are pinned here on one partial pair.

  it('executes a corrected retry under the same key after a refusal and never double-applies a committed batch under a distinct key', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')
    const requestKey = crypto.randomUUID()
    const distinctKey = crypto.randomUUID()

    // 4.000 + 8.000 = 12.000 due, but the source carries only 10.000: the
    // whole batch is refused and records nothing under the request key.
    const quiet = broadcastCount()
    const over = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '8.000' },
    ], requestKey))
    await expectWholeBatchRefused(over, 'the second line exceeds what the source can still cover',
      { status: 400 })
    expectNoBroadcastSince(quiet, 'the second line exceeds what the source can still cover')
    expect(await rows('select key from idempotency_keys where tenant_id=$1 and key=$2',
      [f.a.tenantId, requestKey])).toEqual([])

    // The same explicit key retries the corrected exact fit: 4 + 6 = the
    // whole source, the invoice keeps 2.000 due.
    const corrected = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
    ], requestKey))
    expect(corrected.status).toBe(200)
    expect(await corrected.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '10.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])

    // An intentionally distinct key replaying the same committed pair applies
    // nothing new: the money, the references and the wallet all conserve.
    const replayQuiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '6.000' },
    ], distinctKey))
    expect(await replay.json()).toMatchObject({ success: true, reconciled: 0 })
    expectNoBroadcastSince(replayQuiet, 'the distinct-key replay')
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '10.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])
    expect(await rows(
      'select allocated_amount::text as allocated from payment_entry_references where payment_entry_id=$1 order by allocated_amount',
      [receipt.id]))
      .toEqual([{ allocated: '4.000' }, { allocated: '6.000' }])
    expect((await rows('select balance::text as balance from customers where id=$1',
      [f.unlimited.id]))[0].balance).toBe('0.000')
  }, 120000)

  // Sol R5 (remaining): retrying an IDENTICAL request (same explicit key,
  // same body) while the receipt is still PARTIALLY positive must not consume
  // the source twice — one reference, one effect, no new broadcast. This is
  // distinct from the exhausted-replay no-op above, whose source was drained
  // to zero by an earlier batch: here the source still holds 6.000 after the
  // first allocation. A NEW intentional allocation of the same amount under a
  // fresh key must still be possible while the source can cover it.

  it('retries an identical partial receipt request without double consumption while the source is still positive',async()=>{
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '10.000')
    const requestKey = crypto.randomUUID()
    const lines = () => [
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
    ]

    const first = await reconcilePayments(reconcileRequest(lines(), requestKey))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '4.000', status: 'partial' }])

    const retryQuiet = broadcastCount()
    const retry = await reconcilePayments(reconcileRequest(lines(), requestKey))
    expect(retry.status).toBeLessThan(400)
    expectNoBroadcastSince(retryQuiet, 'the identical partial retry')
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '4.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '6.000', allocated: '4.000' }])
    expect(await rows('select count(*)::int as n from payment_entry_references where payment_entry_id=$1',
      [receipt.id])).toEqual([{ n: 1 }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1',
      [receipt.id])).toEqual([{ amount: '-4.000' }])
    expect((await rows('select balance::text as balance from customers where id=$1',
      [f.unlimited.id]))[0].balance).toBe('0.000')

    const secondKey = crypto.randomUUID()
    const second = await reconcilePayments(reconcileRequest(lines(), secondKey))
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '8.000', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '2.000', allocated: '8.000' }])
    expect(await rows('select count(*)::int as n from payment_entry_references where payment_entry_id=$1',
      [receipt.id])).toEqual([{ n: 2 }])
  },120000)

  it('retries an identical partial journal receipt request without double consumption while the source is still positive',async()=>{
    const { db, f, rows } = await freshSplitScenario()
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const sale = await openSale(db, f.a.tenantId, f.a1.branchId, f.unlimited.id, '12.000')
    const source = await customerJournalReceipt(db, f.a.tenantId, f.cashier, f.accounts.fiscalYearId,
      receivable, cash, f.unlimited.id, '10.000', 'JE-R564-PARTIAL')
    const firstKey = crypto.randomUUID()
    const lines = () => [
      { sourceJeItemId: source.sourceJeItemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
    ]

    const first = await reconcilePayments(reconcileRequest(lines(), firstKey))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '4.000', status: 'partial' }])

    const retryQuiet = broadcastCount()
    const retry = await reconcilePayments(reconcileRequest(lines(), firstKey))
    expect(retry.status).toBeLessThan(400)
    expectNoBroadcastSince(retryQuiet, 'the identical partial journal retry')
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '4.000', status: 'partial' }])
    expect(await rows('select count(*)::int as n from payment_entry_references where source_je_item_id=$1',
      [source.sourceJeItemId])).toEqual([{ n: 1 }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1',
      [source.entryId])).toEqual([{ amount: '-4.000' }])
    expect((await rows('select balance::text as balance from customers where id=$1',
      [f.unlimited.id]))[0].balance).toBe('0.000')

    const secondKey = crypto.randomUUID()
    const second = await reconcilePayments(reconcileRequest(lines(), secondKey))
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, sale.id)).toEqual([{ total: '12.000', paid: '8.000', status: 'partial' }])
    expect(await rows('select count(*)::int as n from payment_entry_references where source_je_item_id=$1',
      [source.sourceJeItemId])).toEqual([{ n: 2 }])
    expect(await rows('select amount::text as amount from payment_ledger where voucher_id=$1 order by amount',
      [source.entryId])).toEqual([{ amount: '-4.000' }, { amount: '-4.000' }])
  },120000)

  async function financialBooks(rows: Rows, tenantId: string) {
    const tables = [
      'gl_entries', 'journal_entries', 'journal_entry_items', 'chart_of_accounts',
      'customer_credit_transactions', 'gift_cards', 'gift_card_transactions',
      'service_deposits', 'service_deposit_events', 'service_deposit_refunds',
      'warehouse_stock', 'stock_movements', 'commissions', 'salon_commission_entries',
    ] as const
    const records = await Promise.all(tables.map(async table => [
      table,
      await rows('select to_jsonb(entry)::text as row from ' + table +
        ' as entry where tenant_id=$1 order by to_jsonb(entry)::text', [tenantId]),
    ] as const))
    return Object.fromEntries([
      ...records,
      ['wallet', await rows('select id, balance::text as balance from customers where tenant_id=$1 order by id', [tenantId])],
      ['supplier', await rows('select id, balance::text as balance from suppliers where tenant_id=$1 order by id', [tenantId])],
    ])
  }

  function partySnapshot(partyType: 'customer' | 'supplier', partyId: string) {
    return reconciliationSnapshot(new NextRequest(
      'http://localhost/api/accounting/payment-reconciliation?partyType=' + partyType + '&partyId=' + partyId,
    ))
  }

  it.each(['receipt', 'journal'] as const)(
    'W02 rejects 4.000 + 6.001 from one %s across two sales, then commits 4.000 + 6.000 once',
    async kind => {
      const { db, f, rows } = await freshSplitScenario()
      const { tenantId } = f.a
      const { branchId } = f.a1
      const { cash, receivable } = f.accounts.accounts
      const customerId = f.unlimited.id
      const first = await openSale(db, tenantId, branchId, customerId, '10.000')
      const second = await openSale(db, tenantId, branchId, customerId, '10.000')
      const receipt = kind === 'receipt'
        ? await cashReceipt(rows, tenantId, customerId, f.cashier, receivable, cash, '10.000')
        : null
      const journal = kind === 'journal'
        ? await customerJournalReceipt(db, tenantId, f.cashier, f.accounts.fiscalYearId,
          receivable, cash, customerId, '10.000', 'JE-W02-TWO-TARGETS')
        : null
      if (journal) {
        await rows("update journal_entries set status='draft', submitted_at=null, submitted_by=null where id=$1",
          [journal.entryId])
        const posted = await submitW02Journal(new NextRequest('http://localhost/journal/submit', { method: 'POST' }),
          { params: Promise.resolve({ id: journal.entryId }) })
        expect(posted.status).toBe(200)
      }

      const voucherId = receipt?.id ?? journal!.entryId
      const sourceId = receipt?.id ?? journal!.sourceJeItemId
      const voucherType = receipt ? 'payment_entry' : 'journal_entry'
      const source = receipt ? { paymentEntryId: sourceId } : { sourceJeItemId: sourceId }
      const reconciliationData = async () => {
        const response = await partySnapshot('customer', customerId)
        expect(response.status).toBe(200)
        return await response.json() as {
          payments: Array<{ id: string; sourceType: string; unallocatedAmount: number | string }>
          invoices: Array<{ referenceId: string; outstandingAmount: number }>
        }
      }
      const balance = async () => {
        const snapshot = await reconciliationData()
        return {
          available: snapshot.payments.filter(row => row.id === sourceId),
          due: [first, second].map(sale => snapshot.invoices.find(row => row.referenceId === sale.id)?.outstandingAmount),
          paid: await Promise.all([first, second].map(sale => saleOf(rows, sale.id))),
        }
      }
      const opening = await balance()
      expect(opening.available).toEqual([expect.objectContaining({
        id: sourceId, sourceType: receipt ? 'payment_entry' : 'journal_entry_item',
        unallocatedAmount: '10.000',
      })])
      if (journal) {
        expect((await reconciliationData()).payments.some(row => row.id === journal.entryId)).toBe(false)
        expect(await rows(
          'select account_id, debit::text, credit::text from gl_entries where tenant_id=$1 and voucher_id=$2 order by debit desc',
          [tenantId, journal.entryId],
        )).toEqual([
          { account_id: cash, debit: '10.000', credit: '0.000' },
          { account_id: receivable, debit: '0.000', credit: '10.000' },
        ])
      }
      expect(opening.due).toEqual([10, 10])
      const books = await financialBooks(rows, tenantId)
      const references = () => rows(
        'select payment_entry_id, source_je_item_id, reference_id, allocated_amount::text as amount,' +
        ' outstanding_amount::text as outstanding from payment_entry_references where tenant_id=$1' +
        ' and reference_id in ($2,$3) order by allocated_amount', [tenantId, first.id, second.id],
      )
      const ledger = () => rows(
        'select tenant_id, account_id, party_type, party_id, voucher_type, voucher_id, against_voucher_type,' +
        ' against_voucher_id, amount::text from payment_ledger where tenant_id=$1 and voucher_id=$2 order by amount::numeric desc',
        [tenantId, voucherId],
      )
      expect(await references()).toEqual([])
      expect(await ledger()).toEqual([])
      const key = crypto.randomUUID()
      const allocation = (sale: typeof first, allocatedAmount: string) => ({
        ...source, referenceType: 'sale', referenceId: sale.id,
        referenceNumber: sale.invoiceNo, allocatedAmount,
      })
      const before = broadcastCount()
      const excess = await reconcilePayments(reconcileRequest([allocation(first, '4.000'), allocation(second, '6.001')], key))
      expect(excess.status).toBe(400)
      expect(await excess.json()).toMatchObject({ error: expect.stringContaining('remains on the payment source (6.000)') })
      expect(await balance()).toEqual(opening)
      expect(await references()).toEqual([])
      expect(await ledger()).toEqual([])
      expect(await financialBooks(rows, tenantId)).toEqual(books)
      expectNoBroadcastSince(before, 'over-consumed source across distinct targets')

      const exact = [allocation(first, '4.000'), allocation(second, '6.000')]
      const committed = await reconcilePayments(reconcileRequest(exact, key))
      expect(committed.status).toBe(200)
      expect(await committed.json()).toEqual({ success: true, reconciled: 2 })
      const closing = await balance()
      expect(closing.available).toEqual([])
      expect(closing.due).toEqual([6, 4])
      expect(closing.paid).toEqual([
        [{ total: '10.000', paid: '4.000', status: 'partial' }],
        [{ total: '10.000', paid: '6.000', status: 'partial' }],
      ])
      if (receipt) expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '10.000' }])
      const refIdentity = { payment_entry_id: receipt?.id ?? null, source_je_item_id: journal?.sourceJeItemId ?? null }
      const expectedReferences = [
        { ...refIdentity, reference_id: first.id, amount: '4.000', outstanding: '10.000' },
        { ...refIdentity, reference_id: second.id, amount: '6.000', outstanding: '10.000' },
      ]
      const ledgerIdentity = {
        tenant_id: tenantId, account_id: receivable, party_type: 'customer', party_id: customerId,
        voucher_type: voucherType, voucher_id: voucherId, against_voucher_type: 'sale',
      }
      const expectedLedger = [
        { ...ledgerIdentity, against_voucher_id: first.id, amount: '-4.000' },
        { ...ledgerIdentity, against_voucher_id: second.id, amount: '-6.000' },
      ]
      expect(await references()).toEqual(expectedReferences)
      expect(await ledger()).toEqual(expectedLedger)
      expect(await financialBooks(rows, tenantId)).toEqual(books)
      expect(broadcastCount()).toBeGreaterThan(before)

      const replayQuiet = broadcastCount()
      const replay = await reconcilePayments(reconcileRequest(exact, crypto.randomUUID()))
      expect(replay.status).toBe(200)
      expect(await replay.json()).toEqual({ success: true, reconciled: 0 })
      expect(await balance()).toEqual(closing)
      expect(await references()).toEqual(expectedReferences)
      expect(await ledger()).toEqual(expectedLedger)
      expect(await financialBooks(rows, tenantId)).toEqual(books)
      expectNoBroadcastSince(replayQuiet, 'distinct-key exact committed replay')
    }, 120000,
  )

  it('W02 refuses the stale 8.000 and 5.001 after a 3.000 return, then applies exactly 5.000', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const { tenantId } = f.a
    const { cash, receivable } = f.accounts.accounts
    const customerId = f.unlimited.id
    const target = await openSale(db, tenantId, f.a1.branchId, customerId, '10.000')
    await rows("update sales set paid_amount='2.000', status='partial' where id=$1", [target.id])
    const receipt = await cashReceipt(rows, tenantId, customerId, f.cashier, receivable, cash, '8.000')
    const due = async () => {
      const response = await partySnapshot('customer', customerId)
      expect(response.status).toBe(200)
      const snapshot = await response.json() as { invoices: Array<{ referenceId: string; outstandingAmount: number }> }
      return snapshot.invoices.find(invoice => invoice.referenceId === target.id)?.outstandingAmount
    }
    expect(await due()).toBe(8)

    const [originalLine] = await db.insert(schema.saleItems).values({
      tenantId, saleId: target.id, itemId: f.shared.id, itemName: 'W02 sale and return',
      quantity: '10.000', unitPrice: '1.000', total: '10.000',
    }).returning()
    const credit = await openSale(db, tenantId, f.a1.branchId, customerId, '3.000')
    await db.insert(schema.saleItems).values({
      tenantId, saleId: credit.id, itemId: f.shared.id, itemName: 'W02 sale and return',
      quantity: '3.000', unitPrice: '1.000', total: '3.000', originalSaleItemId: originalLine.id,
    })
    await rows('update sales set is_return=true, return_against=$1, original_branch_id=$2 where id=$3',
      [target.id, f.a1.branchId, credit.id])
    expect(await due()).toBe(5)
    const key = crypto.randomUUID()
    const scope = { tenantId, saleId: target.id, receiptId: receipt.id, key, customerIds: [customerId] }
    const effects = () => reconciliationEffects(rows, scope)
    const before = await effects()
    const books = await financialBooks(rows, tenantId)
    const quiet = broadcastCount()
    const request = (allocatedAmount: string) => reconcileRequest([{
      paymentEntryId: receipt.id, referenceType: 'sale', referenceId: target.id, allocatedAmount,
    }], key)

    for (const rejected of ['8.000', '5.001']) {
      const response = await reconcilePayments(request(rejected))
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '5.000' })
      expect(await effects()).toEqual(before)
      expect(await financialBooks(rows, tenantId)).toEqual(books)
      expectNoBroadcastSince(quiet, 'rejected allocation against post-return due')
    }

    const exact = await reconcilePayments(request('5.000'))
    expect(exact.status).toBe(200)
    expect(await exact.json()).toEqual({ success: true, reconciled: 1 })
    expect(await due()).toBeUndefined()
    expect(await effects()).toMatchObject({
      sale: [{ total: '10.000', paid: '7.000', status: 'completed' }],
      receipt: [{ unallocated: '3.000', allocated: '5.000' }],
      references: [{ payment_entry_id: receipt.id, reference_id: target.id, amount: '5.000', outstanding: '5.000' }],
      ledger: [{ party_id: customerId, voucher_id: receipt.id, against_voucher_id: target.id, amount: '-5.000' }],
    })
    expect(await financialBooks(rows, tenantId)).toEqual(books)
  }, 120000)

  it('W02 rejects a valid sale followed by a draft purchase and retries the eligible mixed batch', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const { tenantId } = f.a
    const { cash, receivable, payable } = f.accounts.accounts
    const customerId = f.unlimited.id
    const [supplier] = await db.insert(schema.suppliers).values({ tenantId, name: 'W02 mixed-batch supplier' }).returning()
    const sale = await openSale(db, tenantId, f.a1.branchId, customerId, '10.000')
    const [purchase] = await db.insert(schema.purchases).values({
      tenantId, warehouseId: f.a1.warehouseId, branchId: f.a1.branchId, supplierId: supplier.id,
      purchaseNo: 'PI-W02-MIXED', subtotal: '6.000', total: '6.000', paidAmount: '0.000',
      status: 'draft', createdBy: f.cashier,
    }).returning()
    const receipt = await cashReceipt(rows, tenantId, customerId, f.cashier, receivable, cash, '10.000')
    const supplierPaymentId = crypto.randomUUID()
    await rows(
      "insert into payment_entries(id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date," +
      "paid_amount,received_amount,unallocated_amount,status,created_by,paid_from_account_id,paid_to_account_id)" +
      " values ($1,$2,'PE-W02-MIXED','pay','supplier',$3,current_date,6,6,6,'submitted',$4,$5,$6)",
      [supplierPaymentId, tenantId, supplier.id, f.cashier, cash, payable],
    )
    const key = crypto.randomUUID()
    const scope = { tenantId, saleId: sale.id, receiptId: receipt.id, key, customerIds: [customerId] }
    const effects = async () => ({
      ...await reconciliationEffects(rows, scope),
      purchase: await rows('select paid_amount::text as paid, status from purchases where id=$1', [purchase.id]),
      supplierPayment: await receiptOf(rows, supplierPaymentId),
      purchaseReferences: await rows(
        'select payment_entry_id, reference_id, allocated_amount::text as amount from payment_entry_references where reference_id=$1',
        [purchase.id],
      ),
      payable: await rows('select account_id, party_id, voucher_id, against_voucher_id, amount::text from payment_ledger' +
        ' where tenant_id=$1 and voucher_id=$2', [tenantId, supplierPaymentId]),
    })
    const books = await financialBooks(rows, tenantId)
    const opening = await effects()
    const allocations = [
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' },
      { paymentEntryId: supplierPaymentId, referenceType: 'purchase', referenceId: purchase.id, allocatedAmount: '6.000' },
    ]
    const quiet = broadcastCount()
    const refused = await reconcilePayments(reconcileRequest(allocations, key))
    await expectWholeBatchRefused(refused, 'draft purchase after a valid sale', { status: 400, code: 'PURCHASE_NOT_PAYABLE' })
    expect(await effects()).toEqual(opening)
    expect(await financialBooks(rows, tenantId)).toEqual(books)
    expectNoBroadcastSince(quiet, 'draft purchase after a valid sale')

    await rows("update purchases set status='pending' where id=$1", [purchase.id])
    const retried = await reconcilePayments(reconcileRequest(allocations, key))
    expect(retried.status).toBe(200)
    expect(await retried.json()).toEqual({ success: true, reconciled: 2 })
    const closing = await effects()
    expect(closing).toMatchObject({
      sale: [{ total: '10.000', paid: '4.000', status: 'partial' }],
      receipt: [{ unallocated: '6.000', allocated: '4.000' }],
      ledger: [{ party_id: customerId, voucher_id: receipt.id, against_voucher_id: sale.id, amount: '-4.000' }],
      purchase: [{ paid: '6.000', status: 'paid' }],
      supplierPayment: [{ unallocated: '0.000', allocated: '6.000' }],
      purchaseReferences: [{ payment_entry_id: supplierPaymentId, reference_id: purchase.id, amount: '6.000' }],
      payable: [{ account_id: payable, party_id: supplier.id, voucher_id: supplierPaymentId,
        against_voucher_id: purchase.id, amount: '-6.000' }],
    })
    expect(await financialBooks(rows, tenantId)).toEqual(books)
    const committedQuiet = broadcastCount()
    const replay = await reconcilePayments(reconcileRequest(allocations, key))
    expect(replay.status).toBe(200)
    expect(await effects()).toEqual(closing)
    expectNoBroadcastSince(committedQuiet, 'exact same-key replay of mixed sale and purchase')
  }, 120000)


  it('W02 refuses unsupported proposal sources and execution lines without exactly one source', async () => {
    const { db, f, rows } = await freshSplitScenario()
    const { tenantId } = f.a
    const customerId = f.unlimited.id
    const { cash, receivable } = f.accounts.accounts
    const sale = await openSale(db, tenantId, f.a1.branchId, customerId, '10.000')
    const receipt = await cashReceipt(rows, tenantId, customerId, f.cashier, receivable, cash, '10.000')
    const key = crypto.randomUUID()
    const effects = () => reconciliationEffects(rows, { tenantId, saleId: sale.id, receiptId: receipt.id, key, customerIds: [customerId] })
    const before = await effects()
    const quiet = broadcastCount()
    const proposal = await planAllocations(new NextRequest('http://localhost/api/accounting/payment-reconciliation/allocate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payments: [{ id: receipt.id, sourceType: 'unsupported', unallocatedAmount: '10.000', postingDate: '2026-12-16' }],
        invoices: [{ referenceType: 'sale', referenceId: sale.id, outstandingAmount: '10.000', postingDate: '2026-12-16' }],
      }),
    }))
    expect(proposal.status).toBe(400)
    const allocation = { referenceType: 'sale', referenceId: sale.id, allocatedAmount: '4.000' }
    const valid = { ...allocation, paymentEntryId: receipt.id }
    for (const invalid of [allocation, { ...valid, sourceJeItemId: crypto.randomUUID() }]) {
      const response = await reconcilePayments(reconcileRequest([valid, invalid], key))
      expect(response.status).toBe(400)
      expect(await effects()).toEqual(before)
      expectNoBroadcastSince(quiet, 'an invalid source shape after a valid allocation')
    }
    const corrected = await reconcilePayments(reconcileRequest([valid], key))
    expect(corrected.status).toBe(200)
    expect(await corrected.json()).toEqual({ success: true, reconciled: 1 })
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '6.000', allocated: '4.000' }])
  }, 120000)


})
