/** @jest-environment node */

/**
 * Owner decision SAL-P12-BOOKS (06.07 void, books): the void of a sale must
 * be refused while an ACTIVE accounting allocation of a payment entry or a
 * journal entry remains against it — the accountant must unreconcile first.
 *
 * The proofs of this file (every proof runs on an eligible delivery split:
 * a 2.000 delivery bill with a 0.500 fee, split into two parts of 1.250,
 * whose part invoice is issued as an unpaid credit invoice, so the live
 * outstanding the screen allocates against is 1.250):
 *
 * 1. After the receipts of the batch are reconciled (0.500 + 0.250), the
 *    void of the part invoice is refused with 409 SALE_HAS_ACCOUNTING_ALLOCATIONS
 *    and has NO effects: the references, the drained receipts, the payment
 *    ledger, the invoice header, the stock, the parts of the bill, the posted
 *    journal and the broadcasts are all untouched.
 * 2. The same refusal and the same stillness hold while a journal-backed
 *    allocation (a submitted customer receipt posted as a journal entry)
 *    remains against the invoice.
 * 3. The accountant's unreconcile is required: a PARTIAL removal of the batch
 *    keeps the void refused with the remaining allocation intact, and only
 *    the second removal restores the receipts and the header and lets the
 *    ordinary void succeed, with no reference resurrected.
 * 4. A part invoice paid only by DIRECT payments at the payments route — no
 *    accounting allocation at all — voids as before.
 * 5. A stale reference whose payment entry source is cancelled is not an
 *    active allocation: the void is not blocked by it.
 * 6. The branch scope changes nothing about the books: the manager scoped to
 *    the branch of the invoice is blocked by the same allocation, and a
 *    manager of another branch is answered before the books are read, with
 *    the allocation left intact.
 * 7. The stored amount decides: even the 0.001 of a submitted receipt counts,
 *    while a zero-allocated reference does not, and a reference whose journal
 *    receipt is draft or cancelled does not.
 * 8. The protections have an order: the pending split attempt of the bill is
 *    answered before the allocation refusal.
 *
 * Every blocked void carries the contracted status and code —
 * 409 SALE_HAS_ACCOUNTING_ALLOCATIONS — and leaves no partial effect behind.
 * The accountant of the books works through the company-scope session the
 * other accounting suites of this station use.
 */

import crypto from 'node:crypto'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { errorContractHeaders } from '@/lib/errors/contract'
import { PUT as voidSale } from '../sales/[id]/route'
import { POST as reconcilePayments } from '../accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcilePayments } from '../accounting/payment-reconciliation/unreconcile/route'

type Rows = (sql: string, args?: unknown[]) => Promise<Record<string, unknown>[]>
type SplitDb = Awaited<ReturnType<typeof freshSplitScenario>>['db']

function request(path: string, method = 'GET', data?: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: data && JSON.stringify(data),
  })
}

async function readJson(response: Response) {
  expect(response.status).toBe(200)
  return response.json()
}

/** The broadcast count is compared as a delta, so earlier setup calls never interfere. */
function broadcastCount(): number {
  const broadcast = jest.requireMock('@/lib/websocket/broadcast') as { logAndBroadcast: jest.Mock }
  return broadcast.logAndBroadcast.mock.calls.length
}

/**
 * A blocked void carries exactly the contracted refusal: 409 and
 * SALE_HAS_ACCOUNTING_ALLOCATIONS, with a human-readable reason beside it.
 */
async function expectVoidBlocked(response: Response, because: string) {
  if (response.status !== 409) {
    let body: unknown = null
    try { body = await response.json() } catch { /* the body may already be consumed */ }
    throw new Error(
      `${because}: expected the contracted 409 refusal with SALE_HAS_ACCOUNTING_ALLOCATIONS, ` +
      `got ${response.status}: ${JSON.stringify(body)}`)
  }
  const body = await response.json() as { code?: unknown; issue?: { code?: unknown }; error?: unknown }
    & Record<string, unknown>
  // The actual error contract: the code travels in the legacy body or in the
  // issue descriptor the contract header adds.
  const code = body.code ?? body.issue?.code
  if (code !== 'SALE_HAS_ACCOUNTING_ALLOCATIONS') {
    throw new Error(
      `${because}: expected the refusal code SALE_HAS_ACCOUNTING_ALLOCATIONS, got ${JSON.stringify(body)}`)
  }
  const reason = ['error', 'message', 'reason'].some((key) => typeof body[key] === 'string' && body[key])
  if (!reason) {
    throw new Error(`${because}: the 409 response must carry a human-readable reason, got ${JSON.stringify(body)}`)
  }
}

/** An eligible delivery bill: 2.000 with a 0.500 fee, one product, two units. */
async function deliveryBill() {
  const scenario = await freshSplitScenario(false, '0.500')
  const { rows, t7 } = scenario
  await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [t7.order.id, t7.sources[0].id])
  await rows('update restaurant_order_items set unit_price=1.000, quantity=2 where id=$1', [t7.sources[0].id])
  await rows('update restaurant_orders set subtotal=2.000, total=2.000 where id=$1', [t7.order.id])
  Object.assign(t7.sources[0], { unitPrice: '1.000', quantity: 2 })
  t7.sources.splice(1)
  return scenario
}

/**
 * The part invoice of the first part of an eligible delivery split, issued as
 * an unpaid credit invoice of the unlimited customer, so the screen can
 * allocate the 1.250 outstanding of the part.
 */
async function partInvoiceOnCredit(scenario: Awaited<ReturnType<typeof deliveryBill>>) {
  const { f, confirm, partBody, sale } = scenario
  const { saved } = await confirm(f.unlimited.id, 2)
  const [first] = saved.split.parts
  const response = await sale({ ...partBody(first, saved.updatedAt, saved.split.allocationDigest, f.unlimited.id),
    paymentMethod: 'credit', amountPaid: '0.000' })
  const invoice = await readJson(response) as { id: string; invoiceNo: string }
  return { orderId: scenario.t7.order.id, saleId: invoice.id, invoiceNo: invoice.invoiceNo }
}

/** A submitted customer receipt paid in cash at the header (company-level accounting screen). */
async function cashReceipt(rows: Rows, tenantId: string, customerId: string, cashier: string,
  receivable: string, cash: string, amount: string, label: string) {
  const id = crypto.randomUUID()
  await rows(
    `insert into payment_entries(id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date,
      paid_amount,received_amount,unallocated_amount,total_allocated_amount,status,created_by,
      paid_from_account_id,paid_to_account_id)
     values($1,$2,$3,'receive','customer',$4,current_date,$5,$5,$5,'0.000','submitted',$6,$7,$8)`,
    [id, tenantId, 'PE-SALEVOID-' + label, customerId, amount, cashier, receivable, cash],
  )
  return { id, amount }
}

/** A customer receipt posted as a journal entry (credit side of the customer).
 *  The parent entry is submitted by default; a test that seeds a stale
 *  reference passes the draft or cancelled status of the parent it models. */
async function journalReceipt(db: SplitDb, tenantId: string, customerId: string, cashier: string,
  receivable: string, cash: string, fiscalYearId: string, amount: string, label: string,
  status: 'draft' | 'submitted' | 'cancelled' = 'submitted') {
  const entryId = crypto.randomUUID()
  await db.insert(schema.journalEntries).values({
    id: entryId, tenantId, entryNumber: 'JE-SALEVOID-' + label, postingDate: '2026-12-16',
    totalDebit: amount, totalCredit: amount, status,
    fiscalYearId, createdBy: cashier,
    submittedAt: status === 'submitted' ? new Date() : null,
    submittedBy: status === 'submitted' ? cashier : null,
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

/** The invoice header as three decimal texts. */
const saleOf = (rows: Rows, id: string) => rows(
  'select total::text as total, paid_amount::text as paid, status from sales where id=$1', [id])

/** The drained and the still-available money of one receipt. */
const receiptOf = (rows: Rows, id: string) => rows(
  'select unallocated_amount::text as unallocated, total_allocated_amount::text as allocated ' +
  'from payment_entries where id=$1', [id])

/**
 * The count of the live references and ledger rows of a batch of sources.
 *
 * The journal leg of the ledger count resolves the parent entry of every item
 * id first: the voucher of a journal-backed ledger row is the journal ENTRY,
 * never the item, so counting the item ids against voucher_id would always
 * answer zero and hide a live ledger row.
 */
async function allocationCounts(rows: Rows, paymentEntryIds: string[], sourceJeItemIds: string[]) {
  const [refs] = await rows(
    `select count(*)::int as refs from payment_entry_references
      where payment_entry_id = any($1::uuid[]) or source_je_item_id = any($2::uuid[])`,
    [paymentEntryIds, sourceJeItemIds])
  const [ledger] = await rows(
    `select count(*)::int as ledger from payment_ledger
      where (voucher_type='payment_entry' and voucher_id = any($1::uuid[]))
         or (voucher_type='journal_entry' and voucher_id in (
              select journal_entry_id from journal_entry_items where id = any($2::uuid[])))`,
    [paymentEntryIds, sourceJeItemIds])
  return { refs: Number(refs.refs), ledger: Number(ledger.ledger) }
}

describe('PUT /api/sales/[id] refuses the void while active accounting allocations remain (SAL-P12-BOOKS)', () => {
  it('blocks the void behind active payment-entry allocations with no effects at all', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { orderId, saleId } = await partInvoiceOnCredit(scenario)
    const first = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500', 'BLOCKED1')
    const second = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.250', 'BLOCKED2')

    // The batch of 0.500 + 0.250 settles the 0.750 outstanding of the part.
    const settled = await reconcilePayments(reconcileRequestOf([
      { paymentEntryId: first.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: '0.500' },
      { paymentEntryId: second.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: '0.250' },
    ]))
    expect(settled.status).toBe(200)
    expect(await settled.json()).toMatchObject({ success: true, reconciled: 2 })
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])

    const stockBefore = await rows('select current_stock::text as stock from warehouse_stock where item_id=$1',
      [scenario.t7.sources[0].itemId])
    const partsBefore = await rows('select id from restaurant_bill_parts where order_id=$1', [orderId])
    const quiet = broadcastCount()

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    await expectVoidBlocked(voided, 'active payment-entry allocations')

    // No effect anywhere: the header, the receipts, the references, the
    // ledger, the stock, the parts of the bill and the broadcasts.
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])
    expect(await receiptOf(rows, first.id)).toEqual([{ unallocated: '0.000', allocated: '0.500' }])
    expect(await receiptOf(rows, second.id)).toEqual([{ unallocated: '0.000', allocated: '0.250' }])
    expect(await allocationCounts(rows, [first.id, second.id], [])).toEqual({ refs: 2, ledger: 2 })
    expect(await rows('select current_stock::text as stock from warehouse_stock where item_id=$1',
      [scenario.t7.sources[0].itemId])).toEqual(stockBefore)
    expect(await rows('select id from restaurant_bill_parts where order_id=$1', [orderId])).toEqual(partsBefore)
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  it('blocks the void behind an active journal-backed allocation with no effects at all', async () => {
    const scenario = await deliveryBill()
    const { db, f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { orderId, saleId } = await partInvoiceOnCredit(scenario)
    const receipt = await journalReceipt(db, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      f.accounts.fiscalYearId, '0.750', 'BLOCKEDJE')

    const settled = await reconcilePayments(reconcileRequestOf([
      { sourceJeItemId: receipt.sourceJeItemId, referenceType: 'sale', referenceId: saleId, allocatedAmount: '0.750' },
    ]))
    expect(settled.status).toBe(200)
    expect(await settled.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])

    const stockBefore = await rows('select current_stock::text as stock from warehouse_stock where item_id=$1',
      [scenario.t7.sources[0].itemId])
    const quiet = broadcastCount()

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    await expectVoidBlocked(voided, 'active journal-backed allocation')

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])
    expect(await rows('select id from payment_entry_references where source_je_item_id=$1',
      [receipt.sourceJeItemId])).toHaveLength(1)
    expect(await rows('select id from payment_ledger where voucher_id=$1', [receipt.entryId])).toHaveLength(1)
    // The corrected journal leg of the counter: the item id resolves to its
    // parent entry, so the live ledger row of the journal receipt is counted.
    expect(await allocationCounts(rows, [], [receipt.sourceJeItemId])).toEqual({ refs: 1, ledger: 1 })
    expect(await rows('select current_stock::text as stock from warehouse_stock where item_id=$1',
      [scenario.t7.sources[0].itemId])).toEqual(stockBefore)
    expect(await rows('select id from restaurant_bill_parts where order_id=$1', [orderId])).toHaveLength(2)
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  it('requires the accountant unreconcile first: a partial removal is still refused, the second removal allows the void', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { orderId, saleId } = await partInvoiceOnCredit(scenario)
    const first = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500', 'UNREC1')
    const second = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.250', 'UNREC2')
    const settled = await reconcilePayments(reconcileRequestOf([
      { paymentEntryId: first.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: '0.500' },
      { paymentEntryId: second.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: '0.250' },
    ]))
    expect(settled.status).toBe(200)
    const refIds = (await rows(
      'select id from payment_entry_references where payment_entry_id = any($1::uuid[]) order by allocated_amount',
      [[first.id, second.id]])).map(row => String(row.id))

    // Removing ONE of the two references leaves an active allocation: the
    // void stays refused and nothing moves.
    const partial = await unreconcilePayments(request(
      'accounting/payment-reconciliation/unreconcile', 'POST',
      { paymentEntryReferenceIds: [refIds[0]] }))
    expect(partial.status).toBe(200)
    expect(await partial.json()).toMatchObject({ success: true, unreconciled: 1 })

    const quiet = broadcastCount()
    const blocked = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    await expectVoidBlocked(blocked, 'the active allocation that remains after a partial removal')
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.500', status: 'partial' }])
    expect(await receiptOf(rows, first.id)).toEqual([{ unallocated: '0.000', allocated: '0.500' }])
    expect(await receiptOf(rows, second.id)).toEqual([{ unallocated: '0.250', allocated: '0.000' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id = any($1::uuid[])',
      [[first.id, second.id]])).toHaveLength(1)
    expect(await rows('select id from payment_ledger where voucher_id = any($1::uuid[])',
      [[first.id, second.id]])).toHaveLength(1)
    expect(broadcastCount()).toBe(quiet)

    // The second removal clears the last active allocation: the receipts and
    // the invoice header are restored, the ledger rows are swept, and the
    // ordinary void is accepted.
    const final = await unreconcilePayments(request(
      'accounting/payment-reconciliation/unreconcile', 'POST',
      { paymentEntryReferenceIds: [refIds[1]] }))
    expect(final.status).toBe(200)
    expect(await final.json()).toMatchObject({ success: true, unreconciled: 1 })
    expect(await rows('select id from payment_entry_references where payment_entry_id = any($1::uuid[])',
      [[first.id, second.id]])).toEqual([])
    expect(await receiptOf(rows, first.id)).toEqual([{ unallocated: '0.500', allocated: '0.000' }])
    expect(await receiptOf(rows, second.id)).toEqual([{ unallocated: '0.250', allocated: '0.000' }])
    expect(await rows('select id from payment_ledger where voucher_id = any($1::uuid[])',
      [[first.id, second.id]])).toEqual([])
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.000', status: 'pending' }])

    // The ordinary void is no longer blocked: the invoice is voided and no
    // reference of the unreconciled batch is resurrected.
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(200)
    expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
    expect(await rows('select id from payment_entry_references where payment_entry_id = any($1::uuid[])',
      [[first.id, second.id]])).toEqual([])
    expect(await rows('select id from restaurant_bill_parts where order_id=$1', [orderId])).toHaveLength(3)
  }, 120000)

  it('still voids a part invoice paid only by direct payments, with no accounting allocation', async () => {
    const scenario = await deliveryBill()
    const { collect, rows } = scenario
    const { saleId } = await partInvoiceOnCredit(scenario)
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.000', status: 'pending' }])

    // A direct cash payment of the invoice header: a POS payment row of the
    // invoice, not an accounting allocation.
    const paid = await collect(saleId, '0.500', crypto.randomUUID(), '1.250')
    expect(paid.status).toBe(200)
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.500', status: 'partial' }])

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(200)
    expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
    expect(await rows('select amount,method from payments where sale_id=$1', [saleId]))
      .toEqual([{ amount: '0.500', method: 'cash' }])
    expect(await rows('select count(*)::int as refs from payment_entry_references where reference_id=$1',
      [saleId])).toEqual([{ refs: 0 }])
  }, 120000)

  it('does not count a stale reference of a cancelled payment entry as an active allocation', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.000', status: 'pending' }])
    // A leftover of a cancelled receipt: the source is not submitted any
    // more, so the reference it left behind is stale and must not block.
    const cancelled = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      '0.750', 'CANCELLED')
    await rows("update payment_entries set status='cancelled' where id=$1", [cancelled.id])
    await rows(
      `insert into payment_entry_references(id,tenant_id,payment_entry_id,reference_type,reference_id,
        total_amount,outstanding_amount,allocated_amount)
       values($1,$2,$3,'sale',$4,'1.250','0.750','0.750')`,
      [crypto.randomUUID(), f.a.tenantId, cancelled.id, saleId])

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(200)
    expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
  }, 120000)

  /**
   * The request acts as one of the scoped people the fixture seeded: a real
   * user row with `access_mode: 'scoped'` and one user_scopes grant, so the
   * scope loader of the transaction reads the real branch scope of that
   * person. The waiter holds the invoice branch (A1), the other manager holds
   * a different branch (A2).
   */
  function actAs(userId: string, tenantId: string) {
    const auth = jest.requireMock('@/lib/auth') as { authWithCompany: jest.Mock }
    auth.authWithCompany.mockResolvedValue({
      user: {
        id: userId, tenantId, tenantSlug: 'kitchen-a', role: 'manager', mode: 'company',
        isOwner: false, businessType: 'restaurant',
      },
    })
  }

  /** The blocked state of one part invoice: the outstanding a submitted
   *  receipt settled through the real reconciliation route. */
  async function partInvoiceBehindLiveReceipt(
    scenario: Awaited<ReturnType<typeof deliveryBill>>,
    label: string,
    amount = '0.750',
  ) {
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      amount, label)
    const settled = await reconcilePayments(reconcileRequestOf([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: amount },
    ]))
    expect(settled.status).toBe(200)
    expect(await settled.json()).toMatchObject({ success: true, reconciled: 1 })
    expect(await saleOf(rows, saleId))
      .toEqual([{ total: '1.250', paid: amount, status: amount === '1.250' ? 'completed' : 'partial' }])
    return { saleId, receiptId: receipt.id }
  }

  // Scoped books, IN: the guard of the books carries no branch filter — the
  // receipts and the references of the accounting have no branch at all — so
  // the manager scoped to the branch of the invoice is blocked by the same
  // live allocation, with the contracted refusal.
  it('blocks the branch-scoped manager of the invoice branch behind an active payment-entry allocation', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'SCOPEDIN')

    actAs(f.waiter, f.a.tenantId)
    const quiet = broadcastCount()
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    await expectVoidBlocked(voided, 'the branch-scoped manager of the invoice branch')

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])
    expect(await receiptOf(rows, receiptId)).toEqual([{ unallocated: '0.000', allocated: '0.750' }])
    expect(await allocationCounts(rows, [receiptId], [])).toEqual({ refs: 1, ledger: 1 })
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  // Scoped books, OUT: a manager of another branch cannot act on the invoice
  // at all. The branch scope of the person answers before the books are read,
  // with the not-found answer of the route, and the allocation stays exactly
  // as it was.
  it('answers the manager of another branch with the invoice not found and leaves the allocation intact', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'SCOPEDOUT')

    actAs(f.otherBranch, f.a.tenantId)
    const quiet = broadcastCount()
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(404)
    await expect(voided.json()).resolves.toMatchObject({ error: 'Sale not found' })

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])
    expect(await receiptOf(rows, receiptId)).toEqual([{ unallocated: '0.000', allocated: '0.750' }])
    expect(await allocationCounts(rows, [receiptId], [])).toEqual({ refs: 1, ledger: 1 })
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  // The stored amount decides, at the boundary: even the 0.001 of a submitted
  // receipt counts as an active allocation — the guard reads the stored
  // reference and rounds nothing away.
  it('counts the stored 0.001 of a submitted receipt as an active allocation', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      '0.001', 'FIL')
    const settled = await reconcilePayments(reconcileRequestOf([
      { paymentEntryId: receipt.id, referenceType: 'sale', referenceId: saleId, allocatedAmount: '0.001' },
    ]))
    expect(settled.status).toBe(200)
    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.001', status: 'partial' }])

    const quiet = broadcastCount()
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    await expectVoidBlocked(voided, 'the stored 0.001 of the submitted receipt')

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.001', status: 'partial' }])
    expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.000', allocated: '0.001' }])
    expect(await allocationCounts(rows, [receipt.id], [])).toEqual({ refs: 1, ledger: 1 })
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  // ... and the zero on the other side of the boundary: a reference whose
  // stored allocation is 0.000 is not an active allocation, even when its
  // receipt is submitted. The screen refuses a zero allocation, so the row is
  // the stored shape a legacy writer left behind, seeded like the stale
  // reference of the cancelled receipt above.
  it('does not count a zero-allocated reference of a submitted receipt as an active allocation', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      '0.500', 'ZEROREF')
    await rows(
      `insert into payment_entry_references(id,tenant_id,payment_entry_id,reference_type,reference_id,
        total_amount,outstanding_amount,allocated_amount)
       values($1,$2,$3,'sale',$4,'1.250','1.250','0.000')`,
      [crypto.randomUUID(), f.a.tenantId, receipt.id, saleId])

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(200)
    expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
  }, 120000)

  // The parent decides for a journal receipt: a reference whose journal entry
  // is draft or cancelled is stale, the way the cancelled payment entry above
  // is. The screen never writes such a reference — it skips a source whose
  // parent is not submitted — so the row is the stored shape a legacy writer
  // left behind, and the guard must not count it.
  it.each([
    { label: 'draft', status: 'draft' },
    { label: 'cancelled', status: 'cancelled' },
  ] as const)('does not count a reference of a $label journal receipt as an active allocation', async ({ status }) => {
    const scenario = await deliveryBill()
    const { db, f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    const receipt = await journalReceipt(db, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      f.accounts.fiscalYearId, '0.750', 'STALEJE', status)
    await rows(
      `insert into payment_entry_references(id,tenant_id,source_je_item_id,reference_type,reference_id,
        total_amount,outstanding_amount,allocated_amount)
       values($1,$2,$3,'sale',$4,'1.250','0.750','0.750')`,
      [crypto.randomUUID(), f.a.tenantId, receipt.sourceJeItemId, saleId])

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(200)
    expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
  }, 120000)

  it('does not count a stale reference of a draft payment entry as an active allocation', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    // A receipt that never left the accountant's desk: the source is a
    // DRAFT, so the reference it carries is not money the company collected.
    const draft = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      '0.750', 'DRAFTPE')
    await rows("update payment_entries set status='draft' where id=$1", [draft.id])
    await rows(
      `insert into payment_entry_references(id,tenant_id,payment_entry_id,reference_type,reference_id,
        total_amount,outstanding_amount,allocated_amount)
       values($1,$2,$3,'sale',$4,'1.250','0.750','0.750')`,
      [crypto.randomUUID(), f.a.tenantId, draft.id, saleId])

    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(200)
    expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
  }, 120000)

  // The stored-amount boundary on a TWO-decimal tenant: the currency decides
  // what the screen may accept, never what the guard compares. The
  // reconciliation screen refuses a 0.001 allocation on SAR, so a stored
  // sub-cent reference is the shape a legacy writer left behind — and the
  // guard compares the raw stored numeric, so 0.001 blocks the void exactly
  // as it does on KWD.
  it('blocks the void behind the stored 0.001 of a submitted receipt on a 2-decimal SAR tenant', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    await rows("update tenants set currency='SAR' where id=$1", [f.a.tenantId])
    try {
      const { saleId } = await partInvoiceOnCredit(scenario)
      const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
        '0.500', 'SARFIL')
      await rows(
        `insert into payment_entry_references(id,tenant_id,payment_entry_id,reference_type,reference_id,
          total_amount,outstanding_amount,allocated_amount)
         values($1,$2,$3,'sale',$4,'1.250','1.250','0.001')`,
        [crypto.randomUUID(), f.a.tenantId, receipt.id, saleId])

      const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
        params: Promise.resolve({ id: saleId }),
      })
      await expectVoidBlocked(voided, 'the stored 0.001 of a submitted receipt on SAR')

      expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.000', status: 'pending' }])
      expect(await receiptOf(rows, receipt.id)).toEqual([{ unallocated: '0.500', allocated: '0.000' }])
      expect(await allocationCounts(rows, [receipt.id], [])).toEqual({ refs: 1, ledger: 0 })
    } finally {
      await rows("update tenants set currency='KWD' where id=$1", [f.a.tenantId])
    }
  }, 120000)

  // ... and the zero on the other side of the boundary on the same
  // 2-decimal tenant: a stored reference of 0.000 is not an active
  // allocation, even behind a submitted receipt.
  it('does not count a stored 0.000 reference on a 2-decimal SAR tenant as an active allocation', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    await rows("update tenants set currency='SAR' where id=$1", [f.a.tenantId])
    try {
      const { saleId } = await partInvoiceOnCredit(scenario)
      const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
        '0.500', 'SARZERO')
      await rows(
        `insert into payment_entry_references(id,tenant_id,payment_entry_id,reference_type,reference_id,
          total_amount,outstanding_amount,allocated_amount)
         values($1,$2,$3,'sale',$4,'1.250','1.250','0.000')`,
        [crypto.randomUUID(), f.a.tenantId, receipt.id, saleId])

      const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(voided.status).toBe(200)
      expect(await rows('select status from sales where id=$1', [saleId])).toEqual([{ status: 'void' }])
    } finally {
      await rows("update tenants set currency='KWD' where id=$1", [f.a.tenantId])
    }
  }, 120000)

  // Precedence: the return protection answers before the books. The invoice
  // carries a live submitted allocation, and its money is already back with
  // the customer through an active return — the void is refused with
  // SALE_HAS_ACTIVE_RETURN, never with the allocation code, and the
  // allocation stays untouched for the accountant.
  it('answers the active-return protection before the allocation refusal', async () => {
    const scenario = await deliveryBill()
    const { db, f, rows } = scenario
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'RETURNPRI')

    // An active return against the invoice: not voided, so the protection
    // applies. The return carries the part and the order of its parent (the
    // sales_check and the split_invoice_guard of migrations 0175/0179 require
    // the same part and order), and MATCH SIMPLE keeps the NULL optional
    // parents of the return key valid.
    const [parent] = await rows('select restaurant_bill_part_id, restaurant_order_id from sales where id=$1', [saleId])
    await db.insert(schema.sales).values({
      id: crypto.randomUUID(),
      tenantId: f.a.tenantId,
      invoiceNo: 'INV-RET-' + crypto.randomUUID().slice(0, 8),
      branchId: f.a1.branchId,
      customerId: f.unlimited.id,
      restaurantBillPartId: parent.restaurant_bill_part_id as string,
      restaurantOrderId: parent.restaurant_order_id as string,
      originalBranchId: f.a1.branchId,
      subtotal: '0.750',
      total: '0.750',
      paidAmount: '0.750',
      status: 'completed',
      isReturn: true,
      returnAgainst: saleId,
    })

    const quiet = broadcastCount()
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(409)
    const body = await voided.json() as { code?: unknown; issue?: { code?: unknown } }
    expect(body.code ?? body.issue?.code).toBe('SALE_HAS_ACTIVE_RETURN')
    expect(body.code ?? body.issue?.code).not.toBe('SALE_HAS_ACCOUNTING_ALLOCATIONS')

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'partial' }])
    expect(await receiptOf(rows, receiptId)).toEqual([{ unallocated: '0.000', allocated: '0.750' }])
    expect(await allocationCounts(rows, [receiptId], [])).toEqual({ refs: 1, ledger: 1 })
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  // Precedence: an already-voided invoice answers before the books. The
  // stored allocation stays behind on the voided row, and the void request
  // is answered with the ALREADY_VOIDED refusal — never re-answered by the
  // allocation guard — with the allocation untouched behind it.
  it('answers the already-voided protection before the allocation refusal', async () => {
    const scenario = await deliveryBill()
    const { rows } = scenario
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'VOIDPRI')

    await rows("update sales set status='void' where id=$1", [saleId])

    const quiet = broadcastCount()
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(400)
    const body = await voided.json() as { code?: unknown; issue?: { code?: unknown } }
    expect(body.code ?? body.issue?.code).toBe('SALE_ALREADY_VOIDED')
    expect(body.code ?? body.issue?.code).not.toBe('SALE_HAS_ACCOUNTING_ALLOCATIONS')

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '0.750', status: 'void' }])
    expect(await receiptOf(rows, receiptId)).toEqual([{ unallocated: '0.000', allocated: '0.750' }])
    expect(await allocationCounts(rows, [receiptId], [])).toEqual({ refs: 1, ledger: 1 })
    expect(broadcastCount()).toBe(quiet)
  }, 120000)

  // Protection priority: the pending split attempt of the bill is a live
  // payment attempt on the same invoice, and its protection is answered
  // before the books are read, so the refusal carries the pending code and
  // not the allocation code, and the allocation stays active behind it. This
  // case runs LAST: its blocked void aborts the shared PGlite session of the
  // file in a way every later real-pool query trips over (22P02 on the same
  // users lookup), so no void case may follow it.
  it('answers the pending split attempt of the bill before the allocation refusal', async () => {
    const scenario = await deliveryBill()
    const { rows } = scenario
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'PENDING', '1.250')

    // A payment attempt on the invoice is waiting for its terminal: the part
    // of the invoice carries the attempt key while the attempt is pending.
    const [part] = await rows('select restaurant_bill_part_id from sales where id=$1', [saleId])
    await rows(
      `update restaurant_bill_parts set pending_attempt_key=$1, pending_attempt=$2::jsonb where id=$3`,
      [crypto.randomUUID(), JSON.stringify({}), part.restaurant_bill_part_id])

    const quiet = broadcastCount()
    const voided = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'The customer cancelled' }), {
      params: Promise.resolve({ id: saleId }),
    })
    expect(voided.status).toBe(409)
    const body = await voided.json() as { code?: unknown; error?: unknown }
    expect(body.code).toBe('SPLIT_DELIVERY_VOID_PENDING')
    expect(body.code).not.toBe('SALE_HAS_ACCOUNTING_ALLOCATIONS')

    expect(await saleOf(rows, saleId)).toEqual([{ total: '1.250', paid: '1.250', status: 'completed' }])
    expect(await receiptOf(rows, receiptId)).toEqual([{ unallocated: '0.000', allocated: '1.250' }])
    expect(await allocationCounts(rows, [receiptId], [])).toEqual({ refs: 1, ledger: 1 })
    const [saleRow] = await rows('select restaurant_order_id from sales where id=$1', [saleId])
    expect(await rows('select id from restaurant_bill_parts where order_id=$1', [saleRow.restaurant_order_id]))
      .toHaveLength(2)
    expect(broadcastCount()).toBe(quiet)
  }, 120000)
})

function reconcileRequestOf(allocations: unknown[]) {
  return new NextRequest('http://localhost/api/accounting/payment-reconciliation/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allocations }),
  })
}
