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
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { logActivity } from '@/lib/utils/activity-log'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import ar from '../../../../messages/ar/errors.json'
import en from '../../../../messages/en/errors.json'
import { PUT as voidSale } from '../sales/[id]/route'
import { POST as reconcilePayments } from '../accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcilePayments } from '../accounting/payment-reconciliation/unreconcile/route'

type Rows = (sql: string, args?: unknown[]) => Promise<Record<string, unknown>[]>
type SplitDb = Awaited<ReturnType<typeof freshSplitScenario>>['db']

jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
}))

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
  return jest.mocked(logAndBroadcast).mock.calls.length + jest.mocked(broadcastChange).mock.calls.length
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
  receivable: string, cash: string, amount: string, entryNumber: string) {
  const id = crypto.randomUUID()
  await rows(
    `insert into payment_entries(id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date,
      paid_amount,received_amount,unallocated_amount,total_allocated_amount,status,created_by,
      paid_from_account_id,paid_to_account_id)
     values($1,$2,$3,'receive','customer',$4,current_date,$5,$5,$5,'0.000','submitted',$6,$7,$8)`,
    [id, tenantId, entryNumber, customerId, amount, cashier, receivable, cash],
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
    const first = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500', 'PE-0001')
    const second = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.250', 'PE-0002')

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
    const first = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.500', 'PE-0003')
    const second = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash, '0.250', 'PE-0004')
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

  it('records the cancellation and publishes inventory after a synchronous sale publisher failure', async () => {
    const scenario = await deliveryBill()
    const { f, rows } = scenario
    const { saleId, invoiceNo } = await partInvoiceOnCredit(scenario)
    const [sale] = await rows('select branch_id, warehouse_id from sales where id=$1', [saleId])
    const itemRows = await rows('select distinct item_id from sale_items where sale_id=$1 and item_id is not null', [saleId])
    expect(itemRows.length).toBeGreaterThan(0)
    expect(sale.warehouse_id).toEqual(expect.any(String))
    const tenantId = f.a.tenantId
    const branchIds = [sale.branch_id]
    const failSalePublication = (_tenantId: string, entityType: string) => {
      if (entityType === 'sale') throw new Error('Test publisher failure')
    }
    jest.mocked(broadcastChange).mockClear().mockImplementation(failSalePublication)
    jest.mocked(logAndBroadcast).mockClear().mockImplementation(failSalePublication)
    jest.mocked(logActivity).mockClear()

    try {
      const response = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'Test cancellation' }), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(response.status).toBe(200)
      expect(await saleOf(rows, saleId)).toEqual([expect.objectContaining({ status: 'void' })])
      await new Promise<void>(resolve => setImmediate(resolve))

      expect(jest.mocked(logActivity).mock.calls).toEqual([[expect.objectContaining({
        tenantId, userId: f.cashier, entityType: 'sale', entityId: saleId, entityName: invoiceNo, action: 'cancel',
      })]])
      expect(jest.mocked(broadcastChange).mock.calls.filter(([, type]) => type === 'sale')).toEqual([
        [tenantId, 'sale', 'updated', saleId, undefined, { branchIds }],
      ])
      const inventory = jest.mocked(logAndBroadcast).mock.calls.filter(([, type]) => type === 'item' || type === 'warehouse-stock')
      expect(inventory).toHaveLength(itemRows.length + 1)
      expect(inventory).toEqual(expect.arrayContaining([
        ...itemRows.map(({ item_id }) => [tenantId, 'item', 'updated', item_id, { branchIds }]),
        [tenantId, 'warehouse-stock', 'updated', sale.warehouse_id, { branchIds }],
      ]))

      const beforeRetry = broadcastCount()
      const retry = await voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'Test cancellation' }), {
        params: Promise.resolve({ id: saleId }),
      })
      expect(retry.status).toBe(400)
      await expect(retry.json()).resolves.toMatchObject({ issue: { code: 'SALE_ALREADY_VOIDED' } })
      expect(broadcastCount()).toBe(beforeRetry)
      expect(logActivity).toHaveBeenCalledTimes(1)
    } finally {
      jest.mocked(logAndBroadcast).mockReset()
      jest.mocked(broadcastChange).mockReset()
    }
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
      '0.750', 'PE-0005')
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
    entryNumber: string,
    amount = '0.750',
  ) {
    const { f, rows } = scenario
    const receivable = f.accounts.accounts.receivable
    const cash = f.accounts.accounts.cash
    const { saleId } = await partInvoiceOnCredit(scenario)
    const receipt = await cashReceipt(rows, f.a.tenantId, f.unlimited.id, f.cashier, receivable, cash,
      amount, entryNumber)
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
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'PE-0006')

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
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'PE-0007')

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
      '0.001', 'PE-0008')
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
      '0.500', 'PE-0009')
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
      '0.750', 'PE-0010')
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
        '0.500', 'PE-0011')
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
        '0.500', 'PE-0012')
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
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'PE-0013')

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
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'PE-0014')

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

  it('IV01-ORDERED blocks a fully allocated 2.500 delivery part until release and voids it only once', async () => {
    const { POST: create } = jest.requireActual<typeof import('../accounting/payment-entries/route')>(
      '../accounting/payment-entries/route')
    const { POST: submit } = jest.requireActual<typeof import('../accounting/payment-entries/[id]/submit/route')>(
      '../accounting/payment-entries/[id]/submit/route')
    const { POST: cancel } = jest.requireActual<typeof import('../accounting/payment-entries/[id]/cancel/route')>(
      '../accounting/payment-entries/[id]/cancel/route')
    const { replacementPartId } = jest.requireActual<typeof import('@/lib/pos/restaurant-bill-split-id')>(
      '@/lib/pos/restaurant-bill-split-id')
    const { f, t7, rows, confirm, sale, detail } = await freshSplitScenario(false, '0.000')
    const { tenantId } = f.a
    const { branchId, warehouseId } = f.a1
    const { receivable, income, stock, cogs } = f.accounts.accounts
    const orderId = t7.order.id
    const itemId = crypto.randomUUID()
    const customer = crypto.randomUUID()
    const accountant = crypto.randomUUID()
    const bank = crypto.randomUUID()
    const mode = crypto.randomUUID()
    await rows(`insert into users(id,tenant_id,email,password_hash,full_name,role,access_mode)
      values($1,$2,'iv01@example.test','fixture','IV01 Books','accounts_manager','company')`, [accountant, tenantId])
    await rows(`insert into chart_of_accounts(id,tenant_id,name,account_number,root_type,account_type,currency,is_active)
      values($1,$2,'IV01 Bank','1230','asset','bank','KWD',true)`, [bank, tenantId])
    await rows(`insert into modes_of_payment(id,tenant_id,name,type,method_key,default_account_id,is_enabled)
      values($1,$2,'IV01 Transfer','bank','bank_transfer',$3,true)`, [mode, tenantId, bank])
    await rows(`insert into customers(id,tenant_id,name) values($1,$2,'IV01 Buyer')`, [customer, tenantId])
    await rows(`insert into items(id,tenant_id,name,sku,selling_price,cost_price,track_stock)
      values($1,$2,'IV01 Dish','IV01-DISH',1.250,0.300,true)`, [itemId, tenantId])
    await rows(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values($1,$2,$3,10.000)`,
      [tenantId, warehouseId, itemId])
    const line = t7.sources[0]
    await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [orderId, line.id])
    await rows(`update restaurant_order_items set item_id=$1,item_name='IV01 Dish',unit_price=1.250,quantity=4 where id=$2`,
      [itemId, line.id])
    await rows('update restaurant_orders set subtotal=5.000,total=5.000 where id=$1', [orderId])
    Object.assign(line, { itemId, itemName: 'IV01 Dish', unitPrice: '1.250', quantity: 4 })
    t7.sources.splice(1)
    const auth = jest.requireMock('@/lib/auth') as { authWithCompany: jest.Mock }
    // Only the colleague has a single open shift, so checkout resolves A1 without a client opening ID.
    const as = (role: 'owner' | 'accounts_manager') => auth.authWithCompany.mockResolvedValue({ user: {
      id: role === 'owner' ? f.colleague : accountant, tenantId, tenantSlug: 'kitchen-a',
      role, isOwner: role === 'owner', mode: 'company', businessType: 'restaurant',
    } })
    as('owner')
    const onHand = () => rows(`select current_stock,reserved_stock from warehouse_stock
      where tenant_id=$1 and warehouse_id=$2 and item_id=$3`, [tenantId, warehouseId, itemId])
    const opening = await onHand()
    expect(opening).toMatchObject([{ current_stock: '10.000' }])
    const { saved, body } = await confirm(customer, 2)
    expect(saved.split.parts).toMatchObject([{ total: '2.500' }, { total: '2.500' }])
    const partId = body.restaurantBillPartId
    const issueKey = crypto.randomUUID()
    const invoice = await readJson(await sale({ customerId: customer, warehouseId, restaurantOrderId: orderId,
      orderType: 'delivery', restaurantBillPartId: partId, expectedUpdatedAt: body.expectedUpdatedAt,
      allocationDigest: body.allocationDigest, cartItems: body.cartItems, paymentMethod: 'credit',
      subtotal: '2.500', total: '2.500', amountPaid: '0.000' }, issueKey))
    const saleId: string = invoice.id
    const get = async () => {
      const view = await readJson(await detail(saleId))
      expect(view).toMatchObject({ id: saleId, tenantId, branchId, customerId: customer, invoiceNo: invoice.invoiceNo,
        restaurantOrderType: 'delivery', restaurantOrderId: orderId, restaurantBillPartId: partId, total: '2.500', payments: [] })
      const { status, paidAmount, totalPaid, balanceDue, voidedAt } = view
      return { status, paidAmount, totalPaid, balanceDue, voidedAt }
    }
    const initial = await get()
    expect(initial).toEqual({ status: 'pending', paidAmount: '0.000', totalPaid: '0.000', balanceDue: '2.500', voidedAt: null })

    as('accounts_manager')
    const path = 'accounting/payment-entries'
    const draft = await create(request(path, 'POST', {
      paymentType: 'receive', postingDate: new Date().toISOString().slice(0, 10), partyType: 'customer', partyId: customer,
      paidFromAccountId: receivable, paidToAccountId: bank, modeOfPaymentId: mode, paidAmount: '2.500', receivedAmount: '2.500',
      references: [{ referenceType: 'sale', referenceId: saleId, referenceNumber: invoice.invoiceNo,
        totalAmount: '2.500', outstandingAmount: '2.500', allocatedAmount: '2.500' }],
    }))
    expect(draft.status).toBe(201)
    const entry = await draft.json()
    expect(entry).toMatchObject({ id: expect.any(String), entryNumber: expect.any(String), status: 'draft' })
    const pe: string = entry.id
    const peParams = { params: Promise.resolve({ id: pe }) }
    expect(await readJson(await submit(request(`${path}/${pe}/submit`, 'POST', {}), peParams)))
      .toMatchObject({ id: pe, status: 'submitted', submittedBy: accountant })
    as('owner')
    const snapshot = async () => ({
      api: await get(),
      sales: await rows(`select *, voided_at at time zone 'UTC' as voided_at_utc from sales
        where tenant_id=$1 and restaurant_order_id=$2 order by id`, [tenantId, orderId]),
      order: await rows('select * from restaurant_orders where tenant_id=$1 and id=$2', [tenantId, orderId]),
      parts: await rows(`select p.id,p.total,s.id as invoice,l.restaurant_order_item_id,l.posting_quantity,l.gross_amount
        from restaurant_bill_parts p left join sales s on s.restaurant_bill_part_id=p.id and s.tenant_id=p.tenant_id
        left join restaurant_bill_part_lines l on l.part_id=p.id and l.tenant_id=p.tenant_id
        where p.tenant_id=$1 and p.branch_id=$2 and p.order_id=$3 order by p.part_no`, [tenantId, branchId, orderId]),
      receipt: await rows('select * from payment_entries where tenant_id=$1 and id=$2', [tenantId, pe]),
      refs: await rows(`select * from payment_entry_references where tenant_id=$1 and (payment_entry_id=$2 or reference_id=$3)
        order by id`, [tenantId, pe, saleId]),
      ledger: await rows(`select * from payment_ledger where tenant_id=$1 and (voucher_id=$2 or against_voucher_id=$3)
        order by id`, [tenantId, pe, saleId]),
      payments: await rows('select * from payments where tenant_id=$1 and sale_id=$2 order by id', [tenantId, saleId]),
      customer: await rows('select balance,loyalty_points from customers where tenant_id=$1 and id=$2', [tenantId, customer]),
      wallet: await rows('select * from customer_credit_transactions where tenant_id=$1 order by id', [tenantId]),
      loyalty: await rows('select * from loyalty_transactions where tenant_id=$1 order by id', [tenantId]),
      stock: await onHand(),
      moves: await rows('select * from stock_movements where tenant_id=$1 and item_id=$2 order by reference_type', [tenantId, itemId]),
      gl: await rows('select * from gl_entries where tenant_id=$1 and voucher_id in ($2,$3) order by id', [tenantId, saleId, pe]),
      keys: await rows('select * from idempotency_keys where tenant_id=$1 order by scope,key', [tenantId]),
      audit: await rows('select * from activity_logs where tenant_id=$1 order by id', [tenantId]),
    })
    const paid = await snapshot()
    const part = { total: '2.500', restaurant_order_item_id: line.id, posting_quantity: '2.000', gross_amount: '2.500' }
    const originals = [{ ...part, id: partId, invoice: saleId }, { ...part, id: saved.split.parts[1].id, invoice: null }]
    const move = { id: expect.any(String), branch_id: branchId, warehouse_id: warehouseId, reference_id: saleId, quantity: '2.000' }
    expect(paid).toMatchObject({
      api: { status: 'completed', paidAmount: '2.500', totalPaid: '2.500', balanceDue: '0.000', voidedAt: null },
      sales: [{ id: saleId, branch_id: branchId, customer_id: customer, status: 'completed', paid_amount: '2.500', voided_at: null }],
      parts: originals, stock: [{ current_stock: '8.000' }], moves: [{ ...move, type: 'out', reference_type: 'sale' }], payments: [],
      receipt: [{ status: 'submitted', party_id: customer, total_allocated_amount: '2.500', unallocated_amount: '0.000' }],
      refs: [{ id: expect.any(String), payment_entry_id: pe, reference_type: 'sale', reference_id: saleId, allocated_amount: '2.500' }],
      ledger: [{ id: expect.any(String), account_id: receivable, party_id: customer, voucher_type: 'payment_entry', voucher_id: pe,
        against_voucher_type: 'sale', against_voucher_id: saleId, amount: '-2.500' }],
    })
    expect(paid.keys).toContainEqual(expect.objectContaining({ key: issueKey, status: 'done', response_status: 200 }))
    const leg = (account_id: string, debit: string, credit: string, party_id: string | null = null,
      against_voucher_id: string | null = null) => ({ account_id, debit, credit, party_id, against_voucher_id })
    const saleLegs = [leg(receivable, '2.500', '0.000', customer), leg(income, '0.000', '2.500'),
      leg(cogs, '0.600', '0.000'), leg(stock, '0.000', '0.600')]
      .map(row => ({ ...row, voucher_id: saleId, voucher_type: 'sale', voucher_number: invoice.invoiceNo }))
    const receiptLegs = [leg(bank, '2.500', '0.000'), leg(receivable, '0.000', '2.500', customer, saleId)]
      .map(row => ({ ...row, voucher_id: pe, voucher_type: 'payment_entry', voucher_number: entry.entryNumber }))
    const opposite = (legs: typeof saleLegs) => legs.map(row => ({ ...row, debit: row.credit, credit: row.debit,
      against_voucher_id: null, voucher_number: 'REV-' + row.voucher_number }))
    const checkGL = (state: typeof paid, legs: typeof saleLegs) => {
      expect(state.gl).toHaveLength(legs.length)
      expect(state.gl).toEqual(expect.arrayContaining(legs.map(row => expect.objectContaining(row))))
    }
    checkGL(paid, [...saleLegs, ...receiptLegs])
    const attempt = () => voidSale(request('sales/' + saleId, 'PUT', { voidReason: 'IV01 delivery cancellation' }),
      { params: Promise.resolve({ id: saleId }) })
    const quiet = broadcastCount()
    await expectVoidBlocked(await attempt(), 'submitted delivery receipt')
    expect(await snapshot()).toStrictEqual(paid)
    expect(broadcastCount()).toBe(quiet)

    as('accounts_manager')
    const release = await unreconcilePayments(request('accounting/payment-reconciliation/unreconcile', 'POST',
      { paymentEntryReferenceIds: [paid.refs[0].id] }))
    expect(await readJson(release)).toMatchObject({ success: true, unreconciled: 1 })
    as('owner')
    const released = await snapshot()
    expect(released).toMatchObject({ api: initial, sales: [{ id: saleId, status: 'pending', paid_amount: '0.000', voided_at: null }],
      receipt: [{ status: 'submitted', total_allocated_amount: '0.000', unallocated_amount: '2.500' }], refs: [], ledger: [],
      gl: paid.gl, parts: originals, payments: [], moves: paid.moves, stock: paid.stock, customer: paid.customer,
      wallet: paid.wallet, loyalty: paid.loyalty, keys: paid.keys })
    const result = await readJson(await attempt())
    expect(result).toMatchObject({ id: saleId, status: 'void', voidedAt: expect.any(String) })
    const voided = await snapshot()
    const checkVoidTime = (state: typeof voided) => {
      // PGlite parses timestamp without time zone locally; Drizzle reads the same wall time as UTC.
      expect(Number.isFinite(Date.prototype.getTime.call(state.sales[0].voided_at))).toBe(true)
      const instant = Date.prototype.getTime.call(state.sales[0].voided_at_utc)
      expect(Number.isFinite(instant)).toBe(true)
      expect(new Date(instant).toISOString()).toBe(result.voidedAt)
      expect(state.api.voidedAt).toBe(result.voidedAt)
    }
    checkVoidTime(voided)
    expect(voided).toMatchObject({ api: { status: 'void', voidedAt: expect.any(String), paidAmount: '0.000' },
      sales: [{ id: saleId, status: 'void', paid_amount: '0.000' }],
      parts: [...originals, { ...part, id: replacementPartId(tenantId, saleId), invoice: null }],
      stock: opening, moves: [paid.moves[0], { ...move, type: 'in', reference_type: 'sale_void' }],
      receipt: released.receipt, refs: [], ledger: [], payments: [], keys: paid.keys, wallet: paid.wallet })
    expect(voided.gl).toEqual(expect.arrayContaining(paid.gl))
    const afterVoid = [...saleLegs, ...receiptLegs, ...opposite(saleLegs)]
    checkGL(voided, afterVoid)

    as('accounts_manager')
    const cancelled = await cancel(request(`${path}/${pe}/cancel`, 'POST', { cancellationReason: 'IV01 bank reversal' }), peParams)
    expect(await readJson(cancelled)).toMatchObject({ id: pe, status: 'cancelled', cancelledBy: accountant })
    as('owner')
    const final = await snapshot()
    checkVoidTime(final)
    expect(final).toMatchObject({ ...voided, receipt: [{ id: pe, status: 'cancelled' }], gl: expect.arrayContaining(voided.gl) })
    checkGL(final, [...afterVoid, ...opposite(receiptLegs)])
    const retryQuiet = broadcastCount()
    const retry = await attempt()
    expect(retry.status).toBe(400)
    const error = await retry.json()
    expect(error.code ?? error.issue?.code).toBe('SALE_ALREADY_VOIDED')
    const retried = await snapshot()
    checkVoidTime(retried)
    expect(retried).toStrictEqual(final)
    expect(broadcastCount()).toBe(retryQuiet)
  }, 120000)

  describe('IV08-A-P04.1: mixed sources against a 2.500 KWD delivery part', () => {
    async function fixture() {
      const scenario = await deliveryBill()
      const { f, rows, t7 } = scenario
      const tenantId = f.a.tenantId
      const customerId = f.unlimited.id
      const { branchId, warehouseId } = f.a1
      const { receivable, cash } = f.accounts.accounts
      const [line] = t7.sources
      await rows('update restaurant_order_items set unit_price=2.250 where tenant_id=$1 and id=$2',
        [tenantId, line.id])
      await rows('update restaurant_orders set subtotal=4.500, total=4.500 where tenant_id=$1 and id=$2',
        [tenantId, t7.order.id])
      line.unitPrice = '2.250'
      const stock = () => rows(`select current_stock::text as current, reserved_stock::text as reserved
        from warehouse_stock where tenant_id=$1 and warehouse_id=$2 and item_id=$3`,
      [tenantId, warehouseId, line.itemId])
      const openingStock = await stock()
      const { saleId, orderId, invoiceNo } = await partInvoiceOnCredit(scenario)
      expect(await rows(`select tenant_id, branch_id, warehouse_id, customer_id, invoice_no
        from sales where id=$1`, [saleId])).toEqual([{
        tenant_id: tenantId, branch_id: branchId, warehouse_id: warehouseId,
        customer_id: customerId, invoice_no: invoiceNo,
      }])
      const invoice = () => rows(`select total::text as total, paid_amount::text as paid,
        (total - paid_amount)::text as due, status from sales where tenant_id=$1 and id=$2`, [tenantId, saleId])
      expect(await invoice()).toEqual([{ total: '2.500', paid: '0.000', due: '2.500', status: 'pending' }])
      const cancel = (locale: 'ar' | 'en' = 'en', key = crypto.randomUUID()) => voidSale(
        new NextRequest('http://localhost/api/sales/' + saleId, {
          method: 'PUT',
          headers: { ...errorContractHeaders(), 'Content-Type': 'application/json', 'Accept-Language': locale,
            'Idempotency-Key': key },
          body: JSON.stringify({ voidReason: 'The customer cancelled' }),
        }), { params: Promise.resolve({ id: saleId }) })
      return { ...scenario, tenantId, customerId, branchId, warehouseId, line, receivable, cash, saleId,
        orderId, invoiceNo, invoice, stock, openingStock, cancel }
    }

    it('refuses real voids without effects, requires explicit releases, then voids exactly once', async () => {
      const s = await fixture()
      const { rows, db, f, tenantId, customerId, saleId, orderId, branchId, warehouseId, invoiceNo,
        receivable, cash, line } = s
      const accountantId = crypto.randomUUID()
      await db.insert(schema.users).values({ id: accountantId, tenantId, role: 'accounts_manager',
        fullName: 'EX1 Accountant', email: 'ex1-accountant@example.test', passwordHash: 'fixture' })
      const asActor = (accounting: boolean) => {
        const auth = jest.requireMock('@/lib/auth') as { authWithCompany: jest.Mock }
        auth.authWithCompany.mockResolvedValue({ user: {
          id: accounting ? accountantId : f.cashier, tenantId, tenantSlug: 'kitchen-a',
          role: accounting ? 'accounts_manager' : 'owner', isOwner: !accounting,
          mode: 'company', businessType: 'restaurant',
        } })
      }
      const pe = await cashReceipt(rows, tenantId, customerId, accountantId, receivable, cash, '1.250', 'EX1-MIXED')
      const je = await journalReceipt(db, tenantId, customerId, accountantId, receivable, cash,
        f.accounts.fiscalYearId, '1.000', 'EX1-MIXED')
      const references = () => rows(`select id, reference_id, reference_number, payment_entry_id, source_je_item_id,
        allocated_amount::text as amount, total_amount::text as total, outstanding_amount::text as prior_due
        from payment_entry_references where tenant_id=$1 and reference_id=$2 and reference_type='sale'
        order by allocated_amount desc`, [tenantId, saleId])
      const allocations = () => rows(`select voucher_type, voucher_id, against_voucher_type, against_voucher_id,
        account_type, account_id, party_type, party_id, amount::text as amount
        from payment_ledger where tenant_id=$1 and voucher_id=any($2::uuid[]) and against_voucher_id=$3
        order by amount::numeric`, [tenantId, [pe.id, je.entryId], saleId])
      const sources = () => rows(`select pe.id as receipt, pe.status as receipt_status,
        pe.paid_amount::text as paid, pe.received_amount::text as received,
        pe.unallocated_amount::text as unallocated, pe.total_allocated_amount::text as receipt_allocated,
        pe.paid_from_account_id, pe.paid_to_account_id, je.id as journal, je.status as journal_status,
        item.id as journal_line, item.account_id, item.credit::text as credit,
        (select coalesce(sum(r.allocated_amount),0)::numeric(16,3)::text from payment_entry_references r
         where r.tenant_id=je.tenant_id and r.source_je_item_id=item.id) as journal_allocated
        from payment_entries pe, journal_entries je join journal_entry_items item
        on item.tenant_id=je.tenant_id and item.journal_entry_id=je.id
        where pe.tenant_id=$1 and pe.id=$2 and je.tenant_id=$1 and je.id=$3 and item.id=$4`,
      [tenantId, pe.id, je.entryId, je.sourceJeItemId])
      const sourceBalances = (receiptAllocated: string, unallocated: string, journalAllocated: string) => [{
        receipt: pe.id, receipt_status: 'submitted', paid: '1.250', received: '1.250',
        receipt_allocated: receiptAllocated, unallocated, paid_from_account_id: receivable, paid_to_account_id: cash,
        journal: je.entryId, journal_status: 'submitted', journal_line: je.sourceJeItemId,
        account_id: receivable, credit: '1.000', journal_allocated: journalAllocated,
      }]
      const gl = () => rows(`select account_id, debit::text as debit, credit::text as credit,
        voucher_number, fiscal_year_id from gl_entries where tenant_id=$1 and voucher_type='sale' and voucher_id=$2`,
      [tenantId, saleId])
      const snapshot = async () => ({
        sale: await rows('select row_to_json(s)::text as row from sales s where tenant_id=$1 and id=$2', [tenantId, saleId]),
        order: await rows('select row_to_json(o)::text as row from restaurant_orders o where tenant_id=$1 and id=$2', [tenantId, orderId]),
        parts: await rows('select row_to_json(p)::text as row from restaurant_bill_parts p where tenant_id=$1 and order_id=$2 order by id', [tenantId, orderId]),
        customer: await rows('select row_to_json(c)::text as row from customers c where tenant_id=$1 and id=$2', [tenantId, customerId]),
        credit: await rows('select row_to_json(c)::text as row from customer_credit_transactions c where tenant_id=$1 and customer_id=$2 order by id', [tenantId, customerId]),
        stock: await s.stock(),
        movements: await rows('select row_to_json(m)::text as row from stock_movements m where tenant_id=$1 order by id', [tenantId]),
        payments: await rows('select row_to_json(p)::text as row from payments p where tenant_id=$1 and sale_id=$2 order by id', [tenantId, saleId]),
        sources: await sources(),
        references: await references(),
        ledger: await rows('select row_to_json(l)::text as row from payment_ledger l where tenant_id=$1 order by id', [tenantId]),
        gl: await rows('select row_to_json(g)::text as row from gl_entries g where tenant_id=$1 order by id', [tenantId]),
        accounts: await rows('select id, currency, balance::text as balance from chart_of_accounts where tenant_id=$1 order by id', [tenantId]),
        events: broadcastCount(),
        activities: jest.mocked(logActivity).mock.calls.length,
      })
      const originalGL = await gl()
      expect(originalGL).toEqual(expect.arrayContaining([
        { account_id: receivable, debit: '2.500', credit: '0.000', voucher_number: invoiceNo,
          fiscal_year_id: f.accounts.fiscalYearId },
        { account_id: f.accounts.accounts.cogs, debit: '0.025', credit: '0.000', voucher_number: invoiceNo,
          fiscal_year_id: f.accounts.fiscalYearId },
      ]))
      expect(await sources()).toEqual(sourceBalances('0.000', '1.250', '0.000'))
      const beforeApply = await snapshot()
      asActor(true)
      const applied = await reconcilePayments(reconcileRequestOf([
        { paymentEntryId: pe.id, referenceType: 'sale', referenceId: saleId, referenceNumber: invoiceNo,
          allocatedAmount: '1.250' },
        { sourceJeItemId: je.sourceJeItemId, referenceType: 'sale', referenceId: saleId, referenceNumber: invoiceNo,
          allocatedAmount: '1.000' },
      ]))
      await expect(readJson(applied)).resolves.toMatchObject({ success: true, reconciled: 2 })
      expect(await s.invoice()).toEqual([{ total: '2.500', paid: '2.250', due: '0.250', status: 'partial' }])
      expect(await sources()).toEqual(sourceBalances('1.250', '0.000', '1.000'))
      const [peRef, jeRef, ...extraRefs] = await references()
      const refTarget = { reference_id: saleId, reference_number: invoiceNo, total: '2.500' }
      expect(extraRefs).toEqual([])
      expect(peRef).toMatchObject({ ...refTarget, payment_entry_id: pe.id, source_je_item_id: null,
        amount: '1.250', prior_due: '2.500' })
      expect(jeRef).toMatchObject({ ...refTarget, payment_entry_id: null, source_je_item_id: je.sourceJeItemId,
        amount: '1.000', prior_due: '1.250' })
      const ledgerTarget = { against_voucher_type: 'sale', against_voucher_id: saleId,
        account_type: 'receivable', account_id: receivable, party_type: 'customer', party_id: customerId }
      const receiptLedger = { ...ledgerTarget, voucher_type: 'payment_entry', voucher_id: pe.id, amount: '-1.250' }
      expect(await allocations()).toEqual([receiptLedger,
        { ...ledgerTarget, voucher_type: 'journal_entry', voucher_id: je.entryId, amount: '-1.000' }])
      const noPosting = { customer: beforeApply.customer, credit: beforeApply.credit, stock: beforeApply.stock,
        movements: beforeApply.movements, gl: beforeApply.gl, accounts: beforeApply.accounts }
      expect(await snapshot()).toMatchObject(noPosting)

      const languages = [
        { locale: 'en', messages: en, expected: /accountant must release the allocation first/i },
        { locale: 'ar', messages: ar, expected: /يجب على المحاسب تحرير التخصيص أولًا/ },
      ] as const
      async function expectBlockedInBothLanguages() {
        asActor(false)
        const before = await snapshot()
        for (const { locale, messages, expected } of languages) {
          const response = await s.cancel(locale)
          const localized = response.clone()
          await expectVoidBlocked(response, `IV08 ${locale} allocation refusal`)
          const issue = resolveErrorDescriptor(await localized.json())
          if (issue?.code !== 'SALE_HAS_ACCOUNTING_ALLOCATIONS') throw new Error('Missing allocation error descriptor')
          expect(messages).toHaveProperty(ERROR_MESSAGE_KEYS[issue.code], expect.stringMatching(expected))
          expect(await snapshot()).toEqual(before)
        }
      }
      const release = (id: unknown) => unreconcilePayments(request('accounting/payment-reconciliation/unreconcile',
        'POST', { paymentEntryReferenceIds: [id] }))
      await expectBlockedInBothLanguages()

      asActor(true)
      await expect(readJson(await release(jeRef.id))).resolves.toMatchObject({ success: true, unreconciled: 1 })
      expect(await s.invoice()).toEqual([{ total: '2.500', paid: '1.250', due: '1.250', status: 'partial' }])
      expect(await sources()).toEqual(sourceBalances('1.250', '0.000', '0.000'))
      expect(await references()).toEqual([peRef])
      expect(await allocations()).toEqual([receiptLedger])
      expect(await snapshot()).toMatchObject(noPosting)
      await expectBlockedInBothLanguages()

      asActor(true)
      await expect(readJson(await release(peRef.id))).resolves.toMatchObject({ success: true, unreconciled: 1 })
      expect(await s.invoice()).toEqual([{ total: '2.500', paid: '0.000', due: '2.500', status: 'pending' }])
      expect(await sources()).toEqual(sourceBalances('0.000', '1.250', '0.000'))
      expect(await references()).toEqual([])
      expect(await allocations()).toEqual([])
      expect(await snapshot()).toMatchObject(noPosting)

      asActor(false)
      const salesBefore = jest.mocked(broadcastChange).mock.calls.length
      const activityBefore = jest.mocked(logActivity).mock.calls.length
      const key = crypto.randomUUID()
      await expect(readJson(await s.cancel('en', key))).resolves.toMatchObject({ id: saleId, status: 'void' })
      expect(await saleOf(rows, saleId)).toEqual([{ total: '2.500', paid: '0.000', status: 'void' }])
      expect(await sources()).toEqual(sourceBalances('0.000', '1.250', '0.000'))
      expect(await references()).toEqual([])
      expect(await allocations()).toEqual([])
      expect(await s.stock()).toMatchObject([{ current: s.openingStock[0].current }])
      expect(await rows(`select branch_id, warehouse_id, item_id, type, quantity::text as quantity
        from stock_movements where tenant_id=$1 and reference_type='sale_void' and reference_id=$2`, [tenantId, saleId]))
        .toEqual([{ branch_id: branchId, warehouse_id: warehouseId, item_id: line.itemId, type: 'in', quantity: '1.000' }])
      const afterGL = await gl()
      expect(afterGL).toHaveLength(2 * originalGL.length)
      expect(afterGL).toEqual(expect.arrayContaining([...originalGL, ...originalGL.map(entry => ({
        ...entry, voucher_number: 'REV-' + invoiceNo, debit: entry.credit, credit: entry.debit,
      }))]))
      expect(jest.mocked(broadcastChange).mock.calls.slice(salesBefore).filter(([, type]) => type === 'sale')).toEqual([
        [tenantId, 'sale', 'updated', saleId, undefined, { branchIds: [branchId] }],
      ])
      expect(jest.mocked(logActivity).mock.calls.slice(activityBefore)).toEqual([[expect.objectContaining({
        tenantId, action: 'cancel', entityType: 'sale', entityId: saleId, entityName: invoiceNo,
      })]])
      const after = await snapshot()
      for (const retryKey of [key, crypto.randomUUID()]) {
        const retry = await s.cancel('en', retryKey)
        expect(retry.status).toBe(400)
        await expect(retry.json()).resolves.toMatchObject({ issue: { code: 'SALE_ALREADY_VOIDED' } })
        expect(await snapshot()).toEqual(after)
      }
    }, 120000)

  })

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
    const { saleId, receiptId } = await partInvoiceBehindLiveReceipt(scenario, 'PE-0016', '1.250')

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
