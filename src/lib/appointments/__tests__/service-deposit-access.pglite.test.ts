/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { bookingFixtureDay, login, pg, request } from '../booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence, seedBookingShift } from '../booking/test-support/fixtures'
import { seedDepositTenants } from '../test-support/service-deposit'
import { GET as read, PUT as terms } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as preview } from '@/app/api/service-appointments/preview/route'
import { POST as move } from '@/app/api/service-appointments/[id]/move/route'
import { POST as cancel } from '@/app/api/service-appointments/[id]/status/route'
import { GET as refunds } from '@/app/api/service-appointments/deposit-refunds/route'
import { POST as selectRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirmRefund } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const post = (body: object, key = randomUUID()) => request('POST', body, key)

async function fixture(funded = false, agreed = '2') {
  const { eligible: a } = await seedDepositTenants(pg.query.bind(pg))
  const day = bookingFixtureDay(30)
  await seedBookingShift(pg.query.bind(pg), a, { day, branchId: a.west, staffUserId: a.otherStaff })
  const id = await reserveFixture(pg.query.bind(pg), a, { day })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price=8 WHERE id=$1', [a.item])
  login(a)
  expect((await terms(request('PUT', { amount: agreed, expectedAppointmentVersion: 1 }, randomUUID()), ctx(id))).status).toBe(201)
  if (funded) {
    expect((await collect(post({ method: 'cash', amount: '2', branchId: a.east, openingId: a.register.openingId,
      profileId: a.register.profileId, expectedAppointmentVersion: 1, expectedDepositVersion: 1 }), ctx(id))).status).toBe(200)
  }
  return { a, id, day }
}

it('records one authorised move, keeps the collecting branch, filters history and routes refunds to the collecting branch', async () => {
  const { a, id, day } = await fixture(true)
  const target = { appointmentId: id, expectedVersion: 1, branchId: a.west, staffUserId: a.otherStaff,
    scheduledDate: day, scheduledTime: '10:00' }
  const quoted = await preview(request('POST', target))
  expect(quoted.status).toBe(200)
  const { previewRevision } = await quoted.json()
  const key = randomUUID()
  const transfer = () => move(post({ ...target, previewRevision }, key), ctx(id))
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1", [a.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)', [a.tenantId, a.actor, a.east])
  expect((await transfer()).status).toBe(404)
  await pg.query("UPDATE users SET access_mode='company' WHERE id=$1", [a.actor])
  expect((await move(post({ ...target, previewRevision: 'stale' }), ctx(id))).status).toBe(409)
  expect((await pg.query("SELECT id FROM service_deposit_events WHERE tenant_id=$1 AND kind='move'", [a.tenantId])).rows)
    .toEqual([])
  expect((await transfer()).status).toBe(200)
  expect((await transfer()).headers.get('Idempotent-Replay')).toBe('true')
  expect((await pg.query(`SELECT kind, from_branch_id, to_branch_id FROM service_deposit_events
    WHERE tenant_id=$1 AND kind='move'`, [a.tenantId])).rows)
    .toEqual([{ kind: 'move', from_branch_id: a.east, to_branch_id: a.west }])
  expect(await (await read(request('GET'), ctx(id))).json()).toMatchObject({
    branchId: a.west, deposit: { collectingBranchId: a.east, earnedBranchId: null, collected: '2.000' },
  })
  await pg.query("UPDATE users SET access_mode='scoped', role='report_user' WHERE id=$1", [a.actor])
  await pg.query('UPDATE user_scopes SET branch_id=$2 WHERE user_id=$1', [a.actor, a.west])
  expect((await transfer()).status).toBe(403)
  const viewer = await (await read(request('GET'), ctx(id))).json()
  expect(viewer).toMatchObject({ deposit: { collectingBranchId: null }, methods: [], canApprove: false, history: [] })
  expect((await refunds(request('GET', undefined, undefined, { branchId: a.east }))).status).toBe(404)
  await pg.query("UPDATE users SET access_mode='company', role='manager' WHERE id=$1", [a.actor])
  expect((await cancel(post({ action: 'cancel', expectedVersion: 2, reason: 'Customer request' }), ctx(id))).status).toBe(200)
  expect((await (await refunds(request('GET', undefined, undefined, { branchId: a.west }))).json()).rows).toEqual([])
  expect((await (await refunds(request('GET', undefined, undefined, { branchId: a.east }))).json()).rows)
    .toEqual([expect.objectContaining({ amount: '2.000', collectingBranchId: a.east })])
})

it('binds the waiver to current terms and consumes approval only once', async () => {
  const { a, id } = await fixture()
  const intent = { action: 'waive', amount: '2', expectedVersion: 1, reason: 'Service courtesy' }
  const issuance = await approve(post(intent), ctx(id))
  expect(issuance.status).toBe(201)
  const { approvalId } = await issuance.json()
  expect((await adjust(post({ ...intent, approvalId, reason: 'Altered intent' }), ctx(id))).status).toBe(409)
  const key = randomUUID()
  const consume = () => adjust(post({ ...intent, approvalId }, key), ctx(id))
  expect((await consume()).status).toBe(200)
  expect((await consume()).headers.get('Idempotent-Replay')).toBe('true')
  expect((await adjust(post({ ...intent, approvalId }), ctx(id))).status).toBe(409)
  expect((await pg.query(`SELECT kind FROM service_deposit_events WHERE tenant_id=$1 ORDER BY sequence`, [a.tenantId])).rows)
    .toEqual([{ kind: 'approve' }, { kind: 'waive' }])
  await pg.query("UPDATE users SET role='report_user' WHERE id=$1", [a.actor])
  expect((await consume()).status).toBe(404)
})

it('rejects waiving an already funded deposit or an initial zero agreement', async () => {
  for (const [funded, amount] of [[true, '2'], [false, '0']] as const) {
    const { id } = await fixture(funded, amount)
    const response = await approve(post({ action: 'waive', amount: '2', expectedVersion: funded ? 2 : 1,
      reason: 'Not waivable' }), ctx(id))
    expect(response.status).toBe(409)
  }
})

it('closes an unpaid link during waiver and refuses a later collection', async () => {
  const { a, id } = await fixture()
  const gatewayId = randomUUID()
  await pg.query("UPDATE service_deposits SET state='link_pending' WHERE appointment_id=$1", [id])
  await pg.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id,
    order_ref, amount, currency, status, period_months, deposit_id, deposit_branch_id, deposit_expires_at)
    SELECT $1::uuid, tenant_id, 'tenant', 'tap', 'fixture', $1::uuid::text, 2, 'KWD', 'pending',
      NULL, service_deposits.id, $3, now()+interval '15 minutes' FROM service_deposits WHERE appointment_id=$2`,
  [gatewayId, id, a.east])
  const intent = { action: 'waive', amount: '2.000', expectedVersion: 1, reason: 'Courtesy' }
  const issued = await approve(post(intent), ctx(id))
  expect(issued.status).toBe(201)
  const { approvalId } = await issued.json()
  expect((await adjust(post({ ...intent, approvalId }), ctx(id))).status).toBe(200)
  expect((await pg.query('SELECT status, deposit_close_reason FROM gateway_transactions WHERE id=$1', [gatewayId])).rows)
    .toEqual([{ status: 'cancelled', deposit_close_reason: 'manager_waiver' }])
  expect((await collect(post({ method: 'cash', amount: '2', branchId: a.east, openingId: a.register.openingId,
    profileId: a.register.profileId, expectedAppointmentVersion: 1, expectedDepositVersion: 2 }), ctx(id))).status).toBe(409)
  await expect(pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id,
      kind, amount, currency, branch_id, actor_kind, method, gateway_transaction_id, posting_state, occurred_at)
      SELECT tenant_id, id, 3, gen_random_uuid(), 'collect', 2, 'KWD', $2, 'gateway', 'online',
        $3, 'disabled', now() FROM service_deposits WHERE appointment_id = $1`, [id, a.east, gatewayId])
    await tx.query(`UPDATE service_deposits SET state = 'held', collected = 2, collecting_branch_id = $2
      WHERE appointment_id = $1`, [id, a.east])
  })).rejects.toMatchObject({ code: 'P4011' })
  expect((await pg.query("SELECT id FROM service_deposit_events WHERE tenant_id=$1 AND kind='collect'", [a.tenantId])).rows)
    .toEqual([])
})

it('appends an approved increase and reserves an approved reduction without changing the first receipt', async () => {
  const { a, id } = await fixture(true)
  const increase = { action: 'increase', method: 'cash', amount: '1', expectedVersion: 2, reason: 'Approved difference' }
  const issued = await approve(post(increase), ctx(id))
  expect(issued.status).toBe(201)
  const { approvalId } = await issued.json()
  const add = await adjust(post({ ...increase, approvalId, openingId: a.register.openingId, profileId: a.register.profileId }), ctx(id))
  expect(add.status).toBe(200)
  const reduce = { action: 'decrease', amount: '0.500', expectedVersion: 3, reason: 'Approved partial refund' }
  const reduction = await approve(post(reduce), ctx(id))
  expect(reduction.status).toBe(201)
  const second = await reduction.json()
  expect((await adjust(post({ ...reduce, expectedVersion: 2, approvalId: second.approvalId }), ctx(id))).status)
    .toBe(409)
  expect((await adjust(post({ ...reduce, approvalId: second.approvalId }), ctx(id))).status).toBe(200)
  expect((await pg.query(`SELECT kind, amount FROM service_deposit_events WHERE tenant_id=$1
    AND kind IN ('collect','adjust_in') ORDER BY sequence`, [a.tenantId])).rows)
    .toEqual([{ kind: 'collect', amount: '2.000' }, { kind: 'adjust_in', amount: '1.000' }])
  expect((await (await refunds(request('GET', undefined, undefined, { branchId: a.east }))).json()).rows)
    .toEqual([expect.objectContaining({ amount: '0.500', purpose: 'adjustment' })])
})

it('denies payout select and confirm idempotent replays after payServiceDepositRefunds is revoked', async () => {
  const { a, id } = await fixture(true)
  expect((await cancel(post({ action: 'cancel', expectedVersion: 1, reason: 'Customer request' }), ctx(id))).status).toBe(200)
  const refundRow = (await pg.query<{ id: string }>(
    `SELECT id FROM service_deposit_refunds WHERE tenant_id = $1 AND purpose = 'cancel' AND state = 'due'`,
    [a.tenantId],
  )).rows[0]
  expect(refundRow).toBeDefined()
  const refundCtx = { params: Promise.resolve({ id, refundId: refundRow.id }) }

  const selectKey = randomUUID()
  const selectCall = () => selectRefund(post({ version: 1, method: 'cash', amount: '2.000' }, selectKey), refundCtx)
  const firstSelect = await selectCall()
  expect(firstSelect.status).toBe(200)
  const replaySelect = await selectCall()
  expect(replaySelect.status).toBe(200)
  expect(replaySelect.headers.get('Idempotent-Replay')).toBe('true')

  const confirmKey = randomUUID()
  const confirmCall = () => confirmRefund(post({
    version: 2,
    reference: 'cash-revoke-proof',
    confirmed: true,
    openingId: a.register.openingId,
    profileId: a.register.profileId,
  }, confirmKey), refundCtx)
  const firstConfirm = await confirmCall()
  expect(firstConfirm.status).toBe(200)
  const replayConfirm = await confirmCall()
  expect(replayConfirm.status).toBe(200)
  expect(replayConfirm.headers.get('Idempotent-Replay')).toBe('true')

  const eventsBefore = (await pg.query(
    `SELECT id, sequence, kind, amount, source_event_id, refund_id, posting_state
     FROM service_deposit_events WHERE tenant_id = $1 ORDER BY sequence`,
    [a.tenantId],
  )).rows
  const refundsBefore = (await pg.query(
    `SELECT id, state, amount, purpose, version FROM service_deposit_refunds WHERE tenant_id = $1 ORDER BY id`,
    [a.tenantId],
  )).rows
  const instructionsBefore = (await pg.query(
    `SELECT id, refund_id, state, method, version FROM service_deposit_refund_instructions WHERE tenant_id = $1 ORDER BY id`,
    [a.tenantId],
  )).rows

  await pg.query(
    `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
     VALUES ($1, 'manager', 'payServiceDepositRefunds', false)`,
    [a.tenantId],
  )

  const deniedSelect = await selectCall()
  expect(deniedSelect.status).toBe(404)
  expect(await deniedSelect.json()).toMatchObject({ code: 'NOT_FOUND' })
  const deniedConfirm = await confirmCall()
  expect(deniedConfirm.status).toBe(404)
  expect(await deniedConfirm.json()).toMatchObject({ code: 'NOT_FOUND' })

  const eventsAfter = (await pg.query(
    `SELECT id, sequence, kind, amount, source_event_id, refund_id, posting_state
     FROM service_deposit_events WHERE tenant_id = $1 ORDER BY sequence`,
    [a.tenantId],
  )).rows
  const refundsAfter = (await pg.query(
    `SELECT id, state, amount, purpose, version FROM service_deposit_refunds WHERE tenant_id = $1 ORDER BY id`,
    [a.tenantId],
  )).rows
  const instructionsAfter = (await pg.query(
    `SELECT id, refund_id, state, method, version FROM service_deposit_refund_instructions WHERE tenant_id = $1 ORDER BY id`,
    [a.tenantId],
  )).rows

  expect(eventsAfter).toEqual(eventsBefore)
  expect(refundsAfter).toEqual(refundsBefore)
  expect(instructionsAfter).toEqual(instructionsBefore)
})
