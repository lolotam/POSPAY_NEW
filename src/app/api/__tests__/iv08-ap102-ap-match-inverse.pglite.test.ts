/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { fixtureDb, login, origin, setup } from '@/lib/db/test-support/offline-fixture'
import { POST as submitPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { GET as reconciliation } from '@/app/api/accounting/payment-reconciliation/route'
import { POST as reconcile } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcile } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { GET as accountsPayable } from '@/app/api/accounting/reports/accounts-payable/route'
import { postPurchaseToGL } from '@/lib/accounting/auto-post'
import { withoutTenant } from '@/lib/db'
import { paymentEntries, purchases } from '@/lib/db/schema'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { asAppUser, createUomTenant, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.setTimeout(240_000)

let harness: Awaited<ReturnType<typeof setup>>
let caseNumber = 0

beforeAll(async () => {
  harness = await setup()
})

afterAll(async () => {
  await harness?.pg.close()
})

function owner(tenant: UomTenantFixture) {
  login(tenant.userId, tenant.tenantId, 'owner', {
    tenantSlug: tenant.slug, businessType: 'retail', isOwner: true,
  })
}

function post(path: string, body: unknown, key?: string) {
  return new NextRequest(origin + '/api/accounting/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify(body),
  })
}

async function responseOf(response: Response) {
  return { status: response.status, body: await response.json() }
}

async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await harness.pg.query<T>(sql, params)).rows
}

async function openSupplierBooks() {
  const tenant = await createUomTenant(harness.pg, 'iv08-ap-' + ++caseNumber)
  const { tenantId, supplierId } = tenant
  const { accounts, settingsId } = await ledger({ pg: harness.pg, a: tenant }, true)
  const db = fixtureDb(harness)
  const [{ posting_date: postingDate, cutoff }] = await rows<{ posting_date: string; cutoff: string }>(
    'SELECT current_date::text AS posting_date, (current_date + 1)::text AS cutoff',
  )
  await rows('UPDATE accounting_settings SET auto_post_purchases = true WHERE tenant_id = $1 AND id = $2', [tenantId, settingsId])
  const [purchase] = await db.insert(purchases).values({
    tenantId, supplierId, branchId: tenant.branchId, warehouseId: tenant.warehouseId,
    purchaseNo: 'PU-IV08', subtotal: '12.000', total: '12.000', paidAmount: '0.000',
    status: 'pending', paymentTerm: 'credit', createdBy: tenant.userId,
  }).returning({ id: purchases.id, number: purchases.purchaseNo })
  const [entry] = await db.insert(paymentEntries).values({
    tenantId, entryNumber: 'PE-IV08', paymentType: 'pay', partyType: 'supplier', partyId: supplierId,
    postingDate, status: 'draft', paidAmount: '10.000', receivedAmount: '10.000',
    totalAllocatedAmount: '0.000', unallocatedAmount: '10.000', createdBy: tenant.userId,
    paidFromAccountId: accounts.cash, paidToAccountId: accounts.payable,
  }).returning({ id: paymentEntries.id })
  await withoutTenant(tx => postPurchaseToGL(tx, tenantId, {
    purchaseId: purchase.id, invoiceNumber: 'PU-IV08', purchaseDate: postingDate,
    supplierId, subtotal: '12.000', discount: 0, tax: '0.000', total: '12.000', amountPaid: 0,
  }))

  owner(tenant)
  const submitPath = 'payment-entries/' + entry.id + '/submit'
  expect(await responseOf(await submitPaymentEntry(post(submitPath, {}), { params: Promise.resolve({ id: entry.id }) })))
    .toMatchObject({ status: 200, body: { id: entry.id, status: 'submitted' } })

  const report = () => accountsPayable(new NextRequest(origin + '/api/accounting/reports/accounts-payable?asOfDate=' + cutoff))
  const screen = () => reconciliation(new NextRequest(
    origin + '/api/accounting/payment-reconciliation?partyType=supplier&partyId=' + supplierId,
  ))
  const key = randomUUID()
  const match = () => reconcile(post('payment-reconciliation/reconcile', { allocations: [{
    paymentEntryId: entry.id, referenceType: 'purchase', referenceId: purchase.id,
    referenceNumber: purchase.number, allocatedAmount: '4.000',
  }] }, key))
  const inverse = (id: string) => unreconcile(post('payment-reconciliation/unreconcile', { paymentEntryReferenceIds: [id] }))
  const readState = async () => ({
    entry: await rows('SELECT id, paid_amount, total_allocated_amount, unallocated_amount, status FROM payment_entries WHERE tenant_id = $1', [tenantId]),
    purchase: await rows(
      `SELECT id, status, total, paid_amount, (total - paid_amount)::text AS outstanding
       FROM purchases WHERE tenant_id = $1`, [tenantId],
    ),
    references: await rows<{ id: string }>('SELECT * FROM payment_entry_references WHERE tenant_id = $1 ORDER BY id', [tenantId]),
    ledger: await rows('SELECT * FROM payment_ledger WHERE tenant_id = $1 ORDER BY id', [tenantId]),
    gl: await rows('SELECT * FROM gl_entries WHERE tenant_id = $1 ORDER BY id', [tenantId]),
  })

  const opening = await readState()
  expect(opening.references).toEqual([])
  expect(opening.ledger).toEqual([expect.objectContaining({
    id: expect.any(String), account_type: 'payable', account_id: accounts.payable, party_type: 'supplier',
    party_id: supplierId, voucher_type: 'payment_entry', voucher_id: entry.id,
    against_voucher_id: null, amount: '-10.000',
  })])
  expect(opening.gl).toHaveLength(4)
  expect(opening.gl).toEqual(expect.arrayContaining([
    expect.objectContaining({ voucher_type: 'purchase', voucher_id: purchase.id, voucher_number: 'PU-IV08',
      account_id: accounts.stock, debit: '12.000', credit: '0.000' }),
    expect.objectContaining({ voucher_type: 'purchase', voucher_id: purchase.id, voucher_number: 'PU-IV08',
      account_id: accounts.payable, party_id: supplierId, debit: '0.000', credit: '12.000' }),
    expect.objectContaining({ voucher_type: 'payment_entry', voucher_id: entry.id, voucher_number: 'PE-IV08',
      account_id: accounts.payable, party_id: supplierId, debit: '10.000', credit: '0.000' }),
    expect.objectContaining({ voucher_type: 'payment_entry', voucher_id: entry.id, voucher_number: 'PE-IV08',
      account_id: accounts.cash, debit: '0.000', credit: '10.000' }),
  ]))
  return { tenant, accounts, entry, purchase, opening, match, inverse, report, screen, readState }
}

type SupplierBooks = Awaited<ReturnType<typeof openSupplierBooks>>

async function expectBalances(books: SupplierBooks, phase: 'open' | 'matched') {
  const matched = phase === 'matched'
  const allocated = matched ? '4.000' : '0.000'
  const available = matched ? '6.000' : '10.000'
  const due = matched ? '8.000' : '12.000'
  const purchaseStatus = matched ? 'partial' : 'pending'
  const state = await books.readState()
  expect(state.entry).toEqual([{
    id: books.entry.id, paid_amount: '10.000', total_allocated_amount: allocated, unallocated_amount: available, status: 'submitted',
  }])
  expect(state.purchase).toEqual([{
    id: books.purchase.id, total: '12.000', paid_amount: allocated, outstanding: due, status: purchaseStatus,
  }])
  expect(state.gl).toEqual(books.opening.gl)
  expect(await rows(
    `SELECT SUM(debit)::text AS debit, SUM(credit)::text AS credit, SUM(debit - credit)::text AS balance
     FROM gl_entries WHERE tenant_id = $1`, [books.tenant.tenantId],
  )).toEqual([{ debit: '22.000', credit: '22.000', balance: '0.000' }])
  expect(await responseOf(await books.screen())).toMatchObject({ status: 200, body: {
    payments: [{ id: books.entry.id, paidAmount: '10.000', unallocatedAmount: available }],
    invoices: [{ referenceId: books.purchase.id, totalAmount: 12, outstandingAmount: Number(due) }],
  } })
  expect(await responseOf(await books.report())).toMatchObject({ status: 200, body: {
    data: [{ supplierId: books.tenant.supplierId, current: 2, total: 2,
      invoices: [{ id: books.purchase.id, total: 12, paidAmount: Number(allocated), outstanding: Number(due), status: purchaseStatus }],
      payments: [{ id: books.entry.id, sourceType: 'payment_entry', totalAmount: 10,
        allocatedAmount: Number(allocated), unallocated: Number(available) }],
    }],
    totals: { current: 2, days31to60: 0, days61to90: 0, over90: 0, total: 2 },
  } })
}

async function matchOnce(books: SupplierBooks) {
  expect(await responseOf(await books.match())).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
  const state = await books.readState()
  expect(state.references).toEqual([expect.objectContaining({
    id: expect.any(String), payment_entry_id: books.entry.id, source_je_item_id: null,
    reference_type: 'purchase', reference_id: books.purchase.id, total_amount: '12.000',
    outstanding_amount: '12.000', allocated_amount: '4.000',
  })])
  expect(state.ledger).toHaveLength(2)
  expect(state.ledger).toEqual(expect.arrayContaining([
    books.opening.ledger[0],
    expect.objectContaining({
      id: expect.any(String), account_id: books.accounts.payable, party_type: 'supplier',
      party_id: books.tenant.supplierId, voucher_type: 'payment_entry', voucher_id: books.entry.id,
      against_voucher_type: 'purchase', against_voucher_id: books.purchase.id, amount: '-4.000',
    }),
  ]))
  return state
}

describe('IV08 A-P10.2:match supplier AP reconciliation inverse', () => {
  it('allocates 4.000 from a posted 10.000 payment to a posted 12.000 purchase', async () => {
    const books = await openSupplierBooks()
    await expectBalances(books, 'open')
    await matchOnce(books)
    await expectBalances(books, 'matched')
  })

  it('replays the same reconcile request without duplicating references or ledger rows', async () => {
    const books = await openSupplierBooks()
    const matched = await matchOnce(books)
    expect(await responseOf(await books.match())).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
    expect(await books.readState()).toEqual(matched)
    await expectBalances(books, 'matched')
  })

  it('unreconciles the same payment and purchase once and restores the posted balances', async () => {
    const books = await openSupplierBooks()
    const matched = await matchOnce(books)
    await expectBalances(books, 'matched')
    const referenceId = matched.references[0].id
    expect(await responseOf(await books.inverse(referenceId))).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
    expect(await books.readState()).toEqual(books.opening)
    await expectBalances(books, 'open')
    expect(await responseOf(await books.inverse(referenceId))).toEqual({ status: 200, body: { success: true, unreconciled: 0 } })
    expect(await books.readState()).toEqual(books.opening)
    await expectBalances(books, 'open')
  })

  it('hides the reference and refuses its inverse from a second tenant without changing either tenant', async () => {
    const books = await openSupplierBooks()
    const matched = await matchOnce(books)
    const foreign = await createUomTenant(harness.pg, 'iv08-ap-foreign')
    const referenceId = matched.references[0].id
    const readReferences = (tenant: UomTenantFixture) => asAppUser(harness.pg, tenant.tenantId,
      () => rows('SELECT id FROM payment_entry_references WHERE id = $1', [referenceId]))
    expect(await readReferences(books.tenant)).toEqual([{ id: referenceId }])

    owner(foreign)
    expect(await readReferences(foreign)).toEqual([])
    expect(await responseOf(await books.screen())).toEqual({ status: 200, body: { payments: [], invoices: [] } })
    expect(await responseOf(await books.report())).toMatchObject({ status: 200, body: { data: [], totals: { total: 0 } } })
    expect(await responseOf(await books.inverse(referenceId))).toEqual({ status: 200, body: { success: true, unreconciled: 0 } })
    expect(await readReferences(foreign)).toEqual([])
    expect(await responseOf(await books.report())).toMatchObject({ status: 200, body: { data: [], totals: { total: 0 } } })
    expect(await books.readState()).toEqual(matched)

    owner(books.tenant)
    await expectBalances(books, 'matched')
  })
})
