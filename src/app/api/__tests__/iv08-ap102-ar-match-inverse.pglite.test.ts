/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { fixtureDb, login, origin, setup } from '@/lib/db/test-support/offline-fixture'
import { POST as createJournalEntry } from '@/app/api/accounting/journal-entries/route'
import { POST as submitJournalEntry } from '@/app/api/accounting/journal-entries/[id]/submit/route'
import { POST as createPaymentEntry } from '@/app/api/accounting/payment-entries/route'
import { POST as submitPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { GET as reconciliation } from '@/app/api/accounting/payment-reconciliation/route'
import { POST as reconcile } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcile } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { GET as accountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { withoutTenant } from '@/lib/db'
import { chartOfAccounts, sales } from '@/lib/db/schema'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { asAppUser, createUomTenant, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.setTimeout(240_000)

let harness: Awaited<ReturnType<typeof setup>>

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
  return new NextRequest(`${origin}/api/accounting/${path}`, {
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

type Source = 'payment_entry' | 'journal_entry'
type Voucher = { id: string; entryNumber: string }

describe('IV08 A-P10.2: customer receipt allocation and inverse', () => {
  it.each<Source>(['payment_entry', 'journal_entry'])(
    'matches and unmatches a posted %s without moving bank or receivable money a second time',
    async source => {
      const tenant = await createUomTenant(harness.pg, `iv08-ar-${source.replace('_', '-')}`)
      const { tenantId, customerId, branchId, userId } = tenant
      const { accounts } = await ledger({ pg: harness.pg, a: tenant }, true)
      const db = fixtureDb(harness)
      const [bank] = await db.insert(chartOfAccounts).values({
        tenantId, name: 'Settlement bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank', currency: 'KWD',
      }).returning({ id: chartOfAccounts.id })
      const [{ posting_date: postingDate, cutoff }] = await rows<{ posting_date: string; cutoff: string }>(
        'SELECT current_date::text AS posting_date, (current_date + 1)::text AS cutoff',
      )
      const [sale] = await db.insert(sales).values({
        tenantId, customerId, branchId, invoiceNo: 'INV-IV08', subtotal: '12.000', total: '12.000',
        paidAmount: '0.000', status: 'pending', createdBy: userId,
        createdAt: new Date(`${postingDate}T12:00:00Z`),
      }).returning({ id: sales.id, number: sales.invoiceNo })
      await withoutTenant(tx => postSaleToGL(tx, tenantId, {
        saleId: sale.id, invoiceNumber: sale.number, saleDate: postingDate, customerId,
        subtotal: '12.000', total: '12.000', discount: '0.000', tax: '0.000',
        amountPaid: '0.000', creditAmount: '0.000', costOfGoodsSold: '0.000', paymentMethod: 'credit',
      }))

      owner(tenant)
      let voucher: Voucher
      let jeItemId: string | null = null
      if (source === 'payment_entry') {
        const draft = await responseOf(await createPaymentEntry(post('payment-entries', {
          paymentType: 'receive', partyType: 'customer', partyId: customerId, postingDate,
          paidFromAccountId: accounts.receivable, paidToAccountId: bank.id, paidAmount: '10.000',
        })))
        expect(draft).toMatchObject({ status: 201, body: { status: 'draft', unallocatedAmount: '10.000' } })
        voucher = draft.body
        expect(await responseOf(await submitPaymentEntry(post(`payment-entries/${voucher.id}/submit`, {}), {
          params: Promise.resolve({ id: voucher.id }),
        }))).toMatchObject({ status: 200, body: { id: voucher.id, status: 'submitted' } })
      } else {
        const draft = await responseOf(await createJournalEntry(post('journal-entries', {
          postingDate, items: [
            { accountId: bank.id, debit: '10.000', credit: '0.000' },
            { accountId: accounts.receivable, debit: '0.000', credit: '10.000', partyType: 'customer', partyId: customerId },
          ],
        })))
        expect(draft).toMatchObject({ status: 200, body: { status: 'draft', totalDebit: '10.000', totalCredit: '10.000' } })
        voucher = draft.body
        expect(await responseOf(await submitJournalEntry(post(`journal-entries/${voucher.id}/submit`, {}), {
          params: Promise.resolve({ id: voucher.id }),
        }))).toMatchObject({ status: 200, body: { id: voucher.id, status: 'submitted' } })
        const creditItems = await rows<{ id: string }>(
          `SELECT id, debit, credit, party_type, party_id FROM journal_entry_items
           WHERE tenant_id = $1 AND journal_entry_id = $2 AND account_id = $3`,
          [tenantId, voucher.id, accounts.receivable],
        )
        expect(creditItems).toEqual([{
          id: expect.any(String), debit: '0.000', credit: '10.000', party_type: 'customer', party_id: customerId,
        }])
        jeItemId = creditItems[0].id
      }

      const args = [tenantId]
      const readState = async () => ({
        receipt: await rows(
          'SELECT id, status, paid_amount, received_amount, total_allocated_amount, unallocated_amount FROM payment_entries WHERE tenant_id = $1', args,
        ),
        journal: await rows('SELECT * FROM journal_entries WHERE tenant_id = $1', args),
        journalItems: await rows('SELECT * FROM journal_entry_items WHERE tenant_id = $1 ORDER BY id', args),
        invoice: await rows(
          'SELECT id, status, total, paid_amount, (total - paid_amount)::text AS due FROM sales WHERE tenant_id = $1', args,
        ),
        references: await rows<{ id: string }>('SELECT * FROM payment_entry_references WHERE tenant_id = $1 ORDER BY id', args),
        ledger: await rows(
          `SELECT id, tenant_id, posting_date::text, account_type, account_id, party_type, party_id,
             voucher_type, voucher_id, against_voucher_type, against_voucher_id, amount, due_date, created_at
           FROM payment_ledger WHERE tenant_id = $1 ORDER BY id`, args,
        ),
        gl: await rows('SELECT * FROM gl_entries WHERE tenant_id = $1 ORDER BY id', args),
      })
      const opening = await readState()
      const ledgerParty = { account_type: 'receivable', account_id: accounts.receivable, party_type: 'customer', party_id: customerId }
      const ledgerSource = { ...ledgerParty, voucher_type: source, voucher_id: voucher.id, posting_date: postingDate }
      expect(opening.references).toEqual([])
      expect(opening.ledger).toEqual(source === 'payment_entry' ? [expect.objectContaining({
        ...ledgerSource, against_voucher_type: null, against_voucher_id: null, amount: '-10.000',
      })] : [])
      expect(opening.gl).toHaveLength(4)
      expect(opening.gl).toEqual(expect.arrayContaining([
        expect.objectContaining({ voucher_type: 'sale', voucher_id: sale.id, voucher_number: sale.number,
          account_id: accounts.receivable, party_type: 'customer', party_id: customerId, debit: '12.000', credit: '0.000' }),
        expect.objectContaining({ voucher_type: 'sale', voucher_id: sale.id, voucher_number: sale.number,
          account_id: accounts.income, debit: '0.000', credit: '12.000' }),
        expect.objectContaining({ voucher_type: source, voucher_id: voucher.id, voucher_number: voucher.entryNumber,
          account_id: bank.id, debit: '10.000', credit: '0.000', against_voucher_id: null }),
        expect.objectContaining({ voucher_type: source, voucher_id: voucher.id, voucher_number: voucher.entryNumber,
          account_id: accounts.receivable, party_type: 'customer', party_id: customerId,
          debit: '0.000', credit: '10.000', against_voucher_id: null }),
      ]))

      const screen = () => reconciliation(new NextRequest(`${origin}/api/accounting/payment-reconciliation?partyType=customer&partyId=${customerId}`))
      const report = () => accountsReceivable(new NextRequest(`${origin}/api/accounting/reports/accounts-receivable?asOfDate=${cutoff}`))
      const expectBalances = async (allocated: '0.000' | '4.000', due: string, free: string) => {
        const status = allocated === '0.000' ? 'pending' : 'partial'
        const state = await readState()
        expect(state.invoice).toEqual([{ id: sale.id, status, total: '12.000', paid_amount: allocated, due }])
        expect(state.receipt).toEqual(source === 'payment_entry' ? [{
          id: voucher.id, status: 'submitted', paid_amount: '10.000', received_amount: '10.000',
          total_allocated_amount: allocated, unallocated_amount: free,
        }] : [])
        expect(state.journal).toEqual(opening.journal)
        expect(state.journalItems).toEqual(opening.journalItems)
        expect(state.gl).toEqual(opening.gl)
        expect(await rows(
          `SELECT SUM(debit)::text AS debit, SUM(credit)::text AS credit, SUM(debit - credit)::text AS difference,
             (SUM(debit - credit) FILTER (WHERE account_id = $2))::text AS receivable
           FROM gl_entries WHERE tenant_id = $1`, [tenantId, accounts.receivable],
        )).toEqual([{ debit: '22.000', credit: '22.000', difference: '0.000', receivable: '2.000' }])
        expect(await responseOf(await screen())).toMatchObject({ status: 200, body: {
          payments: [{ id: jeItemId ?? voucher.id, sourceType: jeItemId ? 'journal_entry_item' : source,
            paidAmount: '10.000', unallocatedAmount: free }],
          invoices: [{ referenceId: sale.id, referenceType: 'sale', totalAmount: 12, outstandingAmount: Number(due) }],
        } })
        expect(await responseOf(await report())).toMatchObject({ status: 200, body: {
          data: [{ customerId, current: 2, total: 2,
            invoices: [{ id: sale.id, status, total: 12, paidAmount: Number(allocated), outstanding: Number(due) }],
            payments: [{ id: jeItemId ?? voucher.id, sourceType: source, totalAmount: 10,
              allocatedAmount: Number(allocated), unallocated: Number(free) }],
          }],
          totals: { current: 2, days31to60: 0, days61to90: 0, over90: 0, total: 2 },
        } })
      }
      await expectBalances('0.000', '12.000', '10.000')

      const key = randomUUID()
      const match = () => reconcile(post('payment-reconciliation/reconcile', { allocations: [{
        ...(jeItemId ? { sourceJeItemId: jeItemId } : { paymentEntryId: voucher.id }),
        referenceType: 'sale', referenceId: sale.id, referenceNumber: sale.number, allocatedAmount: '4.000',
      }] }, key))
      const applied = { status: 200, body: { success: true, reconciled: 1 } }
      expect(await responseOf(await match())).toEqual(applied)
      const matched = await readState()
      expect(matched.references).toEqual([expect.objectContaining({
        id: expect.any(String), payment_entry_id: jeItemId ? null : voucher.id, source_je_item_id: jeItemId,
        reference_type: 'sale', reference_id: sale.id, reference_number: sale.number,
        total_amount: '12.000', outstanding_amount: '12.000', allocated_amount: '4.000',
      })])
      expect(matched.ledger).toHaveLength(opening.ledger.length + 1)
      expect(matched.ledger).toEqual(expect.arrayContaining([
        ...opening.ledger,
        expect.objectContaining({ ...ledgerSource, against_voucher_type: 'sale', against_voucher_id: sale.id, amount: '-4.000' }),
      ]))
      await expectBalances('4.000', '8.000', '6.000')
      expect(await responseOf(await match())).toEqual(applied)
      expect(await readState()).toEqual(matched)

      const referenceId = matched.references[0].id
      const inverse = () => unreconcile(post('payment-reconciliation/unreconcile', { paymentEntryReferenceIds: [referenceId] }))
      const notApplied = { status: 200, body: { success: true, unreconciled: 0 } }
      const foreign = await createUomTenant(harness.pg, `iv08-ar-foreign-${source.replace('_', '-')}`)
      owner(foreign)
      expect(await asAppUser(harness.pg, foreign.tenantId, () => rows(
        'SELECT id FROM payment_entry_references WHERE id = $1', [referenceId],
      ))).toEqual([])
      expect(await responseOf(await screen())).toEqual({ status: 200, body: { payments: [], invoices: [] } })
      expect(await responseOf(await inverse())).toEqual(notApplied)
      expect(await readState()).toEqual(matched)

      owner(tenant)
      expect(await responseOf(await inverse())).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await readState()).toEqual(opening)
      await expectBalances('0.000', '12.000', '10.000')
      expect(await responseOf(await inverse())).toEqual(notApplied)
      expect(await readState()).toEqual(opening)
      await expectBalances('0.000', '12.000', '10.000')
    },
  )
})
