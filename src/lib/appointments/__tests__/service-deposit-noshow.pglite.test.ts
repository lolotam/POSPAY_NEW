/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { login, pg, request } from '../booking/test-support/service-booking'
import { seedCollectedDeposit, seedDepositCompany } from '../test-support/service-deposit'
import { reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as status } from '@/app/api/service-appointments/[id]/status/route'
import { POST as disposition } from '@/app/api/service-appointments/[id]/deposit/disposition/route'
import { GET as attention } from '@/app/api/service-appointments/attention/route'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { bookingActions } from '../booking/read'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { withTenant } from '@/lib/db'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import type { serviceAppointments } from '@/lib/db/schema'

it('only permits absence strictly after start, and never after arrival or closure', () => {
  const startsAt = new Date('2026-12-20T09:00:00Z')
  const row = { startsAt, blockedUntil: new Date(startsAt.getTime() + 40 * 60_000), status: 'scheduled' } as typeof serviceAppointments.$inferSelect
  expect(bookingActions(row, startsAt, true)).not.toContain('no_show')
  expect(bookingActions(row, new Date(startsAt.getTime() + 1), true)).toContain('no_show')
  expect(bookingActions({ ...row, status: 'confirmed' }, new Date(startsAt.getTime() + 1), true))
    .toEqual(expect.arrayContaining(['arrive', 'no_show']))
  for (const status of ['arrived', 'completed', 'cancelled', 'no_show'] as const) {
    expect(bookingActions({ ...row, status }, new Date(startsAt.getTime() + 1), true)).not.toContain('no_show')
  }
})

it('closes a zero visit once and counts only the requested customer and scope', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01' })
  await pg.query(`INSERT INTO service_deposits (tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,'[]',8,0,'KWD','zero',$4)`, [a.tenantId,id,a.customer,a.actor])
  const response = await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params: Promise.resolve({ id }) })
  expect(response.status).toBe(200)
  expect((await pg.query('SELECT state, collected FROM service_deposits WHERE appointment_id=$1', [id])).rows)
    .toEqual([{ state: 'zero', collected: '0.000' }])
  await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01', branch: a.west, staff: a.otherStaff, status: 'no_show' })
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1", [a.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)', [a.tenantId,a.actor,a.east])
  expect(await (await attention(request('GET', undefined, undefined, { customerId: a.customer }))).json()).toEqual({ rows: [], count: 1 })
  expect(await (await attention(request('GET', undefined, undefined, { customerId: randomUUID() }))).json()).toEqual({ rows: [], count: 0 })
})

it('closes an unpaid link without a money event and refuses a stale arrival', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01', status: 'confirmed' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  const attempt = randomUUID()
  await pg.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
    agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','link_pending',$5)`,
  [deposit,a.tenantId,id,a.customer,a.actor])
  await pg.query(`INSERT INTO gateway_transactions (id,tenant_id,owner_scope,provider,connection_id,order_ref,
    amount,currency,period_months,deposit_id,deposit_branch_id,deposit_expires_at)
    VALUES ($1,$2,'tenant','tap','fixture',$1::uuid::text,2,'KWD',NULL,$3,$4,now()+interval '1 hour')`,
  [attempt,a.tenantId,deposit,a.east])
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  expect((await status(request('POST', { action: 'arrive', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(409)
  expect((await pg.query('SELECT status,deposit_close_reason FROM gateway_transactions WHERE id=$1', [attempt])).rows)
    .toEqual([{ status: 'cancelled', deposit_close_reason: 'booking_no_show' }])
  expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows).toEqual([{ state: 'unpaid_closed' }])
  expect((await pg.query('SELECT id FROM service_deposit_events WHERE deposit_id=$1', [deposit])).rows).toEqual([])
})

it('credits only the money a partial refund left of the deposit', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  await pg.transaction(async tx => {
    await seedCollectedDeposit(tx, { tenantId: a.tenantId, appointmentId: id, customerId: a.customer,
      actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId },
      { depositId: deposit, amount: '3' })
  })
  // The manager refunds a part of the deposit, and the money goes back to the customer.
  const intent = { action: 'decrease', amount: '1', expectedVersion: 1, reason: 'Approved partial refund' }
  const issued = await approve(request('POST', intent, randomUUID()), { params })
  expect(issued.status).toBe(201)
  const { approvalId } = await issued.json()
  expect((await adjust(request('POST', { ...intent, approvalId }, randomUUID()), { params })).status).toBe(200)
  const [refund] = (await pg.query<{ id: string }>(
    "SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND purpose='adjustment'", [deposit])).rows
  const payout = Promise.resolve({ id, refundId: refund.id })
  expect((await selectRefund(request('POST', { method: 'cash', amount: '1', version: 1 }, randomUUID()),
    { params: payout })).status).toBe(200)
  expect((await confirmRefund(request('POST', { version: 2, reference: 'partial-cash', confirmed: true,
    openingId: a.register.openingId, profileId: a.register.profileId }, randomUUID()),
    { params: payout })).status).toBe(200)
  // The visit is missed, and the money that is left becomes store credit.
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  const [current] = (await pg.query<{ version: number }>('SELECT version FROM service_deposits WHERE id=$1',
    [deposit])).rows
  expect((await disposition(request('POST', { method: 'credit', expectedAppointmentVersion: 2,
    expectedDepositVersion: current.version, amount: '2' }, randomUUID()), { params })).status).toBe(200)
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '2.000' }])
  expect((await pg.query('SELECT type,amount,balance_after FROM customer_credit_transactions WHERE customer_id=$1',
    [a.customer])).rows).toEqual([{ type: 'add', amount: '2.000', balance_after: '2.000' }])
  // The money of the deposit reconciles: 3.000 collected = 1.000 refunded + 2.000 credited.
  expect((await pg.query('SELECT collected, applied, refunded, credited, state FROM service_deposits WHERE id=$1',
    [deposit])).rows).toEqual([{ collected: '3.000', applied: '0.000', refunded: '1.000', credited: '2.000',
    state: 'settled' }])
})

it('credits the money of the receipts that the refund left, not the receipts it emptied', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  const refund = randomUUID()
  // The customer paid 2.000 and the manager collected 3.000 more, and the
  // refund of 3.000 was recorded against the first receipt: that receipt is
  // empty and the second one still holds 2.000.
  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,
      agreed_amount,currency,state,created_by) VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','awaiting',$5)`,
    [deposit, a.tenantId, id, a.customer, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt-1','disabled',now())`,
    [a.tenantId, deposit, a.east, a.actor, a.bank])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,approver_id,reason,approval_evidence,posting_state,occurred_at)
      VALUES ($1,$2,2,gen_random_uuid(),'approve',0,'KWD',$3,$4,'staff',$4,'Approved increase','{}'::jsonb,
        'not_applicable',now())`, [a.tenantId, deposit, a.east, a.actor])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,approver_id,reason,posting_state,
      occurred_at,source_event_id)
      SELECT $1,$2,3,gen_random_uuid(),'adjust_in',3,'KWD',$3,$4,'staff','bank_transfer',$5,'receipt-2',$4,
        'Approved increase','disabled',now(),
        (SELECT id FROM service_deposit_events WHERE deposit_id=$2 AND kind='approve' LIMIT 1)`,
    [a.tenantId, deposit, a.east, a.actor, a.bank])
    await tx.query("UPDATE service_deposits SET collected=5, state='held', collecting_branch_id=$2 WHERE id=$1",
    [deposit, a.east])
    await tx.query(`INSERT INTO service_deposit_refunds (id,tenant_id,deposit_id,operation_id,purpose,amount,currency,
      branch_id,requested_by,approved_by,reason,state) VALUES ($1,$2,$3,$6,'adjustment','3.000','KWD',$4,$5,$5,
      'Partial refund','due')`, [refund, a.tenantId, deposit, a.east, a.actor, randomUUID()])
    await tx.query(`INSERT INTO service_deposit_events (tenant_id,deposit_id,sequence,operation_id,kind,amount,currency,
      branch_id,actor_id,actor_kind,method,tender_account_id,transfer_reference,posting_state,occurred_at,refund_id,
      source_event_id)
      SELECT $1,$2,4,gen_random_uuid(),'refund','3.000','KWD',$3,$4,'staff','bank_transfer',$5,'partial-refund-1',
        'disabled',now(),$6,(SELECT id FROM service_deposit_events WHERE deposit_id=$2 AND kind='collect' LIMIT 1)`,
    [a.tenantId, deposit, a.east, a.actor, a.bank, refund])
    await tx.query("UPDATE service_deposits SET refunded='3.000' WHERE id=$1", [deposit])
  })
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  const [current] = (await pg.query<{ version: number }>('SELECT version FROM service_deposits WHERE id=$1',
    [deposit])).rows
  expect((await disposition(request('POST', { method: 'credit', expectedAppointmentVersion: 2,
    expectedDepositVersion: current.version, amount: '2' }, randomUUID()), { params })).status).toBe(200)
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '2.000' }])
  expect((await pg.query('SELECT collected, applied, refunded, credited, state FROM service_deposits WHERE id=$1',
    [deposit])).rows).toEqual([{ collected: '5.000', applied: '0.000', refunded: '3.000', credited: '2.000',
    state: 'settled' }])
})

it('turns a deposit that was never booked into store credit when the company starts booking its sales', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  await pg.transaction(async tx => {
    await seedCollectedDeposit(tx, { tenantId: a.tenantId, appointmentId: id, customerId: a.customer,
      actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId },
      { depositId: deposit })
  })
  // The company turns its accounting on after the deposit was collected: the
  // money of the deposit was never booked, so it is never booked now either.
  await pg.query('UPDATE accounting_settings SET auto_post_sales=true WHERE tenant_id=$1', [a.tenantId])
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  const [current] = (await pg.query<{ version: number }>('SELECT version FROM service_deposits WHERE id=$1',
    [deposit])).rows
  expect((await disposition(request('POST', { method: 'credit', expectedAppointmentVersion: 2,
    expectedDepositVersion: current.version, amount: '2' }, randomUUID()), { params })).status).toBe(200)
  expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
    .toEqual([{ balance: '2.000' }])
  expect((await pg.query("SELECT posting_state FROM service_deposit_events WHERE deposit_id=$1 AND kind='collect'",
    [deposit])).rows).toEqual([{ posting_state: 'disabled' }])
  // The money of a collection that was never booked is booked now, on the
  // account it came in through, against the liability of the store credit of
  // the customer: the drawer carries the money of the drawer, and the
  // liability of the customer covers the store credit.
  expect((await pg.query('SELECT account_id, debit, credit FROM gl_entries WHERE tenant_id=$1 ORDER BY debit DESC',
    [a.tenantId])).rows).toEqual([
    { account_id: a.cash, debit: '2.000', credit: '0.000' },
    { account_id: a.advance, debit: '0.000', credit: '2.000' },
  ])
})

it.each(['credit', 'refund'] as const)('records a missed visit once and resolves it by %s', async method => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  await pg.transaction(async tx => {
    await seedCollectedDeposit(tx, { tenantId: a.tenantId, appointmentId: id, customerId: a.customer,
      actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId }, { depositId: deposit })
  })
  const mark = () => status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })
  expect((await mark()).status).toBe(200)
  expect((await mark()).status).toBe(409)
  expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows).toEqual([{ state: 'decision_due' }])
  const alerts = await attention(request())
  expect(alerts.status).toBe(200)
  expect((await alerts.json()).rows).toEqual([expect.objectContaining({ id, status: 'no_show' })])
  const decide = () => disposition(request('POST', { method, expectedAppointmentVersion: 2, expectedDepositVersion: 2,
    amount: '2' }, randomUUID()), { params })
  expect((await decide()).status).toBe(200)
  expect((await decide()).status).toBe(409)
  expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows)
    .toEqual([{ state: method === 'credit' ? 'settled' : 'refund_due' }])
  if (method === 'credit') {
    expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
      .toEqual([{ balance: '2.000' }])
    expect((await pg.query('SELECT type,amount,balance_after FROM customer_credit_transactions WHERE customer_id=$1', [a.customer])).rows)
      .toEqual([{ type: 'add', amount: '2.000', balance_after: '2.000' }])
  } else {
    const [refund] = (await pg.query<{ id: string }>('SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND purpose=\'no_show\'', [deposit])).rows
    const payoutParams = Promise.resolve({ id, refundId: refund.id })
    expect((await selectRefund(request('POST', { method: 'cash', amount: '2', version: 1 }, randomUUID()), { params: payoutParams })).status).toBe(200)
    const confirm = () => confirmRefund(request('POST', { version: 2, reference: 'no-show-cash', confirmed: true,
      openingId: a.register.openingId, profileId: a.register.profileId }, randomUUID()), { params: payoutParams })
    expect((await confirm()).status).toBe(200)
    expect((await confirm()).status).toBe(409)
    expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows).toEqual([{ state: 'settled' }])
  }
  expect((await pg.query("SELECT count(*)::int AS count FROM service_appointment_events WHERE appointment_id=$1 AND kind='no_show'", [id])).rows)
    .toEqual([{ count: 1 }])
})

it.each(['credit', 'refund'] as const)('keeps the remainder of a missed visit for the no-show decision after a partial refund (%s)', async method => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01' })
  const params = Promise.resolve({ id })
  const deposit = randomUUID()
  await pg.transaction(async tx => {
    await seedCollectedDeposit(tx, { tenantId: a.tenantId, appointmentId: id, customerId: a.customer,
      actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId },
    { depositId: deposit, amount: '5' })
  })
  const intent = { action: 'decrease', amount: '2', expectedVersion: 1, reason: 'Approved partial refund' }
  const issued = await approve(request('POST', intent, randomUUID()), { params })
  expect(issued.status).toBe(201)
  const { approvalId } = await issued.json()
  expect((await adjust(request('POST', { ...intent, approvalId }, randomUUID()), { params })).status).toBe(200)
  const [partial] = (await pg.query<{ id: string }>(
    "SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND purpose='adjustment'", [deposit])).rows
  expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows)
    .toEqual([{ state: 'refund_due' }])
  // The visit is missed while the partial refund is still open.
  expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
  expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows)
    .toEqual([{ state: 'refund_due' }])
  const payoutParams = Promise.resolve({ id, refundId: partial.id })
  expect((await selectRefund(request('POST', { method: 'cash', amount: '2', version: 1 }, randomUUID()),
    { params: payoutParams })).status).toBe(200)
  expect((await confirmRefund(request('POST', { version: 2, reference: 'partial-cash', confirmed: true,
    openingId: a.register.openingId, profileId: a.register.profileId }, randomUUID()),
    { params: payoutParams })).status).toBe(200)
  const [after] = (await pg.query<{ state: string; version: number }>(
    'SELECT state, version FROM service_deposits WHERE id=$1', [deposit])).rows
  expect(after.state).toBe('decision_due')
  expect((await pg.query('SELECT collected, refunded, credited, refund_reserved FROM service_deposits WHERE id=$1',
    [deposit])).rows).toEqual([{ collected: '5.000', refunded: '2.000', credited: '0.000', refund_reserved: '0.000' }])
  const alerts = await attention(request())
  expect(alerts.status).toBe(200)
  expect((await alerts.json()).rows).toEqual([expect.objectContaining({ id, status: 'no_show',
    state: 'decision_due', amount: '3.000' })])
  expect((await disposition(request('POST', { method, expectedAppointmentVersion: 2,
    expectedDepositVersion: after.version, amount: '3' }, randomUUID()), { params })).status).toBe(200)
  if (method === 'credit') {
    expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows)
      .toEqual([{ state: 'settled' }])
    expect((await pg.query('SELECT balance FROM customers WHERE id=$1', [a.customer])).rows)
      .toEqual([{ balance: '3.000' }])
  } else {
    expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows)
      .toEqual([{ state: 'refund_due' }])
    const [refund] = (await pg.query<{ id: string }>(
      "SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND purpose='no_show'", [deposit])).rows
    const noShowParams = Promise.resolve({ id, refundId: refund.id })
    expect((await selectRefund(request('POST', { method: 'cash', amount: '3', version: 1 }, randomUUID()),
      { params: noShowParams })).status).toBe(200)
    expect((await confirmRefund(request('POST', { version: 2, reference: 'no-show-remainder', confirmed: true,
      openingId: a.register.openingId, profileId: a.register.profileId }, randomUUID()),
      { params: noShowParams })).status).toBe(200)
    expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [deposit])).rows)
      .toEqual([{ state: 'settled' }])
  }
})

const manualReceipts = ['cash', 'knet', 'card', 'wamd', 'bank_transfer'] as const
const manualPayouts = ['cash', 'wamd', 'bank_transfer'] as const

it.each(manualReceipts.flatMap(source => manualPayouts.map(method => [source, method] as const)))(
  'pays a Q5 refund once for a %s receipt by %s', async (source, method) => {
    const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
    const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
    await seedBookingEvidence(pg.query.bind(pg), a, id)
    await pg.query('UPDATE items SET selling_price=8 WHERE id=$1', [a.item])
    await pg.query("UPDATE tenants SET salon_wamd_mobile='+96512345678' WHERE id=$1", [a.tenantId])
    await pg.query("UPDATE customers SET mobile_phone='+96550000001' WHERE id=$1", [a.customer])
    await pg.query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id)
      VALUES ($1,'Card','bank','card',$2),($1,'KNET','bank','knet',$2)`, [a.tenantId, a.bank])
    login(a)
    const params = Promise.resolve({ id })
    const register = { openingId: a.register.openingId, profileId: a.register.profileId }
    expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status)
      .toBe(201)
    expect((await collect(request('POST', {
      method: source, amount: '2', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
      ...(source === 'wamd' || source === 'bank_transfer'
        ? { reference: 'q5-receipt', confirmed: true, ...(source === 'wamd' && { salonMobile: '+96512345678' }) }
        : register),
    }, randomUUID()), { params })).status).toBe(200)
    const deposits = () => pg.query<{ id: string; version: number; state: string }>(
      'SELECT id,version,state FROM service_deposits WHERE appointment_id=$1', [id])
    const ledger = () => pg.query('SELECT account_id,debit,credit FROM gl_entries WHERE tenant_id=$1 ORDER BY id', [a.tenantId])
    // Collect while the booking is open, then backdate it for the no-show decision.
    await pg.query(`UPDATE service_appointments SET scheduled_date='2020-01-01',
      starts_at='2020-01-01 09:00:00+00', blocked_until='2020-01-01 09:40:00+00' WHERE id=$1`, [id])
    const collectedLedger = (await ledger()).rows
    expect(collectedLedger).toHaveLength(2)
    expect((await status(request('POST', { action: 'no_show', expectedVersion: 1 }, randomUUID()), { params })).status).toBe(200)
    const [deposit] = (await deposits()).rows
    expect(deposit.state).toBe('decision_due')
    expect((await ledger()).rows).toEqual(collectedLedger)
    expect((await disposition(request('POST', { method: 'refund', expectedAppointmentVersion: 2,
      expectedDepositVersion: deposit.version, amount: '2' }, randomUUID()), { params })).status).toBe(200)
    expect((await deposits()).rows).toEqual([expect.objectContaining({ state: 'refund_due' })])
    const [refund] = (await pg.query<{ id: string }>(
      "SELECT id FROM service_deposit_refunds WHERE deposit_id=$1 AND purpose='no_show'", [deposit.id])).rows
    const payout = Promise.resolve({ id, refundId: refund.id })
    const destination = method === 'wamd' ? { destination: '+96550000001' }
      : method === 'bank_transfer' ? { destination: 'GB82WEST12345698765432' } : {}
    expect((await selectRefund(request('POST', { method, amount: '2', version: 1, ...destination }, randomUUID()),
      { params: payout })).status).toBe(200)
    const confirm = (key: string) => confirmRefund(request('POST', { version: 2, reference: 'q5-payout', confirmed: true,
      ...(method === 'cash' ? register : {}) }, key), { params: payout })
    const key = randomUUID()
    expect((await confirm(key)).status).toBe(200)
    expect((await confirm(key)).status).toBe(200)
    expect((await confirm(randomUUID())).status).toBe(409)
    expect((await deposits()).rows).toEqual([expect.objectContaining({ state: 'settled' })])
    expect((await pg.query("SELECT amount,method FROM service_deposit_events WHERE deposit_id=$1 AND kind='refund'",
      [deposit.id])).rows).toEqual([{ amount: '2.000', method }])
    await withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, async tx => {
      const entry = await loadShiftDrawerEntry(tx, a.tenantId, a.register.openingId)
      const drawer = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: entry!, currency: 'KWD' })
      expect(drawer.expectedCash).toBe(`${20 + (source === 'cash' ? 2 : 0) - (method === 'cash' ? 2 : 0)}.000`)
    })
  }, 60000,
)

it('LIVE-EARLY refuses no-show before start and leaves the posted 2.000 KWD deposit held', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  login(a)
  const [slot] = (await pg.query<{ day: string; time: string }>(
    "SELECT to_char(t,'YYYY-MM-DD') AS day, to_char(t,'HH24:MI') AS time " +
    "FROM (SELECT date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') + interval '1 day 12 hours' AS t) AS slot")).rows
  const id = await reserveFixture(pg.query.bind(pg), a, { ...slot, branch: a.east, customer: a.customer })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price=8 WHERE tenant_id=$1 AND id=$2', [a.tenantId, a.item])
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status).toBe(201)
  const cashKey = randomUUID()
  const funded = await collect(request('POST', {
    method: 'cash', amount: '2', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
    openingId: a.register.openingId, profileId: a.register.profileId,
  }, cashKey), { params })
  expect(funded.status).toBe(200)
  const { id: depositId, eventId } = await funded.json()
  const confirmed = await status(request('POST', { action: 'confirm', expectedVersion: 1 }, randomUUID()), { params })
  expect(confirmed.status).toBe(200)
  expect(await confirmed.json()).toMatchObject({ id, status: 'confirmed', version: 2 })

  const snapshot = async () => {
    const rows = async (table: string) => (await pg.query(
      'SELECT * FROM ' + table + ' WHERE tenant_id=$1 ORDER BY id', [a.tenantId])).rows
    const drawers = await withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, async tx => {
      const amounts = []
      for (const register of [a.register, a.otherRegister]) {
        const entry = await loadShiftDrawerEntry(tx, a.tenantId, register.openingId)
        const summary = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: entry!, currency: 'KWD' })
        amounts.push(summary.expectedCash)
      }
      return amounts
    })
    return {
      appointment: (await pg.query('SELECT * FROM service_appointments WHERE tenant_id=$1 AND id=$2', [a.tenantId, id])).rows,
      lifecycle: (await pg.query('SELECT * FROM service_appointment_events WHERE tenant_id=$1 AND appointment_id=$2 ORDER BY version',
        [a.tenantId, id])).rows,
      deposits: await rows('service_deposits'), receipts: await rows('service_deposit_events'),
      refunds: await rows('service_deposit_refunds'), instructions: await rows('service_deposit_refund_instructions'),
      customers: await rows('customers'), credits: await rows('customer_credit_transactions'),
      sales: await rows('sales'), payments: await rows('payments'), paymentEntries: await rows('payment_entries'),
      journals: await rows('journal_entries'), ledger: await rows('gl_entries'),
      openings: await rows('pos_opening_balances'), drawers, audit: await rows('activity_logs'),
      keys: (await pg.query('SELECT * FROM idempotency_keys WHERE tenant_id=$1 ORDER BY scope,key', [a.tenantId])).rows,
    }
  }
  const before = await snapshot()
  expect(before).toMatchObject({
    appointment: [{ id, customer_id: a.customer, branch_id: a.east, status: 'confirmed', version: 2 }],
    lifecycle: [{ version: 1, kind: 'created' }, { version: 2, kind: 'confirmed', branch_id: a.east, actor_id: a.actor }],
    deposits: [{ id: depositId, appointment_id: id, customer_id: a.customer, collecting_branch_id: a.east,
      version: 2, state: 'held', currency: 'KWD', agreed_amount: '2.000', collected: '2.000', applied: '0.000',
      refunded: '0.000', credited: '0.000', refund_reserved: '0.000' }],
    receipts: [{ id: eventId, operation_id: cashKey, deposit_id: depositId, branch_id: a.east, kind: 'collect',
      method: 'cash', currency: 'KWD', amount: '2.000', pos_opening_entry_id: a.register.openingId, posting_state: 'posted',
      tender_account_id: a.cash, advance_account_id: a.advance }],
    customers: [{ id: a.customer, balance: '0.000' }], drawers: ['22.000', '20.000'],
    credits: [], refunds: [], instructions: [], sales: [], payments: [], paymentEntries: [], journals: [],
  })
  expect(before.ledger).toHaveLength(2)
  expect(before.ledger).toEqual(expect.arrayContaining([
    expect.objectContaining({ voucher_type: 'service_deposit', voucher_id: eventId, account_id: a.cash, debit: '2.000', credit: '0.000' }),
    expect.objectContaining({ voucher_type: 'service_deposit', voucher_id: eventId, account_id: a.advance, debit: '0.000', credit: '2.000' }),
  ]))
  const expectNoAttention = async () => {
    const response = await attention(request('GET', undefined, undefined, { customerId: a.customer }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ count: 0, rows: [] })
  }
  const expectBeforeStart = async () => {
    const { rows } = await pg.query('SELECT clock_timestamp() < starts_at AS early FROM service_appointments WHERE tenant_id=$1 AND id=$2',
      [a.tenantId, id])
    expect(rows).toEqual([{ early: true }])
  }

  await expectNoAttention()
  await expectBeforeStart()
  const refused = await status(request('POST', { action: 'no_show', expectedVersion: 2 }, randomUUID()), { params })
  expect(refused.status).toBe(409)
  expect(await refused.json()).toEqual({ code: 'APPOINTMENT_CHANGED' })
  await expectNoAttention()
  await expectBeforeStart()
  expect(await snapshot()).toEqual(before)
}, 60000)

it('IV03-ARRIVE clears held-deposit attention on late arrival without a fee or another receipt', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  login(a)
  const [slot] = (await pg.query<{ day: string; time: string }>(
    "SELECT to_char(t,'YYYY-MM-DD') AS day, to_char(t,'HH24:MI') AS time " +
    "FROM (SELECT (clock_timestamp() AT TIME ZONE 'UTC') - interval '5 minutes' AS t) AS slot")).rows
  const id = await reserveFixture(pg.query.bind(pg), a, { ...slot, branch: a.east, customer: a.customer })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price=8 WHERE tenant_id=$1 AND id=$2', [a.tenantId, a.item])
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status).toBe(201)
  const cashKey = randomUUID()
  const funded = await collect(request('POST', {
    method: 'cash', amount: '2', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
    openingId: a.register.openingId, profileId: a.register.profileId,
  }, cashKey), { params })
  expect(funded.status).toBe(200)
  const { id: depositId, eventId } = await funded.json()
  const confirmed = await status(request('POST', { action: 'confirm', expectedVersion: 1 }, randomUUID()), { params })
  expect(confirmed.status).toBe(200)
  expect(await confirmed.json()).toMatchObject({ id, status: 'confirmed', version: 2 })

  const arrivalKey = randomUUID()
  const financialState = async () => {
    const rows = async (table: string) => (await pg.query(
      'SELECT * FROM ' + table + ' WHERE tenant_id=$1 ORDER BY id', [a.tenantId])).rows
    const drawers = await withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, async tx => {
      const amounts = []
      for (const register of [a.register, a.otherRegister]) {
        const entry = await loadShiftDrawerEntry(tx, a.tenantId, register.openingId)
        const summary = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: entry!, currency: 'KWD' })
        amounts.push(summary.expectedCash)
      }
      return amounts
    })
    return {
      deposits: await rows('service_deposits'), receipts: await rows('service_deposit_events'),
      refunds: await rows('service_deposit_refunds'), instructions: await rows('service_deposit_refund_instructions'),
      customers: await rows('customers'), credits: await rows('customer_credit_transactions'),
      sales: await rows('sales'), payments: await rows('payments'), paymentEntries: await rows('payment_entries'),
      journals: await rows('journal_entries'), ledger: await rows('gl_entries'),
      openings: await rows('pos_opening_balances'), drawers,
      depositKeys: (await pg.query("SELECT * FROM idempotency_keys WHERE tenant_id=$1 AND scope LIKE 'service-deposit:%' ORDER BY scope,key",
        [a.tenantId])).rows,
    }
  }
  const before = await financialState()
  expect(before).toMatchObject({
    deposits: [{ id: depositId, appointment_id: id, customer_id: a.customer, collecting_branch_id: a.east,
      version: 2, state: 'held', currency: 'KWD', collected: '2.000', applied: '0.000', refunded: '0.000',
      credited: '0.000', refund_reserved: '0.000' }],
    receipts: [{ id: eventId, operation_id: cashKey, deposit_id: depositId, branch_id: a.east, kind: 'collect',
      method: 'cash', amount: '2.000', pos_opening_entry_id: a.register.openingId, posting_state: 'posted',
      tender_account_id: a.cash, advance_account_id: a.advance }],
    customers: [{ id: a.customer, balance: '0.000' }], drawers: ['22.000', '20.000'],
    credits: [], refunds: [], instructions: [], sales: [], payments: [], paymentEntries: [], journals: [],
    depositKeys: [{ scope: 'service-deposit:collect', key: cashKey }, { scope: 'service-deposit:terms' }],
  })
  expect(before.ledger).toHaveLength(2)
  expect(before.ledger).toEqual(expect.arrayContaining([
    expect.objectContaining({ voucher_type: 'service_deposit', voucher_id: eventId, account_id: a.cash, debit: '2.000', credit: '0.000' }),
    expect.objectContaining({ voucher_type: 'service_deposit', voucher_id: eventId, account_id: a.advance, debit: '0.000', credit: '2.000' }),
  ]))
  const readAttention = async () => {
    const response = await attention(request('GET', undefined, undefined, { customerId: a.customer }))
    expect(response.status).toBe(200)
    return response.json()
  }
  expect(await readAttention()).toEqual({ count: 0, rows: [expect.objectContaining({
    id, branchId: a.east, customerId: a.customer, status: 'confirmed', version: 2,
    state: 'held', depositVersion: 2, amount: '2.000', currency: 'KWD',
  })] })
  const arrived = await status(request('POST', { action: 'arrive', expectedVersion: 2 }, arrivalKey), { params })
  expect(arrived.status).toBe(200)
  expect(await arrived.json()).toMatchObject({ id, status: 'arrived', version: 3 })
  expect((await pg.query('SELECT customer_id, branch_id, status, version FROM service_appointments WHERE tenant_id=$1 AND id=$2',
    [a.tenantId, id])).rows).toEqual([{ customer_id: a.customer, branch_id: a.east, status: 'arrived', version: 3 }])
  expect((await pg.query('SELECT version, kind, branch_id, actor_id, recorded_at > starts_at AND recorded_at < blocked_until AS late ' +
    'FROM service_appointment_events WHERE tenant_id=$1 AND appointment_id=$2 ORDER BY version', [a.tenantId, id])).rows)
    .toMatchObject([{ version: 1, kind: 'created' }, { version: 2, kind: 'confirmed' },
      { version: 3, kind: 'arrived', branch_id: a.east, actor_id: a.actor, late: true }])
  expect(await readAttention()).toEqual({ count: 0, rows: [] })
  expect(await financialState()).toEqual(before)
}, 60000)
