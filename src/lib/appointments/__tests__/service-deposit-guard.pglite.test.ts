/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { pg } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { withTenant } from '@/lib/db'
import { deleteServiceAppointments } from '@/lib/appointments/booking/cleanup'
import type { PoolClient } from 'pg'

/**
 * A deposit of 2.000 that was collected in cash, with one open request of the
 * money. The row of the deposit carries the money, and the request is the one
 * the staff still has to answer.
 */
async function seedDepositWithRequest(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
}, purpose: 'cancel' | 'return' = 'cancel', amount = '2.000') {
  const depositId = randomUUID()
  const collect = randomUUID()
  const refundId = randomUUID()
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
  // The request of the money: the deposit waits for the decision of the staff.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),$4,$5,'KWD',$6,$7,'Paid back','due')`,
    [refundId, company.tenantId, depositId, purpose, amount, company.east, company.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  return { depositId, collect, refundId }
}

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

it('never turns the refund of a cancellation into the store credit of the customer (P1-3)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-01' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId, refundId } = await seedDepositWithRequest({ ...a, appointmentId: id }, 'cancel')

  // A writer with the privileges of the application may not claim the store
  // credit of the customer for a refund that is not a return (P4017).
  await expectRefusal(withTenant(session(a), tx => tx.execute(sql`INSERT INTO service_deposit_refund_instructions
    (tenant_id, deposit_id, refund_id, branch_id, selected_by, method, destination, bank_account_id)
    VALUES (${sql.param(a.tenantId)}, ${sql.param(depositId)}, ${sql.param(refundId)}, ${sql.param(a.east)}, ${sql.param(a.actor)},
      'credit', NULL, NULL)`)), /SERVICE_DEPOSIT_REFUND_INSTRUCTION_POLICY_INVALID/)
  expect((await pg.query('SELECT count(*)::int AS count FROM service_deposit_refund_instructions WHERE deposit_id=$1',
    [depositId])).rows).toEqual([{ count: 0 }])
}, 60000)

it('never pays the excess of a sale with another method (P1-3)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId } = await seedDepositWithRequest({ ...a, appointmentId: id }, 'cancel', '1.500')
  // The request of the excess names the method the cashier chose.
  const refundId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state,checkout_method) VALUES ($1,$2,$3,gen_random_uuid(),'excess','0.500','KWD',
      $4,$5,'Excess of the sale','due','cash')`,
    [refundId, a.tenantId, depositId, a.east, a.actor])
    await tx.query('UPDATE service_deposits SET version = version + 1 WHERE id=$1', [depositId])
  })
  await expectRefusal(withTenant(session(a), tx => tx.execute(sql`INSERT INTO service_deposit_refund_instructions
    (tenant_id, deposit_id, refund_id, branch_id, selected_by, method, destination, bank_account_id)
    VALUES (${sql.param(a.tenantId)}, ${sql.param(depositId)}, ${sql.param(refundId)}, ${sql.param(a.east)}, ${sql.param(a.actor)},
      'bank_transfer', 'GB82WEST12345698765432', ${sql.param(a.bank)})`)),
  /SERVICE_DEPOSIT_REFUND_INSTRUCTION_POLICY_INVALID/)
}, 60000)

it('refuses a request of the money that the row of the deposit does not know (P1-4)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-03' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId } = await seedDepositWithRequest({ ...a, appointmentId: id }, 'cancel')

  // A request that is written without the row of the deposit leaves the two
  // apart: the money of the customer is promised twice. The check runs at the
  // COMMIT of the transaction (P4012).
  await expectRefusal(withTenant(session(a), tx => tx.execute(sql`INSERT INTO service_deposit_refunds
    (id, tenant_id, deposit_id, operation_id, purpose, amount, currency, branch_id, requested_by, reason, state)
    VALUES (${sql.param(randomUUID())}, ${sql.param(a.tenantId)}, ${sql.param(depositId)}, gen_random_uuid(),
      'cancel', '2.000', 'KWD', ${sql.param(a.east)}, ${sql.param(a.actor)}, 'Paid back', 'due')`)),
  /SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH/)
}, 60000)

it('refuses an event of the deposit that the row of the deposit does not know (P1-4)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-04' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId, collect } = await seedDepositWithRequest({ ...a, appointmentId: id }, 'cancel')
  const saleId = randomUUID()
  await pg.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
    VALUES ($1,$2,$3,$4,'G-1','2.000','2.000','2.000','completed')`,
  [saleId, a.tenantId, a.east, a.customer])

  // An event that is written without the row of the deposit leaves the two
  // apart: the check runs at the COMMIT of the transaction (P4012).
  await expectRefusal(withTenant(session(a), tx => tx.execute(sql`INSERT INTO service_deposit_events
    (tenant_id, deposit_id, sequence, operation_id, kind, amount, currency, branch_id, actor_id, actor_kind,
     posting_state, occurred_at, sale_id, source_event_id)
    VALUES (${sql.param(a.tenantId)}, ${sql.param(depositId)}, 9, gen_random_uuid(), 'apply', '1.000', 'KWD',
      ${sql.param(a.east)}, ${sql.param(a.actor)}, 'staff', 'not_applicable', now(), ${sql.param(saleId)},
      ${sql.param(collect)})`)), /SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH/)
}, 60000)

it('lets a company whose deposit was settled by the store credit be deleted (P1-6)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-05' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  const { depositId, collect, refundId } = await seedDepositWithRequest({ ...a, appointmentId: id }, 'return')
  const creditId = randomUUID()
  // The staff turned the money of the returned deposit into the store credit
  // of the customer: the request is settled and the deposit is settled too.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refund_instructions (id,tenant_id,deposit_id,refund_id,branch_id,selected_by,
      method,state,evidence,version) VALUES ($1,$2,$3,$4,$5,$6,'credit','selected',NULL,2)`,
    [randomUUID(), a.tenantId, depositId, refundId, a.east, a.actor])
    await tx.query(`INSERT INTO customer_credit_transactions (id,tenant_id,customer_id,type,amount,balance_after,
      reference_type,reference_id,created_by) VALUES ($1,$2,$3,'add','2.000','2.000','service_deposit',$4,$5)`,
    [creditId, a.tenantId, a.customer, depositId, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,source_event_id,credit_transaction_id)
      VALUES ($1,$2,$3,9,gen_random_uuid(),'credit','2.000','KWD',$4,$5,'staff','not_applicable',now(),$6,$7)`,
    [randomUUID(), a.tenantId, depositId, a.east, a.actor, collect, creditId])
    await tx.query(`UPDATE service_deposit_refund_instructions SET state='confirmed', evidence=$2, version=3
      WHERE tenant_id=$1 AND refund_id=$3`, [a.tenantId, creditId, refundId])
    await tx.query("UPDATE service_deposits SET state='settled', credited='2.000' WHERE id=$1", [depositId])
  })
  expect((await pg.query('SELECT state, credited, refund_reserved FROM service_deposits WHERE id=$1', [depositId])).rows)
    .toEqual([{ state: 'settled', credited: '2.000', refund_reserved: '0.000' }])
  // The company may be deleted: the request of the money is settled.
  const cleanup = () => pg.transaction(tx => deleteServiceAppointments({ query: tx.query.bind(tx) } as unknown as PoolClient,
    a.tenantId))
  await expect(cleanup()).resolves.toBeUndefined()
}, 60000)
