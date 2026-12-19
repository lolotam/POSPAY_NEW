/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { login, observedAccountLocks, pg, request } from '../booking/test-support/service-booking'
import { seedDepositCompany } from '../test-support/service-deposit'
import { reserveFixture } from '../booking/test-support/fixtures'
import { POST as status } from '@/app/api/service-appointments/[id]/status/route'
import { POST as disposition } from '@/app/api/service-appointments/[id]/deposit/disposition/route'

/**
 * Station 4.11 (Carbon round 5, finding 6): the credit of a no-show is ONE
 * voucher of the ledger, so every account of the ledger is locked ONCE.
 *
 * The credit used to be written as ONE voucher per receipt: the accounts of
 * the ledger were then taken in the order of the RECEIPTS, and a writer that
 * took them in the order of their IDENTIFIERS met it on two rows in the
 * opposite order (40P01). The accounts of the ledger are slot 13 of the order
 * of the locks (docs/pospay/LOCK_ORDER.md): they are taken in the order of
 * their identifiers.
 *
 * The test watches the SQL the real writer sends to the database: the accounts
 * of the credit are taken by ONE statement, and that statement orders them by
 * their identifier. The receipts of the deposit are NOT in the order of their
 * identifiers, so a credit that took the accounts in the order of the receipts
 * would take them in the opposite order.
 */

/** The account of the SECOND receipt: its identifier is the lowest. */
const ACCOUNT_LOW = '00000000-0000-4000-8000-000000000001'
/** The account of the FIRST receipt: its identifier is the higher of the two. */
const ACCOUNT_HIGH = '00000000-0000-4000-8000-000000000002'
/** The account of the store credit of the customer: the target of the voucher. */
const ACCOUNT_ADVANCE = '00000000-0000-4000-8000-000000000003'

/**
 * The accounts a lock statement takes, in the order the database takes them:
 * the statement orders the rows by their identifier, and the identifier of a
 * row of the ledger is its uuid.
 */
function accountsOf(statement: { text: string; params: unknown[] }): string[] {
  const list = /id IN \(([^)]*)\)/i.exec(statement.text)
  const placeholders = list ? [...list[1].matchAll(/\$(\d+)/g)].map(match => Number(match[1])) : []
  return placeholders.map(index => String(statement.params[index - 1])).sort()
}

it('takes the accounts of the ledger in the order of their identifiers when the credit of a no-show funds two receipts (finding 6)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  login(a)
  // The accounts of the ledger of this company have identifiers the test
  // knows, and the receipt that was written FIRST carries the account with the
  // HIGHER identifier: the order of the receipts is not the order of the
  // identifiers of their accounts.
  await pg.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'3100','Bank of the second receipt','asset','bank','KWD'),
           ($3,$2,'3110','Bank of the first receipt','asset','bank','KWD'),
           ($4,$2,'2000','Customer Advances','liability','payable','KWD')`,
  [ACCOUNT_LOW, a.tenantId, ACCOUNT_HIGH, ACCOUNT_ADVANCE])
  await pg.query('UPDATE accounting_settings SET default_advance_received_account_id=$2, auto_post_sales=true'
    + ' WHERE tenant_id=$1', [a.tenantId, ACCOUNT_ADVANCE])
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-04' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  const [first, approval, second] = [randomUUID(), randomUUID(), randomUUID()]
  // TWO receipts of the deposit: the money of both of them becomes the store
  // credit of the customer, and neither of them was ever booked.
  await pg.transaction(async tx => {
    await tx.query("INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,"
      + "agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)",
    [deposit, a.tenantId, id, a.customer, a.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','1.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',"
      + "'disabled',now())", [first, a.tenantId, deposit, a.east, a.actor, ACCOUNT_HIGH])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)"
      + " VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}'::jsonb,"
      + "'not_applicable',now())", [approval, a.tenantId, deposit, a.east, a.actor])
    await tx.query("INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,"
      + "branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,approver_id,reason,posting_state,"
      + "occurred_at,source_event_id)"
      + " VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','1.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-2',$5,"
      + "'Approved increase','disabled',now(),$7)",
    [second, a.tenantId, deposit, a.east, a.actor, ACCOUNT_LOW, approval])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [deposit, a.east])
  })
  // The visit is missed, and the money that is left becomes the store credit
  // of the customer.
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  const [current] = (await pg.query<{ version: number }>('SELECT version FROM service_deposits WHERE id=$1', [deposit])).rows
  observedAccountLocks.splice(0)
  expect((await disposition(request('POST', { method: 'credit', expectedAppointmentVersion: 2,
    expectedDepositVersion: current.version, amount: '2.000' }, randomUUID()), { params })).status).toBe(200)
  // ONE statement took the accounts of the ledger, and it ordered them by
  // their identifier: the accounts of the credit are locked in the order of
  // the identifiers, and NOT in the order of the receipts.
  expect(observedAccountLocks).toHaveLength(1)
  expect(observedAccountLocks[0].text).toMatch(/ORDER BY id/i)
  expect(observedAccountLocks.flatMap(accountsOf)).toEqual([ACCOUNT_LOW, ACCOUNT_HIGH, ACCOUNT_ADVANCE])
  // The ledger carries ONE voucher of three legs, and ONE credit of the customer.
  expect((await pg.query('SELECT DISTINCT voucher_id FROM gl_entries WHERE tenant_id=$1', [a.tenantId])).rows)
    .toHaveLength(1)
  expect((await pg.query('SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 ORDER BY account_id',
    [a.tenantId])).rows).toEqual([
    { account_id: ACCOUNT_LOW, debit: '1.000', credit: '0.000' },
    { account_id: ACCOUNT_HIGH, debit: '1.000', credit: '0.000' },
    { account_id: ACCOUNT_ADVANCE, debit: '0.000', credit: '2.000' },
  ])
  expect((await pg.query('SELECT count(*)::int AS count FROM customer_credit_transactions WHERE customer_id=$1',
    [a.customer])).rows).toEqual([{ count: 1 }])
}, 60000)
