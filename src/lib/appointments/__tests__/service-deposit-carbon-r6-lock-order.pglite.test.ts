/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { login, observedAccountLocks, pg, request } from '../booking/test-support/service-booking'
import { seedDepositCompany } from '../test-support/service-deposit'
import { reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { withTenant } from '@/lib/db'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { sales } from '@/lib/db/schema'
import { prepareDepositCheckout, finishDepositCheckout } from '../deposits/checkout'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'

/**
 * Station 4.11 (Carbon round 6, finding 3): a payout that is funded by more
 * than one receipt writes ONE voucher per receipt, so the accounts of the
 * ledger are taken ONCE, before the first voucher, in the order of their
 * identifiers (docs/pospay/LOCK_ORDER.md, slot 13).
 *
 * The payout used to write one voucher per receipt, and each voucher took
 * the accounts of its own receipt: the accounts were taken in the order of
 * the RECEIPTS, and a writer that took them in the order of their identifiers
 * met them on two rows in the opposite order (40P01).
 *
 * The test watches the SQL the real writer sends to the database: the first
 * statement that takes the accounts of the ledger takes EVERY account of the
 * payout, ordered by identifier. The receipts of the deposit are in the
 * opposite order of their accounts: the receipt that was written FIRST
 * carries the account with the HIGHER identifier.
 */

type Company = Awaited<ReturnType<typeof seedDepositCompany>>

/** The accounts a lock statement takes, in the order the database takes them. */
function accountsOf(statement: { text: string; params: unknown[] }): string[] {
  const list = /id IN \(([^)]*)\)/i.exec(statement.text)
  const placeholders = list ? [...list[1].matchAll(/\$(\d+)/g)].map(match => Number(match[1])) : []
  return placeholders.map(index => String(statement.params[index - 1])).sort()
}

/** The first pass takes every account in the order of its identifier. */
function expectSingleAscendingPass(accounts: readonly [string, string, string]) {
  const expected = [...accounts].sort()
  expect(observedAccountLocks.length).toBeGreaterThanOrEqual(1)
  expect(observedAccountLocks[0].text).toMatch(/ORDER BY id/i)
  expect(accountsOf(observedAccountLocks[0])).toEqual(expected)
  const firstPass = new Set(expected)
  for (const statement of observedAccountLocks.slice(1)) {
    expect(accountsOf(statement).every(id => firstPass.has(id))).toBe(true)
  }
}

/**
 * The ledger of the company with two advances accounts the test knows and one
 * account of the tender. The identifier of the account of the FIRST receipt is
 * HIGHER than the identifier of the account of the SECOND receipt.
 */
async function seedAccounts(company: Company, accounts: {
  low: string; high: string; tender: string; tenderType: 'bank' | 'cash'
}) {
  const kind = accounts.tenderType === 'cash' ? 'cash' : 'bank'
  const label = accounts.tenderType === 'cash' ? 'Drawer' : 'Payout Bank'
  await pg.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$4,'2100','Advances Low','liability','payable','KWD'),
           ($2,$4,'2110','Advances High','liability','payable','KWD'),
           ($3,$4,'1120',$5,'asset',$6,'KWD')`,
  [accounts.low, accounts.high, accounts.tender, company.tenantId, label, kind])
  await pg.query("UPDATE modes_of_payment SET default_account_id=$2 WHERE tenant_id=$1 AND method_key='bank_transfer'",
    [company.tenantId, accounts.tender])
  await pg.query('UPDATE accounting_settings SET default_cash_account_id=$2, default_bank_account_id=$2, auto_post_sales=true'
    + ' WHERE tenant_id=$1', [company.tenantId, accounts.tender])
}

/**
 * A deposit of 3.000 funded by TWO posted receipts (1.000 then 2.000) whose
 * advances accounts are HIGH then LOW, with one open request of the whole
 * money of the customer.
 */
async function seedRefundDeposit(company: Company, appointmentId: string, accounts: {
  low: string; high: string; tender: string
}) {
  const depositId = randomUUID()
  const refundId = randomUUID()
  const [first, approval, second] = [randomUUID(), randomUUID(), randomUUID()]
  await pg.transaction(async tx => {
    await tx.query("INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,"
      + "agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,3,'KWD','awaiting',$5)",
    [depositId, company.tenantId, appointmentId, company.customer, company.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,advance_account_id,transfer_reference,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','1.000','KWD',$4,$5,'staff','bank_transfer',$6,$7,'receipt-1',"
      + "'posted',now())", [first, company.tenantId, depositId, company.east, company.actor, accounts.tender, accounts.high])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}'::jsonb,"
      + "'not_applicable',now())", [approval, company.tenantId, depositId, company.east, company.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,advance_account_id,transfer_reference,posting_state,"
      + "occurred_at,source_event_id,approver_id,reason)"
      + " VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','2.000','KWD',$4,$5,'staff','bank_transfer',$6,$7,'receipt-2',"
      + "'posted',now(),$8,$5,'Approved increase')",
    [second, company.tenantId, depositId, company.east, company.actor, accounts.tender, accounts.low, approval])
    await tx.query("UPDATE service_deposits SET collected='3.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),'adjustment','3.000','KWD',$4,$5,$5,
      'Approved decrease','due')`, [refundId, company.tenantId, depositId, company.east, company.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  return { depositId, refundId, receipts: [first, second] as const }
}

it('takes the accounts of a multi-receipt refund payout in the order of their identifiers (finding 3)', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const [LOW, HIGH, TENDER] = [
    '00000000-0000-4000-8000-000000001001',
    '00000000-0000-4000-8000-000000001002',
    '00000000-0000-4000-8000-000000001003',
  ]
  await seedAccounts(company, { low: LOW, high: HIGH, tender: TENDER, tenderType: 'bank' })
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, { day: '2099-01-02' })
  const { depositId, refundId, receipts } = await seedRefundDeposit(company, appointmentId, {
    low: LOW, high: HIGH, tender: TENDER,
  })
  login(company)
  const params = Promise.resolve({ id: appointmentId, refundId })
  expect((await selectRefund(request('POST', { version: 1, method: 'bank_transfer', amount: '3.000',
    destination: 'GB82WEST12345698765432' }, randomUUID()), { params })).status).toBe(200)
  observedAccountLocks.splice(0)
  expect((await confirmRefund(request('POST', { version: 2, reference: 'TRF-2026-001', confirmed: true },
    randomUUID()), { params })).status).toBe(200)
  expectSingleAscendingPass([LOW, HIGH, TENDER])
  // ONE voucher per receipt, every one balanced: the liability of the receipt
  // it came from is debited against the account of the payout.
  const events = (await pg.query<{ id: string; source_event_id: string; amount: string }>(
    "SELECT id, source_event_id, amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence",
    [depositId])).rows
  expect(events.map(event => [event.source_event_id, event.amount])).toEqual([
    [receipts[0], '1.000'],
    [receipts[1], '2.000'],
  ])
  const legs = (await pg.query<{ voucher_id: string; account_id: string; debit: string; credit: string }>(
    'SELECT voucher_id, account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 ORDER BY voucher_id, account_id',
    [company.tenantId])).rows
  expect(legs).toHaveLength(4)
  for (const event of events) {
    const voucher = legs.filter(leg => leg.voucher_id === event.id)
    expect(voucher).toHaveLength(2)
    expect(voucher.reduce((sum, leg) => sum + Number(leg.debit), 0)).toBe(Number(event.amount))
    expect(voucher.reduce((sum, leg) => sum + Number(leg.credit), 0)).toBe(Number(event.amount))
  }
  expect(legs.find(leg => leg.account_id === HIGH && leg.voucher_id === events[0].id)).toMatchObject({
    debit: '1.000', credit: '0.000',
  })
  expect(legs.find(leg => leg.account_id === LOW && leg.voucher_id === events[1].id)).toMatchObject({
    debit: '2.000', credit: '0.000',
  })
}, 120000)

it('takes the accounts of a cash excess of a 0.000 bill in the order of their identifiers (finding 3)', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const [LOW, HIGH, TENDER] = [
    '00000000-0000-4000-8000-000000002001',
    '00000000-0000-4000-8000-000000002002',
    '00000000-0000-4000-8000-000000002003',
  ]
  await seedAccounts(company, { low: LOW, high: HIGH, tender: TENDER, tenderType: 'cash' })
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), company, appointmentId)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [appointmentId])
  const depositId = randomUUID()
  const [first, approval, second] = [randomUUID(), randomUUID(), randomUUID()]
  // TWO posted receipts of 1.000 and 2.000: the first carries the account with
  // the HIGHER identifier, the second carries the lower one.
  await pg.transaction(async tx => {
    await tx.query("INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,"
      + "agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,3,'KWD','awaiting',$5)",
    [depositId, company.tenantId, appointmentId, company.customer, company.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,advance_account_id,transfer_reference,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','1.000','KWD',$4,$5,'staff','bank_transfer',$6,$7,'receipt-1',"
      + "'posted',now())", [first, company.tenantId, depositId, company.east, company.actor, TENDER, HIGH])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}'::jsonb,"
      + "'not_applicable',now())", [approval, company.tenantId, depositId, company.east, company.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,advance_account_id,transfer_reference,posting_state,"
      + "occurred_at,source_event_id,approver_id,reason)"
      + " VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','2.000','KWD',$4,$5,'staff','bank_transfer',$6,$7,'receipt-2',"
      + "'posted',now(),$8,$5,'Approved increase')",
    [second, company.tenantId, depositId, company.east, company.actor, TENDER, LOW, approval])
    await tx.query("UPDATE service_deposits SET collected='3.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
  })
  const saleId = randomUUID()
  const sessionOf = { user: { id: company.actor, tenantId: company.tenantId } }
  const checkout = {
    appointment: { id: appointmentId, version: 1, depositVersion: 1, excess: { method: 'cash' as const, amount: '3.000' } },
    saleId, actorId: company.actor, branchId: company.east, customerId: company.customer, currency: 'KWD', bill: '0.000',
    lines: [{ itemId: company.item, quantity: 1, performers: [{ userId: company.staff, shareBps: 10000 }] }],
  }
  observedAccountLocks.splice(0)
  await withTenant(sessionOf, async tx => {
    const plan = await prepareDepositCheckout(tx, sessionOf, COMPANY_SCOPE, checkout)
    await tx.insert(sales).values({ id: saleId, tenantId: company.tenantId, customerId: company.customer,
      branchId: company.east, invoiceNo: randomUUID(), subtotal: '0.000', total: '0.000', paidAmount: '0.000',
      status: 'completed' })
    const result = await finishDepositCheckout(tx, plan, sessionOf, COMPANY_SCOPE, {
      actorId: company.actor, saleId, openingId: company.register.openingId, method: 'cash', usedStoreCredit: false,
    })
    expect(result?.refundDue).toBe(false)
  })
  expectSingleAscendingPass([LOW, HIGH, TENDER])
  const events = (await pg.query<{ id: string; source_event_id: string; amount: string }>(
    "SELECT id, source_event_id, amount FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund' ORDER BY sequence",
    [depositId])).rows
  expect(events.map(event => [event.source_event_id, event.amount])).toEqual([
    [first, '1.000'],
    [second, '2.000'],
  ])
  const legs = (await pg.query<{ voucher_id: string; account_id: string; debit: string; credit: string }>(
    'SELECT voucher_id, account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 ORDER BY voucher_id, account_id',
    [company.tenantId])).rows
  expect(legs).toHaveLength(4)
  for (const event of events) {
    const voucher = legs.filter(leg => leg.voucher_id === event.id)
    expect(voucher).toHaveLength(2)
    expect(voucher.reduce((sum, leg) => sum + Number(leg.debit), 0)).toBe(Number(event.amount))
    expect(voucher.reduce((sum, leg) => sum + Number(leg.credit), 0)).toBe(Number(event.amount))
  }
  expect(legs.find(leg => leg.account_id === HIGH && leg.voucher_id === events[0].id)).toMatchObject({
    debit: '1.000', credit: '0.000',
  })
  expect(legs.find(leg => leg.account_id === LOW && leg.voucher_id === events[1].id)).toMatchObject({
    debit: '2.000', credit: '0.000',
  })
}, 120000)
