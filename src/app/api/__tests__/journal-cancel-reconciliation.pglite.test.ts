/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { POST as submitJournal } from '@/app/api/accounting/journal-entries/[id]/submit/route'
import { POST as cancelJournal } from '@/app/api/accounting/journal-entries/[id]/cancel/route'
import { POST as reconcile } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { GET as getReconciliation } from '@/app/api/accounting/payment-reconciliation/route'
import { GET as getOutstandingInvoices } from '@/app/api/accounting/payment-entries/outstanding-invoices/route'
import { GET as getSupplierOptions } from '@/app/api/accounting/payment-reconciliation/supplier-options/route'
import { POST as unreconcile } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { POST as createPayment } from '@/app/api/accounting/payment-entries/route'
import { POST as submitPayment } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { POST as cancelPayment } from '@/app/api/accounting/payment-entries/[id]/cancel/route'
import { isDeepStrictEqual } from 'node:util'
import { and, eq } from 'drizzle-orm'
import { PUT as editPayment } from '@/app/api/accounting/payment-entries/[id]/route'
import { POST as proposeAllocations } from '@/app/api/accounting/payment-reconciliation/allocate/route'
import { GET as getUnallocatedPayments } from '@/app/api/accounting/payment-entries/unallocated-payments/route'
import { GET as getAccountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { GET as getAccountsPayable } from '@/app/api/accounting/reports/accounts-payable/route'

type Fixture = Awaited<ReturnType<typeof freshSplitScenario>>
type Party = { type: 'customer' | 'supplier'; id: string; account: string }
type Direction = 'source' | 'target'
type Row = Record<string, unknown>

const base = 'http://localhost/api/accounting'
const postingDate = '2026-12-16'

function request(path: string, body?: unknown) {
  return new NextRequest(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const events = () => (jest.requireMock('@/lib/websocket/broadcast').logAndBroadcast as jest.Mock).mock.calls.length
const cancel = (id: string) => cancelJournal(request('/journal-entries/' + id + '/cancel', {
  cancellationReason: 'W02-J cancellation',
}), params(id))

async function makeParty({ f, db }: Fixture, type: Party['type']): Promise<Party> {
  if (type === 'customer') return { type, id: f.unlimited.id, account: f.accounts.accounts.receivable }

  const [supplier] = await db.insert(schema.suppliers).values({
    tenantId: f.a.tenantId, name: 'W02-J supplier ' + randomUUID().slice(0, 8),
  }).returning()
  return { type, id: supplier.id, account: f.accounts.accounts.payable }
}

async function postJournal({ f, db }: Fixture, party: Party, direction: Direction, amount = '10.000') {
  const tenantId = f.a.tenantId
  const entryNumber = 'W02J-' + randomUUID().slice(0, 8)
  const [entry] = await db.insert(schema.journalEntries).values({
    tenantId, entryNumber, postingDate, totalDebit: amount, totalCredit: amount,
    status: 'draft', fiscalYearId: f.accounts.fiscalYearId, createdBy: f.cashier,
  }).returning()
  const partyDebit = (party.type === 'supplier') === (direction === 'source')
  const [item] = await db.insert(schema.journalEntryItems).values([
    {
      tenantId, journalEntryId: entry.id, accountId: party.account, partyType: party.type, partyId: party.id,
      debit: partyDebit ? amount : '0.000', credit: partyDebit ? '0.000' : amount,
    },
    {
      tenantId, journalEntryId: entry.id, accountId: f.accounts.accounts.cash,
      debit: partyDebit ? '0.000' : amount, credit: partyDebit ? amount : '0.000',
    },
  ]).returning()
  const response = await submitJournal(request('/journal-entries/' + entry.id + '/submit'), params(entry.id))
  expect({ status: response.status, body: await response.json() }).toMatchObject({
    status: 200, body: { id: entry.id, status: 'submitted' },
  })
  return { id: entry.id, itemId: item.id, entryNumber, amount }
}

async function makeInvoice({ db, f }: Fixture, party: Party) {
  const tenantId = f.a.tenantId
  const fields = { tenantId, branchId: f.a1.branchId, subtotal: '10.000', total: '10.000', paidAmount: '0.000' }
  if (party.type === 'customer') {
    const [sale] = await db.insert(schema.sales).values({
      ...fields, customerId: party.id, invoiceNo: 'W02J-S-' + randomUUID().slice(0, 8), status: 'pending',
    }).returning()
    return { referenceId: sale.id, referenceNumber: sale.invoiceNo, referenceType: 'sale' as const }
  }
  const [purchase] = await db.insert(schema.purchases).values({
    ...fields, supplierId: party.id, warehouseId: f.a1.warehouseId,
    purchaseNo: 'W02J-P-' + randomUUID().slice(0, 8), status: 'pending', createdBy: f.cashier,
  }).returning()
  return { referenceId: purchase.id, referenceNumber: purchase.purchaseNo, referenceType: 'purchase' as const }
}

async function glFor({ rows, f }: Fixture, journalId: string) {
  return rows(
    "select account_id, party_type, party_id, debit::text, credit::text, voucher_type, voucher_id, voucher_number, remarks" +
    " from gl_entries where tenant_id=$1 and voucher_type='journal_entry' and voucher_id=$2 order by account_id, voucher_number",
    [f.a.tenantId, journalId],
  )
}

function expectOriginalGL(gl: Row[], fixture: Fixture, journal: Awaited<ReturnType<typeof postJournal>>,
  party: Party, direction: Direction) {
  const partyDebit = (party.type === 'supplier') === (direction === 'source')
  const identity = { voucher_type: 'journal_entry', voucher_id: journal.id, voucher_number: journal.entryNumber }
  expect(gl).toHaveLength(2)
  expect(gl).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...identity, account_id: party.account, party_type: party.type, party_id: party.id,
      debit: partyDebit ? journal.amount : '0.000', credit: partyDebit ? '0.000' : journal.amount }),
    expect.objectContaining({ ...identity, account_id: fixture.f.accounts.accounts.cash,
      debit: partyDebit ? '0.000' : journal.amount, credit: partyDebit ? journal.amount : '0.000' }),
  ]))
}

async function allocatedJournal(partyType: Party['type'], direction: Direction) {
  const fixture = await freshSplitScenario()
  const { f, rows } = fixture
  const tenantId = f.a.tenantId
  const party = await makeParty(fixture, partyType)
  const source = await postJournal(fixture, party, 'source')
  const targetJournal = direction === 'target' ? await postJournal(fixture, party, 'target') : null
  const target = targetJournal ? {
    referenceId: targetJournal.itemId, referenceNumber: targetJournal.entryNumber, referenceType: 'journal_entry' as const,
  } : await makeInvoice(fixture, party)
  const journal = targetJournal ?? source
  const allocation = { sourceJeItemId: source.itemId, ...target }
  const snapshot = async () => ({
    journal: (await rows('select id, status, cancelled_at, cancelled_by from journal_entries where tenant_id=$1 and id=$2',
      [tenantId, journal.id]))[0],
    gl: await glFor(fixture, journal.id),
    peerGL: targetJournal ? await glFor(fixture, source.id) : undefined,
    references: await rows(
      'select id, tenant_id, source_je_item_id, reference_type, reference_id, allocated_amount::text as amount, ' +
      'outstanding_amount::text as outstanding from payment_entry_references where tenant_id=$1 and source_je_item_id=$2 order by allocated_amount',
      [tenantId, source.itemId],
    ),
    ledger: await rows(
      'select id, account_id, party_type, party_id, voucher_type, voucher_id, against_voucher_type, ' +
      'against_voucher_id, amount::text from payment_ledger where tenant_id=$1 and voucher_id=$2 order by amount::numeric desc',
      [tenantId, source.id],
    ),
    invoice: target.referenceType === 'journal_entry' ? undefined : (await rows(
      'select total::text, paid_amount::text as paid, status from ' + (target.referenceType === 'sale' ? 'sales' : 'purchases') +
      ' where tenant_id=$1 and id=$2', [tenantId, target.referenceId],
    ))[0],
  })

  const response = await reconcile(request('/payment-reconciliation/reconcile', {
    allocations: ['4.000', '6.000'].map(allocatedAmount => ({ ...allocation, allocatedAmount })),
  }))
  expect({ status: response.status, body: await response.json() }).toEqual({
    status: 200, body: { success: true, reconciled: 2 },
  })
  const opening = await snapshot()
  expect(opening.journal).toMatchObject({ status: 'submitted', cancelled_at: null })
  expectOriginalGL(opening.gl, fixture, journal, party, direction)
  const ref = { tenant_id: tenantId, source_je_item_id: source.itemId, reference_type: target.referenceType, reference_id: target.referenceId }
  expect(opening.references).toEqual([
    expect.objectContaining({ ...ref, amount: '4.000', outstanding: '10.000' }),
    expect.objectContaining({ ...ref, amount: '6.000', outstanding: '6.000' }),
  ])
  const ledger = { account_id: party.account, party_type: party.type, party_id: party.id, voucher_type: 'journal_entry',
    voucher_id: source.id, against_voucher_type: target.referenceType, against_voucher_id: target.referenceId }
  expect(opening.ledger).toEqual([
    expect.objectContaining({ ...ledger, amount: '-4.000' }),
    expect.objectContaining({ ...ledger, amount: '-6.000' }),
  ])
  if (opening.invoice) expect(opening.invoice).toEqual({
    total: '10.000', paid: '10.000', status: partyType === 'customer' ? 'completed' : 'paid',
  })

  async function release(amount: '4.000' | '6.000') {
    const refId = opening.references.find(row => row.amount === amount)?.id
    expect(typeof refId).toBe('string')
    const result = await unreconcile(request('/payment-reconciliation/unreconcile', { paymentEntryReferenceIds: [refId] }))
    expect({ status: result.status, body: await result.json() }).toEqual({
      status: 200, body: { success: true, unreconciled: 1 },
    })
  }

  return { fixture, party, direction, journal, target, source, opening, snapshot, release }
}

const cases = [
  { partyType: 'customer', direction: 'source' },
  { partyType: 'customer', direction: 'target' },
  { partyType: 'supplier', direction: 'source' },
  { partyType: 'supplier', direction: 'target' },
] as const

async function expectActiveRefusal(scenario: Awaited<ReturnType<typeof allocatedJournal>>) {
  const before = await scenario.snapshot()
  const beforeEvents = events()
  const response = await cancel(scenario.journal.id)
  const body = await response.json()
  const after = await scenario.snapshot()
  expect({
    status: response.status, code: body.code ?? null, journal: after.journal.status, paid: after.invoice?.paid,
    references: after.references.map(ref => ref.amount), ledger: after.ledger.map(row => row.amount),
    reversal: after.gl.filter(row => String(row.voucher_number).startsWith('REV-')).length,
    broadcasts: events() - beforeEvents,
  }).toEqual({
    status: 409, code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS', journal: 'submitted', paid: before.invoice?.paid,
    references: before.references.map(ref => ref.amount), ledger: before.ledger.map(row => row.amount),
    reversal: 0, broadcasts: 0,
  })
  expect(await scenario.snapshot()).toEqual(before)
}

describe('journal cancellation with live accounting allocations (PGlite)', () => {
  it.each(cases)('blocks a $partyType journal $direction with both allocations active', async ({ partyType, direction }) => {
    await expectActiveRefusal(await allocatedJournal(partyType, direction))
  }, 120000)
})



async function expectBalancedCancellation(fixture: Fixture, journal: Awaited<ReturnType<typeof postJournal>>) {
  const original = await glFor(fixture, journal.id)
  expect(original).toHaveLength(2)
  const response = await cancel(journal.id)
  expect({ status: response.status, body: await response.json() }).toMatchObject({
    status: 200, body: { id: journal.id, status: 'cancelled', cancelledBy: fixture.f.cashier },
  })
  const reversed = await glFor(fixture, journal.id)
  expect(reversed).toHaveLength(4)
  expect(reversed).toEqual(expect.arrayContaining(original))
  for (const row of original) {
    expect(reversed).toContainEqual({
      ...row, debit: row.credit, credit: row.debit, voucher_number: 'REV-' + journal.entryNumber,
      remarks: expect.stringMatching(/^Reversal:/),
    })
  }
  const again = await cancel(journal.id)
  expect(again.status).toBe(400)
  expect(await glFor(fixture, journal.id)).toEqual(reversed)
}

async function makePaymentDraft(fixture: Fixture, party: Party, journal?: Awaited<ReturnType<typeof postJournal>>, amount = '10.000', allocations = [amount]) {
  const tenantId = fixture.f.a.tenantId
  const [bank] = await fixture.db.insert(schema.chartOfAccounts).values({
    tenantId, currency: 'KWD', name: 'W02-J bank', accountNumber: 'W02J-' + randomUUID().slice(0, 8),
    rootType: 'asset', accountType: 'bank',
  }).returning()
  const [mode] = await fixture.db.insert(schema.modesOfPayment).values({
    tenantId, name: 'W02-J bank transfer', type: 'bank', defaultAccountId: bank.id,
  }).returning()
  const customer = party.type === 'customer'
  const response = await createPayment(request('/payment-entries', {
    paymentType: customer ? 'receive' : 'pay', postingDate, partyType: party.type, partyId: party.id,
    paidFromAccountId: customer ? party.account : bank.id, paidToAccountId: customer ? bank.id : party.account,
    modeOfPaymentId: mode.id,
    paidAmount: amount,
    references: journal ? allocations.map(allocatedAmount => ({
      referenceType: 'journal_entry', referenceId: journal.itemId, referenceNumber: journal.entryNumber,
      totalAmount: '10.000', outstandingAmount: '10.000', allocatedAmount,
    })) : [],
  }))
  const body = await response.json()
  expect({ status: response.status, body }).toMatchObject({
    status: 201, body: { id: expect.any(String), status: 'draft' },
  })
  return body.id as string
}

async function incomingPaymentRows({ f, rows }: Fixture, paymentId: string) {
  const tenantId = f.a.tenantId
  return {
    payment: (await rows('select status, unallocated_amount::text as available from payment_entries where tenant_id=$1 and id=$2',
      [tenantId, paymentId]))[0],
    refs: await rows('select reference_type, reference_id, allocated_amount::text as amount from payment_entry_references' +
      ' where tenant_id=$1 and payment_entry_id=$2', [tenantId, paymentId]),
    ledger: await rows('select account_id, party_id, voucher_type, voucher_id, against_voucher_type, against_voucher_id, amount::text' +
      ' from payment_ledger where tenant_id=$1 and voucher_id=$2 order by id', [tenantId, paymentId]),
    gl: await rows('select account_id, debit::text, credit::text, against_voucher_type, against_voucher_id, voucher_number' +
      ' from gl_entries where tenant_id=$1 and voucher_id=$2 order by id', [tenantId, paymentId]),
  }
}

describe('journal cancellation after explicit release (PGlite)', () => {
  it.each(cases)('still blocks a $partyType journal $direction after only the 4.000 release', async ({ partyType, direction }) => {
    const scenario = await allocatedJournal(partyType, direction)
    await scenario.release('4.000')
    const partial = await scenario.snapshot()
    expect(partial.references).toEqual([scenario.opening.references[1]])
    expect(partial.ledger).toEqual([scenario.opening.ledger[1]])
    expect(partial.gl).toEqual(scenario.opening.gl)
    if (partial.invoice) expect(partial.invoice).toMatchObject({ paid: '6.000', status: 'partial' })
    await expectActiveRefusal(scenario)
  }, 120000)

  it.each(cases)('allows a $partyType journal $direction cancellation after both releases', async ({ partyType, direction }) => {
    const scenario = await allocatedJournal(partyType, direction)
    await scenario.release('4.000')
    await scenario.release('6.000')
    const released = await scenario.snapshot()
    expect(released.references).toEqual([])
    expect(released.ledger).toEqual([])
    expect(released.gl).toEqual(scenario.opening.gl)
    if (released.invoice) expect(released.invoice).toMatchObject({ paid: '0.000', status: 'pending' })
    await expectBalancedCancellation(scenario.fixture, scenario.journal)
    expect(await scenario.snapshot()).toMatchObject({
      journal: { status: 'cancelled' }, references: [], ledger: [], invoice: released.invoice, peerGL: released.peerGL,
    })
  }, 120000)

  it.each(['source', 'target'] as const)('allows cancellation of a journal %s linked only by a zero reference', async direction => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'customer')
    const source = await postJournal(fixture, party, 'source')
    const target = await postJournal(fixture, party, 'target')
    const journal = direction === 'source' ? source : target
    const other = direction === 'source' ? target : source
    const tenantId = fixture.f.a.tenantId

    // The API requires a positive amount. Older stored rows may carry zero.
    const [historical] = await fixture.db.insert(schema.paymentEntryReferences).values({
      tenantId, sourceJeItemId: source.itemId, referenceType: 'journal_entry', referenceId: target.itemId,
      referenceNumber: target.entryNumber, totalAmount: '10.000', outstandingAmount: '10.000', allocatedAmount: '0.000',
    }).returning()
    const allocation = () => fixture.rows(
      'select source_je_item_id, reference_id, allocated_amount::text as amount from payment_entry_references where tenant_id=$1 and id=$2',
      [tenantId, historical.id],
    )
    const ledger = () => fixture.rows(
      'select id from payment_ledger where tenant_id=$1 and voucher_id=$2 and against_voucher_id=$3',
      [tenantId, source.id, target.itemId],
    )
    const otherState = () => fixture.rows('select status from journal_entries where tenant_id=$1 and id=$2', [tenantId, other.id])
    const opening = [{ source_je_item_id: source.itemId, reference_id: target.itemId, amount: '0.000' }]
    const otherGL = await glFor(fixture, other.id)
    expect(await allocation()).toEqual(opening)
    expect(await ledger()).toEqual([])
    expect(await otherState()).toEqual([{ status: 'submitted' }])

    await expectBalancedCancellation(fixture, journal)

    expect(await allocation()).toEqual(opening)
    expect(await ledger()).toEqual([])
    expect(await otherState()).toEqual([{ status: 'submitted' }])
    expect(await glFor(fixture, other.id)).toEqual(otherGL)
  }, 120000)


  it('keeps ordinary cancellation available while another journal has a live allocation', async () => {
    const live = await allocatedJournal('customer', 'source')
    const ordinary = await postJournal(live.fixture, live.party, 'source')
    await expectBalancedCancellation(live.fixture, ordinary)
    expect(await live.snapshot()).toEqual(live.opening)
  }, 120000)
})

describe('journal targets and payment-entry source status (PGlite)', () => {
  it.each(['customer', 'supplier'] as const)('blocks a %s journal target with a submitted payment source', async partyType => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    const target = await postJournal(fixture, party, 'target')
    const paymentId = await makePaymentDraft(fixture, party)
    const posted = await submitPayment(request('/payment-entries/' + paymentId + '/submit'), params(paymentId))
    expect({ status: posted.status, body: await posted.json() }).toMatchObject({ status: 200, body: { status: 'submitted' } })
    const result = await reconcile(request('/payment-reconciliation/reconcile', { allocations: [{
      paymentEntryId: paymentId, referenceType: 'journal_entry', referenceId: target.itemId, allocatedAmount: '10.000',
    }] }))
    expect({ status: result.status, body: await result.json() }).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
    const before = await incomingPaymentRows(fixture, paymentId)
    expect(before.payment).toMatchObject({ status: 'submitted', available: '0.000' })
    expect(before.refs).toEqual([{ reference_type: 'journal_entry', reference_id: target.itemId, amount: '10.000' }])
    expect(before.ledger).toContainEqual({
      account_id: party.account, party_id: party.id, voucher_type: 'payment_entry', voucher_id: paymentId,
      against_voucher_type: 'journal_entry', against_voucher_id: target.itemId, amount: '-10.000',
    })
    const beforeGL = await glFor(fixture, target.id)
    const quiet = events()
    const response = await cancel(target.id)
    expect({ status: response.status, body: await response.json() }).toMatchObject({
      status: 409, body: { code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS' },
    })
    expect(await incomingPaymentRows(fixture, paymentId)).toEqual(before)
    expect(await glFor(fixture, target.id)).toEqual(beforeGL)
    expect(events()).toBe(quiet)
  }, 120000)

  it('allows target cancellation while a payment is draft, then refuses submission', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'customer')
    const target = await postJournal(fixture, party, 'target')
    const paymentId = await makePaymentDraft(fixture, party, target)
    const draft = await incomingPaymentRows(fixture, paymentId)
    expect(draft).toEqual({ payment: { status: 'draft', available: '0.000' },
      refs: [{ reference_type: 'journal_entry', reference_id: target.itemId, amount: '10.000' }], ledger: [], gl: [] })
    await expectBalancedCancellation(fixture, target)
    expect(await incomingPaymentRows(fixture, paymentId)).toEqual(draft)

    const cancelledGL = await glFor(fixture, target.id)
    const quiet = events()
    const submitted = await submitPayment(request('/payment-entries/' + paymentId + '/submit'), params(paymentId))
    const body = await submitted.json()
    expect({
      http: submitted.status, code: body.code ?? null,
      payment: await incomingPaymentRows(fixture, paymentId),
      targetGL: await glFor(fixture, target.id),
      broadcasts: events() - quiet,
    }).toEqual({
      http: 400, code: 'JOURNAL_TARGET_NOT_SUBMITTED', payment: draft, targetGL: cancelledGL, broadcasts: 0,
    })
  }, 120000)

  it('submits the same type of bank receipt while its journal target is active', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'customer')
    const target = await postJournal(fixture, party, 'target')
    const paymentId = await makePaymentDraft(fixture, party, target)
    const originalTarget = await glFor(fixture, target.id)
    const response = await submitPayment(request('/payment-entries/' + paymentId + '/submit'), params(paymentId))
    expect({ status: response.status, body: await response.json() }).toMatchObject({
      status: 200, body: { id: paymentId, status: 'submitted' },
    })
    const posted = await incomingPaymentRows(fixture, paymentId)
    expect(posted.payment).toMatchObject({ status: 'submitted', available: '0.000' })
    expect(posted.refs).toEqual([{ reference_type: 'journal_entry', reference_id: target.itemId, amount: '10.000' }])
    expect(posted.ledger).toEqual([{
      account_id: party.account, party_id: party.id, voucher_type: 'payment_entry', voucher_id: paymentId,
      against_voucher_type: 'journal_entry', against_voucher_id: target.itemId, amount: '-10.000',
    }])
    expect(posted.gl).toHaveLength(2)
    expect(posted.gl).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: party.account, debit: '0.000', credit: '10.000',
        against_voucher_type: 'journal_entry', against_voucher_id: target.itemId }),
      expect.objectContaining({ account_id: expect.not.stringMatching(party.account), debit: '10.000', credit: '0.000' }),
    ]))
    expect(await glFor(fixture, target.id)).toEqual(originalTarget)
  }, 120000)

  it('preserves inactive payment reference history and allows target cancellation', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'supplier')
    const target = await postJournal(fixture, party, 'target')
    const paymentId = await makePaymentDraft(fixture, party, target)
    const posted = await submitPayment(request('/payment-entries/' + paymentId + '/submit'), params(paymentId))
    expect({ status: posted.status, body: await posted.json() }).toMatchObject({ status: 200, body: { status: 'submitted' } })
    const response = await cancelPayment(request('/payment-entries/' + paymentId + '/cancel', {
      cancellationReason: 'W02-J close incoming payment',
    }), params(paymentId))
    expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 200, body: { status: 'cancelled' } })
    const history = await incomingPaymentRows(fixture, paymentId)
    expect(history.payment).toMatchObject({ status: 'cancelled' })
    expect(history.refs).toEqual([{ reference_type: 'journal_entry', reference_id: target.itemId, amount: '10.000' }])
    expect(history.ledger).toEqual([])
    await expectBalancedCancellation(fixture, target)
    expect(await incomingPaymentRows(fixture, paymentId)).toEqual(history)
  }, 120000)
})

it('enforces permission and tenant boundaries on a journal with active allocations', async () => {
  const scenario = await allocatedJournal('customer', 'source')
  const { f } = scenario.fixture
  const auth = authWithCompany as jest.Mock
  const owner = await authWithCompany()
  const quiet = events()
  for (const [session, status] of [
    [null, 401],
    [{ user: { ...owner!.user, role: 'cashier', isOwner: false } }, 403],
    [{ user: { ...owner!.user, id: f.waiter, role: 'manager', isOwner: false } }, 403],
    [{ user: { ...owner!.user, id: f.foreign, tenantId: f.b.tenantId, tenantSlug: 'kitchen-b' } }, 404],
  ] as const) {
    auth.mockResolvedValue(session)
    const response = await cancel(scenario.journal.id)
    expect(response.status).toBe(status)
    expect(await scenario.snapshot()).toEqual(scenario.opening)
    expect(events()).toBe(quiet)
  }
}, 120000)


type R12SourceKind = 'bank payment' | 'journal item'

async function r12SubmitPayment(paymentId: string) {
  const response = await submitPayment(request('/payment-entries/' + paymentId + '/submit'), params(paymentId))
  expect({ status: response.status, body: await response.json() }).toMatchObject({
    status: 200, body: { id: paymentId, status: 'submitted' },
  })
}

async function r12Replacement(fixture: Fixture, party: Party, kind: R12SourceKind) {
  if (kind === 'bank payment') {
    const paymentId = await makePaymentDraft(fixture, party)
    await r12SubmitPayment(paymentId)
    return { input: { paymentEntryId: paymentId }, itemId: paymentId, voucherId: paymentId, voucherType: 'payment_entry' }
  }
  const journal = await postJournal(fixture, party, 'source')
  return { input: { sourceJeItemId: journal.itemId }, itemId: journal.itemId, voucherId: journal.id, voucherType: 'journal_entry' }
}

async function r12Offer(party: Party, targetId: string, sourceId?: string) {
  const url = new URL(base + '/payment-reconciliation')
  url.searchParams.set('partyType', party.type)
  url.searchParams.set('partyId', party.id)
  const response = await getReconciliation(new NextRequest(url))
  expect(response.status).toBe(200)
  const { invoices, payments } = await response.json() as {
    invoices: Array<{ referenceId: string; referenceType: string; outstandingAmount: number }>
    payments: Array<{ id: string; unallocatedAmount: string }>
  }
  return {
    due: invoices.find(row => row.referenceType === 'journal_entry' && row.referenceId === targetId)?.outstandingAmount ?? null,
    available: payments.find(row => row.id === sourceId)?.unallocatedAmount ?? null,
  }
}

async function r12TargetState({ f, rows }: Fixture, targetId: string) {
  const args = [f.a.tenantId, targetId]
  return {
    refs: await rows(
      'select id, payment_entry_id, source_je_item_id, allocated_amount::text as amount, outstanding_amount::text as outstanding' +
      " from payment_entry_references where tenant_id=$1 and reference_id=$2 and reference_type='journal_entry' order by id", args,
    ),
    ledger: await rows(
      'select id, account_id, party_id, voucher_type, voucher_id, against_voucher_id, amount::text' +
      " from payment_ledger where tenant_id=$1 and against_voucher_id=$2 and against_voucher_type='journal_entry' order by id", args,
    ),
  }
}

async function r12Apply(input: { paymentEntryId?: string; sourceJeItemId?: string }, targetId: string, allocatedAmount: string) {
  const response = await reconcile(request('/payment-reconciliation/reconcile', {
    allocations: [{ ...input, referenceType: 'journal_entry', referenceId: targetId, allocatedAmount }],
  }))
  return { status: response.status, body: await response.json() }
}

describe('W02-J-R12 journal availability after incoming payment cancellation', () => {
  it.each([
    { partyType: 'customer', kind: 'bank payment' },
    { partyType: 'customer', kind: 'journal item' },
    { partyType: 'supplier', kind: 'bank payment' },
    { partyType: 'supplier', kind: 'journal item' },
  ] as const)('reopens 10.000 for a $partyType with a $kind replacement and retains history', async ({ partyType, kind }) => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    const target = await postJournal(fixture, party, 'target')
    const beforeGL = await glFor(fixture, target.id)
    expectOriginalGL(beforeGL, fixture, target, party, 'target')
    expect(await r12Offer(party, target.itemId)).toMatchObject({ due: 10 })

    const previousId = await makePaymentDraft(fixture, party, target)
    await r12SubmitPayment(previousId)
    const live = await r12TargetState(fixture, target.itemId)
    expect(live.refs).toEqual([expect.objectContaining({
      payment_entry_id: previousId, source_je_item_id: null, amount: '10.000', outstanding: '10.000',
    })])
    expect(live.ledger).toEqual([expect.objectContaining({
      account_id: party.account, party_id: party.id, against_voucher_id: target.itemId,
      voucher_type: 'payment_entry', voucher_id: previousId, amount: '-10.000',
    })])
    expect((await r12Offer(party, target.itemId)).due).toBeNull()
    const submitted = await incomingPaymentRows(fixture, previousId)
    expect(submitted.gl).toHaveLength(2)
    const cancellation = await cancelPayment(request('/payment-entries/' + previousId + '/cancel', {
      cancellationReason: 'R12 reversed bank payment',
    }), params(previousId))
    expect({ status: cancellation.status, body: await cancellation.json() }).toMatchObject({
      status: 200, body: { status: 'cancelled' },
    })
    const history = await incomingPaymentRows(fixture, previousId)
    expect(history).toMatchObject({ payment: { status: 'cancelled' }, refs: submitted.refs, ledger: [] })
    expect(history.gl).toHaveLength(4)
    for (const row of submitted.gl) {
      expect(history.gl).toContainEqual(row)
      expect(history.gl).toContainEqual(expect.objectContaining({
        account_id: row.account_id, debit: row.credit, credit: row.debit, voucher_number: 'REV-' + String(row.voucher_number),
      }))
    }
    expect(await r12TargetState(fixture, target.itemId)).toEqual({ refs: live.refs, ledger: [] })
    expect(await glFor(fixture, target.id)).toEqual(beforeGL)
    const source = await r12Replacement(fixture, party, kind)
    const offer = await r12Offer(party, target.itemId, source.itemId)
    const attempt = await r12Apply(source.input, target.itemId, '10.000')
    const after = await r12TargetState(fixture, target.itemId)
    expect({
      offer,
      execution: attempt,
      references: after.refs.map(ref => ref.amount).sort(),
      allocationLedger: after.ledger.map(entry => entry.amount),
      sourceRemaining: (await r12Offer(party, target.itemId, source.itemId)).available,
    }).toEqual({
      offer: { due: 10, available: '10.000' },
      execution: { status: 200, body: { success: true, reconciled: 1 } },
      references: ['10.000', '10.000'],
      allocationLedger: ['-10.000'],
      sourceRemaining: null,
    })
    expect(after.refs).toContainEqual(live.refs[0])
    expect(after.refs).toContainEqual(expect.objectContaining({
      payment_entry_id: source.voucherType === 'payment_entry' ? source.voucherId : null,
      source_je_item_id: source.voucherType === 'journal_entry' ? source.itemId : null,
      amount: '10.000', outstanding: '10.000',
    }))
    expect(after.ledger).toEqual([expect.objectContaining({
      account_id: party.account, party_id: party.id, voucher_type: source.voucherType, voucher_id: source.voucherId,
      against_voucher_id: target.itemId, amount: '-10.000',
    })])
    expect(await r12Apply(source.input, target.itemId, '10.000')).toEqual({
      status: 200, body: { success: true, reconciled: 0 },
    })
    expect(await r12TargetState(fixture, target.itemId)).toEqual(after)
    expect(await incomingPaymentRows(fixture, previousId)).toEqual(history)
    expect(await glFor(fixture, target.id)).toEqual(beforeGL)
  }, 120000)

  it.each(['customer', 'supplier'] as const)('deducts the remaining live 6.000 for a $partyType after a partial release', async partyType => {
    const scenario = await allocatedJournal(partyType, 'target')
    const targetId = scenario.target.referenceId
    expect((await r12Offer(scenario.party, targetId)).due).toBeNull()
    await scenario.release('4.000')
    const opening = await r12TargetState(scenario.fixture, targetId)
    expect(opening.refs).toEqual([expect.objectContaining({ amount: '6.000' })])
    expect(opening.ledger).toEqual([expect.objectContaining({ amount: '-6.000' })])
    await expectActiveRefusal(scenario)
    const replacement = await r12Replacement(scenario.fixture, scenario.party, 'bank payment')
    expect(await r12Offer(scenario.party, targetId, replacement.itemId)).toEqual({ due: 4, available: '10.000' })
    expect(await r12Apply(replacement.input, targetId, '4.001')).toMatchObject({
      status: 400, body: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '4.000' },
    })
    expect(await r12TargetState(scenario.fixture, targetId)).toEqual(opening)
    expect(await r12Apply(replacement.input, targetId, '4.000')).toEqual({
      status: 200, body: { success: true, reconciled: 1 },
    })
    const after = await r12TargetState(scenario.fixture, targetId)
    expect(after.refs).toHaveLength(2)
    expect(after.refs).toContainEqual(opening.refs[0])
    expect(after.ledger).toEqual(expect.arrayContaining([
      opening.ledger[0], expect.objectContaining({ voucher_id: replacement.voucherId, amount: '-4.000' }),
    ]))
    expect(after.ledger).toHaveLength(2)
    expect(await r12Offer(scenario.party, targetId, replacement.itemId)).toEqual({ due: null, available: '6.000' })
  }, 120000)

  it.each([
    { partyType: 'customer', kind: 'journal item' },
    { partyType: 'supplier', kind: 'bank payment' },
  ] as const)('W02-J-R12-SUBMIT AC5 keeps a $partyType draft non-reserving and refuses stale submit after the $kind wins',
    async ({ partyType, kind }) => {
      const fixture = await freshSplitScenario()
      const party = await makeParty(fixture, partyType)
      const target = await postJournal(fixture, party, 'target')
      expect((await r12Offer(party, target.itemId)).due).toBe(10)
      const draftId = await makePaymentDraft(fixture, party, target)
      const draft = await incomingPaymentRows(fixture, draftId)
      expect(draft).toMatchObject({ payment: { status: 'draft' }, ledger: [], gl: [] })
      const source = await r12Replacement(fixture, party, kind)
      const offer = await r12Offer(party, target.itemId, source.itemId)
      const before = await r12TargetState(fixture, target.itemId)
      expect(before.refs).toHaveLength(1)
      expect(before.ledger).toEqual([])
      const allocation = await r12Apply(source.input, target.itemId, '10.000')
      const winning = await r12TargetState(fixture, target.itemId)
      expect({
        offer, allocation, referenceCount: winning.refs.length, ledger: winning.ledger.map(row => row.amount),
      }).toEqual({
        offer: { due: 10, available: '10.000' },
        allocation: { status: 200, body: { success: true, reconciled: 1 } },
        referenceCount: 2, ledger: ['-10.000'],
      })
      expect(winning.refs).toContainEqual(before.refs[0])
      expect(winning.ledger).toEqual([expect.objectContaining({
        voucher_type: source.voucherType, voucher_id: source.voucherId, against_voucher_id: target.itemId, amount: '-10.000',
      })])
      const gl = await glFor(fixture, target.id)
      const quiet = events()
      const stale = await r12SubmitResult(draftId)
      expect(stale).toEqual(r12ClientRefusal())
      expect(await r12TargetState(fixture, target.itemId)).toEqual(winning)
      expect(await incomingPaymentRows(fixture, draftId)).toEqual(draft)
      expect(await glFor(fixture, target.id)).toEqual(gl)
      expect(events()).toBe(quiet)
      expect(await r12Offer(party, target.itemId, source.itemId)).toEqual({ due: null, available: null })
    }, 120000,
  )
})



describe('W02-J-R12 AC5 validation before the cancelled journal no-op', () => {
  it('refuses an excess from a cancelled journal source but keeps the exact sale no-op', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'customer')
    const source = await postJournal(fixture, party, 'source')
    await expectBalancedCancellation(fixture, source)
    const tenantId = fixture.f.a.tenantId
    const [sale] = await fixture.db.insert(schema.sales).values({
      tenantId, branchId: fixture.f.a1.branchId, customerId: party.id,
      invoiceNo: 'W02J-R12-' + randomUUID().slice(0, 8),
      subtotal: '0.001', total: '0.001', paidAmount: '0.000', status: 'pending',
    }).returning()
    const snapshot = async () => ({
      sale: await fixture.rows('select total::text, paid_amount::text, status from sales where tenant_id=$1 and id=$2',
        [tenantId, sale.id]),
      journal: await fixture.rows('select status from journal_entries where tenant_id=$1 and id=$2', [tenantId, source.id]),
      gl: await glFor(fixture, source.id),
      refs: await fixture.rows('select * from payment_entry_references where tenant_id=$1 and source_je_item_id=$2',
        [tenantId, source.itemId]),
      ledger: await fixture.rows('select * from payment_ledger where tenant_id=$1 and voucher_id=$2', [tenantId, source.id]),
    })
    const before = await snapshot()
    expect(before.sale).toEqual([{ total: '0.001', paid_amount: '0.000', status: 'pending' }])
    expect(before.journal).toEqual([{ status: 'cancelled' }])
    expect(before.refs).toEqual([])
    expect(before.ledger).toEqual([])
    const quiet = events()
    const execute = async (allocatedAmount: string) => {
      const response = await reconcile(request('/payment-reconciliation/reconcile', { allocations: [{
        sourceJeItemId: source.itemId, referenceType: 'sale', referenceId: sale.id, allocatedAmount,
      }] }))
      const body = await response.json()
      expect(await snapshot()).toEqual(before)
      expect(events()).toBe(quiet)
      return { status: response.status, body }
    }
    const exact = await execute('0.001')
    const excess = await execute('0.002')
    expect({ exact, excess }).toEqual({
      exact: { status: 200, body: { success: true, reconciled: 0 } },
      excess: { status: 400, body: expect.objectContaining({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.001' }) },
    })
  }, 120000)

  it('refuses missing and draft payment sources before a cancelled journal target no-op', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'customer')
    const target = await postJournal(fixture, party, 'target')
    await expectBalancedCancellation(fixture, target)
    const draftId = await makePaymentDraft(fixture, party)
    const submittedId = await makePaymentDraft(fixture, party)
    await r12SubmitPayment(submittedId)
    const snapshot = async () => ({
      target: await r12TargetState(fixture, target.itemId),
      gl: await glFor(fixture, target.id),
      draft: await incomingPaymentRows(fixture, draftId),
      submitted: await incomingPaymentRows(fixture, submittedId),
    })
    const before = await snapshot()
    expect(before.draft.payment).toMatchObject({ status: 'draft', available: '10.000' })
    expect(before.submitted.payment).toMatchObject({ status: 'submitted', available: '10.000' })
    expect(before.target).toEqual({ refs: [], ledger: [] })
    const quiet = events()
    const execute = async (paymentEntryId: string) => {
      const response = await r12Apply({ paymentEntryId }, target.itemId, '1.000')
      expect(await snapshot()).toEqual(before)
      expect(events()).toBe(quiet)
      return response
    }
    const submitted = await execute(submittedId)
    const missing = await execute(randomUUID())
    const draft = await execute(draftId)
    const clientRefusal = { status: expect.stringMatching(/^4\d\d$/), body: expect.objectContaining({ error: expect.any(String) }) }
    expect({ submitted, missing: { ...missing, status: String(missing.status) }, draft: { ...draft, status: String(draft.status) } }).toEqual({
      submitted: { status: 200, body: { success: true, reconciled: 0 } },
      missing: clientRefusal,
      draft: clientRefusal,
    })
  }, 120000)
})



it.each(['customer', 'supplier'] as const)(
  'W02-J-R12 AC2 offers only 4.000 for a %s when a 4.000 bank payment is cancelled and 6.000 stays active',
  async partyType => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    const target = await postJournal(fixture, party, 'target')
    const cancelledId = await makePaymentDraft(fixture, party, target, '4.000')
    const activeId = await makePaymentDraft(fixture, party, target, '6.000')
    await r12SubmitPayment(cancelledId)
    await r12SubmitPayment(activeId)
    const live = await r12TargetState(fixture, target.itemId)
    expect(live.refs).toHaveLength(2)
    expect(live.ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ voucher_id: cancelledId, amount: '-4.000' }),
      expect.objectContaining({ voucher_id: activeId, amount: '-6.000' }),
    ]))
    expect(live.ledger).toHaveLength(2)
    expect((await r12Offer(party, target.itemId)).due).toBeNull()

    const response = await cancelPayment(request('/payment-entries/' + cancelledId + '/cancel', {
      cancellationReason: 'R12 partial target cancellation',
    }), params(cancelledId))
    expect({ status: response.status, body: await response.json() }).toMatchObject({
      status: 200, body: { status: 'cancelled' },
    })
    const cancelled = await incomingPaymentRows(fixture, cancelledId)
    expect(cancelled.gl).toHaveLength(4)
    expect(cancelled.ledger).toEqual([])
    const before = await r12TargetState(fixture, target.itemId)
    expect(before.refs).toEqual(live.refs)
    expect(before.ledger).toEqual([live.ledger.find(row => row.voucher_id === activeId)])

    const replacement = await r12Replacement(fixture, party, 'journal item')
    const offer = await r12Offer(party, target.itemId, replacement.itemId)
    const excess = await r12Apply(replacement.input, target.itemId, '4.001')
    expect(await r12TargetState(fixture, target.itemId)).toEqual(before)
    const accepted = await r12Apply(replacement.input, target.itemId, '4.000')
    const after = await r12TargetState(fixture, target.itemId)
    expect({ offer, excess, accepted, refs: after.refs.length, ledger: after.ledger.map(row => row.amount).sort() }).toEqual({
      offer: { due: 4, available: '10.000' },
      excess: { status: 400, body: expect.objectContaining({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '4.000' }) },
      accepted: { status: 200, body: { success: true, reconciled: 1 } },
      refs: 3,
      ledger: ['-4.000', '-6.000'],
    })
    expect(after.refs).toEqual(expect.arrayContaining(before.refs))
    expect(after.ledger).toContainEqual(before.ledger[0])
    expect(await incomingPaymentRows(fixture, cancelledId)).toEqual(cancelled)
    expect(await r12Offer(party, target.itemId, replacement.itemId)).toEqual({ due: null, available: '6.000' })
  }, 120000,
)


async function r12SubmitResult(paymentId: string) {
  const response = await submitPayment(request('/payment-entries/' + paymentId + '/submit'), params(paymentId))
  return { status: String(response.status), body: await response.json() }
}

function r12ClientRefusal() {
  return { status: expect.stringMatching(/^4\d\d$/), body: expect.objectContaining({ error: expect.any(String) }) }
}

it.each(['customer', 'supplier'] as const)(
  'W02-J-R12-SUBMIT AC1 refuses a second %s bank draft for the full 10.000 after the first posts',
  async partyType => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    const target = await postJournal(fixture, party, 'target')
    const first = await makePaymentDraft(fixture, party, target)
    const second = await makePaymentDraft(fixture, party, target)
    const opening = await r12TargetState(fixture, target.itemId)
    expect(opening.refs).toHaveLength(2)
    expect(opening.ledger).toEqual([])
    await r12SubmitPayment(first)
    const snapshot = async () => ({
      target: await r12TargetState(fixture, target.itemId),
      targetGL: await glFor(fixture, target.id),
      first: await incomingPaymentRows(fixture, first),
      second: await incomingPaymentRows(fixture, second),
    })
    const before = await snapshot()
    expect(before.target.refs).toEqual(opening.refs)
    expect(before.target.ledger).toEqual([expect.objectContaining({
      account_id: party.account, party_id: party.id, voucher_id: first, amount: '-10.000',
    })])
    expect(before.first.gl).toHaveLength(2)
    expect(before.second).toMatchObject({
      payment: { status: 'draft' }, refs: [{ reference_id: target.itemId, amount: '10.000' }], ledger: [], gl: [],
    })

    const quiet = events()
    const result = await r12SubmitResult(second)
    const after = await snapshot()
    expect({
      result,
      draftStatus: after.second.payment.status,
      ledgerAmounts: after.target.ledger.map(row => row.amount),
      addedDraftGL: after.second.gl.length,
      broadcasts: events() - quiet,
    }).toEqual({
      result: r12ClientRefusal(), draftStatus: 'draft', ledgerAmounts: ['-10.000'], addedDraftGL: 0, broadcasts: 0,
    })
    expect(after).toEqual(before)
  }, 120000,
)



describe('W02-J-R12-SUBMIT AC2 validates the complete draft against the journal item', () => {
  it.each([
    { partyType: 'customer', amount: '10.001', last: '6.001' },
    { partyType: 'supplier', amount: '10.001', last: '6.001' },
    { partyType: 'customer', amount: '10.000', last: '6.000' },
    { partyType: 'supplier', amount: '10.000', last: '6.000' },
  ] as const)('checks duplicate lines totaling $amount for a $partyType', async ({ partyType, amount, last }) => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    const target = await postJournal(fixture, party, 'target')
    const draft = await makePaymentDraft(fixture, party, target, amount, ['4.000', last])
    const snapshot = async () => ({
      payment: await incomingPaymentRows(fixture, draft),
      target: await r12TargetState(fixture, target.itemId),
      gl: await glFor(fixture, target.id),
    })
    const before = await snapshot()
    expect(before.target.refs).toHaveLength(2)
    expect(before.target.ledger).toEqual([])
    const quiet = events()
    const result = await r12SubmitResult(draft)
    const after = await snapshot()
    if (amount === '10.001') {
      expect({
        result, status: after.payment.payment.status, ledger: after.target.ledger.map(row => row.amount),
        glLines: after.payment.gl.length, broadcasts: events() - quiet,
      }).toEqual({ result: r12ClientRefusal(), status: 'draft', ledger: [], glLines: 0, broadcasts: 0 })
      expect(after).toEqual(before)
    } else {
      expect(result).toMatchObject({ status: '200', body: { status: 'submitted' } })
      expect(after.target.refs).toEqual(before.target.refs)
      expect(after.target.ledger.map(row => row.amount).sort()).toEqual(['-4.000', '-6.000'])
      expect(after.target.ledger).toEqual(expect.arrayContaining([
        expect.objectContaining({ voucher_id: draft, against_voucher_id: target.itemId, amount: '-4.000' }),
        expect.objectContaining({ voucher_id: draft, against_voucher_id: target.itemId, amount: '-6.000' }),
      ]))
      expect(after.gl).toEqual(before.gl)
      expect(after.payment.gl).toHaveLength(3)
      expect(await r12SubmitResult(draft)).toMatchObject({ status: '400' })
      expect(await snapshot()).toEqual(after)
    }
  }, 120000)

  it.each([
    { partyType: 'customer', invalid: 'wrong party' },
    { partyType: 'supplier', invalid: 'wrong party' },
    { partyType: 'customer', invalid: 'wrong direction' },
    { partyType: 'supplier', invalid: 'wrong direction' },
  ] as const)('refuses $invalid on a $partyType bank draft', async ({ partyType, invalid }) => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    let targetParty = party
    if (invalid === 'wrong party') {
      if (partyType === 'supplier') {
        targetParty = await makeParty(fixture, 'supplier')
      } else {
        const [other] = await fixture.db.insert(schema.customers).values({
          tenantId: fixture.f.a.tenantId, name: 'Different R12 customer ' + randomUUID().slice(0, 8),
        }).returning()
        targetParty = { ...party, id: other.id }
      }
      expect(targetParty.id).not.toBe(party.id)
    }
    const target = await postJournal(fixture, targetParty, invalid === 'wrong party' ? 'target' : 'source')
    const draft = await makePaymentDraft(fixture, party, target, '4.000')
    const snapshot = async () => ({
      payment: await incomingPaymentRows(fixture, draft),
      target: await r12TargetState(fixture, target.itemId),
      gl: await glFor(fixture, target.id),
    })
    const before = await snapshot()
    const quiet = events()
    const result = await r12SubmitResult(draft)
    const after = await snapshot()
    expect({
      result, status: after.payment.payment.status, ledger: after.target.ledger.map(row => row.amount),
      glLines: after.payment.gl.length, broadcasts: events() - quiet,
    }).toEqual({ result: r12ClientRefusal(), status: 'draft', ledger: [], glLines: 0, broadcasts: 0 })
    expect(after).toEqual(before)
  }, 120000)
})

it.each(['customer', 'supplier'] as const)(
  'W02-J-R12-SUBMIT AC3 preserves cancelled %s history and the unrelated live allocation on unreconcile',
  async partyType => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, partyType)
    const target = await postJournal(fixture, party, 'target')
    const cancelledId = await makePaymentDraft(fixture, party, target, '4.000')
    const liveId = await makePaymentDraft(fixture, party, target, '6.000')
    await r12SubmitPayment(cancelledId)
    await r12SubmitPayment(liveId)
    const cancelResponse = await cancelPayment(request('/payment-entries/' + cancelledId + '/cancel', {
      cancellationReason: 'R12 submit historical ref',
    }), params(cancelledId))
    expect({ status: cancelResponse.status, body: await cancelResponse.json() }).toMatchObject({
      status: 200, body: { status: 'cancelled' },
    })
    const snapshot = async () => ({
      history: await incomingPaymentRows(fixture, cancelledId),
      live: await incomingPaymentRows(fixture, liveId),
      target: await r12TargetState(fixture, target.itemId),
      targetGL: await glFor(fixture, target.id),
    })
    const before = await snapshot()
    const historyRef = before.target.refs.find(ref => ref.payment_entry_id === cancelledId)
    expect(typeof historyRef?.id).toBe('string')
    expect(before.history.payment).toMatchObject({ status: 'cancelled' })
    expect(before.history.gl).toHaveLength(4)
    expect(before.history.ledger).toEqual([])
    expect(before.target.ledger).toEqual([expect.objectContaining({ voucher_id: liveId, amount: '-6.000' })])
    const quiet = events()
    const response = await unreconcile(request('/payment-reconciliation/unreconcile', {
      paymentEntryReferenceIds: [historyRef?.id],
    }))
    const body = await response.json()
    const after = await snapshot()
    expect({
      status: String(response.status),
      released: response.ok ? body.unreconciled : 0,
      sameHistory: JSON.stringify(after.history) === JSON.stringify(before.history),
      sameTarget: JSON.stringify(after.target) === JSON.stringify(before.target),
      sameLive: JSON.stringify(after.live) === JSON.stringify(before.live),
      broadcasts: events() - quiet,
    }).toEqual({
      status: expect.stringMatching(/^(200|4\d\d)$/), released: 0,
      sameHistory: true, sameTarget: true, sameLive: true, broadcasts: 0,
    })
    expect(after).toEqual(before)
  }, 120000,
)

describe('W02-J-R12-SUBMIT AC4 related readers and cancelled no-op controls', () => {
  it.each(['customer', 'supplier'] as const)(
    'reports a reopened %s journal in outstanding invoices and in the supplier picker where applicable',
    async partyType => {
      const fixture = await freshSplitScenario()
      const party = await makeParty(fixture, partyType)
      const target = await postJournal(fixture, party, 'target')
      const snapshot = async () => {
        const url = new URL(base + '/payment-entries/outstanding-invoices')
        url.searchParams.set('partyType', party.type)
        url.searchParams.set('partyId', party.id)
        const invoicesResponse = await getOutstandingInvoices(new NextRequest(url))
        expect(invoicesResponse.status).toBe(200)
        const invoices = await invoicesResponse.json() as Array<{
          referenceId: string; referenceType: string; outstandingAmount: number; paidAmount: number
        }>
        const row = invoices.find(invoice => invoice.referenceType === 'journal_entry' && invoice.referenceId === target.itemId)
        let selectable: boolean | null = null
        if (party.type === 'supplier') {
          const response = await getSupplierOptions(new NextRequest(base + '/payment-reconciliation/supplier-options'))
          expect(response.status).toBe(200)
          const options = await response.json() as Array<{ id: string }>
          selectable = options.some(option => option.id === party.id)
        }
        return { due: row?.outstandingAmount ?? null, paid: row?.paidAmount ?? null, selectable }
      }
      const open = { due: 10, paid: 0, selectable: partyType === 'supplier' ? true : null }
      expect(await snapshot()).toEqual(open)
      const paymentId = await makePaymentDraft(fixture, party, target)
      await r12SubmitPayment(paymentId)
      expect(await snapshot()).toEqual({ due: null, paid: null, selectable: partyType === 'supplier' ? false : null })
      const response = await cancelPayment(request('/payment-entries/' + paymentId + '/cancel', {
        cancellationReason: 'R12 restore the reader balance',
      }), params(paymentId))
      expect(response.status).toBe(200)
      expect((await incomingPaymentRows(fixture, paymentId)).payment.status).toBe('cancelled')
      expect((await r12TargetState(fixture, target.itemId)).ledger).toEqual([])
      expect(await snapshot()).toEqual(open)
    }, 120000,
  )

  it('checks the source party and the one-fils excess before the cancelled-target no-op', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'supplier')
    const other = await makeParty(fixture, 'supplier')
    const target = await postJournal(fixture, party, 'target')
    await expectBalancedCancellation(fixture, target)
    const wrong = await makePaymentDraft(fixture, other, undefined, '11.000')
    const valid = await makePaymentDraft(fixture, party, undefined, '11.000')
    await r12SubmitPayment(wrong)
    await r12SubmitPayment(valid)
    const snapshot = async () => ({
      target: await r12TargetState(fixture, target.itemId),
      targetGL: await glFor(fixture, target.id),
      valid: await incomingPaymentRows(fixture, valid),
      wrong: await incomingPaymentRows(fixture, wrong),
    })
    const before = await snapshot()
    const quiet = events()
    const exact = await r12Apply({ paymentEntryId: valid }, target.itemId, '10.000')
    const excess = await r12Apply({ paymentEntryId: valid }, target.itemId, '10.001')
    const wrongParty = await r12Apply({ paymentEntryId: wrong }, target.itemId, '1.000')
    expect(await snapshot()).toEqual(before)
    expect(events()).toBe(quiet)
    expect({ exact, excess, wrongParty: { ...wrongParty, status: String(wrongParty.status) } }).toEqual({
      exact: { status: 200, body: { success: true, reconciled: 0 } },
      excess: { status: 400, body: expect.objectContaining({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '10.000' }) },
      wrongParty: r12ClientRefusal(),
    })
  }, 120000)
})

type R13Invoice = Awaited<ReturnType<typeof makeInvoice>>
type R13Line = R13Invoice & { paymentEntryId: string; allocatedAmount: string }

async function r13Transfer(fixture: Fixture, party: Party) {
  const tenantId = fixture.f.a.tenantId
  const from = fixture.f.accounts.accounts.cash
  const [bank] = await fixture.db.insert(schema.chartOfAccounts).values({
    tenantId, currency: 'KWD', name: 'W02-J R13 transfer bank', accountNumber: 'W02J-' + randomUUID().slice(0, 8),
    rootType: 'asset', accountType: 'bank',
  }).returning()
  const result = await createPayment(request('/payment-entries', {
    paymentType: 'internal_transfer', postingDate, partyType: party.type, partyId: party.id,
    paidFromAccountId: from, paidToAccountId: bank.id, paidAmount: '4.000', references: [],
  }))
  const body = await result.json()
  expect({ status: result.status, body }).toMatchObject({
    status: 201, body: {
      id: expect.any(String), status: 'draft', paymentType: 'internal_transfer', partyType: party.type,
      partyId: party.id, paidAmount: '4.000', paidFromAccountId: from, paidToAccountId: bank.id,
    },
  })
  const paymentId = body.id as string
  await r12SubmitPayment(paymentId)
  const posted = await incomingPaymentRows(fixture, paymentId)
  expect(posted.payment).toMatchObject({ status: 'submitted' })
  expect(posted.refs).toEqual([])
  expect(posted.gl).toHaveLength(2)
  expect(posted.gl).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: from, debit: '0.000', credit: '4.000', against_voucher_id: null }),
    expect.objectContaining({ account_id: bank.id, debit: '4.000', credit: '0.000', against_voucher_id: null }),
  ]))
  return { paymentId, posted }
}

async function r13InvoiceState({ rows, f }: Fixture, invoice: R13Invoice) {
  const args = [f.a.tenantId, invoice.referenceId]
  const table = invoice.referenceType === 'sale' ? 'sales' : 'purchases'
  return {
    invoice: (await rows('select total::text, paid_amount::text as paid, status from ' + table +
      ' where tenant_id=$1 and id=$2', args))[0],
    refs: await rows('select payment_entry_id, allocated_amount::text as amount from payment_entry_references' +
      ' where tenant_id=$1 and reference_id=$2 order by id', args),
    ledger: await rows('select voucher_id, account_id, party_id, amount::text from payment_ledger' +
      ' where tenant_id=$1 and against_voucher_id=$2 order by id', args),
    gl: await rows('select id, account_id, debit::text, credit::text from gl_entries' +
      ' where tenant_id=$1 and (voucher_id=$2 or against_voucher_id=$2) order by id', args),
  }
}

async function r13Reconciliation(party: Party) {
  const url = new URL(base + '/payment-reconciliation')
  url.searchParams.set('partyType', party.type)
  url.searchParams.set('partyId', party.id)
  const response = await getReconciliation(new NextRequest(url))
  expect(response.status).toBe(200)
  return await response.json() as {
    payments: Array<{ id: string; sourceType: string; unallocatedAmount: string; postingDate: string }>
    invoices: Array<R13Invoice & { outstandingAmount: number; postingDate: string }>
  }
}

async function r13SupplierOffered(supplierId: string) {
  const response = await getSupplierOptions(new NextRequest(base + '/payment-reconciliation/supplier-options'))
  expect(response.status).toBe(200)
  return (await response.json() as Array<{ id: string }>).some(supplier => supplier.id === supplierId)
}

async function r13Allocate(...allocations: R13Line[]) {
  const response = await reconcile(request('/payment-reconciliation/reconcile', { allocations }))
  return { status: response.status, body: await response.json() }
}

function r13Line(paymentEntryId: string, invoice: R13Invoice, allocatedAmount = '4.000'): R13Line {
  return { paymentEntryId, ...invoice, allocatedAmount }
}

describe('W02-J-R13 internal transfers in payment reconciliation', () => {
  it.each(['customer', 'supplier'] as const)('excludes a posted %s 4.000 transfer and refuses a direct allocation', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const { paymentId, posted } = await r13Transfer(fixture, party)
    // Test the supplier selector before any open purchase could make the supplier independently eligible.
    const transferOnlySupplier = type === 'supplier' ? await r13SupplierOffered(party.id) : null
    const invoice = await makeInvoice(fixture, party)
    const { payments, invoices } = await r13Reconciliation(party)
    expect(invoices).toContainEqual(expect.objectContaining({ ...invoice, outstandingAmount: 10 }))
    const offered = payments.filter(payment => payment.id === paymentId)
    let proposedAmounts: number[] = []
    if (offered.length) {
      const proposal = await proposeAllocations(request('/payment-reconciliation/allocate', {
        payments: offered, invoices: invoices.filter(row => row.referenceId === invoice.referenceId),
      }))
      expect(proposal.status).toBe(200)
      proposedAmounts = (await proposal.json()).allocations.map((line: { allocatedAmount: number }) => line.allocatedAmount)
    }
    const before = await r13InvoiceState(fixture, invoice)
    expect(before).toMatchObject({ invoice: { total: '10.000', paid: '0.000', status: 'pending' }, refs: [], ledger: [] })
    const eventCount = events()
    const result = await r13Allocate(r13Line(paymentId, invoice))
    const after = await r13InvoiceState(fixture, invoice)
    const afterSource = await incomingPaymentRows(fixture, paymentId)
    expect({
      transferOnlySupplier,
      listedAmount: payments.find(payment => payment.id === paymentId)?.unallocatedAmount ?? null,
      proposedAmounts,
      submitPartyLedger: posted.ledger.map(entry => entry.amount),
      responseStatus: result.status,
      targetPaid: after.invoice.paid,
      targetStatus: after.invoice.status,
      targetReferenceAmounts: after.refs.map(ref => ref.amount),
      targetLedgerAmounts: after.ledger.map(entry => entry.amount),
      targetUnchanged: isDeepStrictEqual(after, before),
      sourceAvailable: afterSource.payment.available,
      sourceUnchanged: isDeepStrictEqual(afterSource, posted),
      broadcasts: events() - eventCount,
    }).toEqual({
      transferOnlySupplier: type === 'supplier' ? false : null, listedAmount: null, proposedAmounts: [], submitPartyLedger: [],
      responseStatus: 400, targetPaid: '0.000', targetStatus: 'pending', targetReferenceAmounts: [],
      targetLedgerAmounts: [], targetUnchanged: true, sourceAvailable: posted.payment.available, sourceUnchanged: true,
      broadcasts: 0,
    })
  }, 120000)

  it.each(['customer', 'supplier'] as const)('rolls back %s batch when a transfer follows a valid line, then retries the valid line', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const { paymentId: transferId } = await r13Transfer(fixture, party)
    const ordinaryId = await makePaymentDraft(fixture, party)
    await r12SubmitPayment(ordinaryId)
    const ordinaryInvoice = await makeInvoice(fixture, party)
    const transferInvoice = await makeInvoice(fixture, party)
    const first = r13Line(ordinaryId, ordinaryInvoice, '2.000')
    const second = r13Line(transferId, transferInvoice)
    const snapshot = async () => ({
      ordinary: await incomingPaymentRows(fixture, ordinaryId), transfer: await incomingPaymentRows(fixture, transferId),
      first: await r13InvoiceState(fixture, ordinaryInvoice), second: await r13InvoiceState(fixture, transferInvoice),
    })
    const before = await snapshot()
    const eventCount = events()
    const attempt = await r13Allocate(first, second)
    const after = await snapshot()

    expect({
      status: attempt.status,
      paid: [after.first.invoice.paid, after.second.invoice.paid],
      refs: [after.first.refs.map(ref => ref.amount), after.second.refs.map(ref => ref.amount)],
      ledger: [after.first.ledger.map(entry => entry.amount), after.second.ledger.map(entry => entry.amount)],
      remaining: [after.ordinary.payment.available, after.transfer.payment.available],
      persistentStateUnchanged: isDeepStrictEqual(after, before),
      broadcasts: events() - eventCount,
    }).toEqual({
      status: 400, paid: ['0.000', '0.000'], refs: [[], []], ledger: [[], []],
      remaining: ['10.000', before.transfer.payment.available], persistentStateUnchanged: true, broadcasts: 0,
    })

    expect(await r13Allocate(first)).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
    const recovered = await snapshot()
    expect(recovered.first).toMatchObject({
      invoice: { paid: '2.000', status: 'partial' }, refs: [{ payment_entry_id: ordinaryId, amount: '2.000' }],
      ledger: [{ voucher_id: ordinaryId, account_id: party.account, party_id: party.id, amount: '-2.000' }],
      gl: before.first.gl,
    })
    expect(recovered.ordinary).toMatchObject({ payment: { available: '8.000' }, gl: before.ordinary.gl })
    expect(recovered.transfer).toEqual(before.transfer)
    expect(recovered.second).toEqual(before.second)
  }, 120000)

  it.each(['customer', 'supplier'] as const)('still allocates a submitted ordinary %s bank payment', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const paymentId = await makePaymentDraft(fixture, party)
    await r12SubmitPayment(paymentId)
    const before = await incomingPaymentRows(fixture, paymentId)
    if (type === 'supplier') expect(await r13SupplierOffered(party.id)).toBe(true)
    const invoice = await makeInvoice(fixture, party)
    const { payments, invoices } = await r13Reconciliation(party)
    expect(payments).toContainEqual(expect.objectContaining({ id: paymentId, unallocatedAmount: '10.000' }))
    expect(invoices).toContainEqual(expect.objectContaining({ ...invoice, outstandingAmount: 10 }))
    expect(await r13Allocate(r13Line(paymentId, invoice))).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
    expect(await incomingPaymentRows(fixture, paymentId)).toMatchObject({ payment: { available: '6.000' }, gl: before.gl })
    expect(await r13InvoiceState(fixture, invoice)).toMatchObject({
      invoice: { paid: '4.000', status: 'partial' }, refs: [{ payment_entry_id: paymentId, amount: '4.000' }],
      ledger: [{ voucher_id: paymentId, account_id: party.account, party_id: party.id, amount: '-4.000' }],
    })
  }, 120000)

  it.each(['customer', 'supplier'] as const)('still rejects a %s transfer sent to the opposite invoice type', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const opposite = await makeParty(fixture, type === 'customer' ? 'supplier' : 'customer')
    const { paymentId, posted } = await r13Transfer(fixture, party)
    const invoice = await makeInvoice(fixture, opposite)
    const before = await r13InvoiceState(fixture, invoice)
    const eventCount = events()
    expect((await r13Allocate(r13Line(paymentId, invoice))).status).toBe(400)
    expect(await r13InvoiceState(fixture, invoice)).toEqual(before)
    expect(await incomingPaymentRows(fixture, paymentId)).toEqual(posted)
    expect(events()).toBe(eventCount)
  }, 120000)
})


function r13InvoiceReference(invoice: R13Invoice) {
  return { ...invoice, totalAmount: '10.000', outstandingAmount: '10.000', allocatedAmount: '4.000' }
}

async function r13TransferDraft(fixture: Fixture, party: Party, references: ReturnType<typeof r13InvoiceReference>[] = []) {
  const { db, f } = fixture
  const [bank] = await db.insert(schema.chartOfAccounts).values({
    tenantId: f.a.tenantId, currency: 'KWD', name: 'W02-J R13 draft transfer bank', accountNumber: 'W02J-' + randomUUID().slice(0, 8),
    rootType: 'asset', accountType: 'bank',
  }).returning()
  const accounts = { paidFromAccountId: f.accounts.accounts.cash, paidToAccountId: bank.id }
  const response = await createPayment(request('/payment-entries', {
    paymentType: 'internal_transfer', postingDate, partyType: party.type, partyId: party.id,
    ...accounts, paidAmount: '4.000', references,
  }))
  return { accounts, status: response.status, body: await response.json() }
}

const r13Edit = (id: string, data: object) => editPayment(new NextRequest(base + '/payment-entries/' + id, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
}), params(id))

async function r13StoreLegacyReference(fixture: Fixture, paymentId: string, reference: {
  referenceId: string; referenceType: 'sale' | 'purchase' | 'journal_entry'; referenceNumber: string
}) {
  const tenantId = fixture.f.a.tenantId
  await fixture.db.transaction(async tx => {
    await tx.insert(schema.paymentEntryReferences).values({
      tenantId, paymentEntryId: paymentId, ...reference, totalAmount: '10.000', outstandingAmount: '10.000', allocatedAmount: '4.000',
    })
    await tx.update(schema.paymentEntries).set({ totalAllocatedAmount: '4.000', unallocatedAmount: '0.000' })
      .where(and(eq(schema.paymentEntries.tenantId, tenantId), eq(schema.paymentEntries.id, paymentId)))
  })
}

const r13DraftPaths = [
  ['customer', 'create'], ['supplier', 'create'], ['customer', 'edit'], ['supplier', 'edit'],
] as const

describe('W02-J-R13 direct and historical transfer references', () => {
  it.each(r13DraftPaths)('refuses a %s invoice reference on transfer %s before it can post', async (type, entryPath) => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const invoice = await makeInvoice(fixture, party)
    const reference = r13InvoiceReference(invoice)
    const before = await r13InvoiceState(fixture, invoice)
    const draft = await r13TransferDraft(fixture, party, entryPath === 'create' ? [reference] : [])
    let status = draft.status
    let paymentId: string | undefined
    if (entryPath === 'edit') {
      expect({ status, body: draft.body }).toMatchObject({ status: 201, body: { id: expect.any(String), status: 'draft' } })
      paymentId = draft.body.id as string
      status = (await r13Edit(paymentId, { references: [reference] })).status
    } else if (status === 201) {
      expect(draft.body).toMatchObject({ id: expect.any(String), status: 'draft' })
      paymentId = draft.body.id as string
    }
    // On the baseline both write paths accept the draft. Follow the supported submit path to measure its impact.
    let submitStatus: number | null = null
    if (paymentId && (status === 201 || status === 200)) {
      expect(await incomingPaymentRows(fixture, paymentId)).toMatchObject({
        payment: { status: 'draft' }, refs: [{ reference_id: invoice.referenceId, amount: '4.000' }], ledger: [], gl: [],
      })
      submitStatus = Number((await r12SubmitResult(paymentId)).status)
    }
    const source = paymentId ? await incomingPaymentRows(fixture, paymentId) : undefined
    const after = await r13InvoiceState(fixture, invoice)
    expect({
      writeStatus: status, submitStatus, sourceStatus: source?.payment.status ?? null, sourceGL: source?.gl.length ?? 0,
      targetPaid: after.invoice.paid, targetStatus: after.invoice.status, referenceAmounts: after.refs.map(row => row.amount),
      ledgerAmounts: after.ledger.map(row => row.amount), targetUnchanged: isDeepStrictEqual(after, before),
    }).toEqual({
      writeStatus: 400, submitStatus: null, sourceStatus: entryPath === 'edit' ? 'draft' : null, sourceGL: 0,
      targetPaid: '0.000', targetStatus: 'pending', referenceAmounts: [], ledgerAmounts: [], targetUnchanged: true,
    })
  }, 120000)

  it.each(['customer', 'supplier'] as const)('refuses switching an ordinary %s draft with retained references to a transfer', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const target = await postJournal(fixture, party, 'target')
    const paymentId = await makePaymentDraft(fixture, party, target, '4.000')
    const readDraft = async () => ({
      ...await incomingPaymentRows(fixture, paymentId),
      header: (await fixture.rows('select payment_type, paid_from_account_id, paid_to_account_id from payment_entries' +
        ' where tenant_id=$1 and id=$2', [fixture.f.a.tenantId, paymentId]))[0],
    })
    const before = await readDraft()
    const to = type === 'customer' ? before.header.paid_to_account_id : before.header.paid_from_account_id
    const response = await r13Edit(paymentId, {
      paymentType: 'internal_transfer', paidFromAccountId: fixture.f.accounts.accounts.cash, paidToAccountId: to,
    })
    const after = await readDraft()
    expect({
      status: response.status, paymentType: after.header.payment_type,
      refs: after.refs.map(ref => ref.amount), unchanged: isDeepStrictEqual(after, before),
    }).toEqual({ status: 400, paymentType: type === 'customer' ? 'receive' : 'pay', refs: ['4.000'], unchanged: true })
  }, 120000)

  it.each(['customer', 'supplier'] as const)('refuses submit of a historical %s transfer draft with an invoice reference', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const invoice = await makeInvoice(fixture, party)
    const draft = await r13TransferDraft(fixture, party)
    expect({ status: draft.status, body: draft.body }).toMatchObject({ status: 201, body: { id: expect.any(String), status: 'draft' } })
    const paymentId = draft.body.id as string
    await r13StoreLegacyReference(fixture, paymentId, invoice)
    const before = { source: await incomingPaymentRows(fixture, paymentId), target: await r13InvoiceState(fixture, invoice) }
    expect(before.source).toMatchObject({
      payment: { status: 'draft' }, refs: [{ reference_id: invoice.referenceId, amount: '4.000' }], gl: [], ledger: [],
    })
    const eventCount = events()
    const result = await r12SubmitResult(paymentId)
    const after = { source: await incomingPaymentRows(fixture, paymentId), target: await r13InvoiceState(fixture, invoice) }
    expect({
      status: Number(result.status), sourceStatus: after.source.payment.status, gl: after.source.gl.length,
      paid: after.target.invoice.paid, invoiceStatus: after.target.invoice.status,
      ledger: after.target.ledger.map(row => row.amount), unchanged: isDeepStrictEqual(after, before),
      broadcasts: events() - eventCount,
    }).toEqual({
      status: 400, sourceStatus: 'draft', gl: 0, paid: '0.000', invoiceStatus: 'pending', ledger: [],
      unchanged: true, broadcasts: 0,
    })
  }, 120000)

  it('reverses only the two account postings on cancellation of a reference-free transfer', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'customer')
    const { paymentId, posted } = await r13Transfer(fixture, party)
    const response = await cancelPayment(request('/payment-entries/' + paymentId + '/cancel', {
      cancellationReason: 'R13 reverse the bank transfer',
    }), params(paymentId))
    expect(response.status).toBe(200)
    const after = await incomingPaymentRows(fixture, paymentId)
    expect(after).toMatchObject({ payment: { status: 'cancelled' }, refs: [], ledger: [] })
    expect(after.gl).toHaveLength(4)
    expect(after.gl).toEqual(expect.arrayContaining(posted.gl))
    for (const row of posted.gl) {
      expect(after.gl).toContainEqual(expect.objectContaining({
        account_id: row.account_id, debit: row.credit, credit: row.debit, voucher_number: 'REV-' + row.voucher_number,
      }))
    }
    expect(posted.ledger).toEqual([])
  }, 120000)

  it('refuses a transfer before the single cancelled journal target no-op', async () => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, 'supplier')
    const target = await postJournal(fixture, party, 'target')
    await expectBalancedCancellation(fixture, target)
    const { paymentId, posted } = await r13Transfer(fixture, party)
    const before = await r12TargetState(fixture, target.itemId)
    const targetGL = await glFor(fixture, target.id)
    const result = await r12Apply({ paymentEntryId: paymentId }, target.itemId, '4.000')
    expect(await incomingPaymentRows(fixture, paymentId)).toEqual(posted)
    expect(await r12TargetState(fixture, target.itemId)).toEqual(before)
    expect(await glFor(fixture, target.id)).toEqual(targetGL)
    expect(result).toMatchObject({ status: 400, body: { error: expect.any(String) } })
  }, 120000)

  it.each(['customer', 'supplier'] as const)('excludes a historical %s submitted transfer from live journal due', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const target = await postJournal(fixture, party, 'target')
    const { paymentId } = await r13Transfer(fixture, party)
    await r13StoreLegacyReference(fixture, paymentId, {
      referenceId: target.itemId, referenceType: 'journal_entry', referenceNumber: target.entryNumber,
    })
    const ordinary = await makePaymentDraft(fixture, party)
    await r12SubmitPayment(ordinary)
    const history = await incomingPaymentRows(fixture, paymentId)
    const before = await r12TargetState(fixture, target.itemId)
    const targetGL = await glFor(fixture, target.id)
    expect(before.refs).toEqual([expect.objectContaining({ payment_entry_id: paymentId, amount: '4.000' })])
    const offer = await r12Offer(party, target.itemId, ordinary)
    const url = new URL(base + '/payment-entries/outstanding-invoices')
    url.searchParams.set('partyType', type)
    url.searchParams.set('partyId', party.id)
    const response = await getOutstandingInvoices(new NextRequest(url))
    expect(response.status).toBe(200)
    const outstanding = await response.json() as Array<{ referenceId: string; outstandingAmount: number }>
    const result = await r12Apply({ paymentEntryId: ordinary }, target.itemId, '10.000')
    const after = await r12TargetState(fixture, target.itemId)
    expect(after.refs).toContainEqual(before.refs[0])
    expect(await incomingPaymentRows(fixture, paymentId)).toEqual(history)
    expect(await glFor(fixture, target.id)).toEqual(targetGL)
    expect({
      reconciliationDue: offer.due, invoicesDue: outstanding.find(row => row.referenceId === target.itemId)?.outstandingAmount,
      result, referenceAmounts: after.refs.map(ref => ref.amount).sort(), ledgerAmounts: after.ledger.map(entry => entry.amount),
    }).toEqual({
      reconciliationDue: 10, invoicesDue: 10, result: { status: 200, body: { success: true, reconciled: 1 } },
      referenceAmounts: ['10.000', '4.000'], ledgerAmounts: ['-10.000'],
    })
  }, 120000)
})

describe('W02-J-R13 party credit readers', () => {
  it.each(['customer', 'supplier'] as const)('does not change %s credits when a reference-free transfer posts', async type => {
    const fixture = await freshSplitScenario()
    const party = await makeParty(fixture, type)
    const ordinary = await makePaymentDraft(fixture, party)
    await r12SubmitPayment(ordinary)

    const url = new URL(base + '/payment-entries/unallocated-payments')
    url.searchParams.set('partyType', type)
    url.searchParams.set('partyId', party.id)
    const reportPath = type === 'customer' ? 'accounts-receivable' : 'accounts-payable'
    const reportHandler = type === 'customer' ? getAccountsReceivable : getAccountsPayable
    const readCredits = async () => {
      const unallocatedResponse = await getUnallocatedPayments(new NextRequest(url))
      expect(unallocatedResponse.status).toBe(200)
      const unallocated = await unallocatedResponse.json() as Array<{ id: string; unallocatedAmount: string }>
      expect(unallocated).toContainEqual(expect.objectContaining({ id: ordinary, unallocatedAmount: '10.000' }))

      const reportResponse = await reportHandler(new NextRequest(base + '/reports/' + reportPath + '?asOfDate=' + postingDate))
      expect(reportResponse.status).toBe(200)
      const report = await reportResponse.json() as {
        data: Array<{ customerId?: string; supplierId?: string; total: number; payments: Array<{ id: string; unallocated: number }> }>
      }
      const partyRow = report.data.find(row => (row.customerId ?? row.supplierId) === party.id)!
      expect(partyRow.payments).toContainEqual(expect.objectContaining({ id: ordinary, unallocated: 10 }))
      return { unallocated, partyRow }
    }
    const before = await readCredits()
    const { paymentId: transferId } = await r13Transfer(fixture, party)
    const after = await readCredits()
    expect({
      listedTransfer: after.unallocated.find(row => row.id === transferId)?.unallocatedAmount ?? null,
      reportAdvance: after.partyRow.payments.find(row => row.id === transferId)?.unallocated ?? null,
      reportPartyTotal: after.partyRow.total,
    }).toEqual({ listedTransfer: null, reportAdvance: null, reportPartyTotal: before.partyRow.total })
  }, 120000)
})


type R14AccountType = 'receivable' | 'payable'
type R14Side = 'from' | 'to'
type R14Accounts = { paidFromAccountId: string; paidToAccountId: string }

const r14ArApCases = [
  { accountType: 'receivable', side: 'to', tags: 'tagged' },
  { accountType: 'receivable', side: 'from', tags: 'tagged' },
  { accountType: 'payable', side: 'to', tags: 'tagged' },
  { accountType: 'payable', side: 'from', tags: 'tagged' },
  { accountType: 'receivable', side: 'to', tags: 'untagged' },
  { accountType: 'receivable', side: 'from', tags: 'untagged' },
  { accountType: 'payable', side: 'to', tags: 'untagged' },
  { accountType: 'payable', side: 'from', tags: 'untagged' },
] as const

async function r14Setup(fixture: Fixture, accountType: R14AccountType, secondary = false) {
  const party = await makeParty(fixture, accountType === 'receivable' ? 'customer' : 'supplier')
  const invoice = await makeInvoice(fixture, party)
  const tenantId = fixture.f.a.tenantId
  const controlId = secondary ? (await fixture.db.insert(schema.chartOfAccounts).values({
    tenantId, currency: 'KWD', name: 'R14 secondary ' + accountType, accountNumber: 'R14-' + randomUUID().slice(0, 8),
    rootType: accountType === 'receivable' ? 'asset' : 'liability', accountType,
  }).returning())[0].id : party.account
  const [row] = await fixture.rows(
    'select tenant_id, account_type, is_active, is_group from chart_of_accounts where id=$1', [controlId])
  expect(row).toEqual({ tenant_id: tenantId, account_type: accountType, is_active: true, is_group: false })
  if (secondary) expect(controlId).not.toBe(party.account)
  return { party, invoice, controlId, cash: fixture.f.accounts.accounts.cash, marker: 'R14-' + randomUUID() }
}

async function r14Bank({ db, f }: Fixture) {
  const [bank] = await db.insert(schema.chartOfAccounts).values({
    tenantId: f.a.tenantId, currency: 'KWD', name: 'R14 bank', accountNumber: 'R14-' + randomUUID().slice(0, 8),
    rootType: 'asset', accountType: 'bank',
  }).returning()
  return bank.id
}

function r14Accounts(cash: string, controlId: string, side: R14Side): R14Accounts {
  return side === 'from'
    ? { paidFromAccountId: controlId, paidToAccountId: cash }
    : { paidFromAccountId: cash, paidToAccountId: controlId }
}

async function r14Create(marker: string, accounts: R14Accounts, party?: Party, deductionAccount?: string) {
  const response = await createPayment(request('/payment-entries', {
    paymentType: 'internal_transfer', postingDate, ...accounts, referenceNo: marker, paidAmount: '4.000', references: [],
    ...(party ? { partyType: party.type, partyId: party.id } : {}),
    ...(deductionAccount ? { receivedAmount: '3.000', deductions: [{ accountId: deductionAccount, amount: '1.000' }] } : {}),
  }))
  return { status: String(response.status), body: await response.json() }
}

async function r14Snapshot(fixture: Fixture, invoice: R13Invoice, marker: string) {
  const { rows, f } = fixture
  const tenantId = f.a.tenantId
  const [header] = await rows('select id, payment_type, status, party_type, party_id, paid_from_account_id, paid_to_account_id,' +
    ' paid_amount::text, received_amount::text, unallocated_amount::text, total_allocated_amount::text, write_off_amount::text,' +
    ' remarks, updated_at from payment_entries where tenant_id=$1 and reference_no=$2', [tenantId, marker])
  const voucher = header?.id as string | undefined
  const args = [tenantId, voucher ?? null]
  const financial = {
    gl: await rows('select a.account_type, g.debit::text, g.credit::text, g.party_type, g.party_id' +
      ' from gl_entries g join chart_of_accounts a on a.tenant_id=g.tenant_id and a.id=g.account_id' +
      " where g.tenant_id=$1 and g.voucher_id=$2 and g.voucher_type='payment_entry' order by a.account_type, g.id", args),
    counts: (await rows('select (select count(*)::int from gl_entries where tenant_id=$1) as gl,' +
      ' (select count(*)::int from payment_ledger where tenant_id=$1) as ledger,' +
      ' (select count(*)::int from payment_entry_references where tenant_id=$1) as refs', [tenantId]))[0],
    target: await r13InvoiceState(fixture, invoice),
  }
  return {
    header: header ?? null,
    financial,
    deductions: await rows('select account_id, amount::text from payment_entry_deductions where tenant_id=$1' +
      ' and payment_entry_id=$2 order by id', args),
  }
}

const r14Refusal = () => expect.stringMatching(/^4\d\d$/)

async function r14ExpectBlockedTransfer(
  fixture: Fixture,
  invoice: R13Invoice,
  marker: string,
  accounts: R14Accounts,
  party?: Party,
  deductionAccount?: string,
) {
  const before = await r14Snapshot(fixture, invoice, marker)
  expect(before).toMatchObject({
    header: null, financial: { target: { invoice: { paid: '0.000', status: 'pending' }, refs: [], ledger: [] }, gl: [] },
  })
  const openingEvents = events()
  const draft = await r14Create(marker, accounts, party, deductionAccount)
  if (draft.status !== '201') {
    expect(draft).toMatchObject({ status: r14Refusal(), body: { error: expect.any(String) } })
    expect(await r14Snapshot(fixture, invoice, marker)).toEqual(before)
    expect(events()).toBe(openingEvents)
    return
  }

  expect(draft.body).toMatchObject({ id: expect.any(String), status: 'draft', ...accounts, partyId: party?.id ?? null })
  const paymentId = draft.body.id as string
  const saved = await r14Snapshot(fixture, invoice, marker)
  expect(saved.financial).toEqual(before.financial)
  expect(saved.deductions).toEqual(deductionAccount ? [{ account_id: deductionAccount, amount: '1.000' }] : [])
  const eventCount = events()
  const response = await r12SubmitResult(paymentId)
  const after = await r14Snapshot(fixture, invoice, marker)
  expect({
    status: response.status, draftStatus: after.header?.status, gl: after.financial.gl,
    ledgerDelta: Number(after.financial.counts.ledger) - Number(saved.financial.counts.ledger),
    referenceDelta: Number(after.financial.counts.refs) - Number(saved.financial.counts.refs),
    invoicePaid: after.financial.target.invoice.paid,
    broadcasts: events() - eventCount,
    unchanged: isDeepStrictEqual(after, saved),
  }).toEqual({
    status: r14Refusal(), draftStatus: 'draft', gl: [], ledgerDelta: 0, referenceDelta: 0,
    invoicePaid: '0.000', broadcasts: 0, unchanged: true,
  })
}

describe('W02-J-R14 internal transfer account roles', () => {
  it.each(r14ArApCases)('refuses create or submit with $accountType on $side ($tags)', async ({ accountType, side, tags }) => {
    const fixture = await freshSplitScenario()
    const { cash, controlId, party, invoice, marker } = await r14Setup(fixture, accountType, tags === 'untagged')
    await r14ExpectBlockedTransfer(fixture, invoice, marker, r14Accounts(cash, controlId, side), tags === 'tagged' ? party : undefined)
  }, 120000)
})


async function r14LegacyDraft(fixture: Fixture, marker: string, cash: string, party?: Party) {
  const bank = await r14Bank(fixture)
  const draft = await r14Create(marker, { paidFromAccountId: cash, paidToAccountId: bank }, party)
  expect(draft).toMatchObject({ status: '201', body: { id: expect.any(String), status: 'draft' } })
  return { id: draft.body.id as string, bank }
}

async function r14ChangeLegacyEndpoint(fixture: Fixture, id: string, side: R14Side, control: string) {
  const [updated] = await fixture.db.update(schema.paymentEntries)
    .set(side === 'from' ? { paidFromAccountId: control } : { paidToAccountId: control })
    .where(and(eq(schema.paymentEntries.tenantId, fixture.f.a.tenantId), eq(schema.paymentEntries.id, id),
      eq(schema.paymentEntries.status, 'draft')))
    .returning()
  expect(updated).toMatchObject(side === 'from' ? { paidFromAccountId: control } : { paidToAccountId: control })
}

async function r14ExpectLegacySubmitRefused(fixture: Fixture, invoice: R13Invoice, marker: string, id: string) {
  const before = await r14Snapshot(fixture, invoice, marker)
  expect(before).toMatchObject({
    header: { status: 'draft' }, financial: { gl: [], target: { invoice: { paid: '0.000', status: 'pending' }, refs: [], ledger: [] } },
  })
  const eventCount = events()
  const response = await r12SubmitResult(id)
  const after = await r14Snapshot(fixture, invoice, marker)
  expect({
    status: response.status, draftStatus: after.header?.status, gl: after.financial.gl,
    broadcasts: events() - eventCount, unchanged: isDeepStrictEqual(after, before),
  }).toEqual({ status: r14Refusal(), draftStatus: 'draft', gl: [], broadcasts: 0, unchanged: true })
}

async function r14ExpectUpdateRefused(fixture: Fixture, invoice: R13Invoice, marker: string, id: string, data: object) {
  const before = await r14Snapshot(fixture, invoice, marker)
  const eventCount = events()
  const response = await r13Edit(id, data)
  const after = await r14Snapshot(fixture, invoice, marker)
  expect({
    status: String(response.status), paymentType: after.header?.payment_type, remarks: after.header?.remarks,
    draftStatus: after.header?.status, unchanged: isDeepStrictEqual(after, before), broadcasts: events() - eventCount,
  }).toEqual({
    status: r14Refusal(), paymentType: before.header?.payment_type, remarks: before.header?.remarks,
    draftStatus: 'draft', unchanged: true, broadcasts: 0,
  })
}

async function r14OrdinaryDraft(fixture: Fixture, marker: string, party: Party) {
  const bank = await r14Bank(fixture)
  const [mode] = await fixture.db.insert(schema.modesOfPayment).values({
    tenantId: fixture.f.a.tenantId, name: 'R14 bank payment', type: 'bank', defaultAccountId: bank,
  }).returning()
  const receive = party.type === 'customer'
  const response = await createPayment(request('/payment-entries', {
    paymentType: receive ? 'receive' : 'pay', postingDate, partyType: party.type, partyId: party.id,
    paidFromAccountId: receive ? party.account : bank, paidToAccountId: receive ? bank : party.account,
    referenceNo: marker, modeOfPaymentId: mode.id, paidAmount: '4.000', references: [],
  }))
  const body = await response.json()
  expect({ status: response.status, body }).toMatchObject({ status: 201, body: { status: 'draft', id: expect.any(String) } })
  return body.id as string
}

describe('W02-J-R14 historical drafts and account edits', () => {
  it.each(r14ArApCases)('refuses a historical draft with $accountType on $side ($tags)', async ({ accountType, side, tags }) => {
    const fixture = await freshSplitScenario()
    const { cash, controlId, invoice, party, marker } = await r14Setup(fixture, accountType, tags === 'untagged')
    const { id } = await r14LegacyDraft(fixture, marker, cash, tags === 'tagged' ? party : undefined)
    await r14ChangeLegacyEndpoint(fixture, id, side, controlId)
    await r14ExpectLegacySubmitRefused(fixture, invoice, marker, id)
  }, 120000)

  it.each(['receivable', 'payable'] as const)('refuses conversion of an ordinary %s draft with implicit retained accounts', async accountType => {
    const fixture = await freshSplitScenario()
    const { party, invoice, marker } = await r14Setup(fixture, accountType)
    const id = await r14OrdinaryDraft(fixture, marker, party)
    await r14ExpectUpdateRefused(fixture, invoice, marker, id, { paymentType: 'internal_transfer' })
  }, 120000)

  it.each(['receivable', 'payable'] as const)('refuses a transfer edit that retains an omitted %s account', async accountType => {
    const fixture = await freshSplitScenario()
    const { cash, controlId, invoice, marker } = await r14Setup(fixture, accountType)
    const { id } = await r14LegacyDraft(fixture, marker, cash)
    await r14ChangeLegacyEndpoint(fixture, id, accountType === 'receivable' ? 'from' : 'to', controlId)
    await r14ExpectUpdateRefused(fixture, invoice, marker, id, { remarks: 'R14 omit account endpoints' })
  }, 120000)
})

describe('W02-J-R14 control account deductions', () => {
  it.each(['receivable', 'payable'] as const)('refuses a %s deduction even with valid cash and bank endpoints', async accountType => {
    const fixture = await freshSplitScenario()
    const { cash, controlId, party, invoice, marker } = await r14Setup(fixture, accountType, true)
    const bank = await r14Bank(fixture)
    await r14ExpectBlockedTransfer(
      fixture, invoice, marker, { paidFromAccountId: cash, paidToAccountId: bank }, party, controlId,
    )
  }, 120000)

  it.each(['receivable', 'payable'] as const)('refuses submit with a historical %s deduction', async accountType => {
    const fixture = await freshSplitScenario()
    const { cash, controlId, invoice, marker } = await r14Setup(fixture, accountType, true)
    const { id } = await r14LegacyDraft(fixture, marker, cash)
    const tenantId = fixture.f.a.tenantId
    await fixture.db.transaction(async tx => {
      await tx.insert(schema.paymentEntryDeductions).values({ tenantId, paymentEntryId: id, accountId: controlId, amount: '1.000' })
      await tx.update(schema.paymentEntries).set({ receivedAmount: '3.000', writeOffAmount: '1.000' })
        .where(and(eq(schema.paymentEntries.tenantId, tenantId), eq(schema.paymentEntries.id, id)))
    })
    await r14ExpectLegacySubmitRefused(fixture, invoice, marker, id)
  }, 120000)
})

describe('W02-J-R14 eligible posting controls', () => {
  it('posts an ordinary untagged cash to bank transfer for 4.000 with no party ledger', async () => {
    const fixture = await freshSplitScenario()
    const { cash, invoice, marker } = await r14Setup(fixture, 'receivable')
    const { id, bank } = await r14LegacyDraft(fixture, marker, cash)
    await r12SubmitPayment(id)
    const after = await incomingPaymentRows(fixture, id)
    expect(after).toMatchObject({ payment: { status: 'submitted' }, ledger: [], refs: [] })
    expect(after.gl).toHaveLength(2)
    expect(after.gl).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: cash, debit: '0.000', credit: '4.000' }),
      expect.objectContaining({ account_id: bank, debit: '4.000', credit: '0.000' }),
    ]))
    expect((await r13InvoiceState(fixture, invoice)).invoice).toMatchObject({ paid: '0.000', status: 'pending' })
  }, 120000)

  it.each(['receivable', 'payable'] as const)('posts an ordinary bank payment through the actual %s control account', async accountType => {
    const fixture = await freshSplitScenario()
    const { party, marker } = await r14Setup(fixture, accountType)
    const id = await r14OrdinaryDraft(fixture, marker, party)
    await r12SubmitPayment(id)
    const after = await incomingPaymentRows(fixture, id)
    expect(after).toMatchObject({
      payment: { status: 'submitted', available: '4.000' }, refs: [],
      ledger: [{ account_id: party.account, party_id: party.id, amount: '-4.000', against_voucher_id: null }],
    })
    const receive = accountType === 'receivable'
    expect(after.gl).toHaveLength(2)
    expect(after.gl).toContainEqual(expect.objectContaining({
      account_id: party.account, debit: receive ? '0.000' : '4.000', credit: receive ? '4.000' : '0.000',
    }))
  }, 120000)
})


async function r14bExpense({ db, f }: Fixture) {
  const [expense] = await db.insert(schema.chartOfAccounts).values({
    tenantId: f.a.tenantId, currency: 'KWD', accountNumber: 'R14B-' + randomUUID().slice(0, 8),
    name: 'R14B bank fee expense', rootType: 'expense', accountType: 'expense_account',
  }).returning()
  return expense.id
}

async function r14bFeeDraft(fixture: Fixture, accountType: R14AccountType) {
  const { cash, controlId, invoice, marker } = await r14Setup(fixture, accountType, true)
  const bank = await r14Bank(fixture)
  const expense = await r14bExpense(fixture)
  const draft = await r14Create(marker, { paidFromAccountId: cash, paidToAccountId: bank }, undefined, expense)
  expect(draft).toMatchObject({
    status: '201', body: { id: expect.any(String), status: 'draft', paidAmount: '4.000', receivedAmount: '3.000' },
  })
  return { id: draft.body.id as string, cash, bank, expense, controlId, invoice, marker }
}

async function r14bStoreHistoricalDeduction(fixture: Fixture, id: string, expense: string, controlId: string) {
  // Only the deduction is stale. The posted amount and both draft endpoints remain valid.
  const [updated] = await fixture.db.update(schema.paymentEntryDeductions).set({ accountId: controlId })
    .where(and(eq(schema.paymentEntryDeductions.tenantId, fixture.f.a.tenantId),
      eq(schema.paymentEntryDeductions.paymentEntryId, id), eq(schema.paymentEntryDeductions.accountId, expense)))
    .returning()
  expect(updated).toMatchObject({ paymentEntryId: id, accountId: controlId, amount: '1.000' })
}

async function r14bExpectExpensePosting(fixture: Fixture, setup: Awaited<ReturnType<typeof r14bFeeDraft>>) {
  const { id, bank, cash, expense, invoice } = setup
  const before = await r13InvoiceState(fixture, invoice)
  await r12SubmitPayment(id)
  const after = await incomingPaymentRows(fixture, id)
  expect(after).toMatchObject({ payment: { status: 'submitted' }, ledger: [], refs: [] })
  expect(after.gl).toHaveLength(3)
  expect(after.gl).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: cash, credit: '4.000', debit: '0.000' }),
    expect.objectContaining({ account_id: bank, credit: '0.000', debit: '3.000' }),
    expect.objectContaining({ account_id: expense, credit: '0.000', debit: '1.000' }),
  ]))
  expect(await r13InvoiceState(fixture, invoice)).toEqual(before)
}

describe('W02-J-R14b effective internal transfer deductions', () => {
  it.each(['receivable', 'payable'] as const)('refuses PUT that retains an omitted historical %s deduction', async accountType => {
    const fixture = await freshSplitScenario()
    const { id, cash, bank, expense, controlId, invoice, marker } = await r14bFeeDraft(fixture, accountType)
    await r14bStoreHistoricalDeduction(fixture, id, expense, controlId)
    expect(await r14Snapshot(fixture, invoice, marker)).toMatchObject({
      header: { status: 'draft', paid_from_account_id: cash, paid_to_account_id: bank },
      deductions: [{ account_id: controlId, amount: '1.000' }],
    })
    await r14ExpectUpdateRefused(fixture, invoice, marker, id, { remarks: 'R14B omit existing deductions' })
  }, 120000)

  it.each(['receivable', 'payable'] as const)('allows replacing a historical %s deduction with a legitimate expense', async accountType => {
    const fixture = await freshSplitScenario()
    const setup = await r14bFeeDraft(fixture, accountType)
    const { id, cash, bank, expense, controlId, invoice, marker } = setup
    await r14bStoreHistoricalDeduction(fixture, id, expense, controlId)
    const before = await r14Snapshot(fixture, invoice, marker)
    const response = await r13Edit(id, { deductions: [{ accountId: expense, amount: '1.000' }] })
    expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 200, body: { id, status: 'draft' } })
    const edited = await r14Snapshot(fixture, invoice, marker)
    expect(edited).toMatchObject({
      header: { status: 'draft', paid_from_account_id: cash, paid_to_account_id: bank, write_off_amount: '1.000' },
      deductions: [{ account_id: expense, amount: '1.000' }],
    })
    expect(edited.financial).toEqual(before.financial)
    await r14bExpectExpensePosting(fixture, setup)
  }, 120000)

  it('posts the allowed 4.000 cash to bank transfer with a 1.000 expense deduction', async () => {
    const fixture = await freshSplitScenario()
    const setup = await r14bFeeDraft(fixture, 'receivable')
    await r14bExpectExpensePosting(fixture, setup)
  }, 120000)
})

describe('W02-J-R14b current account type and optional draft accounts', () => {
  it.each(['receivable', 'payable'] as const)('refuses submit after a real account edit reclassifies a valid endpoint to %s', async accountType => {
    const fixture = await freshSplitScenario()
    const { cash, invoice, marker } = await r14Setup(fixture, accountType)
    const { id, bank } = await r14LegacyDraft(fixture, marker, cash)
    const accountSnapshot = async () => (await fixture.rows('select id, tenant_id, account_type, is_system_account, is_active,' +
      ' balance::text from chart_of_accounts where tenant_id=$1 and id=$2', [fixture.f.a.tenantId, bank]))[0]
    expect(await accountSnapshot()).toMatchObject({
      id: bank, tenant_id: fixture.f.a.tenantId, account_type: 'bank', is_system_account: false, is_active: true, balance: '0.000',
    })

    const { PUT: editAccount } = await import('@/app/api/accounting/accounts/[id]/route')
    const reclassify = await editAccount(new NextRequest(base + '/accounts/' + bank, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountType, rootType: accountType === 'receivable' ? 'asset' : 'liability' }),
    }), params(bank))
    expect({ status: reclassify.status, body: await reclassify.json() }).toMatchObject({
      status: 200, body: { id: bank, tenantId: fixture.f.a.tenantId, accountType },
    })
    expect(await accountSnapshot()).toMatchObject({ account_type: accountType, balance: '0.000' })
    await r14ExpectLegacySubmitRefused(fixture, invoice, marker, id)
    expect(await accountSnapshot()).toMatchObject({ account_type: accountType, balance: '0.000' })
  }, 120000)

  it('allows creating and editing a transfer draft with both optional accounts omitted', async () => {
    const fixture = await freshSplitScenario()
    const { invoice, marker } = await r14Setup(fixture, 'receivable')
    const before = await r14Snapshot(fixture, invoice, marker)
    const response = await createPayment(request('/payment-entries', {
      paymentType: 'internal_transfer', postingDate, referenceNo: marker, paidAmount: '4.000',
    }))
    const body = await response.json()
    expect({ status: response.status, body }).toMatchObject({
      status: 201, body: { id: expect.any(String), status: 'draft', paidFromAccountId: null, paidToAccountId: null },
    })
    const update = await r13Edit(body.id as string, { remarks: 'R14B incomplete draft' })
    expect({ status: update.status, body: await update.json() }).toMatchObject({
      status: 200, body: { status: 'draft', paidFromAccountId: null, paidToAccountId: null, remarks: 'R14B incomplete draft' },
    })
    expect((await r14Snapshot(fixture, invoice, marker)).financial).toEqual(before.financial)
  }, 120000)
})
