/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { prepareDepositCheckout, planDepositCheckoutPosting } from '@/lib/appointments/deposits/checkout'
import { planGLPosting } from '@/lib/accounting/gl'
import { withTenant } from '@/lib/db'

// The plan of the locks of the accounts of the ledger is observed, not the
// locks themselves: the accounts that a payout writes are declared before
// the first write of the transaction.
jest.mock('@/lib/accounting/gl', () => ({
  ...jest.requireActual('@/lib/accounting/gl'),
  planGLPosting: jest.fn(),
}))

it('locks the advance accounts of the receipts that fund the excess (P1-7)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const plan = planGLPosting as unknown as jest.Mock
  plan.mockClear()
  await withTenant(session, tx => planDepositCheckoutPosting(tx, a.tenantId, {
    allocations: [], sources: [{ event: { advanceAccountId: a.advance } }],
  }, 'cash', 'KWD', []))
  const accounts = plan.mock.calls.at(-1)?.[1].accountIds ?? []
  // The account of the receipt that funds the excess is locked with the
  // account of the drawer: a payout and a collection of another branch lock
  // the same accounts in the same order, and never in the opposite one.
  expect(accounts).toContain(a.cash)
  expect(accounts).toContain(a.advance)
})

it('locks the collection accounts of the receipts that were never booked when the excess becomes a credit (P1-7)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const plan = planGLPosting as unknown as jest.Mock
  plan.mockClear()
  await withTenant(session, tx => planDepositCheckoutPosting(tx, a.tenantId, {
    allocations: [],
    sources: [
      // A receipt that WAS booked: the liability of the customer.
      { event: { advanceAccountId: a.advance, postingState: 'posted', method: 'bank_transfer', tenderAccountId: a.bank } },
      // A receipt that was NEVER booked: the money of the bank is booked now,
      // on the account it came in through.
      { event: { advanceAccountId: null, postingState: 'disabled', method: 'bank_transfer', tenderAccountId: a.bank } },
    ],
  }, 'credit', 'KWD', []))
  const accounts = plan.mock.calls.at(-1)?.[1].accountIds ?? []
  // The account of the receipt that was never booked is written by the voucher
  // of the credit, so it is taken with the accounts of the voucher of the
  // sale: every account of the ledger is locked once, in the order of its
  // identifier (docs/pospay/LOCK_ORDER.md).
  expect(accounts).toContain(a.bank)
  expect(accounts).toContain(a.advance)
})

it('offers the methods of the payment link only when a receipt of the link funds the excess (P1-8)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-08' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const attempt = randomUUID()
  const link = randomUUID()
  const cash = randomUUID()
  const approve = randomUUID()
  // The customer paid 2.000 through the payment link and the manager collected 5.000 more in cash.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,7,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO gateway_transactions (id,tenant_id,owner_scope,provider,connection_id,order_ref,
      amount,currency,period_months,deposit_id,deposit_branch_id,deposit_expires_at)
      VALUES ($1,$2,'tenant','tap','fixture',$1::uuid::text,2,'KWD',NULL,$3,$4,now()+interval '1 hour')`,
    [attempt, a.tenantId, depositId, a.east])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,posting_state,occurred_at,advance_account_id,
      gateway_transaction_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','online',$6,'posted',now(),$7,$8)`,
    [link, a.tenantId, depositId, a.east, a.actor, a.bank, a.advance, attempt])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}','not_applicable',now())`,
    [approve, a.tenantId, depositId, a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,pos_opening_entry_id,approver_id,reason,
      posting_state,occurred_at,source_event_id,advance_account_id)
      VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','5.000','KWD',$4,$5,'staff','cash',$6,$7,$5,'Approved increase',
        'posted',now(),$8,$9)`,
    [cash, a.tenantId, depositId, a.east, a.actor, a.cash, a.register.openingId, approve, a.advance])
    await tx.query("UPDATE service_deposits SET collected='7.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const checkout = { appointment: { id, version: 1, depositVersion: 1 }, saleId: randomUUID(),
    actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '3.000',
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  // The bill takes the receipt of the link first, so the excess is funded by
  // the receipt of the drawer: the methods of the link are not offered for
  // money that never came through the link.
  await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, {
    ...checkout, appointment: { ...checkout.appointment,
      excess: { method: 'bank_transfer' as const, amount: '4.000' } } })))
    .rejects.toThrow('DEPOSIT_EXCESS_METHOD')
  const plan = await withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, {
    ...checkout, appointment: { ...checkout.appointment,
      excess: { method: 'cash' as const, amount: '4.000' } } }))
  expect(plan.plan.excess).toBe(BigInt(4000))
})
