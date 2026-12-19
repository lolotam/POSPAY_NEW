/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { withTenant } from '@/lib/db'
import { serviceDepositEvents, serviceDepositRefundInstructions, serviceDepositRefunds, serviceDeposits } from '@/lib/db/schema'
import { readDepositBankMode } from '@/lib/accounting/modes-of-payment'
import { convertDepositCredit } from '@/lib/appointments/deposits/credit'
import { readSaleDepositReturnBasis } from '@/lib/appointments/deposits/return'
import { finishDepositCheckout, prepareDepositCheckout } from '@/lib/appointments/deposits/checkout'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { sales } from '@/lib/db/schema'

/**
 * Station 4.11 (Carbon round 4): the guards of the database and the writes
 * that they protect.
 *
 *   #2  A refused instruction needs a request that replaces it, in the same
 *       transaction, and a deposit that was applied on a sale never goes back
 *       to 'held'.
 *   #4  A credit whose receipt has no account is refused, never dropped.
 *   #7  The excess of a sale whose deposit already carries an open
 *       instruction waits in a request: the sale never fails with 23505.
 *   #8  The money of a deposit lands on an account of its own currency.
 */

const session = (company: { tenantId: string; actor: string }) => ({
  user: { id: company.actor, tenantId: company.tenantId },
})

/** The message of the error and of the errors it wraps. */
function errorText(error: unknown): string {
  const seen = new Set<unknown>()
  const parts: string[] = []
  let current: unknown = error
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const message = (current as { message?: unknown }).message
    if (typeof message === 'string') parts.push(message)
    current = (current as { cause?: unknown }).cause
  }
  return parts.join(' | ')
}

/** The write of the database is refused with the code the rules name. */
async function expectRefusal(write: Promise<unknown>, pattern: RegExp) {
  let text = ''
  try {
    await write
  } catch (error) {
    text = errorText(error)
  }
  expect(text).toMatch(pattern)
}

/**
 * A deposit of 2.000 that was collected, with a request of the money that
 * waits for the decision of the staff and an instruction that names the way
 * the money would leave the salon.
 */
async function seedDepositWithInstruction(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
}) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const refundId = randomUUID()
  const instructionId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'disabled',now())`,
    [collect, company.tenantId, depositId, company.east, company.actor, company.bank])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),'cancel','2.000','KWD',$4,$5,
      'Paid back','due')`,
    [refundId, company.tenantId, depositId, company.east, company.actor])
    await tx.query(`INSERT INTO service_deposit_refund_instructions (id,tenant_id,deposit_id,refund_id,branch_id,selected_by,method)
      VALUES ($1,$2,$3,$4,$5,$6,'cash')`,
    [instructionId, company.tenantId, depositId, refundId, company.east, company.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  return { depositId, collect, refundId, instructionId }
}

it('never lets a writer refuse an instruction without a request that replaces it (finding 2)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-06-01' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId, instructionId } = await seedDepositWithInstruction({ ...a, appointmentId: id })

  // A writer with the privileges of the application may not refuse the
  // instruction and drop the request of the money with it: the reservation of
  // the deposit would go down, and the money of the customer could be settled
  // (or turned into the store credit of the customer) while it is still owed.
  await expectRefusal(withTenant(session(a), tx => tx.update(serviceDepositRefundInstructions).set({
    state: 'rejected', evidence: 'no payout', version: 3,
  }).where(and(eq(serviceDepositRefundInstructions.tenantId, a.tenantId),
    eq(serviceDepositRefundInstructions.id, instructionId)))),
  /SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID/)
  expect((await pg.query('SELECT state FROM service_deposit_refund_instructions WHERE id=$1', [instructionId])).rows)
    .toEqual([{ state: 'selected' }])
  expect((await pg.query('SELECT state, refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ state: 'refund_due', refund_reserved: '2.000' }])
}, 60000)

it('lets the staff refuse an instruction when the request that replaces it is written (finding 2)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-06-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId, instructionId, refundId } = await seedDepositWithInstruction({ ...a, appointmentId: id })

  // The request that replaces the refused one is written in the SAME
  // transaction: the money of the customer keeps a request.
  await withTenant(session(a), async tx => {
    await tx.insert(serviceDepositRefunds).values({
      tenantId: a.tenantId, depositId, operationId: randomUUID(), purpose: 'cancel', amount: '2.000',
      currency: 'KWD', branchId: a.east, requestedBy: a.actor, reason: 'Verified nonpayment', state: 'due',
      // Station 4.11 (Carbon round 5, finding 5): the request that replaces
      // the refused one NAMES it, so the database can refuse a writer that
      // refuses two payouts with a single replacement.
      replacesRefundId: refundId,
    })
    await tx.update(serviceDepositRefundInstructions).set({
      state: 'rejected', evidence: 'no payout', version: 3,
    }).where(and(eq(serviceDepositRefundInstructions.tenantId, a.tenantId),
      eq(serviceDepositRefundInstructions.id, instructionId)))
  })
  expect((await pg.query('SELECT state FROM service_deposit_refund_instructions WHERE id=$1', [instructionId])).rows)
    .toEqual([{ state: 'rejected' }])
  // The money is still owed: the replacement request holds it.
  expect((await pg.query('SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1 AND state=$2',
    [depositId, 'due'])).rows).toEqual([{ count: 2 }])
  expect((await pg.query('SELECT state, refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ state: 'refund_due', refund_reserved: '2.000' }])
  expect((await pg.query('SELECT id FROM service_deposit_refunds WHERE id=$1', [refundId])).rows).toHaveLength(1)
}, 60000)

it('never sends a deposit that was applied on a sale back to held (finding 2)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-06-03' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const depositId = randomUUID()
  const collect = randomUUID()
  const applyId = randomUUID()
  const refundId = randomUUID()
  const saleId = randomUUID()
  // The collection of the money of the deposit.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1','disabled',now())`,
    [collect, a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  // The sale took the money of the deposit.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'S-2','2.000','2.000','2.000','completed')`,
    [saleId, a.tenantId, a.east, a.customer])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'apply','2.000','KWD',$4,$5,'staff','not_applicable',now(),$6,$7)`,
    [applyId, a.tenantId, depositId, a.east, a.actor, saleId, collect])
    await tx.query("UPDATE service_deposits SET applied='2.000', state='settled' WHERE id=$1", [depositId])
  })
  // The sale was returned: the money of the customer is owed again.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,source_event_id)
      VALUES ($1,$2,3,gen_random_uuid(),'unapply','2.000','KWD',$3,$4,'staff','not_applicable',now(),$5)`,
    [a.tenantId, depositId, a.east, a.actor, applyId])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,$4,'return','2.000','KWD',$5,$6,
      'The sale the deposit paid for was returned','due')`,
    [refundId, a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  // The deposit was applied on a sale: the row carries the sale.
  expect((await pg.query('SELECT sale_id, state, refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ sale_id: saleId, state: 'refund_due', refund_reserved: '2.000' }])

  // The payout of the money: the deposit may NOT go back to 'held' when it
  // was applied on a sale. The appointment was consumed by the sale and the
  // money of the customer is owed to the customer.
  await expectRefusal(withTenant(session(a), async tx => {
    await tx.insert(serviceDepositEvents).values({
      id: randomUUID(), tenantId: a.tenantId, depositId, sequence: 4, operationId: randomUUID(), kind: 'refund',
      amount: '2.000', currency: 'KWD', branchId: a.east, actorId: a.actor, actorKind: 'staff', method: 'bank_transfer',
      tenderAccountId: a.bank, transferReference: 'payout-proof', postingState: 'disabled', occurredAt: new Date(),
      refundId, sourceEventId: collect,
    })
    await tx.update(serviceDeposits).set({ state: 'held', version: 2 })
      .where(and(eq(serviceDeposits.tenantId, a.tenantId), eq(serviceDeposits.id, depositId)))
  }), /SERVICE_DEPOSIT_STATE_TRANSITION_INVALID/)
}, 60000)

it('tells the screen of the return the money the deposit applied before the returns took it back (finding 1)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-06-05' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const depositId = randomUUID()
  const collect = randomUUID()
  const applyId = randomUUID()
  const saleId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','3.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1','disabled',now())`,
    [collect, a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected='3.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
    await tx.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
      VALUES ($1,$2,$3,$4,'S-3','3.000','3.000','3.000','completed')`, [saleId, a.tenantId, a.east, a.customer])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'apply','3.000','KWD',$4,$5,'staff','not_applicable',now(),$6,$7)`,
    [applyId, a.tenantId, depositId, a.east, a.actor, saleId, collect])
    await tx.query("UPDATE service_deposits SET applied='3.000', state='settled' WHERE id=$1", [depositId])
  })
  // The screen and the server read the SAME numbers: the money the deposit
  // applied before the returns took it back.
  expect(await withTenant(session(a), tx => readSaleDepositReturnBasis(tx, a.tenantId, saleId, 'KWD')))
    .toEqual({ grossApplied: '3.000', netApplied: '3.000', priorUnapplied: '0.000' })

  // A return of 1.000 took a third of the deposit back.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,source_event_id)
      VALUES ($1,$2,3,gen_random_uuid(),'unapply','1.000','KWD',$3,$4,'staff','not_applicable',now(),$5)`,
    [a.tenantId, depositId, a.east, a.actor, applyId])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,$4,'return','1.000','KWD',$5,$6,
      'The sale the deposit paid for was returned','due')`,
    [randomUUID(), a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  expect(await withTenant(session(a), tx => readSaleDepositReturnBasis(tx, a.tenantId, saleId, 'KWD')))
    .toEqual({ grossApplied: '3.000', netApplied: '2.000', priorUnapplied: '1.000' })
}, 60000)

it('refuses a credit whose receipt has no account when the company books its sales (finding 4)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const depositId = randomUUID()

  // The money of the customer is never dropped in silence: the writer is told
  // that it cannot be booked.
  await expect(withTenant(session(a), tx => convertDepositCredit(tx, {
    tenantId: a.tenantId, customerId: a.customer, sourceId: depositId, actorId: a.actor,
    eventId: randomUUID(), amount: '5.000', currency: 'KWD', date: '2026-12-20',
    allocations: [{ accountId: null, amount: '5.000', posted: false }],
  }))).rejects.toThrow('DEPOSIT_GL_ACCOUNTS_MISSING')

  // No money left the deposit and no credit was written to the customer.
  expect((await pg.query('SELECT count(*)::int AS count FROM customer_credit_transactions WHERE reference_id=$1',
    [depositId])).rows).toEqual([{ count: 0 }])
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '0.000' }])
}, 60000)

it('never reserves a bank account of another currency for the money of a deposit (finding 8)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const usd = randomUUID()
  await pg.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'1020','USD Bank','asset','bank','USD')`, [usd, a.tenantId])
  await pg.query("UPDATE modes_of_payment SET default_account_id=$2 WHERE tenant_id=$1 AND method_key='bank_transfer'",
    [a.tenantId, usd])

  // Without the currency of the money, the account of another currency is
  // taken: the mode of payment points at it.
  expect(await withTenant(session(a), tx => readDepositBankMode(tx, a.tenantId, 'bank_transfer'))).toBe(usd)
  // With the currency of the deposit, the money of the deposit never lands on
  // an account of another currency.
  expect(await withTenant(session(a), tx => readDepositBankMode(tx, a.tenantId, 'bank_transfer', false, 'KWD')))
    .toBeNull()
}, 60000)

it('leaves the excess of a sale in a request when the deposit already carries an open instruction (finding 7)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-06-04' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  const depositId = randomUUID()
  const instructionId = randomUUID()
  const adjustmentId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect','2.000','KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1','disabled',now())`,
    [a.tenantId, depositId, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
    // The manager already opened a request of 0.500 and chose how it is paid
    // out: the deposit carries an OPEN instruction.
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$4,'adjustment','0.500','KWD',$5,$6,$6,
      'Approved partial refund','due')`, [adjustmentId, a.tenantId, depositId, randomUUID(), a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_refund_instructions (id,tenant_id,deposit_id,refund_id,branch_id,selected_by,method)
      VALUES ($1,$2,$3,$4,$5,$6,'cash')`, [instructionId, a.tenantId, depositId, adjustmentId, a.east, a.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })

  const saleId = randomUUID()
  const sessionOf = { user: { id: a.actor, tenantId: a.tenantId } }
  const checkout = { appointment: { id, version: 1, depositVersion: 1, excess: { amount: '0.500', method: 'cash' as const } },
    saleId, actorId: a.actor, branchId: a.east, customerId: a.customer, currency: 'KWD', bill: '1.000',
    lines: [{ itemId: a.item, quantity: 1, performers: [{ userId: a.staff, shareBps: 10000 }] }] }
  await withTenant(sessionOf, async tx => {
    const plan = await prepareDepositCheckout(tx, sessionOf, COMPANY_SCOPE, checkout)
    await tx.insert(sales).values({ id: saleId, tenantId: a.tenantId, customerId: a.customer, branchId: a.east,
      invoiceNo: randomUUID(), subtotal: '1.000', total: '1.000', paidAmount: '1.000', status: 'partial' })
    // The excess would be paid in cash, but the deposit already carries an
    // open instruction: the unique index of the open instructions allows only
    // one. The excess waits in its request instead of failing the sale.
    const result = await finishDepositCheckout(tx, plan, sessionOf, COMPANY_SCOPE, {
      actorId: a.actor, saleId, openingId: a.register.openingId, method: 'cash', usedStoreCredit: false,
    })
    expect(result?.refundDue).toBe(true)
  })
  // The instruction of the manager is still the only open one, and the excess
  // waits in a request of its own.
  expect((await pg.query('SELECT count(*)::int AS count FROM service_deposit_refund_instructions WHERE deposit_id=$1',
    [depositId])).rows).toEqual([{ count: 1 }])
  expect((await pg.query("SELECT purpose, amount, state FROM service_deposit_refunds WHERE deposit_id=$1 ORDER BY amount",
    [depositId])).rows).toEqual([{ purpose: 'adjustment', amount: '0.500', state: 'due' },
    { purpose: 'excess', amount: '0.500', state: 'due' }])
  expect((await pg.query('SELECT state, applied FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ state: 'refund_due', applied: '1.000' }])
}, 60000)
