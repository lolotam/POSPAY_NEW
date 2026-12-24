/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg, login, request, bookingFixtureDay } from '../booking/test-support/service-booking'
import { seedDepositCompany, seedDepositTenants } from '../test-support/service-deposit'
import { seedBookingEvidence, seedBookingShift } from '../booking/test-support/fixtures'
import { GET as readDepositRoute, PUT as terms } from '@/app/api/service-appointments/[id]/deposit/route'
import { POST as collect } from '@/app/api/service-appointments/[id]/deposit/collect/route'
import { POST as approve } from '@/app/api/service-appointments/[id]/deposit/approval/route'
import { POST as move } from '@/app/api/service-appointments/[id]/move/route'
import { GET as readSettings, PUT as saveSettings } from '@/app/api/tenant/route'
import { authWithCompany } from '@/lib/auth'
import { POST as createBooking } from '@/app/api/service-appointments/route'
import { POST as previewBooking } from '@/app/api/service-appointments/preview/route'
import { withTenant } from '@/lib/db'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'

let company: Awaited<ReturnType<typeof seedDepositTenants>>
beforeEach(async () => {
  company = await seedDepositTenants(pg.query.bind(pg))
  for (const a of Object.values(company)) {
    await pg.query(
      `UPDATE service_appointments
       SET starts_at = starts_at + make_interval(hours => ($4::date - scheduled_date::date) * 24),
           blocked_until = blocked_until + make_interval(hours => ($4::date - scheduled_date::date) * 24),
           scheduled_date = $4::date
       WHERE tenant_id = $1::uuid
         AND id IN ($2::uuid, $3::uuid)`,
      [a.tenantId, a.appointment, a.otherAppointment, bookingFixtureDay(14)],
    )
    await seedBookingEvidence(pg.query.bind(pg), a, a.appointment)
    await pg.query('UPDATE items SET selling_price = 8 WHERE id = $1', [a.item])
  }
})

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const term = (id: string, amount: string) => terms(request('PUT', { amount, expectedAppointmentVersion: 1 }, randomUUID()), ctx(id))

it('saves zero without a receipt and refuses excess or excessive precision', async () => {
  const a = company.eligible
  login(a)
  expect((await term(a.appointment, '8.001')).status).toBe(422)
  expect((await term(a.appointment, '1.0001')).status).toBe(422)
  expect((await term(a.appointment, '0')).status).toBe(201)
  expect((await pg.query('SELECT state FROM service_deposits WHERE appointment_id = $1', [a.appointment])).rows)
    .toEqual([{ state: 'zero' }])
  expect((await pg.query('SELECT id FROM service_deposit_events WHERE tenant_id = $1', [a.tenantId])).rows).toEqual([])
})

it('binds the original price to the booking preview and saves ordered terms with the booking', async () => {
  const a = company.eligible
  login(a)
  const day = bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg), a, { day })
  const draft = { branchId: a.east, customerId: a.customer, staffUserId: a.staff,
    serviceItemIds: [a.item, a.item], scheduledDate: day, scheduledTime: '09:00' }
  const preview = await previewBooking(request('POST', draft))
  expect(preview.status).toBe(200)
  const { previewRevision, depositQuote } = await preview.json()
  expect(depositQuote).toEqual({ total: '16.000', currency: 'KWD' })
  const book = (revision: string, depositAmount: string) =>
    createBooking(request('POST', { ...draft, previewRevision: revision, depositAmount }, randomUUID()))
  expect((await book(previewRevision, '16.001')).status).toBe(422)
  expect((await pg.query('SELECT id FROM service_appointments WHERE tenant_id = $1 AND scheduled_date = $2',
    [a.tenantId, day])).rows).toEqual([])
  await pg.query('UPDATE items SET selling_price = 7 WHERE id = $1', [a.item])
  expect((await book(previewRevision, '2.000')).status).toBe(409)
  const refresh = await (await previewBooking(request('POST', draft))).json()
  const response = await book(refresh.previewRevision, '2.000')
  expect(response.status).toBe(201)
  const { id } = await response.json()
  const [deposit] = (await pg.query<{ quote_lines: { position: number; price: string }[] }>(
    'SELECT quote_lines FROM service_deposits WHERE appointment_id = $1', [id])).rows
  expect(deposit.quote_lines.map(line => [line.position, line.price])).toEqual([[1, '7.000'], [2, '7.000']])
})

it.each(['cash', 'knet', 'card', 'wamd', 'bank_transfer'])('records and replays %s exactly once', async method => {
  const a = company.eligible
  login(a)
  await pg.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1", [a.tenantId])
  await pg.query(`INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id)
    VALUES ($1,'Card','bank','card',$2),($1,'KNET','bank','knet',$2)`, [a.tenantId, a.bank])
  expect((await term(a.appointment, '2.000')).status).toBe(201)
  await pg.query('UPDATE items SET selling_price = 1 WHERE id = $1', [a.item])
  const key = randomUUID()
  const shift = { openingId: a.register.openingId, profileId: a.register.profileId }
  const evidence = method === 'wamd' ? { salonMobile: '+96512345678', reference: 'proof', confirmed: true }
    : method === 'bank_transfer' ? { reference: 'proof', confirmed: true } : shift
  const run = (fields = evidence) => collect(request('POST', {
    method, amount: '2.000', branchId: a.east, expectedAppointmentVersion: 1,
    expectedDepositVersion: 1, ...fields,
  }, key), ctx(a.appointment))
  if (method === 'wamd') expect((await run({ ...evidence, salonMobile: '+96587654321' })).status).toBe(409)
  if (['cash', 'card', 'knet'].includes(method)) {
    await pg.query("UPDATE pos_opening_entries SET status = 'closed' WHERE id = $1", [a.register.openingId])
    expect((await run()).status).toBe(409)
    await pg.query("UPDATE pos_opening_entries SET status = 'open' WHERE id = $1", [a.register.openingId])
  }
  expect((await run()).status).toBe(200)
  if (['cash', 'card', 'knet'].includes(method)) {
    await pg.query("UPDATE pos_opening_entries SET status = 'closed' WHERE id = $1", [a.register.openingId])
  }
  expect((await run()).status).toBe(200)
  expect((await pg.query(`SELECT e.method, e.amount, d.quoted_total FROM service_deposit_events e
    JOIN service_deposits d ON d.id = e.deposit_id WHERE e.tenant_id = $1`, [a.tenantId])).rows)
    .toEqual([{ method, amount: '2.000', quoted_total: '8.000' }])
  const closingId = randomUUID()
  await pg.query(`INSERT INTO pos_closing_entries (id, tenant_id, entry_number, opening_entry_id,
    pos_profile_id, user_id, branch_id, opening_time, closing_time)
    VALUES ($1,$2,'deposit-audit',$3,$4,$5,$6,'2000-01-01','2000-01-02')`,
  [closingId, a.tenantId, a.register.openingId, a.register.profileId, a.actor, a.east])
  await withTenant({ user: { tenantId: a.tenantId, id: a.actor } }, async tx => {
    const drawer = await loadShiftDrawerEntry(tx, a.tenantId, a.register.openingId)
    const prior = await loadShiftDrawerEntry(tx, a.tenantId, a.otherRegister.openingId)
    const current = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: drawer!, currency: 'KWD' })
    const other = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: prior!, currency: 'KWD' })
    const closing = await loadShiftDrawerEntry(tx, a.tenantId, a.register.openingId, closingId)
    const snapshot = await computeShiftDrawerSummary({ db: tx, tenantId: a.tenantId, entry: closing!, currency: 'KWD' })
    expect(current.expectedCash).toBe(method === 'cash' ? '22.000' : '20.000')
    expect(other.expectedCash).toBe('20.000')
    expect(snapshot.expectedCash).toBe('20.000')
    if (method === 'card' || method === 'knet') expect(current.expectedByMethod[method]).toBe('2.000')
  })
})

it('rejects foreign bank mappings, duplicate transfer proof and ineligible Wamd', async () => {
  const { eligible: a, ineligible: b } = company
  login(a)
  await pg.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1", [a.tenantId])
  await pg.query(`INSERT INTO service_appointment_lines
    (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
    SELECT tenant_id, $2, item_id, position, service_name, duration_minutes, buffer_minutes
      FROM service_appointment_lines WHERE appointment_id = $1`, [a.appointment, a.otherAppointment])
  expect((await term(a.appointment, '2.000')).status).toBe(201)
  expect((await term(a.otherAppointment, '2.000')).status).toBe(201)
  const transfer = (id: string, branchId: string, method: 'bank_transfer' | 'wamd', amount: string) =>
    collect(request('POST', { method, amount, branchId, expectedAppointmentVersion: 1, expectedDepositVersion: 1,
      reference: 'same-proof', confirmed: true, ...(method === 'wamd' && { salonMobile: '+96512345678' }),
    }, randomUUID()), ctx(id))
  await pg.query("UPDATE modes_of_payment SET default_account_id = $2 WHERE tenant_id = $1 AND method_key = 'bank_transfer'",
    [a.tenantId, b.bank])
  expect((await transfer(a.appointment, a.east, 'bank_transfer', '2.000')).status).toBe(422)
  await pg.query("UPDATE modes_of_payment SET default_account_id = $2 WHERE tenant_id = $1 AND method_key = 'bank_transfer'",
    [a.tenantId, a.bank])
  expect((await transfer(a.appointment, a.east, 'bank_transfer', '2.000')).status).toBe(200)
  expect((await transfer(a.otherAppointment, a.west, 'bank_transfer', '2.000')).status).toBe(409)
  expect((await pg.query('SELECT state FROM service_deposits WHERE appointment_id = $1', [a.otherAppointment])).rows)
    .toEqual([{ state: 'awaiting' }])
  login(b)
  expect((await term(b.appointment, '2.00')).status).toBe(201)
  expect((await transfer(b.appointment, b.east, 'wamd', '2.00')).status).toBe(409)
})

it('collects after a branch move with the next event sequence', async () => {
  const a = company.eligible
  login(a)
  expect((await term(a.appointment, '2.000')).status).toBe(201)
  const day = bookingFixtureDay(14)
  await seedBookingShift(pg.query.bind(pg), a, { day, branchId: a.west, staffUserId: a.otherStaff })
  const target = { appointmentId: a.appointment, expectedVersion: 1, branchId: a.west, staffUserId: a.otherStaff,
    scheduledDate: day, scheduledTime: '10:00' }
  const quoted = await previewBooking(request('POST', target))
  expect(quoted.status).toBe(200)
  const { previewRevision } = await quoted.json()
  expect((await move(request('POST', { ...target, previewRevision }, randomUUID()), ctx(a.appointment))).status).toBe(200)
  login(a, a.otherStaff)
  const response = await collect(request('POST', { method: 'cash', amount: '2.000', branchId: a.west,
    openingId: a.otherRegister.openingId, profileId: a.otherRegister.profileId,
    expectedAppointmentVersion: 2, expectedDepositVersion: 2 }, randomUUID()), ctx(a.appointment))
  expect(response.status).toBe(200)
  expect((await pg.query(`SELECT sequence, kind FROM service_deposit_events
    WHERE tenant_id = $1 ORDER BY sequence`, [a.tenantId])).rows)
    .toEqual([{ sequence: 1, kind: 'move' }, { sequence: 2, kind: 'collect' }])
})

it('collects after an unexecuted waive approval with the next event sequence', async () => {
  const a = company.eligible
  login(a)
  expect((await term(a.appointment, '2.000')).status).toBe(201)
  const intent = { action: 'waive', amount: '2', expectedVersion: 1, reason: 'Service courtesy' }
  expect((await approve(request('POST', intent, randomUUID()), ctx(a.appointment))).status).toBe(201)
  const response = await collect(request('POST', { method: 'cash', amount: '2.000', branchId: a.east,
    openingId: a.register.openingId, profileId: a.register.profileId,
    expectedAppointmentVersion: 1, expectedDepositVersion: 1 }, randomUUID()), ctx(a.appointment))
  expect(response.status).toBe(200)
  expect((await pg.query(`SELECT sequence, kind FROM service_deposit_events
    WHERE tenant_id = $1 ORDER BY sequence`, [a.tenantId])).rows)
    .toEqual([{ sequence: 1, kind: 'approve' }, { sequence: 2, kind: 'collect' }])
})

it('allows only the owner and authorised system manager to write Wamd and records every changed value', async () => {
  const a = company.eligible
  const role = async (value: 'owner' | 'manager' | 'system_manager' | 'cashier') => {
    await pg.query('UPDATE users SET role = $2 WHERE id = $1', [a.actor, value])
    jest.mocked(authWithCompany).mockResolvedValue({ user: { id: a.actor, tenantId: a.tenantId,
      tenantSlug: a.tenantId, role: value, accessMode: 'company' },
    } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
  }
  const put = (mobile: string | null) => saveSettings(request('PUT', { salonWamdMobile: mobile }))
  await role('owner')
  expect((await put('+96512345678')).status).toBe(200)
  expect(await (await readSettings()).json()).toMatchObject({ salonWamdChangedAt: expect.any(String) })
  await role('manager')
  expect((await put('+96587654321')).status).toBe(403)
  expect(await (await readSettings()).json()).toMatchObject({ salonWamdMobile: '+96512345678' })
  await role('cashier')
  expect((await put('+96587654321')).status).toBe(403)
  await role('system_manager')
  expect((await put('+96587654321')).status).toBe(200)
  await role('manager')
  const managerClear = await put(null)
  expect(managerClear.status).toBe(403)
  expect(await managerClear.json()).toMatchObject({ error: 'Insufficient permissions' })
  expect(await (await readSettings()).json()).toMatchObject({ salonWamdMobile: '+96587654321' })
  await role('cashier')
  const cashierClear = await put(null)
  expect(cashierClear.status).toBe(403)
  expect(await cashierClear.json()).toMatchObject({ error: 'Insufficient permissions' })
  expect(await (await readSettings()).json()).toMatchObject({ salonWamdMobile: '+96587654321' })
  // Stale system_manager session with downgraded DB role exercises the inner Wamd guard on explicit null.
  await pg.query("UPDATE users SET role = 'manager' WHERE id = $1", [a.actor])
  jest.mocked(authWithCompany).mockResolvedValue({ user: { id: a.actor, tenantId: a.tenantId,
    tenantSlug: a.tenantId, role: 'system_manager', accessMode: 'company' },
  } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
  const staleClear = await put(null)
  expect(staleClear.status).toBe(403)
  expect(await staleClear.json()).toMatchObject({ code: 'SALON_WAMD_WRITE_FORBIDDEN' })
  expect(await (await readSettings()).json()).toMatchObject({ salonWamdMobile: '+96587654321' })
  await role('owner')
  const clearRes = await put(null)
  expect(clearRes.status).toBe(200)
  expect(await clearRes.json()).toMatchObject({ success: true, salonWamdMobile: null, salonWamdChanged: true })
  expect(await (await readSettings()).json()).toMatchObject({ salonWamdMobile: null })
  const repeatClearRes = await put(null)
  expect(repeatClearRes.status).toBe(200)
  expect(await repeatClearRes.json()).toMatchObject({ success: true, salonWamdMobile: null, salonWamdChanged: false })
  const blankRes = await saveSettings(request('PUT', { salonWamdMobile: '' }))
  expect(blankRes.status).toBe(400)
  expect(await blankRes.json()).toMatchObject({ error: 'No valid fields to update' })
  const auditRows = (await pg.query(
    `SELECT user_id, metadata FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'salon-wamd-setting'`,
    [a.tenantId],
  )).rows
  expect(auditRows).toHaveLength(3)
  expect(auditRows).toEqual(expect.arrayContaining([
    { user_id: a.actor, metadata: { previous: null, next: '+96512345678' } },
    { user_id: a.actor, metadata: { previous: '+96512345678', next: '+96587654321' } },
    { user_id: a.actor, metadata: { previous: '+96587654321', next: null } },
  ]))
})

it.each([
  { country: 'SA' as const, currency: 'KWD' as const, expectedStatus: 409, expectedCode: 'DEPOSIT_WAMD_CHANGED' },
  { country: 'KW' as const, currency: 'SAR' as const, expectedStatus: 409, expectedCode: 'DEPOSIT_WAMD_CHANGED' },
  { country: 'KW' as const, currency: 'KWD' as const, expectedStatus: 200, expectedCode: undefined },
])('enforces Wamd eligibility matrix for $country / $currency', async ({ country, currency, expectedStatus, expectedCode }) => {
  const amount = currency === 'KWD' ? '2.000' : '2.00'
  const tenant = await seedDepositCompany(pg.query.bind(pg), {
    country: 'KW',
    currency: currency === 'SAR' ? 'SAR' : 'KWD',
    autoPost: true,
  })
  await pg.query(
    `UPDATE service_appointments
     SET starts_at = starts_at + make_interval(hours => ($4::date - scheduled_date::date) * 24),
         blocked_until = blocked_until + make_interval(hours => ($4::date - scheduled_date::date) * 24),
         scheduled_date = $4::date
     WHERE tenant_id = $1::uuid AND id IN ($2::uuid, $3::uuid)`,
    [tenant.tenantId, tenant.appointment, tenant.otherAppointment, bookingFixtureDay(14)],
  )
  await seedBookingEvidence(pg.query.bind(pg), tenant, tenant.appointment)
  await pg.query('UPDATE items SET selling_price = 8 WHERE id = $1', [tenant.item])
  await pg.query('UPDATE tenants SET country = $2, currency = $3, salon_wamd_mobile = NULL WHERE id = $1',
    [tenant.tenantId, country, currency])
  if (currency !== 'KWD') {
    await pg.query(`INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id)
      VALUES ($1, 'Wamd', 'bank', 'wamd', $2)`, [tenant.tenantId, tenant.bank])
  }
  login(tenant)
  if (country !== 'KW' || currency !== 'KWD') {
    await pg.query("UPDATE users SET role = 'owner' WHERE id = $1", [tenant.actor])
    jest.mocked(authWithCompany).mockResolvedValue({
      user: { id: tenant.actor, tenantId: tenant.tenantId, tenantSlug: tenant.tenantId, role: 'owner', accessMode: 'company' },
    } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    const deniedSetting = await saveSettings(request('PUT', { salonWamdMobile: '+96512345678' }))
    expect(deniedSetting.status).toBe(422)
    expect(await deniedSetting.json()).toEqual({ code: 'SALON_WAMD_INELIGIBLE' })
    await expect(
      pg.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1", [tenant.tenantId]),
    ).rejects.toMatchObject({ code: '23514' })
    login(tenant)
  } else {
    await pg.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1", [tenant.tenantId])
  }
  expect((await term(tenant.appointment, amount)).status).toBe(201)
  const depositRead = await readDepositRoute(request('GET'), ctx(tenant.appointment))
  expect(depositRead.status).toBe(200)
  const depositReadBody = await depositRead.json() as { methods: string[] }
  if (country === 'KW' && currency === 'KWD') {
    expect(depositReadBody.methods).toContain('wamd')
  } else {
    expect(depositReadBody.methods).not.toContain('wamd')
  }
  const response = await collect(request('POST', {
    method: 'wamd',
    amount,
    branchId: tenant.east,
    expectedAppointmentVersion: 1,
    expectedDepositVersion: 1,
    salonMobile: '+96512345678',
    reference: `wamd-matrix-${country}-${currency}`,
    confirmed: true,
  }, randomUUID()), ctx(tenant.appointment))
  expect(response.status).toBe(expectedStatus)
  const body = await response.json() as { code?: string; state?: string }
  if (expectedCode) {
    expect(body.code).toBe(expectedCode)
    expect((await pg.query("SELECT id FROM service_deposit_events WHERE tenant_id = $1 AND kind = 'collect'",
      [tenant.tenantId])).rows).toEqual([])
  } else {
    expect(body.state).toBe('held')
    expect((await pg.query("SELECT method FROM service_deposit_events WHERE tenant_id = $1 AND kind = 'collect'",
      [tenant.tenantId])).rows).toEqual([{ method: 'wamd' }])
  }
})

it('collects Wamd at destination branch after transfer, replays idempotently, and refuses mismatched mobile', async () => {
  const a = company.eligible
  login(a)
  await pg.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1", [a.tenantId])
  expect((await term(a.appointment, '2.000')).status).toBe(201)
  const day = bookingFixtureDay(14)
  await seedBookingShift(pg.query.bind(pg), a, { day, branchId: a.west, staffUserId: a.otherStaff })
  const target = {
    appointmentId: a.appointment,
    expectedVersion: 1,
    branchId: a.west,
    staffUserId: a.otherStaff,
    scheduledDate: day,
    scheduledTime: '10:00',
  }
  const quoted = await previewBooking(request('POST', target))
  expect(quoted.status).toBe(200)
  const { previewRevision } = await quoted.json() as { previewRevision: string }
  expect((await move(request('POST', { ...target, previewRevision }, randomUUID()), ctx(a.appointment))).status).toBe(200)

  const setWamdAsOwner = async (salonWamdMobile: string | null) => {
    const previousRole = (await pg.query<{ role: string }>('SELECT role FROM users WHERE id = $1', [a.actor])).rows[0]?.role ?? 'manager'
    await pg.query("UPDATE users SET role = 'owner' WHERE id = $1", [a.actor])
    jest.mocked(authWithCompany).mockResolvedValue({
      user: { id: a.actor, tenantId: a.tenantId, tenantSlug: a.tenantId, role: 'owner', accessMode: 'company' },
    } as unknown as Awaited<ReturnType<typeof authWithCompany>>)
    try {
      expect((await saveSettings(request('PUT', { salonWamdMobile }))).status).toBe(200)
    } finally {
      await pg.query('UPDATE users SET role = $2 WHERE id = $1', [a.actor, previousRole])
      login(a)
    }
  }

  const retryKey = randomUUID()
  const collectAtWest = (key: string, salonMobile: string, reference: string) => collect(request('POST', {
    method: 'wamd',
    amount: '2.000',
    branchId: a.west,
    expectedAppointmentVersion: 2,
    expectedDepositVersion: 2,
    salonMobile,
    reference,
    confirmed: true,
  }, key), ctx(a.appointment))

  const mismatchedBefore = await collectAtWest(retryKey, '+96587654321', 'west-wamd-proof')
  expect(mismatchedBefore.status).toBe(409)
  expect(await mismatchedBefore.json()).toMatchObject({ code: 'DEPOSIT_WAMD_CHANGED' })
  expect((await pg.query(
    `SELECT e.id
     FROM service_deposit_events e
     JOIN service_deposits d ON d.id = e.deposit_id
     WHERE e.tenant_id = $1 AND d.appointment_id = $2 AND e.kind = 'collect'`,
    [a.tenantId, a.appointment],
  )).rows).toEqual([])

  await setWamdAsOwner('+96587654321')

  const first = await collectAtWest(retryKey, '+96587654321', 'west-wamd-proof')
  expect(first.status).toBe(200)
  const firstBody = await first.json() as { eventId: string; state: string; amount: string }

  const replay = await collectAtWest(retryKey, '+96587654321', 'west-wamd-proof')
  expect(replay.status).toBe(200)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await replay.json()).toEqual(firstBody)

  const mismatchedAfter = await collectAtWest(randomUUID(), '+96512345678', 'west-wamd-mismatch-after')
  expect(mismatchedAfter.status).toBe(409)
  expect(await mismatchedAfter.json()).toMatchObject({ code: 'DEPOSIT_ALREADY_COLLECTED' })

  expect((await pg.query(
    `SELECT e.kind, e.branch_id, e.method, e.salon_wamd_mobile_snapshot, d.collecting_branch_id
     FROM service_deposit_events e
     JOIN service_deposits d ON d.id = e.deposit_id
     WHERE e.tenant_id = $1 AND d.appointment_id = $2 AND e.kind = 'collect'`,
    [a.tenantId, a.appointment],
  )).rows).toEqual([{
    kind: 'collect',
    branch_id: a.west,
    method: 'wamd',
    salon_wamd_mobile_snapshot: '+96587654321',
    collecting_branch_id: a.west,
  }])

  // Second unpaid appointment: clearing salon Wamd mobile causes refusal with zero collect events.
  await pg.query(
    `INSERT INTO service_appointment_lines
       (tenant_id, appointment_id, item_id, position, service_name, duration_minutes, buffer_minutes)
     SELECT tenant_id, $2, item_id, position, service_name, duration_minutes, buffer_minutes
     FROM service_appointment_lines WHERE appointment_id = $1`,
    [a.appointment, a.otherAppointment],
  )
  await pg.query(
    `INSERT INTO service_appointment_events
       (tenant_id, appointment_id, version, actor_id, branch_id, staff_user_id, status, starts_at, blocked_until, kind)
     SELECT tenant_id, id, version, created_by, branch_id, staff_user_id, status, starts_at, blocked_until, 'created'
     FROM service_appointments WHERE tenant_id = $1 AND id = $2`,
    [a.tenantId, a.otherAppointment],
  )
  expect((await term(a.otherAppointment, '2.000')).status).toBe(201)
  await setWamdAsOwner('+96599999999')
  const staleRetryKey = randomUUID()
  const changedAttempt = await collect(request('POST', {
    method: 'wamd',
    amount: '2.000',
    branchId: a.west,
    expectedAppointmentVersion: 1,
    expectedDepositVersion: 1,
    salonMobile: '+96587654321',
    reference: 'west-wamd-changed',
    confirmed: true,
  }, staleRetryKey), ctx(a.otherAppointment))
  expect(changedAttempt.status).toBe(409)
  expect(await changedAttempt.json()).toMatchObject({ code: 'DEPOSIT_WAMD_CHANGED' })
  await setWamdAsOwner(null)
  const clearedAttempt = await collect(request('POST', {
    method: 'wamd',
    amount: '2.000',
    branchId: a.west,
    expectedAppointmentVersion: 1,
    expectedDepositVersion: 1,
    salonMobile: '+96599999999',
    reference: 'west-wamd-cleared',
    confirmed: true,
  }, randomUUID()), ctx(a.otherAppointment))
  expect(clearedAttempt.status).toBe(409)
  expect(await clearedAttempt.json()).toMatchObject({ code: 'DEPOSIT_WAMD_CHANGED' })
  expect((await pg.query(
    `SELECT e.id
     FROM service_deposit_events e
     JOIN service_deposits d ON d.id = e.deposit_id
     WHERE e.tenant_id = $1 AND d.appointment_id = $2 AND e.kind = 'collect'`,
    [a.tenantId, a.otherAppointment],
  )).rows).toEqual([])
})
