/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg, login, request, result } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { GET as detail } from '@/app/api/service-appointments/[id]/route'
import { GET as draft } from '@/app/api/service-appointments/[id]/pos-draft/route'

/**
 * Station 4.11 (Carbon round 4, finding 9): the branch that collected the
 * deposit of an appointment is only NAMED when it is inside the scope of the
 * person.
 *
 * A branch outside the scope is never sent to the screen: the request for the
 * refunds of that branch would be refused anyway, and the name of a branch the
 * person may not see is a leak of the company.
 */

/**
 * An appointment of the west branch whose deposit was collected at the east
 * branch: the money was taken at another branch of the company.
 */
async function seedDepositOfAnotherBranch(company: {
  tenantId: string
  appointmentId: string
  customer: string
  actor: string
  east: string
  west: string
  bank: string
}) {
  const depositId = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, company.tenantId, company.appointmentId, company.customer, company.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect','2.000','KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1',
        'disabled',now())`,
    [company.tenantId, depositId, company.east, company.actor, company.bank])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, company.east])
  })
  await pg.query('UPDATE service_appointments SET branch_id=$2 WHERE id=$1', [company.appointmentId, company.west])
  return depositId
}

it('sends the receipts of the deposit to the screen of the point of sale (finding 6)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-07-04' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query("UPDATE service_appointments SET status='arrived' WHERE id=$1", [id])
  // The deposit was collected through a payment link: the receipt of the link
  // may be paid back to the link.
  const depositId = randomUUID()
  const gateway = randomUUID()
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [depositId, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id, order_ref,
      amount, currency, status, period_months, deposit_id, deposit_branch_id, deposit_expires_at,
      provider_transaction_id, succeeded_at)
      VALUES ($1::uuid,$2,'tenant','tap','fixture',$1::uuid::text,2,'KWD','success',NULL,$3,$4,
        now()+interval '15 minutes',$1::uuid::text,now())`,
    [gateway, a.tenantId, depositId, a.east])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,gateway_transaction_id,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect','2.000','KWD',$3,$4,'staff','online',$5,'disabled',now())`,
    [a.tenantId, depositId, a.east, a.actor, gateway])
    await tx.query("UPDATE service_deposits SET collected='2.000', state='held', collecting_branch_id=$2 WHERE id=$1",
      [depositId, a.east])
  })
  login(a)
  const body = await result(await draft(request('GET', undefined, undefined, { branchId: a.east, expectedVersion: '1' }),
    { params: Promise.resolve({ id }) }), 200)
  // The receipts of the deposit travel to the screen: the money that is left
  // of them and the way it came in.
  expect(body.deposit.sources).toEqual([{ method: 'online', spendable: '2.000' }])
  expect(body.deposit.payoutAllowed).toBe(true)
  expect(body.deposit.collectingBranchId).toBe(a.east)
  // The ways the company may pay an excess out are sent with the receipts.
  expect(body.deposit.choices).toEqual(['cash', 'credit', 'bank_transfer', 'wamd'])
}, 60000)

it('never names the branch of the deposit that is outside the scope of the person (finding 9)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-07-01' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await seedDepositOfAnotherBranch({ ...a, appointmentId: id })
  // The person works at the west branch only: the money of the deposit was
  // taken at the east branch, which is outside the scope.
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1", [a.actor])
  await pg.query('INSERT INTO user_scopes(tenant_id,user_id,branch_id) VALUES ($1,$2,$3)',
    [a.tenantId, a.actor, a.west])
  login(a)

  const body = await result(await detail(request('GET'), { params: Promise.resolve({ id }) }), 200)
  // The name of the branch of the deposit is not sent to a person who may
  // not see it.
  expect(body.collectingBranchId).toBeNull()
  // The card of the deposit is still shown: the person may view the
  // appointment, and the tools of the collection stay inside the card.
  expect(body.canSeeDeposit).toBe(true)
}, 60000)

it('names the branch of the deposit when the person may see it (finding 9)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-07-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await seedDepositOfAnotherBranch({ ...a, appointmentId: id })
  // The person works at both branches.
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1", [a.actor])
  await pg.query('INSERT INTO user_scopes(tenant_id,user_id,branch_id) VALUES ($1,$2,$3),($1,$2,$4)',
    [a.tenantId, a.actor, a.west, a.east])
  login(a)

  const body = await result(await detail(request('GET'), { params: Promise.resolve({ id }) }), 200)
  expect(body.collectingBranchId).toBe(a.east)
  expect(body.canSeeDeposit).toBe(true)
}, 60000)
