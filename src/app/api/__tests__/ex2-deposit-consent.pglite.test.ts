/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { bookingFixtureDay, login, pg, request } from '@/lib/appointments/booking/test-support/service-booking'
import { reserveFixture, seedBookingEvidence, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { POST as join } from '@/app/api/service-appointments/waitlist/route'
import { POST as changeStatus } from '@/app/api/service-appointments/[id]/status/route'
import { GET as matches } from '@/app/api/service-appointments/waitlist/matches/route'
import { POST as promote } from '@/app/api/service-appointments/waitlist/[entryId]/promote/route'
import { withTenant } from '@/lib/db'
import { loadShiftDrawerEntry, computeShiftDrawerSummary } from '@/lib/pos/shift-drawer-cash'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { sendEmailWithLogging } from '@/lib/notifications/email/send'
import { sendSmsWithLogging } from '@/lib/notifications/sms/send'

jest.mock('@/lib/notifications/email/send', () => ({ sendEmailWithLogging: jest.fn() }))
jest.mock('@/lib/notifications/sms/send', () => ({ sendSmsWithLogging: jest.fn() }))

const movements = [
  'service_deposit_events', 'service_deposit_refunds', 'service_deposit_refund_instructions',
  'service_deposit_work', 'notification_logs', 'gateway_transactions', 'pos_payment_attempts',
  'payment_requests', 'payments', 'payment_entries', 'payment_ledger', 'bank_transactions',
  'sales', 'refunds', 'customer_credit_transactions', 'gift_card_transactions', 'stock_movements',
  'salon_commission_entries', 'journal_entries', 'gl_entries',
].map(table => `SELECT '${table}' AS source FROM ${table} WHERE tenant_id=$1`).join(' UNION ALL ')

async function setup() {
  const query = pg.query.bind(pg)
  const company = await seedDepositCompany(query, { country: 'KW', currency: 'KWD', autoPost: true })
  const { tenantId, item } = company
  login(company)
  const day = bookingFixtureDay()
  await seedBookingShift(query, company, { day })
  const released = await reserveFixture(query, company, { day })
  await seedBookingEvidence(query, company, released)
  const customerId = randomUUID()
  await query(`INSERT INTO customers (id, tenant_id, name, email, mobile_phone)
    VALUES ($1,$2,'Waiting guest','guest@example.test','+96550000001')`, [customerId, tenantId])
  await query('UPDATE items SET selling_price=12.000 WHERE tenant_id=$1 AND id=$2', [tenantId, item])
  const yearId = randomUUID()
  await query(`INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
    VALUES ($1,$2,'Open',current_date-180,current_date+184,false)`, [yearId, tenantId])
  await query('UPDATE accounting_settings SET current_fiscal_year_id=$2 WHERE tenant_id=$1', [tenantId, yearId])
  return { company, day, released, customerId }
}

async function drawer(register: Awaited<ReturnType<typeof seedDepositCompany>>['register']) {
  const { tenantId, userId, openingId } = register
  return withTenant({ user: { tenantId, id: userId } }, async tx => {
    const entry = await loadShiftDrawerEntry(tx, tenantId, openingId)
    if (!entry) throw new Error('Missing open fixture shift')
    return computeShiftDrawerSummary({ db: tx, tenantId, entry, currency: 'KWD' })
  })
}

it.each([
  { scenario: 'AC1 without terms', terms: {} },
  { scenario: 'AC2 with unfunded 2.000 terms on 12.000 KWD', terms: { depositAmount: '2.000' } },
])('EX2 A-P06.1 $scenario: consent gates promotion, not collection or contact', async ({ terms }) => {
  const { company, day, released, customerId } = await setup()
  const { tenantId, east, item, staff, register, otherRegister } = company
  const rows = async (sql: string) => (await pg.query(sql, [tenantId])).rows
  const deposits = () => rows(`SELECT id, appointment_id, customer_id, version, currency, quoted_total::text,
    agreed_amount::text, state, collecting_branch_id, earned_branch_id, sale_id, collected::text,
    applied::text, refunded::text, credited::text, refund_reserved::text FROM service_deposits WHERE tenant_id=$1`)
  const queue = () => rows(`SELECT id, customer_id, state, version, appointment_id
    FROM service_waitlist_entries WHERE tenant_id=$1`)
  const events = async () => (await pg.query(`SELECT tenant_id, appointment_id, kind, version, branch_id
    FROM service_appointment_events WHERE tenant_id=$1 AND appointment_id<>$2`, [tenantId, released])).rows
  const bookings = async () => (await pg.query(`SELECT id, customer_id, branch_id, staff_user_id, status, version,
    duration_minutes, buffer_minutes FROM service_appointments WHERE tenant_id=$1 AND id NOT IN ($2,$3,$4)`,
  [tenantId, released, company.appointment, company.otherAppointment])).rows
  const fetchAttempt = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound request'))
  jest.mocked(sendEmailWithLogging).mockClear()
  jest.mocked(sendSmsWithLogging).mockClear()
  jest.mocked(broadcastChange).mockClear()
  async function expectNoMoneyOrDispatch() {
    expect(await rows(movements)).toEqual([])
    expect(await rows('SELECT id, currency, balance::text FROM chart_of_accounts WHERE tenant_id=$1 ORDER BY account_number'))
      .toEqual([company.cash, company.bank, company.advance].map(id => ({ id, currency: 'KWD', balance: '0.000' })))
    expect(await rows('SELECT id, balance::text FROM customers WHERE tenant_id=$1 ORDER BY id'))
      .toEqual([company.customer, customerId].sort().map(id => ({ id, balance: '0.000' })))
    for (const shift of [register, otherRegister]) {
      expect(await drawer(shift)).toMatchObject({ openingByMethod: { cash: '20.000' }, expectedCash: '20.000', transactionCount: 0 })
    }
    expect(sendEmailWithLogging).not.toHaveBeenCalled()
    expect(sendSmsWithLogging).not.toHaveBeenCalled()
    expect(fetchAttempt).not.toHaveBeenCalled()
  }
  try {
    await expectNoMoneyOrDispatch()
    expect(await deposits()).toEqual([])
    const filter = { branchId: east, preferredDate: day }
    const joined = await join(request('POST', { ...filter, itemId: item, customerId }, randomUUID()))
    expect(joined.status).toBe(201)
    const { id: entryId } = await joined.json() as { id: string }
    const cancellation = await changeStatus(request('POST', {
      action: 'cancel', expectedVersion: 1, reason: 'Release fixture slot',
    }, randomUUID()), { params: Promise.resolve({ id: released }) })
    expect(cancellation.status).toBe(200)
    expect(await cancellation.json()).toEqual({ id: released, version: 2, status: 'cancelled' })
    const match = await matches(request('GET', undefined, undefined, filter))
    expect(match.status).toBe(200)
    const { rows: suggestions } = await match.json() as { rows: { booking: Record<string, unknown> }[] }
    expect(suggestions).toEqual([expect.objectContaining({ id: entryId, version: 1, booking: expect.objectContaining({
      customerId, branchId: east, staffUserId: staff, scheduledDate: day, scheduledTime: '09:00', serviceItemIds: [item],
    }) })])
    const booking = { ...suggestions[0].booking, ...terms }
    const submit = (body: object, key: string) => promote(request('POST', body, key), { params: Promise.resolve({ entryId }) })
    const waiting = async () => {
      expect(await queue()).toEqual([{ id: entryId, customer_id: customerId, state: 'waiting', version: 1, appointment_id: null }])
      expect(await bookings()).toEqual([])
      expect(await events()).toEqual([])
      expect(await deposits()).toEqual([])
      expect(broadcastChange).toHaveBeenCalledTimes(1)
      expect(broadcastChange).toHaveBeenCalledWith(tenantId, 'service-appointment', 'updated', released, undefined, { branchIds: [east] })
      await expectNoMoneyOrDispatch()
    }
    await waiting()
    for (const consent of [{ confirmed: false }, {}]) {
      const refused = await submit({ version: 1, ...consent, booking }, randomUUID())
      expect(refused.status).toBe(400)
      expect(await refused.json()).toEqual({ code: 'INVALID_INPUT' })
      await waiting()
    }

    const key = randomUUID()
    const confirm = () => submit({ version: 1, confirmed: true, booking }, key)
    const created = await confirm()
    expect(created.status).toBe(201)
    expect(created.headers.has('Idempotent-Replay')).toBe(false)
    const receipt = await created.json() as { appointmentId: string }
    const { appointmentId } = receipt
    expect(receipt).toEqual({ id: entryId, appointmentId: expect.any(String), version: 2, state: 'booked' })
    const booked = async () => {
      expect(await queue()).toEqual([{ id: entryId, customer_id: customerId, state: 'booked', version: 2, appointment_id: appointmentId }])
      expect(await bookings()).toEqual([{ id: appointmentId, customer_id: customerId, branch_id: east, staff_user_id: staff,
        status: 'scheduled', version: 1, duration_minutes: 30, buffer_minutes: 10 }])
      const history = await events()
      expect(history).toEqual([{ tenant_id: tenantId, appointment_id: appointmentId, kind: 'created', version: 1, branch_id: east }])
      const agreement = await deposits()
      expect(agreement).toEqual('depositAmount' in terms ? [{
        id: expect.any(String), appointment_id: appointmentId, customer_id: customerId, version: 1, currency: 'KWD',
        quoted_total: '12.000', agreed_amount: '2.000', state: 'awaiting', collecting_branch_id: null,
        earned_branch_id: null, sale_id: null, collected: '0.000', applied: '0.000', refunded: '0.000',
        credited: '0.000', refund_reserved: '0.000',
      }] : [])
      expect(broadcastChange).toHaveBeenCalledTimes(2)
      expect(broadcastChange).toHaveBeenLastCalledWith(tenantId, 'service-appointment', 'created', appointmentId, undefined, { branchIds: [east] })
      await expectNoMoneyOrDispatch()
      return { history, agreement }
    }
    const first = await booked()
    const replay = await confirm()
    expect(replay.status).toBe(201)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(receipt)
    expect(await booked()).toEqual(first)
    console.info('EX2 synthetic links', JSON.stringify({ tenantId, east, entryId, customerId, appointmentId, ...first }))
  } finally {
    fetchAttempt.mockRestore()
  }
}, 60000)
