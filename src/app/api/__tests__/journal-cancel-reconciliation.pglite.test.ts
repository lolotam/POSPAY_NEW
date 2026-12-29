/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { POST as submitJournal } from '@/app/api/accounting/journal-entries/[id]/submit/route'
import { POST as cancelJournal } from '@/app/api/accounting/journal-entries/[id]/cancel/route'
import { POST as reconcile } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcile } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { POST as createPayment } from '@/app/api/accounting/payment-entries/route'
import { POST as submitPayment } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { POST as cancelPayment } from '@/app/api/accounting/payment-entries/[id]/cancel/route'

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

async function makePaymentDraft(fixture: Fixture, party: Party, journal?: Awaited<ReturnType<typeof postJournal>>) {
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
    paidAmount: '10.000',
    references: journal ? [{
      referenceType: 'journal_entry', referenceId: journal.itemId, referenceNumber: journal.entryNumber,
      totalAmount: '10.000', outstandingAmount: '10.000', allocatedAmount: '10.000',
    }] : [],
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
