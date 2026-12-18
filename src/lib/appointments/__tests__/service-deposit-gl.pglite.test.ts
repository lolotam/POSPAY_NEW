/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { withTenant, withoutTenant } from '@/lib/db'
import { depositReturnLegs, type DepositReturnAllocation } from '@/lib/appointments/deposits/return'
import type { DepositFact } from '@/lib/appointments/deposits/liability'
import { postSaleToGL } from '@/lib/accounting/auto-post'

/**
 * Station 4.11 (Carbon FINAL round 3, finding 7):
 *
 *  - A company that books its sales needs an account for EVERY receipt of the
 *    deposit it returns: a receipt whose account is missing is refused
 *    (DEPOSIT_GL_ACCOUNTS_MISSING), never dropped in silence.
 *  - The voucher of a return that the deposit of the appointment funded in
 *    full never credits the drawer of the till: no money ever left it.
 */

/** One allocation of a return, with the receipt the money came in through. */
function allocationOf(receipt: {
  postingState: string
  advanceAccountId: string | null
  method: string | null
  tenderAccountId: string | null
}, amount: bigint): DepositReturnAllocation {
  return {
    apply: { id: randomUUID(), kind: 'apply', postingState: 'not_applicable' } as unknown as DepositFact,
    receipt: {
      id: randomUUID(), kind: 'collect', currency: 'KWD', amount: '10.000', sequence: 1,
      ...receipt,
    } as unknown as DepositFact,
    amount,
  }
}

/** The company loses its bank account: the money of a receipt has nowhere to land. */
async function removeBankAccount(company: { tenantId: string; bank: string }) {
  await pg.query('UPDATE accounting_settings SET default_bank_account_id = NULL WHERE tenant_id = $1', [company.tenantId])
  await pg.query('DELETE FROM modes_of_payment WHERE tenant_id = $1', [company.tenantId])
  await pg.query('DELETE FROM chart_of_accounts WHERE id = $1', [company.bank])
}

/** The lines of a voucher of the ledger, as the ledger wrote them. */
async function voucherLines(voucherId: string) {
  const { rows } = await pg.query<{ account_id: string; debit: string; credit: string }>(
    'SELECT account_id, debit, credit FROM gl_entries WHERE voucher_id = $1 ORDER BY id',
    [voucherId])
  return rows.map(row => ({
    accountId: row.account_id,
    debit: Number(row.debit),
    credit: Number(row.credit),
  }))
}

/** A company that books its sales, with the accounts the voucher of a return needs. */
async function seedPostingCompany() {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const [income, receivable, fiscalYear] = [randomUUID(), randomUUID(), randomUUID()]
  await pg.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'4100','Sales Revenue','income','income_account','KWD'),
           ($3,$2,'1100','Accounts Receivable','asset','receivable','KWD')`,
  [income, company.tenantId, receivable])
  await pg.query(`INSERT INTO fiscal_years (id,tenant_id,name,start_date,end_date,is_closed)
    VALUES ($1,$2,'2020-2035','2020-01-01','2035-12-31',false)`, [fiscalYear, company.tenantId])
  await pg.query(`UPDATE accounting_settings SET default_income_account_id=$2, default_receivable_account_id=$3,
    current_fiscal_year_id=$4 WHERE tenant_id=$1`,
  [company.tenantId, income, receivable, fiscalYear])
  return { ...company, income, receivable, fiscalYear }
}

it('refuses a return whose receipt has no account when the company books its sales (P1-7)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  await removeBankAccount(a)
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const allocation = allocationOf({
    postingState: 'disabled', advanceAccountId: null, method: 'online', tenderAccountId: null,
  }, BigInt(2000))

  // The money of the customer is never dropped in silence: the writer is told
  // that it cannot be booked.
  await expect(withTenant(session, tx => depositReturnLegs(tx, a.tenantId, 'KWD', [allocation])))
    .rejects.toThrow('DEPOSIT_GL_ACCOUNTS_MISSING')
}, 60000)

it('keeps the legs it can build when the company books nothing (P1-7)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  await removeBankAccount(a)
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const allocation = allocationOf({
    postingState: 'disabled', advanceAccountId: null, method: 'online', tenderAccountId: null,
  }, BigInt(2000))

  // A company that books nothing keeps the rule of before: the leg without an
  // account is dropped, and nothing else changes.
  const legs = await withTenant(session, tx => depositReturnLegs(tx, a.tenantId, 'KWD', [allocation]))
  expect(legs).toEqual([])
}, 60000)

it('never credits the drawer of the till for the part of a return the deposit funded (P1-7)', async () => {
  const a = await seedPostingCompany()
  const saleId = randomUUID()

  await withoutTenant(tx => postSaleToGL(tx, a.tenantId, {
    saleId, invoiceNumber: 'R-1', saleDate: '2026-12-18',
    subtotal: '10.000', tax: '0.000', discount: '0.000', total: '10.000',
    amountPaid: '0.000', creditAmount: '0.000', costOfGoodsSold: '0.000',
    paymentMethod: 'cash', isReturn: true, refundMethod: 'cash',
    // The deposit of the appointment funded the whole return.
    refundAllocations: [{ accountId: a.advance, amount: '10.000' }],
  }))

  const lines = await voucherLines(saleId)
  // The money of the deposit goes back to the liability of the customer.
  expect(lines).toContainEqual({ accountId: a.advance, debit: 0, credit: 10 })
  // The drawer of the till is NOT credited: no money ever left it.
  expect(lines.some(line => line.accountId === a.cash)).toBe(false)
  // The voucher balances: the money of the sale is neither lost nor doubled.
  const debit = lines.reduce((sum, line) => sum + line.debit, 0)
  const credit = lines.reduce((sum, line) => sum + line.credit, 0)
  expect(debit).toBe(credit)
}, 60000)

it('still credits the drawer of the till for the part of a return no deposit funded (P1-7)', async () => {
  const a = await seedPostingCompany()
  const saleId = randomUUID()

  await withoutTenant(tx => postSaleToGL(tx, a.tenantId, {
    saleId, invoiceNumber: 'R-2', saleDate: '2026-12-18',
    subtotal: '10.000', tax: '0.000', discount: '0.000', total: '10.000',
    amountPaid: '0.000', creditAmount: '0.000', costOfGoodsSold: '0.000',
    paymentMethod: 'cash', isReturn: true, refundMethod: 'cash',
    // The deposit funded 4.000 of the return: the other 6.000 left the drawer
    // when the sale was paid, and it goes back to it.
    refundAllocations: [{ accountId: a.advance, amount: '4.000' }],
  }))

  const lines = await voucherLines(saleId)
  expect(lines).toContainEqual({ accountId: a.advance, debit: 0, credit: 4 })
  expect(lines).toContainEqual({ accountId: a.cash, debit: 0, credit: 6 })
  const debit = lines.reduce((sum, line) => sum + line.debit, 0)
  const credit = lines.reduce((sum, line) => sum + line.credit, 0)
  expect(debit).toBe(credit)
}, 60000)
