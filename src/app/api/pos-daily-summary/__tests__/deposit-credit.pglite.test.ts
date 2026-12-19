/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { pg, login } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { GET as getPosDailySummary } from '../route'

/**
 * Station 4.11 (Carbon FINAL round 3, finding 6): the money of a deposit that
 * was settled as the store credit of the customer is settled for good.
 *
 *  - The movements of the day name the money that went back to the deposit
 *    ('unapply') and the money that became the store credit of the customer
 *    ('credit'): the report of the day tells the whole story of the deposit.
 *  - A request that was CONFIRMED as the store credit of the customer is not a
 *    refund that waits for the till any more: it never leaves the drawer of
 *    the till, so it is not a pending payout of the day.
 */

const DAY = '2099-05-05'
const AT = '2099-05-05 09:00:00+00'

/**
 * A deposit of 2.000 that funded a sale of 2.000, and that gave 1.000 of it
 * back when the sale was returned.
 */
async function seedDepositWithReturn(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  bank: string
}) {
  const depositId = randomUUID()
  const collect = randomUUID()
  const apply = randomUUID()
  const unapply = randomUUID()
  const saleId = randomUUID()
  await pg.query(`INSERT INTO sales (id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status)
    VALUES ($1,$2,$3,$4,'S-1','2.000','2.000','2.000','completed')`,
  [saleId, company.tenantId, company.east, company.customer])
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-1',
        'disabled',$7)`,
    [collect, company.tenantId, depositId, company.east, company.actor, company.bank, AT])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,sale_id,source_event_id)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'apply','2.000','KWD',$4,$5,'staff','not_applicable',$6,$7,$8)`,
    [apply, company.tenantId, depositId, company.east, company.actor, AT, saleId, collect])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,source_event_id)
      VALUES ($1,$2,$3,3,gen_random_uuid(),'unapply','1.000','KWD',$4,$5,'staff','not_applicable',$6,$7)`,
    [unapply, company.tenantId, depositId, company.east, company.actor, AT, apply])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
  })
  return { depositId, collect }
}

/**
 * A deposit of 2.000 whose request of the money the staff turned into the
 * store credit of the customer.
 */
async function seedDepositWithCredit(company: {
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
  const creditId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect','2.000','KWD',$4,$5,'staff','bank_transfer',$6,'receipt-2',
        'disabled',$7)`,
    [collect, company.tenantId, depositId, company.east, company.actor, company.bank, AT])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,reason,state) VALUES ($1,$2,$3,gen_random_uuid(),'return','2.000','KWD',$4,$5,'Paid back','due')`,
    [refundId, company.tenantId, depositId, company.east, company.actor])
    await tx.query(`INSERT INTO service_deposit_refund_instructions (id,tenant_id,deposit_id,refund_id,branch_id,selected_by,
      method,state,evidence,version) VALUES ($1,$2,$3,$4,$5,$6,'credit','selected',NULL,2)`,
    [randomUUID(), company.tenantId, depositId, refundId, company.east, company.actor])
    await tx.query("UPDATE service_deposits SET state='refund_due' WHERE id=$1", [depositId])
  })
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO customer_credit_transactions (id,tenant_id,customer_id,type,amount,balance_after,
      reference_type,reference_id,created_by) VALUES ($1,$2,$3,'add','2.000','2.000','service_deposit',$4,$5)`,
    [creditId, company.tenantId, company.customer, depositId, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (id,tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,posting_state,occurred_at,source_event_id,credit_transaction_id)
      VALUES ($1,$2,$3,2,gen_random_uuid(),'credit','2.000','KWD',$4,$5,'staff','not_applicable',$6,$7,$8)`,
    [randomUUID(), company.tenantId, depositId, company.east, company.actor, AT, collect, creditId])
    await tx.query(`UPDATE service_deposit_refund_instructions SET state='confirmed', evidence=$2, version=3
      WHERE tenant_id=$1 AND refund_id=$3`, [company.tenantId, creditId, refundId])
    await tx.query("UPDATE service_deposits SET state='settled', credited='2.000' WHERE id=$1", [depositId])
  })
  return { depositId, refundId }
}

it('tells the whole story of the deposit of the day and settles the credit of the customer (P1-6)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const first = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-01' })
  await seedBookingEvidence(pg.query.bind(pg), a, first)
  // The second appointment needs no evidence of the booking: only the
  // money of the deposit is read here.
  const second = await reserveFixture(pg.query.bind(pg), a, { day: '2099-05-02' })
  await seedDepositWithReturn({ ...a, appointmentId: first })
  await seedDepositWithCredit({ ...a, appointmentId: second })

  login(a, a.actor)
  const res = await getPosDailySummary(new NextRequest(
    `http://localhost/api/pos-daily-summary?date=${DAY}&branchId=all`, { method: 'GET' }))
  expect(res.status).toBe(200)
  const body = await res.json() as {
    depositMovements: { kind: string; amount: string }[]
    depositRefundsDue: { branchId: string; currency: string; amount: string }[]
  }

  // The money that went back to the deposit and the money that became the
  // store credit of the customer are movements of the day.
  const kinds = body.depositMovements.map(movement => movement.kind)
  expect(kinds).toContain('unapply')
  expect(kinds).toContain('credit')
  // The request of the money that was settled as the store credit of the
  // customer is not a payout that waits for the till.
  expect(body.depositRefundsDue).toEqual([])
}, 60000)
