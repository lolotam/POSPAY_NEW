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

/** A submitted customer receipt posted as a journal entry (credit side of the customer). */
async function journalReceipt(db: SplitDb, tenantId: string, customerId: string, cashier: string,
  receivable: string, cash: string, fiscalYearId: string, amount: string, label: string) {
  const entryId = crypto.randomUUID()
  await db.insert(schema.journalEntries).values({
    id: entryId, tenantId, entryNumber: 'JE-SALEVOID-' + label, postingDate: '2026-12-16',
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

/** The invoice header as three decimal texts. */
const saleOf = (rows: Rows, id: string) => rows(
  'select total::text as total, paid_amount::text as paid, status from sales where id=$1', [id])

/** The drained and the still-available money of one receipt. */
const receiptOf = (rows: Rows, id: string) => rows(
  'select unallocated_amount::text as unallocated, total_allocated_amount::text as allocated ' +
  'from payment_entries where id=$1', [id])

/** The count of the live references and ledger rows of a batch of sources. */
async function allocationCounts(rows: Rows, paymentEntryIds: string[], sourceJeItemIds: string[]) {
  const [refs] = await rows(
    `select count(*)::int as refs from payment_entry_references
      where payment_entry_id = any($1::uuid[]) or source_je_item_id = any($2::uuid[])`,
    [paymentEntryIds, sourceJeItemIds])
  const [ledger] = await rows(
    `select count(*)::int as ledger from payment_ledger
      where (voucher_type='payment_entry' and voucher_id = any($1::uuid[]))
         or (voucher_type='journal_entry' and voucher_id = any($2::uuid[]))`,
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
})

function reconcileRequestOf(allocations: unknown[]) {
  return new NextRequest('http://localhost/api/accounting/payment-reconciliation/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allocations }),
  })
}
