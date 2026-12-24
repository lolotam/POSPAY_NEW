/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { bookingFixtureDay, login, pg, request } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { applyVerifiedDepositCapture } from '@/lib/payments/gateways/tenant-deposit-payment'
import type { GatewayConnection, GatewayProvider, GatewayStatusResult, GatewayVerifiedEvent } from '@/lib/payments/gateways/types'
import { NextRequest } from 'next/server'
import { POST as webhook } from '../route'
import { dbConnectionSource, loadTenantConnectionRow } from '@/lib/payments/gateways/db-connection-source'
import { resetGatewayFetchImpl, setGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { tapCanonicalString, tapSignature } from '@/lib/payments/gateways/tap'
import { myfatoorahCanonicalString, myfatoorahSignature, MYFATOORAH_SIGNATURE_FIELDS } from '@/lib/payments/gateways/myfatoorah'
import { upaymentsSignature } from '@/lib/payments/gateways/upayments'
import { GET as readDeposit, PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { GET as getPosDailySummary } from '@/app/api/pos-daily-summary/route'
import { resolveTimeZone } from '@/i18n/formatting'
import { POST as preview } from '@/app/api/service-appointments/preview/route'
import { POST as move } from '@/app/api/service-appointments/[id]/move/route'
import { POST as collectCounter } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as cancel } from '@/app/api/service-appointments/[id]/status/route'
import { POST as select } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { POST as confirm } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { gatewayTransactions } from '@/lib/db/schema'
import { withTenant } from '@/lib/db'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

jest.mock('@/lib/db', () => ({
  ...jest.requireActual('@/lib/db'),
  db: new Proxy({}, { get: (_target, key) => Reflect.get(drizzle(pg), key) }),
}))

jest.mock('@/lib/payments/gateways/db-connection-source', () => ({
  dbConnectionSource: { getConnection: jest.fn() }, loadTenantConnectionRow: jest.fn(),
}))
jest.mock('@/lib/auth/public-read-limit', () => ({ limitPublicRead: jest.fn().mockResolvedValue(null) }))

afterEach(() => { resetGatewayFetchImpl(); jest.clearAllMocks() })

async function fixture(provider: GatewayProvider = 'tap') {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: '2099-01-02' })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price = 8 WHERE id = $1', [a.item])
  login(a)
  const params = Promise.resolve({ id })
  expect((await agree(request('PUT', { amount: '2', expectedAppointmentVersion: 1 }, randomUUID()), { params })).status)
    .toBe(201)
  const [deposit] = (await pg.query<{ id: string }>('SELECT id FROM service_deposits WHERE appointment_id=$1', [id])).rows
  const attempt = randomUUID()
  const order = randomUUID()
  const connectionId = randomUUID()
  const webhookUrl = `https://example.test/api/payments/webhook/${provider}/${connectionId}`
  const connection: GatewayConnection = { id: `tenant:${connectionId}:sandbox`, ownerScope: 'tenant',
    tenantId: a.tenantId, provider, mode: 'sandbox', baseCurrency: 'KWD', webhookUrl,
    credentials: { apiKey: 'sk_test_fixture', webhookSecret: 'fixture-secret' } }
  await pg.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id, order_ref,
    amount, currency, period_months, deposit_id, deposit_branch_id, deposit_expires_at)
    VALUES ($1,$2,'tenant',$7,$3,$4,2,'KWD',NULL,$5,$6,now()+interval '1 hour')`,
  [attempt, a.tenantId, connection.id, order, deposit.id, a.east, provider])
  await pg.query("UPDATE service_deposits SET state='link_pending' WHERE id=$1", [deposit.id])
  const [hint] = await withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, tx =>
    tx.select().from(gatewayTransactions).where(eq(gatewayTransactions.id, attempt)))
  const status: GatewayStatusResult = { status: 'paid', amount: '2.000', amountMinor: BigInt(2000),
    providerRef: 'charge', providerTransactionId: 'charge', orderRef: order, currency: 'KWD',
    baseCurrency: 'KWD', paidAt: null }
  const event = { kind: 'payment', handled: true, currency: 'KWD', amount: '2', providerRef: 'charge',
    orderRef: order } as GatewayVerifiedEvent
  return { a, id, params, deposit, attempt, connection, status, event, hint, connectionId, webhookUrl,
    collect: (changes: Partial<GatewayStatusResult> = {}, raw: unknown = null) =>
      applyVerifiedDepositCapture(hint, connection, { ...status, ...changes }, { ...event, raw }),
    receipt: () => pg.query(`SELECT method, branch_id, pos_opening_entry_id, posting_state FROM service_deposit_events
      WHERE deposit_id=$1 AND kind='collect'`, [deposit.id]) }
}

function signedFixture(provider: GatewayProvider, f: Awaited<ReturnType<typeof fixture>>, eventId: string) {
  const order = f.status.orderRef
  const { credentials } = f.connection
  if (provider === 'tap') {
    const payload = { id: 'charge', object: 'charge', status: 'CAPTURED', reference: { order },
      amount: '2.000', currency: 'KWD', eventId }
    const canonical = tapCanonicalString({ id: payload.id, amount: payload.amount, currency: payload.currency,
      status: payload.status, gatewayReference: '', paymentReference: '', created: '' })
    return { body: JSON.stringify(payload), headers: { hashstring: tapSignature(canonical, credentials.webhookSecret!) },
      inquiry: payload }
  }
  if (provider === 'myfatoorah') {
    const data = { Invoice: { Id: 'invoice', Status: 'Paid', ExternalIdentifier: order },
      Transaction: { Status: 'SUCCESS', PaymentId: 'payment' } }
    const canonical = myfatoorahCanonicalString(data, MYFATOORAH_SIGNATURE_FIELDS.PAYMENT_STATUS_CHANGED)
    return { body: JSON.stringify({ Event: { Code: 1, Id: eventId }, Data: data }),
      headers: { 'myfatoorah-signature': myfatoorahSignature(canonical, credentials.webhookSecret!) },
      inquiry: { IsSuccess: true, Data: { InvoiceId: 'invoice', InvoiceStatus: 'Paid',
        CustomerReference: order, InvoiceValue: '2.000', InvoiceTransactions: [
          { TransactionStatus: 'SUCCESS', PaymentId: 'payment' },
        ] } } }
  }
  const transaction = { track_id: 'track', requested_order_id: order, merchant_requested_order_id: order,
    result: 'CAPTURED', total_price: '2.000', currency_type: 'KWD', eventId }
  const body = JSON.stringify(transaction)
  const timestamp = String(Math.floor(Date.now() / 1000))
  return { body, headers: { 'x-signature': upaymentsSignature(timestamp, 'POST', f.webhookUrl,
    body, credentials.webhookSecret!), 'x-timestamp': timestamp },
  inquiry: { status: true, data: { transaction } } }
}

it.each(['cash', 'wamd'] as const)('allows %s after an unpaid link, and rejects another collection after payment', async method => {
  for (const paid of [false, true]) {
    const f = await fixture()
    await pg.query("UPDATE tenants SET salon_wamd_mobile='+96512345678' WHERE id=$1", [f.a.tenantId])
    if (paid) expect(await f.collect()).toMatchObject({ kind: 'applied' })
    const response = await collectCounter(request('POST', {
      branchId: f.a.east, amount: '2', expectedAppointmentVersion: 1, expectedDepositVersion: paid ? 2 : 1,
      ...(method === 'cash' ? { method, openingId: f.a.register.openingId, profileId: f.a.register.profileId }
        : { method, reference: 'counter-proof', salonMobile: '+96512345678', confirmed: true }),
    }, randomUUID()), { params: f.params })
    expect(response.status).toBe(paid ? 409 : 202)
    if (paid) expect(await response.json()).toEqual({ code: 'DEPOSIT_ALREADY_COLLECTED' })
    else {
      expect((await pg.query('SELECT status, deposit_close_reason FROM gateway_transactions WHERE id=$1', [f.attempt])).rows)
        .toEqual([{ status: 'cancelled', deposit_close_reason: 'counter_collection' }])
      expect(await f.collect()).toMatchObject({ kind: 'needs_review', reason: 'capture_after_close' })
    }
    expect((await f.receipt()).rows).toEqual([expect.objectContaining({ method: paid ? 'online' : method })])
    expect((await pg.query('SELECT count(*)::int AS count, sum(credit) AS credit FROM gl_entries WHERE tenant_id=$1 AND account_id=$2',
      [f.a.tenantId, f.a.advance])).rows).toEqual([{ count: 1, credit: '2.000' }])
  }
})

it.each(['tap', 'myfatoorah', 'upayments'] as const)('verifies %s signatures at the route and credits once', async provider => {
  const f = await fixture(provider)
  jest.mocked(loadTenantConnectionRow).mockResolvedValue({ tenantId: f.a.tenantId, provider,
    sandboxSecretEnc: 'fixture' } as Awaited<ReturnType<typeof loadTenantConnectionRow>>)
  jest.mocked(dbConnectionSource.getConnection).mockImplementation(async id => id === f.connection.id ? f.connection : null)
  const fetchProvider = jest.fn(async () => new Response(JSON.stringify(signedFixture(provider, f, 'inquiry').inquiry)))
  setGatewayFetchImpl(fetchProvider)
  async function notify(eventId: string, forged = false) {
    const signed = signedFixture(provider, f, eventId)
    const headers = new Headers()
    for (const [key, value] of Object.entries(signed.headers)) {
      if (value) headers.set(key, forged && key !== 'x-timestamp' ? 'forged' : value)
    }
    return webhook(new NextRequest(f.webhookUrl, { method: 'POST', headers, body: signed.body }),
      { params: Promise.resolve({ provider, connectionId: f.connectionId }) })
  }
  expect((await notify('forged', true)).status).toBe(401)
  expect(fetchProvider).not.toHaveBeenCalled()
  expect(await (await notify('first')).json()).toEqual({ status: 'applied' })
  expect(await (await notify('retry')).json()).toEqual({ status: 'duplicate' })
  jest.mocked(loadTenantConnectionRow).mockResolvedValue({ tenantId: randomUUID(), provider,
    sandboxSecretEnc: 'other-tenant' } as Awaited<ReturnType<typeof loadTenantConnectionRow>>)
  expect((await notify('another-tenant')).status).toBe(401)
  expect(fetchProvider).toHaveBeenCalledTimes(2)
  expect((await f.receipt()).rows).toHaveLength(1)
  expect((await pg.query(`SELECT count(*)::int AS count, sum(credit) AS credit FROM gl_entries
    WHERE tenant_id=$1 AND account_id=$2`, [f.a.tenantId, f.a.advance])).rows)
    .toEqual([{ count: 1, credit: '2.000' }])
  await withTenant({ user: { tenantId: f.a.tenantId, id: f.a.actor } }, async tx => {
    const entry = await loadShiftDrawerEntry(tx, f.a.tenantId, f.a.register.openingId)
    const drawer = await computeShiftDrawerSummary({ db: tx, tenantId: f.a.tenantId, entry: entry!, currency: 'KWD' })
    expect(drawer.expectedCash).toBe('20.000')
  })
})

it('credits Customer Advances once across event IDs, then permits a full manual refund', async () => {
  const f = await fixture()
  expect(await f.collect({}, { eventId: 'capture' })).toMatchObject({ kind: 'applied' })
  expect(await f.collect({}, { eventId: 'retry' })).toEqual({ kind: 'duplicate' })
  expect((await f.receipt()).rows).toEqual([{ method: 'online', branch_id: f.a.east, pos_opening_entry_id: null,
    posting_state: 'posted' }])
  expect((await pg.query(`SELECT count(*)::int AS count, sum(credit) AS credit FROM gl_entries
    WHERE tenant_id=$1 AND account_id=$2`, [f.a.tenantId, f.a.advance])).rows)
    .toEqual([{ count: 1, credit: '2.000' }])
  expect((await cancel(request('POST', { action: 'cancel', expectedVersion: 1, reason: 'Customer request' },
    randomUUID()), { params: f.params })).status).toBe(200)
  const [refund] = (await pg.query<{ id: string }>('SELECT id FROM service_deposit_refunds WHERE deposit_id=$1',
    [f.deposit.id])).rows
  const params = Promise.resolve({ id: f.id, refundId: refund.id })
  expect((await select(request('POST', { method: 'bank_transfer', amount: '2', version: 1,
    destination: 'GB82WEST12345698765432' }, randomUUID()), { params })).status).toBe(200)
  expect((await confirm(request('POST', { version: 2, reference: 'manual-wire', confirmed: true },
    randomUUID()), { params })).status).toBe(200)
  expect(await f.collect()).toEqual({ kind: 'duplicate' })
  expect((await pg.query('SELECT state FROM service_deposits WHERE id=$1', [f.deposit.id])).rows)
    .toEqual([{ state: 'settled' }])
  await withTenant({ user: { tenantId: f.a.tenantId, id: f.a.actor } }, async tx => {
    const entry = await loadShiftDrawerEntry(tx, f.a.tenantId, f.a.register.openingId)
    const drawer = await computeShiftDrawerSummary({ db: tx, tenantId: f.a.tenantId, entry: entry!, currency: 'KWD' })
    expect(drawer.expectedCash).toBe('20.000')
  })
})

it.each([
  ['mismatched amount', { amount: '2.001', amountMinor: BigInt(2001) }, 'amount_mismatch'],
  ['wrong currency', { currency: 'USD' }, 'currency_mismatch'],
  ['missing payment ID', { providerTransactionId: undefined }, 'payment_id_missing'],
] as const)('rejects %s without posting', async (_label, status, reason) => {
  const f = await fixture()
  expect(await f.collect(status)).toEqual({ kind: 'needs_review', reason })
  expect((await f.receipt()).rows).toEqual([])
})

it('rejects a different tenant connection and an expired link without posting', async () => {
  const f = await fixture()
  expect(await applyVerifiedDepositCapture(f.hint, { ...f.connection, tenantId: randomUUID() }, f.status, f.event))
    .toEqual({ kind: 'not_found' })
  await pg.query(`UPDATE gateway_transactions SET created_at=now()-interval '2 hours',
    deposit_expires_at=now()-interval '1 hour' WHERE id=$1`, [f.attempt])
  expect(await f.collect()).toEqual({ kind: 'needs_review', reason: 'capture_after_expiry' })
  expect((await f.receipt()).rows).toEqual([])
})

it('keeps a cancelled attempt closed when the provider pays late', async () => {
  const f = await fixture()
  expect((await cancel(request('POST', { action: 'cancel', expectedVersion: 1, reason: 'Customer request' },
    randomUUID()), { params: f.params })).status).toBe(200)
  expect(await f.collect()).toEqual({ kind: 'needs_review', reason: 'capture_after_close' })
  expect((await f.receipt()).rows).toEqual([])
  expect((await pg.query('SELECT status,review_required FROM gateway_transactions WHERE id=$1', [f.attempt])).rows)
    .toEqual([{ status: 'cancelled', review_required: true }])
})

it('rolls back the receipt on required posting failure and credits on verified redelivery', async () => {
  const f = await fixture()
  await pg.query('UPDATE accounting_settings SET default_advance_received_account_id=NULL WHERE tenant_id=$1',
    [f.a.tenantId])
  await expect(f.collect()).rejects.toThrow()
  expect((await f.receipt()).rows).toEqual([])
  expect((await pg.query('SELECT status FROM gateway_transactions WHERE id=$1', [f.attempt])).rows)
    .toEqual([{ status: 'pending' }])
  await pg.query('UPDATE accounting_settings SET default_advance_received_account_id=$2 WHERE tenant_id=$1',
    [f.a.tenantId, f.a.advance])
  expect(await f.collect()).toMatchObject({ kind: 'applied' })
  expect((await pg.query(`SELECT count(*)::int AS count FROM activity_logs WHERE tenant_id=$1
    AND entity_id=$2 AND entity_type='service-deposit' AND metadata->>'purpose'='payment_link'`,
  [f.a.tenantId, f.deposit.id])).rows).toEqual([{ count: 1 }])
})

it('flags a signed dispute for review without adding or reversing any financial facts', async () => {
  const f = await fixture('myfatoorah')
  jest.mocked(loadTenantConnectionRow).mockResolvedValue({ tenantId: f.a.tenantId, provider: 'myfatoorah',
    sandboxSecretEnc: 'fixture' } as Awaited<ReturnType<typeof loadTenantConnectionRow>>)
  jest.mocked(dbConnectionSource.getConnection).mockImplementation(async id => id === f.connection.id ? f.connection : null)
  const paid = signedFixture('myfatoorah', f, 'capture')
  setGatewayFetchImpl(async () => new Response(JSON.stringify(paid.inquiry)))
  const params = Promise.resolve({ provider: 'myfatoorah', connectionId: f.connectionId })
  const response = await webhook(new NextRequest(f.webhookUrl, { method: 'POST',
    headers: { 'myfatoorah-signature': paid.headers['myfatoorah-signature']! }, body: paid.body }), { params })
  expect(await response.json()).toEqual({ status: 'applied' })
  const data = { Dispute: { DisputeTransactionId: 'dispute', Status: 'OPEN' },
    Invoice: { Id: 'invoice', Status: 'Paid', ExternalIdentifier: f.status.orderRef },
    Transaction: { Status: 'SUCCESS', PaymentId: 'payment' } }
  const canonical = myfatoorahCanonicalString(data, MYFATOORAH_SIGNATURE_FIELDS.DISPUTE_STATUS_CHANGED)
  const dispute = await webhook(new NextRequest(f.webhookUrl, { method: 'POST',
    headers: { 'myfatoorah-signature': myfatoorahSignature(canonical, f.connection.credentials.webhookSecret) },
    body: JSON.stringify({ Event: { Code: 6 }, Data: data }),
  }), { params })
  expect(await dispute.json()).toEqual({ status: 'recorded' })
  expect((await f.receipt()).rows).toHaveLength(1)
  expect((await pg.query('SELECT status,review_required FROM gateway_transactions WHERE id=$1', [f.attempt])).rows)
    .toEqual([{ status: 'success', review_required: true }])
  expect((await pg.query('SELECT count(*)::int AS count FROM service_deposit_refunds WHERE deposit_id=$1',
    [f.deposit.id])).rows).toEqual([{ count: 0 }])
})

it('keeps the seeded collecting branch in East when a pending link capture runs after moving to West (FR-024/J17)', async () => {
  const f = await fixture()
  const day = bookingFixtureDay(14)
  await seedBookingShift(pg.query.bind(pg), f.a, { day, branchId: f.a.west, staffUserId: f.a.otherStaff })
  const target = {
    appointmentId: f.id, expectedVersion: 1, branchId: f.a.west, staffUserId: f.a.otherStaff,
    scheduledDate: day, scheduledTime: '10:00',
  }
  const quoted = await preview(request('POST', target))
  expect(quoted.status).toBe(200)
  const { previewRevision } = await quoted.json()
  expect((await move(request('POST', { ...target, previewRevision }, randomUUID()), { params: f.params })).status).toBe(200)

  // Synthetic local capture using the pending attempt seeded in East by fixture() (no link-create route or external webhook).
  expect(await f.collect({}, { eventId: 'capture' })).toMatchObject({ kind: 'applied' })
  expect(await f.collect({}, { eventId: 'retry' })).toEqual({ kind: 'duplicate' })

  expect((await pg.query('SELECT branch_id, version FROM service_appointments WHERE id=$1', [f.id])).rows)
    .toEqual([{ branch_id: f.a.west, version: 2 }])
  expect((await pg.query('SELECT state, collected, collecting_branch_id FROM service_deposits WHERE id=$1', [f.deposit.id])).rows)
    .toEqual([{ state: 'held', collected: '2.000', collecting_branch_id: f.a.east }])
  expect(await (await readDeposit(request('GET'), { params: f.params })).json()).toMatchObject({
    branchId: f.a.west, deposit: { collectingBranchId: f.a.east, earnedBranchId: null, collected: '2.000' },
  })
  expect((await f.receipt()).rows).toEqual([{
    method: 'online', branch_id: f.a.east, pos_opening_entry_id: null, posting_state: 'posted',
  }])
  expect((await pg.query(
    `SELECT sequence, kind, method, amount, currency, branch_id, from_branch_id, to_branch_id,
      pos_opening_entry_id, posting_state FROM service_deposit_events WHERE deposit_id=$1 ORDER BY sequence`,
    [f.deposit.id],
  )).rows).toEqual([
    {
      sequence: 1, kind: 'move', method: null, amount: '0.000', currency: 'KWD',
      branch_id: f.a.west, from_branch_id: f.a.east, to_branch_id: f.a.west,
      pos_opening_entry_id: null, posting_state: 'not_applicable',
    },
    {
      sequence: 2, kind: 'collect', method: 'online', amount: '2.000', currency: 'KWD',
      branch_id: f.a.east, from_branch_id: null, to_branch_id: null,
      pos_opening_entry_id: null, posting_state: 'posted',
    },
  ])
  expect((await pg.query(`SELECT count(*)::int AS count, sum(credit) AS credit FROM gl_entries
    WHERE tenant_id=$1 AND account_id=$2`, [f.a.tenantId, f.a.advance])).rows)
    .toEqual([{ count: 1, credit: '2.000' }])
  await withTenant({ user: { tenantId: f.a.tenantId, id: f.a.actor } }, async tx => {
    const entry = await loadShiftDrawerEntry(tx, f.a.tenantId, f.a.register.openingId)
    const drawer = await computeShiftDrawerSummary({ db: tx, tenantId: f.a.tenantId, entry: entry!, currency: 'KWD' })
    expect(drawer.expectedCash).toBe('20.000')
  })

  await pg.query("UPDATE branches SET timezone = 'Asia/Kuwait' WHERE tenant_id = $1 AND id = $2",
    [f.a.tenantId, f.a.east])
  await pg.query("UPDATE branches SET timezone = 'Asia/Dubai' WHERE tenant_id = $1 AND id = $2",
    [f.a.tenantId, f.a.west])
  const [tenant] = (await pg.query<{ timezone: string | null }>('SELECT timezone FROM tenants WHERE id=$1',
    [f.a.tenantId])).rows
  const [captureEvent] = (await pg.query<{ occurred_at: Date | string }>(
    "SELECT occurred_at FROM service_deposit_events WHERE deposit_id=$1 AND kind='collect'",
    [f.deposit.id],
  )).rows
  const captureAt = new Date(captureEvent.occurred_at)
  expect(Number.isNaN(captureAt.getTime())).toBe(false)
  const formatBranchDay = (branchTimeZone: string) => {
    const zone = resolveTimeZone({ branchTimeZone, tenantTimeZone: tenant.timezone })
    const dateParts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, calendar: 'gregory', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(captureAt)
    const part = (type: 'year' | 'month' | 'day') => dateParts.find(p => p.type === type)!.value
    return `${part('year')}-${part('month')}-${part('day')}`
  }
  const eastCaptureDay = formatBranchDay('Asia/Kuwait')
  const westCaptureDay = formatBranchDay('Asia/Dubai')

  const readDailySummary = (branchId: string, captureDay: string) =>
    getPosDailySummary(new NextRequest(`https://example.test/api/pos-daily-summary?date=${captureDay}&branchId=${branchId}`))
  const eastSummaryRes = await readDailySummary(f.a.east, eastCaptureDay)
  expect(eastSummaryRes.status).toBe(200)
  const eastSummary = await eastSummaryRes.json()
  expect(eastSummary.depositProviderReceipts).toEqual([{
    branchId: f.a.east, branch: 'East', provider: 'tap', currency: 'KWD', amount: '2.000',
  }])
  expect(eastSummary.depositReceipts.filter((row: { method: string | null }) => row.method === 'online')).toEqual([{
    method: 'online', currency: 'KWD', amount: '2.000',
  }])

  const westSummaryRes = await readDailySummary(f.a.west, westCaptureDay)
  expect(westSummaryRes.status).toBe(200)
  const westSummary = await westSummaryRes.json()
  expect(westSummary.depositProviderReceipts).toEqual([])
  expect(westSummary.depositReceipts).toEqual([])
})
