/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { bookingFixtureDay, login, pg, request, result } from '../booking/test-support/service-booking'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as adjust } from '@/app/api/service-appointments/[id]/deposit/adjust/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as confirm } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/confirm/route'
import { POST as select } from '@/app/api/service-appointments/[id]/deposit/refunds/[refundId]/select/route'
import { GET as read, PUT as agree } from '@/app/api/service-appointments/[id]/deposit/route'
import { withTenant } from '@/lib/db'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { seedBookingEvidence, reserveFixture } from '../booking/test-support/fixtures'
import { seedDepositCompany } from '../test-support/service-deposit'

type Company = Awaited<ReturnType<typeof seedDepositCompany>>

async function fixture() {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: true })
  const id = await reserveFixture(pg.query.bind(pg), a, { day: bookingFixtureDay(14) })
  await seedBookingEvidence(pg.query.bind(pg), a, id)
  await pg.query('UPDATE items SET selling_price = 12.000 WHERE tenant_id = $1 AND id = $2', [a.tenantId, a.item])
  await pg.query(`INSERT INTO fiscal_years (tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,'EX2 local period',CURRENT_DATE - 30,CURRENT_DATE + 30,false)`, [a.tenantId])
  const ctx = { params: Promise.resolve({ id }) }
  login(a)
  const terms = await result(await agree(request('PUT', { amount: '2.000', expectedAppointmentVersion: 1 }, randomUUID()), ctx), 201)
  expect(terms).toMatchObject({ quotedTotal: '12.000', agreedAmount: '2.000', currency: 'KWD', state: 'awaiting' })
  return { a, id, ctx, depositId: terms.id as string }
}

function drawerSummaries(a: Company) {
  return withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, async tx => {
    const summaries = []
    for (const register of [a.register, a.otherRegister]) {
      const entry = await loadShiftDrawerEntry(tx, a.tenantId, register.openingId)
      if (!entry) throw new Error('Missing fixture drawer')
      summaries.push(await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry, currency: 'KWD' }))
    }
    return summaries
  })
}

async function ledger(a: Company) {
  return (await pg.query(`SELECT g.voucher_id, g.voucher_type, g.account_id, g.debit, g.credit, c.currency
    FROM gl_entries g LEFT JOIN chart_of_accounts c ON c.tenant_id = g.tenant_id AND c.id = g.account_id
    WHERE g.tenant_id = $1 ORDER BY g.voucher_id, g.account_id`, [a.tenantId])).rows
}

function leg(eventId: string, accountId: string, debit: string, credit: string) {
  return { voucher_id: eventId, voucher_type: 'service_deposit', account_id: accountId, debit, credit, currency: 'KWD' }
}

async function movementEvents(a: Company) {
  return (await pg.query(`SELECT id, tenant_id, deposit_id, branch_id, actor_id, method, amount, currency, kind,
    tender_account_id, advance_account_id, source_event_id, refund_id, transfer_reference, pos_opening_entry_id,
    gateway_transaction_id, posting_state FROM service_deposit_events WHERE tenant_id = $1
    AND kind IN ('collect','adjust_in','refund') ORDER BY sequence`, [a.tenantId])).rows
}

function collectInput(a: Company, method: 'card' | 'bank_transfer') {
  return { method, amount: '2.000', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
    ...(method === 'card' ? { openingId: a.register.openingId, profileId: a.register.profileId }
      : { confirmed: true, reference: 'ex2-fixture-receipt' }) }
}

it.each([
  ['card', 'open'], ['bank_transfer', 'open'], ['bank_transfer', 'closed'],
] as const)('EX2 records a %s receipt with a %s collection drawer without moving cash', async (method, openingStatus) => {
  const { a, ctx, depositId } = await fixture()
  const setOpening = (state: 'open' | 'closed') => pg.query(
    'UPDATE pos_opening_entries SET status = $3 WHERE tenant_id = $1 AND id = $2', [a.tenantId, a.register.openingId, state])
  if (method === 'card') {
    await pg.query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id)
      VALUES ($1,'EX2 card','bank','card',$2)`, [a.tenantId, a.bank])
    await setOpening('closed')
    expect(await result(await collect(request('POST', collectInput(a, method), randomUUID()), ctx), 409))
      .toEqual({ code: 'DEPOSIT_SHIFT_REQUIRED' })
    expect(await movementEvents(a)).toEqual([])
    expect(await ledger(a)).toEqual([])
  }
  await setOpening(openingStatus)
  expect((await drawerSummaries(a)).map(d => d.expectedCash)).toEqual(['20.000', '20.000'])
  expect(await ledger(a)).toEqual([])
  const receipt = await result(await collect(request('POST', collectInput(a, method), randomUUID()), ctx), 200)
  expect(receipt).toMatchObject({ id: depositId, state: 'held', amount: '2.000', version: 2 })
  expect((await result(await read(request(), ctx), 200)).deposit).toMatchObject({
    id: depositId, quotedTotal: '12.000', collectingBranchId: a.east, collected: '2.000', remaining: '2.000',
  })
  expect(await movementEvents(a)).toEqual([{
    id: receipt.eventId, tenant_id: a.tenantId, deposit_id: depositId, branch_id: a.east, actor_id: a.actor,
    method, amount: '2.000', currency: 'KWD', kind: 'collect', tender_account_id: a.bank, advance_account_id: a.advance,
    source_event_id: null, refund_id: null, transfer_reference: method === 'bank_transfer' ? 'ex2-fixture-receipt' : null,
    pos_opening_entry_id: method === 'card' ? a.register.openingId : null, gateway_transaction_id: null, posting_state: 'posted',
  }])
  expect(await ledger(a)).toEqual(expect.arrayContaining([
    leg(receipt.eventId, a.bank, '2.000', '0.000'), leg(receipt.eventId, a.advance, '0.000', '2.000'),
  ]))
  expect(await ledger(a)).toHaveLength(2)
  const drawers = await drawerSummaries(a)
  expect(drawers.map(d => d.expectedCash)).toEqual(['20.000', '20.000'])
  expect(drawers[0].expectedByMethod.card ?? '0.000').toBe(method === 'card' ? '2.000' : '0.000')
})

it('EX2 confirms a 1.500 manual bank refund against its selected account and source once', async () => {
  const { a, id, ctx, depositId } = await fixture()
  const receipt = await result(await collect(request('POST', collectInput(a, 'bank_transfer'), randomUUID()), ctx), 200)
  const intent = { action: 'decrease', amount: '1.500', expectedVersion: 2, reason: 'EX2 synthetic adjustment' }
  const { approvalId } = await result(await approve(request('POST', intent, randomUUID()), ctx), 201)
  await result(await adjust(request('POST', { ...intent, approvalId }, randomUUID()), ctx), 200)
  const refunds = (await pg.query<{ id: string }>(`SELECT id, branch_id, amount, state FROM service_deposit_refunds
    WHERE tenant_id = $1 AND deposit_id = $2`, [a.tenantId, depositId])).rows
  expect(refunds).toEqual([expect.objectContaining({ branch_id: a.east, amount: '1.500', state: 'due' })])
  const refundId = refunds[0].id
  const refundCtx = { params: Promise.resolve({ id, refundId }) }
  const instructions = async () => (await pg.query(`SELECT refund_id, branch_id, method, bank_account_id, state, evidence, version
    FROM service_deposit_refund_instructions WHERE tenant_id = $1 AND deposit_id = $2`, [a.tenantId, depositId])).rows
  const payoutBank = randomUUID()
  await pg.query(`INSERT INTO chart_of_accounts (id,tenant_id,account_number,name,root_type,account_type,currency)
    VALUES ($1,$2,'1011','EX2 payout bank','asset','bank','KWD')`, [payoutBank, a.tenantId])
  await pg.query("UPDATE modes_of_payment SET default_account_id = $2 WHERE tenant_id = $1 AND method_key = 'bank_transfer'",
    [a.tenantId, payoutBank])
  const choose = (amount: string) => select(request('POST', {
    version: 1, method: 'bank_transfer', amount, destination: 'GB82WEST12345698765432',
  }, randomUUID()), refundCtx)
  const before = { ledger: await ledger(a), movements: await movementEvents(a) }
  expect((await drawerSummaries(a)).map(d => d.expectedCash)).toEqual(['20.000', '20.000'])
  expect(await result(await choose('1.501'), 422)).toEqual({ code: 'DEPOSIT_REMAINING_CAP' })
  expect(await instructions()).toEqual([])
  expect(await result(await choose('1.500'), 200)).toMatchObject({ id: refundId, state: 'selected', version: 2 })
  const selected = { refund_id: refundId, branch_id: a.east, method: 'bank_transfer', bank_account_id: payoutBank }
  expect(await instructions()).toEqual([{ ...selected, state: 'selected', evidence: null, version: 2 }])
  expect({ ledger: await ledger(a), movements: await movementEvents(a) }).toEqual(before)

  const key = randomUUID()
  const proof = 'ex2-fixture-payout-reference'
  expect(await result(await confirm(request('POST', { version: 2, confirmed: true }, randomUUID()), refundCtx), 422))
    .toEqual({ code: 'INVALID_INPUT' })
  const pay = (attempt: string) => confirm(request('POST', { version: 2, reference: proof, confirmed: true }, attempt), refundCtx)
  const payout = await result(await pay(key), 200)
  expect(payout).toMatchObject({ id: refundId, state: 'confirmed', version: 3 })
  expect(await result(await pay(key), 200)).toEqual(payout)
  expect(await result(await pay(randomUUID()), 409)).toEqual({ code: 'DEPOSIT_REFUND_CHANGED' })
  expect(await instructions()).toEqual([{ ...selected, state: 'confirmed', evidence: proof, version: 3 }])
  expect(await movementEvents(a)).toEqual([...before.movements, {
    id: payout.eventId, tenant_id: a.tenantId, deposit_id: depositId, branch_id: a.east, actor_id: a.actor,
    method: 'bank_transfer', amount: '1.500', currency: 'KWD', kind: 'refund', tender_account_id: payoutBank,
    advance_account_id: a.advance, source_event_id: receipt.eventId, refund_id: refundId, transfer_reference: proof,
    pos_opening_entry_id: null, gateway_transaction_id: null, posting_state: 'posted',
  }])
  const after = await ledger(a)
  expect(after).toHaveLength(4)
  expect(after).toEqual(expect.arrayContaining([
    ...before.ledger, leg(payout.eventId, a.advance, '1.500', '0.000'), leg(payout.eventId, payoutBank, '0.000', '1.500'),
  ]))
  expect((await result(await read(request(), ctx), 200)).deposit).toMatchObject({
    state: 'held', collected: '2.000', refunded: '1.500', reserved: '0.000', remaining: '0.500',
  })
  expect((await drawerSummaries(a)).map(d => d.expectedCash)).toEqual(['20.000', '20.000'])
})

it('IV01-BOOKING refuses required cash posting while the year is closed and preserves manual receipt evidence', async () => {
  for (const enabled of [false, true]) {
    const { a, id, ctx, depositId } = await fixture()
    const periods = (await pg.query<{ id: string; is_closed: boolean; covers_today: boolean }>(
      `UPDATE fiscal_years f SET is_closed = true FROM service_appointments b
       WHERE f.tenant_id = $1 AND b.tenant_id = f.tenant_id AND b.id = $2
       RETURNING f.id, f.is_closed,
         (clock_timestamp() AT TIME ZONE b.time_zone)::date BETWEEN f.start_date AND f.end_date AS covers_today`,
      [a.tenantId, id])).rows
    expect(periods).toEqual([{ id: expect.any(String), is_closed: true, covers_today: true }])
    const yearId = periods[0].id
    await pg.query('UPDATE accounting_settings SET auto_post_sales = $2, current_fiscal_year_id = $3 WHERE tenant_id = $1',
      [a.tenantId, enabled, yearId])
    const config = (await pg.query(
      'SELECT auto_post_sales, current_fiscal_year_id FROM accounting_settings WHERE tenant_id = $1', [a.tenantId])).rows
    expect(config).toEqual([{ auto_post_sales: enabled, current_fiscal_year_id: yearId }])

    const accounts = async () => (await pg.query(
      'SELECT id, currency, balance FROM chart_of_accounts WHERE tenant_id = $1 ORDER BY account_number', [a.tenantId])).rows
    const audit = async () => (await pg.query(
      "SELECT user_id, metadata FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'service-deposit' AND entity_id = $2",
      [a.tenantId, depositId])).rows
    const balances = (cash: string, advances: string) => [
      { id: a.cash, currency: 'KWD', balance: cash },
      { id: a.bank, currency: 'KWD', balance: '0.000' },
      { id: a.advance, currency: 'KWD', balance: advances },
    ]
    const key = randomUUID()
    const collectKeys = async () => (await pg.query(
      'SELECT scope, status, response_status, response_body, resource_id, branch_id FROM idempotency_keys WHERE tenant_id = $1 AND key = $2',
      [a.tenantId, key])).rows
    const snapshot = async () => ({
      view: await result(await read(request(), ctx), 200),
      drawers: (await drawerSummaries(a)).map(d => d.expectedCash),
      accounts: await accounts(),
      movements: await movementEvents(a),
      journal: await ledger(a),
      audit: await audit(),
      keys: await collectKeys(),
    })
    const before = await snapshot()
    const deposit = { id: depositId, quotedTotal: '12.000', agreedAmount: '2.000', currency: 'KWD' }
    expect(before).toEqual({
      view: expect.objectContaining({ deposit: expect.objectContaining({
        ...deposit, state: 'awaiting', version: 1, collected: '0.000', remaining: '0.000', collectingBranchId: null,
      }) }),
      drawers: ['20.000', '20.000'], accounts: balances('0.000', '0.000'), movements: [], journal: [], audit: [], keys: [],
    })
    const post = () => collect(request('POST', {
      method: 'cash', amount: '2.000', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
      openingId: a.register.openingId, profileId: a.register.profileId,
    }, key), ctx)

    if (enabled) {
      const { broadcastChange } = jest.requireMock('@/lib/websocket/broadcast')
      const broadcasts = broadcastChange.mock.calls.length
      expect((await post()).status).toBe(503)
      expect(await snapshot()).toEqual(before)
      expect(broadcastChange.mock.calls).toHaveLength(broadcasts)
      const reopened = (await pg.query(`UPDATE fiscal_years SET is_closed = false
        WHERE tenant_id = $1 AND id = $2 AND is_closed RETURNING id, is_closed`, [a.tenantId, yearId])).rows
      expect(reopened).toEqual([{ id: yearId, is_closed: false }])
    }

    const receipt = await result(await post(), 200)
    expect(receipt).toEqual({ id: depositId, eventId: expect.any(String), state: 'held', amount: '2.000', version: 2 })
    const postingState = enabled ? 'posted' : 'disabled'
    expect((await result(await read(request(), ctx), 200)).deposit).toMatchObject({
      ...deposit, state: 'held', version: 2, collectingBranchId: a.east, collected: '2.000', remaining: '2.000',
      applied: '0.000', refunded: '0.000', credited: '0.000', reserved: '0.000',
    })
    expect(await movementEvents(a)).toEqual([{
      id: receipt.eventId, tenant_id: a.tenantId, deposit_id: depositId, branch_id: a.east, actor_id: a.actor,
      method: 'cash', amount: '2.000', currency: 'KWD', kind: 'collect', tender_account_id: a.cash, advance_account_id: a.advance,
      source_event_id: null, refund_id: null, transfer_reference: null, pos_opening_entry_id: a.register.openingId,
      gateway_transaction_id: null, posting_state: postingState,
    }])
    expect(await audit()).toEqual([{ user_id: a.actor, metadata: expect.objectContaining({
      eventId: receipt.eventId, operationId: key, appointmentId: id, customerId: a.customer,
      collectingBranchId: a.east, openingEntryId: a.register.openingId, postingState,
    }) }])
    expect(await collectKeys()).toEqual([{
      scope: 'service-deposit:collect', status: 'done', response_status: 200, response_body: receipt,
      resource_id: id, branch_id: a.east,
    }])
    expect((await drawerSummaries(a)).map(d => d.expectedCash)).toEqual(['22.000', '20.000'])
    const journal = await ledger(a)
    expect(journal).toHaveLength(enabled ? 2 : 0)
    expect(await accounts()).toEqual(enabled ? balances('2.000', '-2.000') : balances('0.000', '0.000'))
    if (enabled) {
      expect(journal).toEqual(expect.arrayContaining([
        leg(receipt.eventId, a.cash, '2.000', '0.000'), leg(receipt.eventId, a.advance, '0.000', '2.000'),
      ]))
    }
    const receiptPeriods = (await pg.query<{ receipt_day: string }>(`
      SELECT f.id, f.is_closed, (e.occurred_at AT TIME ZONE b.time_zone)::date::text AS receipt_day,
        (e.occurred_at AT TIME ZONE b.time_zone)::date BETWEEN f.start_date AND f.end_date AS covers_receipt
      FROM service_deposit_events e
      JOIN service_appointments b ON b.tenant_id = e.tenant_id AND b.id = $3
      JOIN fiscal_years f ON f.tenant_id = e.tenant_id AND f.id = $4
      WHERE e.tenant_id = $1 AND e.id = $2`, [a.tenantId, receipt.eventId, id, yearId])).rows
    expect(receiptPeriods).toEqual([{ id: yearId, is_closed: !enabled, receipt_day: expect.any(String), covers_receipt: true }])
    const periodLinks = (await pg.query(
      'SELECT g.fiscal_year_id, g.posting_date::text AS posting_day FROM gl_entries g WHERE g.tenant_id = $1 AND g.voucher_id = $2',
      [a.tenantId, receipt.eventId])).rows
    const posting = { fiscal_year_id: yearId, posting_day: receiptPeriods[0].receipt_day }
    expect(periodLinks).toEqual(enabled ? [posting, posting] : [])
  }
})

describe('IV01-PERIOD', () => {
  async function configuredCashFixture(enabled: boolean, closed: boolean) {
    const { a, id, ctx, depositId } = await fixture()
    const periods = (await pg.query<{ id: string; is_closed: boolean; covers_today: boolean }>(
      "UPDATE fiscal_years SET is_closed = $2 WHERE tenant_id = $1 RETURNING id, is_closed, (clock_timestamp() AT TIME ZONE 'UTC')::date BETWEEN start_date AND end_date AS covers_today",
      [a.tenantId, closed])).rows
    expect(periods).toEqual([{ id: expect.any(String), is_closed: closed, covers_today: true }])
    const yearId = periods[0].id
    await pg.query('UPDATE accounting_settings SET auto_post_sales = $2, current_fiscal_year_id = $3 WHERE tenant_id = $1',
      [a.tenantId, enabled, yearId])
    const rows = async <T = unknown>(sql: string, ...params: string[]) => (await pg.query<T>(sql, [a.tenantId, ...params])).rows
    expect(await rows('SELECT auto_post_sales, current_fiscal_year_id FROM accounting_settings WHERE tenant_id = $1'))
      .toEqual([{ auto_post_sales: enabled, current_fiscal_year_id: yearId }])
    expect(await rows('SELECT role FROM users WHERE tenant_id = $1 AND id = $2', a.actor)).toEqual([{ role: 'manager' }])
    expect(await rows('SELECT branch_id, user_id, pos_profile_id, status FROM pos_opening_entries WHERE tenant_id = $1 AND id = $2',
      a.register.openingId)).toEqual([{ branch_id: a.east, user_id: a.actor, pos_profile_id: a.register.profileId, status: 'open' }])

    const key = randomUUID()
    const accounts = (cash: string, advances: string) => [
      { id: a.cash, currency: 'KWD', balance: cash },
      { id: a.bank, currency: 'KWD', balance: '0.000' },
      { id: a.advance, currency: 'KWD', balance: advances },
    ]
    const snapshot = async () => ({
      booking: await rows('SELECT * FROM service_appointments WHERE tenant_id = $1 AND id = $2', id),
      bookingEvents: await rows('SELECT * FROM service_appointment_events WHERE tenant_id = $1 AND appointment_id = $2 ORDER BY version', id),
      deposit: await rows('SELECT * FROM service_deposits WHERE tenant_id = $1 AND id = $2', depositId),
      events: await rows('SELECT * FROM service_deposit_events WHERE tenant_id = $1 AND deposit_id = $2 ORDER BY sequence', depositId),
      work: await rows('SELECT * FROM service_deposit_work WHERE tenant_id = $1 ORDER BY id'),
      audit: await rows('SELECT id, entity_type, entity_id, action, user_id, metadata FROM activity_logs WHERE tenant_id = $1 ORDER BY id'),
      keys: await rows('SELECT * FROM idempotency_keys WHERE tenant_id = $1 ORDER BY scope, key'),
      accounts: await rows('SELECT id, currency, balance FROM chart_of_accounts WHERE tenant_id = $1 ORDER BY account_number'),
      journal: await rows('SELECT g.*, g.posting_date::text AS posting_day FROM gl_entries g WHERE g.tenant_id = $1 ORDER BY g.id'),
      drawers: (await drawerSummaries(a)).map(d => d.expectedCash),
    })
    const before = await snapshot()
    expect(before.booking).toEqual([expect.objectContaining({ id, tenant_id: a.tenantId, branch_id: a.east, customer_id: a.customer })])
    expect(before.deposit).toEqual([expect.objectContaining({
      id: depositId, tenant_id: a.tenantId, appointment_id: id, customer_id: a.customer, collecting_branch_id: null,
      quoted_total: '12.000', agreed_amount: '2.000', currency: 'KWD', collected: '0.000', state: 'awaiting', version: 1,
    })])
    expect(before).toMatchObject({ events: [], work: [], journal: [], accounts: accounts('0.000', '0.000'), drawers: ['20.000', '20.000'] })
    expect(before.keys).not.toContainEqual(expect.objectContaining({ key }))
    const post = () => collect(request('POST', {
      method: 'cash', amount: '2.000', branchId: a.east, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
      openingId: a.register.openingId, profileId: a.register.profileId,
    }, key), ctx)
    return { a, id, depositId, yearId, key, accounts, rows, before, snapshot, post }
  }

  type CashFixture = Awaited<ReturnType<typeof configuredCashFixture>>

  async function expectHeld(f: CashFixture, postingState: 'posted' | 'disabled') {
    const { a, id, depositId, key, before } = f
    const receipt = await result(await f.post(), 200)
    expect(receipt).toEqual({ id: depositId, eventId: expect.any(String), state: 'held', amount: '2.000', version: 2 })
    const after = await f.snapshot()
    expect(after.deposit).toEqual([expect.objectContaining({
      id: depositId, tenant_id: a.tenantId, appointment_id: id, customer_id: a.customer, collecting_branch_id: a.east,
      currency: 'KWD', collected: '2.000', state: 'held', version: 2,
    })])
    expect(after.events).toEqual([expect.objectContaining({
      id: receipt.eventId, tenant_id: a.tenantId, deposit_id: depositId, operation_id: key, branch_id: a.east,
      actor_id: a.actor, actor_kind: 'staff', kind: 'collect', method: 'cash', amount: '2.000', currency: 'KWD',
      tender_account_id: a.cash, pos_opening_entry_id: a.register.openingId, posting_state: postingState,
    })])
    expect(after.audit).toHaveLength(before.audit.length + 1)
    expect(after.audit).toEqual(expect.arrayContaining([...before.audit, expect.objectContaining({
      entity_type: 'service-deposit', entity_id: depositId, user_id: a.actor, action: 'update',
      metadata: expect.objectContaining({ appointmentId: id, customerId: a.customer, eventId: receipt.eventId,
        operationId: key, collectingBranchId: a.east, openingEntryId: a.register.openingId, postingState }),
    })]))
    expect(after.keys).toHaveLength(before.keys.length + 1)
    expect(after.keys).toEqual(expect.arrayContaining([...before.keys, expect.objectContaining({
      key, scope: 'service-deposit:collect', status: 'done', response_status: 200, response_body: receipt,
      user_id: a.actor, resource_id: id, branch_id: a.east,
    })]))
    expect(after.drawers).toEqual(['22.000', '20.000'])
    const [day] = await f.rows<{ receipt_date: string; is_closed: boolean; covers_receipt: boolean }>(
      "SELECT (e.occurred_at AT TIME ZONE 'UTC')::date::text AS receipt_date, f.is_closed, (e.occurred_at AT TIME ZONE 'UTC')::date BETWEEN f.start_date AND f.end_date AS covers_receipt FROM service_deposit_events e JOIN fiscal_years f ON f.tenant_id = e.tenant_id AND f.id = $3 WHERE e.tenant_id = $1 AND e.id = $2",
      receipt.eventId, f.yearId)
    expect(day).toEqual({ receipt_date: expect.any(String), is_closed: postingState === 'disabled', covers_receipt: true })
    return { eventId: receipt.eventId as string, after, receiptDate: day.receipt_date }
  }

  it('refuses enabled manual cash in the configured closed year without committing any effects', async () => {
    const f = await configuredCashFixture(true, true)
    const { broadcastChange } = jest.requireMock('@/lib/websocket/broadcast')
    const broadcasts = broadcastChange.mock.calls.length
    const response = await f.post()
    const after = await f.snapshot()
    expect({ status: String(response.status), after, broadcasts: broadcastChange.mock.calls.length }).toEqual({
      status: expect.stringMatching(/^[45]\d{2}$/), after: f.before, broadcasts,
    })
  })

  it('posts enabled manual cash once to the configured open year on both voucher legs', async () => {
    const f = await configuredCashFixture(true, false)
    const { eventId, after, receiptDate } = await expectHeld(f, 'posted')
    expect(after.events).toEqual([expect.objectContaining({ advance_account_id: f.a.advance })])
    expect(after.journal).toHaveLength(2)
    const posting = { tenant_id: f.a.tenantId, voucher_type: 'service_deposit', voucher_id: eventId,
      fiscal_year_id: f.yearId, posting_day: receiptDate }
    expect(after.journal).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...posting, account_id: f.a.cash, debit: '2.000', credit: '0.000' }),
      expect.objectContaining({ ...posting, account_id: f.a.advance, debit: '0.000', credit: '2.000' }),
    ]))
    expect(after.accounts).toEqual(f.accounts('2.000', '-2.000'))
  })

  it('keeps the cash receipt, audit and drawer movement when posting is explicitly off and the configured year is closed', async () => {
    const f = await configuredCashFixture(false, true)
    const { after } = await expectHeld(f, 'disabled')
    expect(after.journal).toEqual([])
    expect(after.accounts).toEqual(f.before.accounts)
  })
})
