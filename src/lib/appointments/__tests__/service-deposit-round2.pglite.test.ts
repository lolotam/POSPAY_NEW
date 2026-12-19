/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { login, pg, request } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { prepareDepositCheckout } from '@/lib/appointments/deposits/checkout'
import { readDepositLiability } from '@/lib/appointments/deposits/liability'
import { appendDepositEvent } from '@/lib/appointments/deposits/posting'
import { depositReturnAllocations, readDepositReturnShare, restoreDepositOnReturn } from '@/lib/appointments/deposits/return'
import { withTenant } from '@/lib/db'
import { sales, serviceDeposits } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'

/**
 * A deposit of 2.000 that was collected in cash: the row is born empty, the
 * event of the collection carries the money, and the row is updated in the
 * same transaction.
 */
async function seedHeldDeposit(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
  advance: string
}, options: { amount?: string; posted?: boolean } = {}) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const amount = options.amount ?? '2.000'
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,
      advance_account_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',$4,'KWD',$5,$6,'staff','bank_transfer',$7,'receipt-1',$8,now(),$9)`,
    [collect, company.tenantId, depositId, amount, company.east, company.actor, company.bank,
      options.posted ? 'posted' : 'disabled', options.posted ? company.advance : null])
    await tx.query("UPDATE service_deposits SET collected=$3, state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east, amount])
  })
  return { depositId, collect }
}

it('keeps the reservation and the state of a deposit honest (P1-6)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-02' })
  const { depositId } = await seedHeldDeposit({ ...a, appointmentId: id })

  // An open request reserves the money of the deposit: the row carries the
  // reservation, even though no writer may change the column. The request and
  // the row of the deposit are written in ONE transaction: the row is the
  // projection of the facts, and the check of the commit refuses a
  // transaction that writes only a part of them (P4012).
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),'cancel','0.500','KWD',$4,$5,'Paid back','due')`,
    [randomUUID(), a.tenantId, depositId, a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  expect((await pg.query('SELECT refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ refund_reserved: '0.500' }])

  // The deposit may not go back to 'held' while the request is open: the
  // money is promised to the customer.
  await expect(pg.query("UPDATE service_deposits SET state='held' WHERE id=$1", [depositId]))
    .rejects.toThrow(/SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH/)

  // The money that was refunded is the projection of the events of the
  // deposit: a transaction that writes the event of the refund without the
  // row of the deposit is refused at the COMMIT (P4012).
  const refund = randomUUID()
  await expect(pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),'cancel','0.500','KWD',$4,$5,'Paid back','due')`,
    [refund, a.tenantId, depositId, a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,refund_id,
      source_event_id)
      SELECT $1,$2,2,gen_random_uuid(),'refund','0.500','KWD',$3,$4,'staff','bank_transfer',$5,'paid-back-1',
        'disabled',now(),$6,(SELECT id FROM service_deposit_events WHERE deposit_id=$2 AND kind='collect' LIMIT 1)`,
    [a.tenantId, depositId, a.east, a.actor, a.bank, refund])
  })).rejects.toThrow(/SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH/)
  // Nothing of the refused transaction was saved: the row of the deposit still
  // carries the truth of its events.
  expect((await pg.query('SELECT refunded, refund_reserved, state FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ refunded: '0.000', refund_reserved: '0.500', state: 'refund_due' }])
})

it('gives the money of the deposit back to the deposit when the sale is returned (P0-1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-03' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const collect = randomUUID()
  const approve = randomUUID()
  const adjust = randomUUID()
  const saleId = randomUUID()
  // The deposit was collected in two receipts: the first one was booked (the
  // liability of the customer exists), the second one never was.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,
      advance_account_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'posted',now(),$7)`,
    [collect, a.tenantId, depositId, a.east, a.actor, a.bank, a.advance])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}','not_applicable',now())`,
    [approve, a.tenantId, depositId, a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,approver_id,reason,
      posting_state,occurred_at,source_event_id)
      VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','6.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-2',
        $5,'Approved increase','disabled',now(),$7)`,
    [adjust, a.tenantId, depositId, a.east, a.actor, a.bank, approve])
    await tx.query("UPDATE service_deposits SET collected='8.000' WHERE id=$1", [depositId])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'R-1','8.000','8.000','8.000','completed')`,
    [saleId, a.tenantId, a.east, a.customer])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id,advance_account_id)
      VALUES ($1,$2,4,gen_random_uuid(),'apply','2.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$6,$7),
        ($1,$2,5,gen_random_uuid(),'apply','6.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$8,NULL)`,
    [a.tenantId, depositId, a.east, a.actor, saleId, collect, a.advance, adjust])
    await tx.query("UPDATE service_deposits SET state='settled' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const share = await withTenant(session, tx => readDepositReturnShare(tx, a.tenantId, saleId, {
    returnTotal: '8.000', saleTotal: '8.000', currency: 'KWD',
  }))
  // The whole return was paid for with the deposit.
  expect(share.share).toBe(BigInt(8000))
  // The share of the receipt that WAS booked goes back to the liability of
  // the customer, and the share of the receipt that was never booked goes
  // back to the account it came in through.
  const legs = await withTenant(session, tx => depositReturnAllocations(tx, a.tenantId, 'KWD', share.allocations))
  expect(legs).toEqual([
    { accountId: a.advance, amount: '2.000', posted: true },
    { accountId: a.bank, amount: '6.000', posted: false },
  ])
  const returnSale = randomUUID()
  await withTenant(session, async tx => {
    await tx.insert(sales).values({ id: returnSale, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: 'R-2', subtotal: '8.000', total: '8.000', paidAmount: '0.000', status: 'completed', isReturn: true })
    await restoreDepositOnReturn(tx, { tenantId: a.tenantId, deposit: share.deposit!, allocations: share.allocations,
      saleId: returnSale, branchId: a.east, actorId: a.actor, now: new Date(), currency: 'KWD' })
  })
  // The money is owed to the customer again, and the salon decides how it is
  // paid out: the deposit waits for the decision, and it never becomes
  // spendable money again.
  expect((await pg.query('SELECT state, applied, credited, refund_reserved FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ state: 'refund_due', applied: '0.000', credited: '0.000', refund_reserved: '8.000' }])
  expect((await pg.query('SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id=$1',
    [depositId])).rows).toEqual([{ purpose: 'return', amount: '8.000', state: 'due' }])
  // No money left the drawer: the return of the deposit is not a payout.
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund'",
    [depositId])).rows).toEqual([{ count: 0 }])
  const liability = await withTenant(session, tx => readDepositLiability(tx, share.deposit!))
  expect({ remaining: liability.remaining, free: liability.free }).toEqual({ remaining: BigInt(8000), free: BigInt(0) })
})

it('refuses a second invoice for an appointment whose deposit was already sold (P1-3)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-04' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const saleId = randomUUID()
  await pg.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
    VALUES ($1,$2,$3,$4,'S-1','8.000','8.000','8.000','completed')`, [saleId, a.tenantId, a.east, a.customer])
  const depositId = randomUUID()
  const collect = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'disabled',now())`,
    [collect, a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id)
      VALUES ($1,$2,2,gen_random_uuid(),'apply','2.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$6)`,
    [a.tenantId, depositId, a.east, a.actor, saleId, collect])
    await tx.query("UPDATE service_deposits SET state='settled' WHERE id=$1", [depositId])
  })
  expect((await pg.query('SELECT sale_id FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ sale_id: saleId }])
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const checkout = { appointment: { id, version: 1, depositVersion: 1 }, saleId: randomUUID(),
    actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '8.000',
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  await expect(withTenant(session, tx => prepareDepositCheckout(tx, session, COMPANY_SCOPE, checkout)))
    .rejects.toThrow('DEPOSIT_CHECKOUT_CHANGED')
})

it('books the payout of a deposit over the receipts that funded it (P0-2, P2-10)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-05' })
  const { depositId, collect } = await seedHeldDeposit({ ...a, appointmentId: id }, { amount: '8.000', posted: true })
  const refund = randomUUID()
  // The request of the money and the row of the deposit are written in ONE
  // transaction: the row is the projection of the facts (P4012).
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),'cancel','8.000','KWD',$4,$5,'Paid back','due')`,
    [refund, a.tenantId, depositId, a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  await withTenant(session, async tx => {
    await appendDepositEvent(tx, {
      id: randomUUID(), tenantId: a.tenantId, depositId, sequence: 2, operationId: randomUUID(),
      kind: 'refund', amount: '8.000', currency: 'KWD', branchId: a.east, actorId: a.actor, actorKind: 'staff',
      postingState: 'disabled', method: 'cash', refundId: refund, sourceEventId: collect,
      posOpeningEntryId: a.register.openingId, transferReference: null, occurredAt: new Date(),
    }, {
      appointmentId: id, customerId: a.customer, collectingBranchId: a.east, currentBookingBranchId: a.east,
      initiatorId: a.actor, purpose: 'cancel', status: 'confirmed', beforeLiability: '8.000',
      afterLiability: '0.000', destinationLastFour: '1234',
    }, {
      date: '2026-12-18', tenderAccountId: a.cash,
      allocations: [
        { accountId: a.advance, amount: '4.000', posted: true },
        { accountId: null, amount: '4.000', posted: false },
      ],
    })
    // The row of the deposit is written with the event that pays the money:
    // the row is the projection of the facts, and the check of the commit
    // refuses a transaction that writes only a part of them (P4012).
    await tx.update(serviceDeposits).set({ state: 'settled' })
      .where(eq(serviceDeposits.id, depositId))
  })
  // Only the money of the receipts that were booked is booked back: the money
  // of a receipt that was never booked carries no voucher, so there is
  // nothing to reverse for it and no liability is invented for it.
  expect((await pg.query('SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 ORDER BY debit DESC',
    [a.tenantId])).rows).toEqual([
    { account_id: a.advance, debit: '4.000', credit: '0.000' },
    { account_id: a.cash, debit: '0.000', credit: '4.000' },
  ])
  // The destination of the payout is masked with the bullets of the mask, and
  // never with the letters that a broken encoding would leave behind.
  const [audit] = (await pg.query<{ metadata: { maskedDestination: string | null } }>(
    "SELECT metadata FROM activity_logs WHERE tenant_id=$1 AND entity_type='service-deposit' ORDER BY created_at DESC LIMIT 1",
    [a.tenantId])).rows
  expect(audit.metadata.maskedDestination).toBe('••••1234')
})


it('lets the staff turn the money of a returned deposit into store credit (P0-1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-06' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const collect = randomUUID()
  const approve = randomUUID()
  const adjust = randomUUID()
  const saleId = randomUUID()
  // The deposit was collected in two receipts: the first one was booked (the
  // liability of the customer exists), the second one never was.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,
      advance_account_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'posted',now(),$7)`,
    [collect, a.tenantId, depositId, a.east, a.actor, a.bank, a.advance])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'approve','0','KWD',$4,$5,'staff',$5,'Approved increase','{}','not_applicable',now())`,
    [approve, a.tenantId, depositId, a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,approver_id,reason,
      posting_state,occurred_at,source_event_id)
      VALUES ($1,$2,$3,3,gen_random_uuid(),'adjust_in','6.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-2',
        $5,'Approved increase','disabled',now(),$7)`,
    [adjust, a.tenantId, depositId, a.east, a.actor, a.bank, approve])
    await tx.query("UPDATE service_deposits SET collected='8.000' WHERE id=$1", [depositId])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'C-1','8.000','8.000','8.000','completed')`,
    [saleId, a.tenantId, a.east, a.customer])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id,advance_account_id)
      VALUES ($1,$2,4,gen_random_uuid(),'apply','2.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$6,$7),
        ($1,$2,5,gen_random_uuid(),'apply','6.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$8,NULL)`,
    [a.tenantId, depositId, a.east, a.actor, saleId, collect, a.advance, adjust])
    await tx.query("UPDATE service_deposits SET state='settled' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const share = await withTenant(session, tx => readDepositReturnShare(tx, a.tenantId, saleId, {
    returnTotal: '8.000', saleTotal: '8.000', currency: 'KWD',
  }))
  const returnSale = randomUUID()
  await withTenant(session, async tx => {
    await tx.insert(sales).values({ id: returnSale, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: 'C-2', subtotal: '8.000', total: '8.000', paidAmount: '0.000', status: 'completed', isReturn: true })
    await restoreDepositOnReturn(tx, { tenantId: a.tenantId, deposit: share.deposit!, allocations: share.allocations,
      saleId: returnSale, branchId: a.east, actorId: a.actor, now: new Date(), currency: 'KWD' })
  })
  // The salon decides: the money of the returned deposit becomes the store
  // credit of the customer. It is never automatic.
  const [open] = (await pg.query<{ id: string }>(
    "SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND purpose='return'", [depositId])).rows
  const payout = Promise.resolve({ id, refundId: open.id })
  expect((await selectRefund(request('POST', { method: 'credit', amount: '8.000', version: 1 }, randomUUID()),
    { params: payout })).status).toBe(200)
  expect((await pg.query('SELECT method, state FROM service_deposit_refund_instructions WHERE refund_id=$1', [open.id])).rows)
    .toEqual([{ method: 'credit', state: 'selected' }])
  expect((await confirmRefund(request('POST', { version: 2, confirmed: true }, randomUUID()),
    { params: payout })).status).toBe(200)
  // The money of the deposit is the store credit of the customer.
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '8.000' }])
  expect((await pg.query('SELECT type, amount FROM customer_credit_transactions WHERE customer_id=$1 ORDER BY created_at',
    [a.customer])).rows).toEqual([{ type: 'add', amount: '8.000' }])
  // The money of the deposit reconciles: 8.000 collected = 8.000 credited.
  expect((await pg.query('SELECT collected, applied, refunded, credited, refund_reserved, state FROM service_deposits WHERE id=$1',
    [depositId])).rows).toEqual([{ collected: '8.000', applied: '0.000', refunded: '0.000', credited: '8.000',
    refund_reserved: '0.000', state: 'settled' }])
  // No money left the drawer: the store credit is not a payout.
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund'",
    [depositId])).rows).toEqual([{ count: 0 }])
  // Only the money of the receipt that was never booked is booked now: the
  // money of the receipt that WAS booked is the money of the liability of the
  // customer, and it never leaves it.
  expect((await pg.query('SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 ORDER BY debit DESC',
    [a.tenantId])).rows).toEqual([
    { account_id: a.bank, debit: '6.000', credit: '0.000' },
    { account_id: a.advance, debit: '0.000', credit: '6.000' },
  ])
})

it('never turns the money of a returned deposit into credit on its own (P0-1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-03-07' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const collect = randomUUID()
  const saleId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,
      currency,branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,
      advance_account_id)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'posted',now(),$7)`,
    [collect, a.tenantId, depositId, a.east, a.actor, a.bank, a.advance])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'N-1','2.000','2.000','2.000','completed')`,
    [saleId, a.tenantId, a.east, a.customer])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id,advance_account_id)
      VALUES ($1,$2,2,gen_random_uuid(),'apply','2.000','KWD',$3,$4,'staff','not_applicable',now(),$5,$6,$7)`,
    [a.tenantId, depositId, a.east, a.actor, saleId, collect, a.advance])
    await tx.query("UPDATE service_deposits SET state='settled' WHERE id=$1", [depositId])
  })
  const session = { user: { id: a.actor, tenantId: a.tenantId } }
  const share = await withTenant(session, tx => readDepositReturnShare(tx, a.tenantId, saleId, {
    returnTotal: '2.000', saleTotal: '2.000', currency: 'KWD',
  }))
  const returnSale = randomUUID()
  await withTenant(session, async tx => {
    await tx.insert(sales).values({ id: returnSale, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: 'N-2', subtotal: '2.000', total: '2.000', paidAmount: '0.000', status: 'completed', isReturn: true })
    await restoreDepositOnReturn(tx, { tenantId: a.tenantId, deposit: share.deposit!, allocations: share.allocations,
      saleId: returnSale, branchId: a.east, actorId: a.actor, now: new Date(), currency: 'KWD' })
  })
  // The money waits for the staff: it is not credited, and it is not paid out.
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '0.000' }])
  expect((await pg.query('SELECT state, credited, refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ state: 'refund_due', credited: '0.000', refund_reserved: '2.000' }])
  expect((await pg.query('SELECT count(*)::int AS count FROM customer_credit_transactions WHERE customer_id=$1',
    [a.customer])).rows).toEqual([{ count: 0 }])
  expect((await pg.query("SELECT count(*)::int AS count FROM service_deposit_events WHERE deposit_id=$1 AND kind IN ('refund','credit')",
    [depositId])).rows).toEqual([{ count: 0 }])
})
