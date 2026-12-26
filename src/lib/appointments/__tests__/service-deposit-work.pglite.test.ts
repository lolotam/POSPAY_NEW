/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { login, pg, request } from '../booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { seedDepositCompany } from '../test-support/service-deposit'
import { PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as create, GET as read } from '@/app/api/service-appointments/[id]/deposit/payment-link/route'
import { POST as send } from '@/app/api/service-appointments/[id]/deposit/payment-link/[attemptId]/send/route'
import { POST as cancel } from '@/app/api/service-appointments/[id]/deposit/payment-link/[attemptId]/cancel/route'
import { runDepositWork } from '../deposits/work'
import { dbConnectionSource } from '@/lib/payments/gateways/db-connection-source'
import { createGateway } from '@/lib/payments/gateways'
import { sendEmailWithLogging } from '@/lib/notifications/email/send'
import { sendSmsWithLogging } from '@/lib/notifications/sms/send'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { scopeOf } from '@/lib/branches/scope'
import { controlDepositLink } from '../deposits/payment-link'
import { withTenant } from '@/lib/db'

jest.mock('@/lib/payments/gateways', () => ({ createGateway: jest.fn() }))
jest.mock('@/lib/payments/gateways/db-connection-source', () => ({ dbConnectionSource: { getConnection: jest.fn() } }))
jest.mock('@/lib/notifications/email/send', () => ({ sendEmailWithLogging: jest.fn() }))

jest.mock('@/lib/notifications/sms/send', () => ({ sendSmsWithLogging: jest.fn() }))

async function fixture() {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price=8 WHERE id=$1', [a.item])
  await pg.query("UPDATE customers SET email='initial@example.test', mobile_phone='+96550000001' WHERE id=$1", [a.customer])
  const connectionId = randomUUID()
  await pg.query(`INSERT INTO payment_connections (id, tenant_id, provider, base_currency, sandbox_secret_enc)
    VALUES ($1,$2,'tap','KWD','fixture')`,
    [connectionId, a.tenantId])
  const connection = tenantConnectionId(connectionId, 'sandbox')
  jest.mocked(dbConnectionSource.getConnection).mockResolvedValue({ id: connection, tenantId: a.tenantId,
    ownerScope: 'tenant', provider: 'tap', mode: 'sandbox', baseCurrency: 'KWD',
    credentials: { apiKey: 'sk_test_fixture', webhookSecret: 'fixture' }, webhookUrl: 'https://example.test/webhook' })
  login(a)
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status)
    .toBe(201)
  const key = randomUUID()
  const reserve = () => create(request('POST', { branchId: a.east, provider: 'tap', expectedAppointmentVersion: 1,
    expectedDepositVersion: 1 }, key), { params })
  const created = await reserve()
  expect(created.status).toBe(202)
  const { id: attemptId } = await created.json()
  return { a, id, params, reserve, attemptId,
    jobs: () => pg.query<{ kind: string; state: string; result_code: string | null; recipient_key: string | null }>(
      'SELECT kind,state,result_code,recipient_key FROM service_deposit_work WHERE tenant_id=$1 ORDER BY created_at',
      [a.tenantId]) }
}

const previousBase = process.env.NEXT_PUBLIC_APP_URL
beforeEach(() => { process.env.NEXT_PUBLIC_APP_URL = 'https://example.test' })
afterEach(() => {
  if (previousBase === undefined) delete process.env.NEXT_PUBLIC_APP_URL
  else process.env.NEXT_PUBLIC_APP_URL = previousBase
  jest.resetAllMocks()
})

it('queues one creation, persists checkout after provider I/O, and rejects stale recipients without a resend', async () => {
  const f = await fixture()
  const checkout = jest.fn().mockResolvedValue({ redirectUrl: 'https://example.test/secret-link', providerRef: 'charge',
    currency: 'KWD' })
  jest.mocked(createGateway).mockReturnValue({ createCheckout: checkout } as unknown as ReturnType<typeof createGateway>)
  expect(await (await f.reserve()).json()).toEqual({ id: f.attemptId, state: 'preparing' })
  expect((await f.jobs()).rows).toHaveLength(1)
  expect(checkout).not.toHaveBeenCalled()
  await runDepositWork(f.a.tenantId)
  expect(checkout).toHaveBeenCalledTimes(1)
  expect((await (await read(request(), { params: f.params })).json()).attempt.url).toContain('secret-link')
  const params = Promise.resolve({ id: f.id, attemptId: f.attemptId })
  const sendKey = randomUUID()
  const sendRequest = () => send(request('POST', { branchId: f.a.east, channel: 'email', locale: 'en' },
    sendKey), { params })
  expect((await sendRequest()).status).toBe(202)
  expect((await sendRequest()).status).toBe(202)
  expect(JSON.stringify((await f.jobs()).rows)).not.toMatch(/example\.test|secret-link|refund/)
  await pg.query("UPDATE customers SET email='new@example.test' WHERE id=$1", [f.a.customer])
  await runDepositWork(f.a.tenantId)
  expect(sendEmailWithLogging).not.toHaveBeenCalled()
  expect((await f.jobs()).rows.at(-1)).toMatchObject({ kind: 'email', state: 'cancelled', result_code: 'recipient_changed' })
})

it('refuses a payment link when the company books its sales and has no bank account', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price=8 WHERE id=$1', [a.item])
  await pg.query("UPDATE customers SET email='initial@example.test' WHERE id=$1", [a.customer])
  const connectionId = randomUUID()
  await pg.query(`INSERT INTO payment_connections (id, tenant_id, provider, base_currency, sandbox_secret_enc)
    VALUES ($1,$2,'tap','KWD','fixture')`, [connectionId, a.tenantId])
  jest.mocked(dbConnectionSource.getConnection).mockResolvedValue({ id: tenantConnectionId(connectionId, 'sandbox'),
    tenantId: a.tenantId, ownerScope: 'tenant', provider: 'tap', mode: 'sandbox', baseCurrency: 'KWD',
    credentials: { apiKey: 'sk_test_fixture', webhookSecret: 'fixture' }, webhookUrl: 'https://example.test/webhook' })
  login(a)
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status)
    .toBe(201)
  // The bank of the company is gone: the money of the customer would have
  // nowhere to land.
  await pg.query('UPDATE chart_of_accounts SET is_active=false WHERE id=$1', [a.bank])
  const refused = await create(request('POST', { branchId: a.east, provider: 'tap', expectedAppointmentVersion: 1,
    expectedDepositVersion: 1 }, randomUUID()), { params })
  expect(refused.status).toBe(422)
  expect(await refused.json()).toEqual({ code: 'DEPOSIT_TENDER_UNAVAILABLE' })
  expect((await pg.query('SELECT id FROM service_deposit_work WHERE tenant_id=$1', [a.tenantId])).rows).toEqual([])
  // A company that books nothing may open the link: there is no voucher to write.
  await pg.query('UPDATE accounting_settings SET auto_post_sales=false WHERE tenant_id=$1', [a.tenantId])
  expect((await create(request('POST', { branchId: a.east, provider: 'tap', expectedAppointmentVersion: 1,
    expectedDepositVersion: 1 }, randomUUID()), { params })).status).toBe(202)
})

it('does not retry a lost processing lease or send a superseded link', async () => {
  const f = await fixture()
  await pg.query(`UPDATE service_deposit_work SET state='processing', locked_until=clock_timestamp()-interval '1 second'
    WHERE gateway_transaction_id=$1`, [f.attemptId])
  await runDepositWork(f.a.tenantId)
  expect((await f.jobs()).rows[0]).toMatchObject({ state: 'unknown', result_code: 'lease_expired' })
  await runDepositWork(f.a.tenantId)
  expect(createGateway).not.toHaveBeenCalled()
  const params = Promise.resolve({ id: f.id, attemptId: f.attemptId })
  expect((await cancel(request('POST', { branchId: f.a.east }, randomUUID()), { params })).status).toBe(200)
  expect((await (await read(request(), { params: f.params })).json()).attempt).toBeNull()
})

it('requires the current version to replace an unpaid link and skips its queued delivery', async () => {
  const f = await fixture()
  const pay = (expectedDepositVersion: number) => collect(request('POST', {
    method: 'cash', amount: '2', branchId: f.a.east, expectedAppointmentVersion: 1, expectedDepositVersion,
    openingId: f.a.register.openingId, profileId: f.a.register.profileId,
  }, randomUUID()), { params: f.params })
  const stale = await pay(1)
  expect(stale.status).toBe(409)
  expect(await stale.json()).toEqual({ code: 'DEPOSIT_CHANGED' })
  expect((await pay(2)).status).toBe(202)
  expect((await (await read(request(), { params: f.params })).json()).attempt).toBeNull()
  await runDepositWork(f.a.tenantId)
  expect(createGateway).not.toHaveBeenCalled()
  expect((await f.jobs()).rows[0]).toMatchObject({ state: 'cancelled' })
})

it('rolls back a reserved replacement with its job when the transaction fails', async () => {
  const f = await fixture()
  const params = Promise.resolve({ id: f.id, attemptId: f.attemptId })
  expect((await cancel(request('POST', { branchId: f.a.east }, randomUUID()), { params })).status).toBe(200)
  const session = { user: { id: f.a.actor, tenantId: f.a.tenantId } }
  await expect(withTenant(session, async tx => {
    const response = await controlDepositLink(tx, session, scopeOf(session), f.id, randomUUID(), { action: 'create',
      input: { branchId: f.a.east, provider: 'tap', expectedDepositVersion: 3, expectedAppointmentVersion: 1 } })
    expect(response.status).toBe(202)
    throw new Error('rollback fixture')
  })).rejects.toThrow('rollback fixture')
  expect((await f.jobs()).rows).toHaveLength(1)
  expect((await pg.query('SELECT count(*)::int AS count FROM gateway_transactions WHERE tenant_id=$1',
    [f.a.tenantId])).rows).toEqual([{ count: 1 }])
})

it('does not dispatch against a disabled connection or a superseded job', async () => {
  const f = await fixture()
  await pg.query("UPDATE payment_connections SET mode='live' WHERE tenant_id=$1", [f.a.tenantId])
  await runDepositWork(f.a.tenantId)
  expect(createGateway).not.toHaveBeenCalled()
  expect((await f.jobs()).rows[0]).toMatchObject({ state: 'failed', result_code: 'connection_unavailable' })
  expect((await pg.query('SELECT status FROM gateway_transactions WHERE id=$1', [f.attemptId])).rows)
    .toEqual([{ status: 'cancelled' }])
})

it('retains an ambiguous provider failure and never blindly recreates the checkout', async () => {
  const f = await fixture()
  const checkout = jest.fn().mockRejectedValue(new Error('provider connection lost'))
  jest.mocked(createGateway).mockReturnValue({ createCheckout: checkout } as unknown as ReturnType<typeof createGateway>)
  await runDepositWork(f.a.tenantId)
  await runDepositWork(f.a.tenantId)
  expect(checkout).toHaveBeenCalledTimes(1)
  expect((await f.jobs()).rows[0]).toMatchObject({ state: 'unknown', result_code: 'delivery_uncertain' })
})

it.each(['sms', 'email'] as const)('retries %s quota failures with redaction and stops after three attempts', async channel => {
  const f = await fixture()
  const url = 'https://example.test/private-delivery-link'
  const checkout = jest.fn().mockResolvedValue({ redirectUrl: url, providerRef: 'charge', currency: 'KWD' })
  jest.mocked(createGateway).mockReturnValue({ createCheckout: checkout } as unknown as ReturnType<typeof createGateway>)
  await runDepositWork(f.a.tenantId)
  const params = Promise.resolve({ id: f.id, attemptId: f.attemptId })
  const deliver = channel === 'sms' ? jest.mocked(sendSmsWithLogging) : jest.mocked(sendEmailWithLogging)
  const quota = { success: false, issue: { code: 'DELIVERY_RATE_LIMITED' as const } }
  const enqueue = async (key: string) => {
    const response = await send(request('POST', { branchId: f.a.east, channel, locale: 'en' }, key), { params })
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ id: f.attemptId, state: 'queued' })
  }
  const jobs = () => pg.query<{ id: string; state: string; attempts: number }>(`SELECT *,
    available_at > clock_timestamp() AS deferred FROM service_deposit_work
    WHERE gateway_transaction_id=$1 AND kind=$2`, [f.attemptId, channel])
  const release = () => pg.query(`UPDATE service_deposit_work SET available_at=clock_timestamp()
    WHERE gateway_transaction_id=$1 AND kind=$2 AND state='pending'`, [f.attemptId, channel])
  const sweep = () => runDepositWork(f.a.tenantId)

  const key = randomUUID()
  await enqueue(key)
  await enqueue(key)
  expect((await jobs()).rows).toHaveLength(1)
  deliver.mockResolvedValueOnce(quota).mockResolvedValueOnce({ success: true, messageId: 'msg-ok-1' })
  await sweep()
  expect((await jobs()).rows).toEqual([expect.objectContaining({ state: 'pending', result_code: 'quota', attempts: 1, deferred: true })])
  await release()
  await sweep()
  expect((await jobs()).rows).toEqual([expect.objectContaining({ state: 'sent', result_code: 'delivered',
    attempts: 2, provider_message_id: 'msg-ok-1' })])

  await enqueue(randomUUID())
  deliver.mockResolvedValue(quota)
  for (const attempts of [1, 2, 3]) {
    await release()
    await sweep()
    const rows = (await jobs()).rows.filter(row => row.state !== 'sent')
    expect(rows).toEqual([expect.objectContaining({ attempts, state: attempts === 3 ? 'failed' : 'pending', result_code: 'quota' })])
  }
  await sweep()
  expect(deliver).toHaveBeenCalledTimes(5)
  for (const [, , options] of deliver.mock.calls) expect(options).toEqual({ redact: true })
  const stored = JSON.stringify((await pg.query('SELECT * FROM service_deposit_work WHERE gateway_transaction_id=$1',
    [f.attemptId])).rows)
  for (const raw of ['50000001', 'initial@example.test', url]) expect(stored).not.toContain(raw)
})
