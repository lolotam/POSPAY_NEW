/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { pg, login, request, bookingFixtureDay, observedAdvisoryLocks } from '../booking/test-support/service-booking'
import { seedDepositCompany } from '../test-support/service-deposit'
import { seedBookingCompany, seedBookingShift, reserveFixture, seedBookingEvidence } from '../booking/test-support/fixtures'
import { POST as changeStatus } from '@/app/api/service-appointments/[id]/status/route'
import { POST as join, GET as list, PUT as leave } from '@/app/api/service-appointments/waitlist/route'
import { GET as matches } from '@/app/api/service-appointments/waitlist/matches/route'
import { POST as promote } from '@/app/api/service-appointments/waitlist/[entryId]/promote/route'
import { POST as message } from '@/app/api/service-appointments/waitlist/[entryId]/message/route'
import { runDepositWork } from '../deposits/work'
import { broadcastChange } from '@/lib/websocket/broadcast'
import { sendEmailWithLogging } from '@/lib/notifications/email/send'
jest.mock('@/lib/notifications/email/send', () => ({ sendEmailWithLogging: jest.fn() }))

it('rejects a preferred date beyond the two-year booking window and accepts an in-window join', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const input = { branchId: a.east, itemId: a.item, customerId: a.customer }
  const rejected = await join(request('POST', { ...input, preferredDate: bookingFixtureDay(1100) }, randomUUID()))
  expect(rejected.status).toBe(422)
  expect(await rejected.json()).toEqual({ code: 'INVALID_INPUT' })
  const accepted = await join(request('POST', { ...input, preferredDate: bookingFixtureDay() }, randomUUID()))
  expect(accepted.status).toBe(201)
})

it('links a contact-only request only after resolving it to a verified customer', async () => {
  const a=await seedDepositCompany(pg.query.bind(pg),{country:'KW',currency:'KWD',autoPost:false})
  login(a)
  const day=bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg),a,{day})
  const {id}=await (await join(request('POST',{branchId:a.east,itemId:a.item,preferredDate:day,phone:'50000000'},randomUUID()))).json()
  const query={branchId:a.east,preferredDate:day,staffUserId:a.staff,scheduledDate:day,scheduledTime:'09:00',availableMinutes:'40'}
  expect((await (await matches(request('GET',undefined,undefined,query))).json()).rows[0].booking).toBeNull()
  await pg.query("UPDATE customers SET mobile_phone='50000000' WHERE id=$1",[a.customer])
  const {rows}=await (await matches(request('GET',undefined,undefined,query))).json()
  expect(rows[0].booking.customerId).toBe(a.customer)
  expect((await promote(request('POST',{version:1,confirmed:true,booking:rows[0].booking},randomUUID()),{params:Promise.resolve({entryId:id})})).status).toBe(201)
})

it('refuses promotion when the shift is cancelled after suggestion and lets the guest withdraw', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const day = bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg), a, { day })
  const joined = await join(request('POST', { branchId: a.east, itemId: a.item, preferredDate: day, customerId: a.customer }, randomUUID()))
  expect(joined.status).toBe(201)
  const { id } = await joined.json() as { id: string }
  const query = { branchId: a.east, preferredDate: day, staffUserId: a.staff, scheduledDate: day, scheduledTime: '09:00', availableMinutes: '40' }
  const suggestions = await matches(request('GET', undefined, undefined, query))
  expect(suggestions.status).toBe(200)
  const { rows } = await suggestions.json() as { rows: Array<{ id: string; booking: Record<string, unknown> | null }> }
  expect(rows[0]).toEqual(expect.objectContaining({ id, booking: expect.objectContaining({ customerId: a.customer }) }))
  await pg.query('UPDATE attendance_occurrences SET cancelled_at=now(), cancelled_by=$3 WHERE tenant_id=$1 AND user_id=$2', [a.tenantId, a.staff, a.actor])
  const failed = await promote(request('POST', { version: 1, confirmed: true, booking: rows[0].booking }, randomUUID()), { params: Promise.resolve({ entryId: id }) })
  expect(failed.status).toBe(409)
  expect((await pg.query('SELECT state FROM service_waitlist_entries WHERE id=$1', [id])).rows).toEqual([{ state: 'waiting' }])
  expect((await leave(request('PUT', { entryId: id, version: 1 }, randomUUID()))).status).toBe(200)
  expect((await pg.query('SELECT state FROM service_waitlist_entries WHERE id=$1', [id])).rows).toEqual([{ state: 'withdrawn' }])
})

it('queues only an explicit message and dispatches once; a changed scope cancels delivery',async()=>{
  const a=await seedDepositCompany(pg.query.bind(pg),{country:'KW',currency:'KWD',autoPost:false})
  login(a)
  jest.mocked(sendEmailWithLogging).mockResolvedValue({success:true,messageId:'fixture'})
  await pg.query("UPDATE customers SET email='wait@example.test' WHERE id=$1",[a.customer])
  const {id}=await (await join(request('POST',{branchId:a.east,itemId:a.item,preferredDate:bookingFixtureDay(),customerId:a.customer},randomUUID()))).json()
  expect((await pg.query('SELECT id FROM service_deposit_work WHERE waitlist_id=$1',[id])).rows).toEqual([])
  const key=randomUUID()
  const send=()=>message(request('POST',{version:1,channel:'email',locale:'en'},key),{params:Promise.resolve({entryId:id})})
  expect((await send()).status).toBe(202)
  expect((await send()).status).toBe(202)
  expect(sendEmailWithLogging).not.toHaveBeenCalled()
  await runDepositWork(a.tenantId)
  await runDepositWork(a.tenantId)
  expect(sendEmailWithLogging).toHaveBeenCalledTimes(1)
  expect((await pg.query('SELECT state FROM service_deposit_work WHERE waitlist_id=$1',[id])).rows).toEqual([{state:'sent'}])
  expect((await message(request('POST',{version:1,channel:'email',locale:'en'},randomUUID()),{params:Promise.resolve({entryId:id})})).status).toBe(202)
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1",[a.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)',[a.tenantId,a.actor,a.west])
  await runDepositWork(a.tenantId)
  expect(sendEmailWithLogging).toHaveBeenCalledTimes(1)
  expect((await pg.query('SELECT state FROM service_deposit_work WHERE waitlist_id=$1 ORDER BY created_at',[id])).rows)
    .toEqual([{state:'sent'},{state:'cancelled'}])
})

it('enforces FIFO order, duplicate and branch non-disclosure, consent refusal, stale recovery, and single promotion', async () => {
  jest.mocked(sendEmailWithLogging).mockClear()
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  login(a)
  const day = bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg), a, { day })
  const visit = await reserveFixture(pg.query.bind(pg), a, { day })
  await seedBookingEvidence(pg.query.bind(pg), a, visit)

  const longerItem = randomUUID()
  await pg.query(
    "INSERT INTO items (id, tenant_id, name, kind, duration_minutes, track_stock) VALUES ($1,$2,'Long service','service',60,false)",
    [longerItem, a.tenantId],
  )

  const secondCustomer = randomUUID()
  const thirdCustomer = randomUUID()
  const westCustomer = randomUUID()
  await pg.query(
    "INSERT INTO customers (id, tenant_id, name) VALUES ($1,$4,'Second customer'),($2,$4,'Third customer'),($3,$4,'West customer')",
    [secondCustomer, thirdCustomer, westCustomer, a.tenantId],
  )
  await pg.query(
    "UPDATE customers SET email = '  wl3@example.test  ', mobile_phone = '+96550000003' WHERE tenant_id = $1 AND id = $2",
    [a.tenantId, thirdCustomer],
  )

  const eastQuery = { branchId: a.east, preferredDate: day }
  const eastItemFields = { branchId: a.east, itemId: a.item, preferredDate: day }
  const queueRows = () => pg.query(
    'SELECT id, state, version, appointment_id FROM service_waitlist_entries WHERE tenant_id = $1 ORDER BY joined_at ASC, id ASC',
    [a.tenantId],
  )
  const activeAppointments = () => pg.query(
    "SELECT id, customer_id, staff_user_id, status FROM service_appointments WHERE tenant_id = $1 AND scheduled_date = $2 AND status <> 'cancelled' ORDER BY id ASC",
    [a.tenantId, day],
  )
  const queuedWork = () => pg.query(
    'SELECT id FROM service_deposit_work WHERE tenant_id = $1',
    [a.tenantId],
  )
  const pinJoinedAt = (entryId: string, timeUtc: string) => pg.query(
    'UPDATE service_waitlist_entries SET joined_at = $2::timestamptz WHERE tenant_id = $1 AND id = $3',
    [a.tenantId, `${day}T${timeUtc}`, entryId],
  )

  // CASE-01: Seed 3 East waitlist requests (wl1 on 60m service, wl2 and wl3 on 40m a.item) in FIFO order.
  const wl1Join = await join(request('POST', { branchId: a.east, itemId: longerItem, preferredDate: day, customerId: a.customer }, randomUUID()))
  expect(wl1Join.status).toBe(201)
  const { id: wl1 } = await wl1Join.json() as { id: string }

  const wl2Join = await join(request('POST', { ...eastItemFields, customerId: secondCustomer }, randomUUID()))
  expect(wl2Join.status).toBe(201)
  const { id: wl2 } = await wl2Join.json() as { id: string }

  const wl3Join = await join(request('POST', { ...eastItemFields, customerId: thirdCustomer }, randomUUID()))
  expect(wl3Join.status).toBe(201)
  const { id: wl3 } = await wl3Join.json() as { id: string }

  await pinJoinedAt(wl1, '09:00:00.000Z')
  await pinJoinedAt(wl2, '09:01:00.000Z')
  await pinJoinedAt(wl3, '09:02:00.000Z')

  const initialList = await list(request('GET', undefined, undefined, eastQuery))
  expect(initialList.status).toBe(200)
  expect((await initialList.json()).rows.map((row: { id: string }) => row.id)).toEqual([wl1, wl2, wl3])

  const initialMatches = await matches(request('GET', undefined, undefined, eastQuery))
  expect(initialMatches.status).toBe(200)
  expect((await initialMatches.json()).rows).toEqual([])
  expect((await queuedWork()).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()

  // CASE-03: Deduplicate wl3 aliases at East and prevent West branch disclosure or leakage.
  for (const alias of [
    { customerId: thirdCustomer },
    { email: 'WL3@EXAMPLE.TEST' },
    { phone: ' 50000003 ' },
  ]) {
    const duplicateJoin = await join(request('POST', { ...eastItemFields, ...alias }, randomUUID()))
    expect(duplicateJoin.status).toBe(200)
    expect(await duplicateJoin.json()).toEqual({ id: wl3, version: 1, state: 'waiting' })
  }

  const wlWestJoin = await join(request('POST', { branchId: a.west, itemId: a.item, preferredDate: day, customerId: westCustomer }, randomUUID()))
  expect(wlWestJoin.status).toBe(201)
  const { id: wlWest } = await wlWestJoin.json() as { id: string }
  await pinJoinedAt(wlWest, '09:03:00.000Z')

  const eastListAfterWest = await list(request('GET', undefined, undefined, eastQuery))
  expect(eastListAfterWest.status).toBe(200)
  const eastIdsAfterWest = (await eastListAfterWest.json()).rows.map((row: { id: string }) => row.id) as string[]
  expect(eastIdsAfterWest).toEqual([wl1, wl2, wl3])
  expect(eastIdsAfterWest).not.toContain(wlWest)

  const eastMatchesAfterWest = await matches(request('GET', undefined, undefined, eastQuery))
  expect(eastMatchesAfterWest.status).toBe(200)
  expect((await eastMatchesAfterWest.json()).rows).toEqual([])

  const crossBranchDuplicate = await join(request('POST', { branchId: a.west, itemId: a.item, preferredDate: day, customerId: thirdCustomer }, randomUUID()))
  expect(crossBranchDuplicate.status).toBe(409)
  expect(await crossBranchDuplicate.json()).toEqual({ code: 'WAITLIST_CONFLICT' })

  // Scoped-actor cross-branch duplicate non-disclosure: West-only actor receives 409 WAITLIST_CONFLICT without East details.
  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1", [a.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)', [a.tenantId, a.actor, a.west])
  const scopedCrossBranchDuplicate = await join(request('POST', { branchId: a.west, itemId: a.item, preferredDate: day, customerId: thirdCustomer }, randomUUID()))
  expect(scopedCrossBranchDuplicate.status).toBe(409)
  expect(await scopedCrossBranchDuplicate.json()).toEqual({ code: 'WAITLIST_CONFLICT' })
  await pg.query('DELETE FROM user_scopes WHERE tenant_id=$1 AND user_id=$2 AND branch_id=$3', [a.tenantId, a.actor, a.west])
  await pg.query("UPDATE users SET access_mode='company' WHERE id=$1", [a.actor])

  expect((await queueRows()).rows).toEqual([
    { id: wl1, state: 'waiting', version: 1, appointment_id: null },
    { id: wl2, state: 'waiting', version: 1, appointment_id: null },
    { id: wl3, state: 'waiting', version: 1, appointment_id: null },
    { id: wlWest, state: 'waiting', version: 1, appointment_id: null },
  ])

  // CASE-02: Cancel 40m visit, skip 60m wl1, return FIFO [wl2, wl3], refuse missing consent, recover stale version, promote wl2 once, reject stale retry.
  expect((await changeStatus(
    request('POST', { action: 'cancel', expectedVersion: 1, reason: 'Customer request' }, randomUUID()),
    { params: Promise.resolve({ id: visit }) },
  )).status).toBe(200)

  const suggestedResponse = await matches(request('GET', undefined, undefined, eastQuery))
  expect(suggestedResponse.status).toBe(200)
  const { rows: suggested } = await suggestedResponse.json() as {
    rows: Array<{
      id: string
      version: number
      booking: {
        branchId: string
        staffUserId: string
        scheduledDate: string
        scheduledTime: string
        customerId: string
        serviceItemIds: string[]
        previewRevision: string
      } | null
    }>
  }
  expect(suggested).toEqual([
    expect.objectContaining({
      id: wl2,
      version: 1,
      booking: expect.objectContaining({
        branchId: a.east,
        staffUserId: a.staff,
        scheduledDate: day,
        scheduledTime: '09:00',
        customerId: secondCustomer,
        serviceItemIds: [a.item],
      }),
    }),
    expect.objectContaining({
      id: wl3,
      version: 1,
      booking: expect.objectContaining({
        branchId: a.east,
        staffUserId: a.staff,
        scheduledDate: day,
        scheduledTime: '09:00',
        customerId: thirdCustomer,
        serviceItemIds: [a.item],
      }),
    }),
  ])
  const wl2Suggestion = suggested[0]
  if (!wl2Suggestion?.booking) throw new Error('Expected wl2 suggestion booking')

  expect((await activeAppointments()).rows).toEqual([])
  expect((await queuedWork()).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()

  // Consent refusal: parseBookingWrite rejects confirmed: false and omitted confirmed with 400 INVALID_INPUT.
  for (const invalidBody of [
    { version: 1, confirmed: false, booking: wl2Suggestion.booking },
    { version: 1, booking: wl2Suggestion.booking },
  ]) {
    const refused = await promote(
      request('POST', invalidBody, randomUUID()),
      { params: Promise.resolve({ entryId: wl2 }) },
    )
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ code: 'INVALID_INPUT' })
  }

  expect((await queueRows()).rows).toEqual([
    { id: wl1, state: 'waiting', version: 1, appointment_id: null },
    { id: wl2, state: 'waiting', version: 1, appointment_id: null },
    { id: wl3, state: 'waiting', version: 1, appointment_id: null },
    { id: wlWest, state: 'waiting', version: 1, appointment_id: null },
  ])
  expect((await activeAppointments()).rows).toEqual([])
  expect((await queuedWork()).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()

  // Stale FIFO recovery: version mismatch returns 409 WAITLIST_CHANGED without mutating queue order.
  const stalePromotion = await promote(
    request('POST', { version: 2, confirmed: true, booking: wl2Suggestion.booking }, randomUUID()),
    { params: Promise.resolve({ entryId: wl2 }) },
  )
  expect(stalePromotion.status).toBe(409)
  expect(await stalePromotion.json()).toEqual({ code: 'WAITLIST_CHANGED' })

  const listAfterStale = await list(request('GET', undefined, undefined, eastQuery))
  expect(listAfterStale.status).toBe(200)
  expect((await listAfterStale.json()).rows.map((row: { id: string }) => row.id)).toEqual([wl1, wl2, wl3])

  const matchesAfterStale = await matches(request('GET', undefined, undefined, eastQuery))
  expect(matchesAfterStale.status).toBe(200)
  expect((await matchesAfterStale.json()).rows.map((row: { id: string }) => row.id)).toEqual([wl2, wl3])
  expect((await activeAppointments()).rows).toEqual([])
  expect((await queuedWork()).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()

  // Confirmed promotion books only wl2 and leaves wl1 and wl3 waiting.
  observedAdvisoryLocks.splice(0)
  const promotedResponse = await promote(
    request('POST', { version: 1, confirmed: true, booking: wl2Suggestion.booking }, randomUUID()),
    { params: Promise.resolve({ entryId: wl2 }) },
  )
  expect(promotedResponse.status).toBe(201)
  expect(observedAdvisoryLocks).toEqual(['staff', 'waitlist', 'deposit'])
  const promoted = await promotedResponse.json() as { id: string; appointmentId: string; state: string; version: number }
  expect(promoted).toEqual({
    id: wl2,
    appointmentId: expect.any(String),
    state: 'booked',
    version: 2,
  })
  expect(promoted.appointmentId).not.toBe(visit)

  expect((await activeAppointments()).rows).toEqual([
    { id: promoted.appointmentId, customer_id: secondCustomer, staff_user_id: a.staff, status: 'scheduled' },
  ])
  expect((await queueRows()).rows).toEqual([
    { id: wl1, state: 'waiting', version: 1, appointment_id: null },
    { id: wl2, state: 'booked', version: 2, appointment_id: promoted.appointmentId },
    { id: wl3, state: 'waiting', version: 1, appointment_id: null },
    { id: wlWest, state: 'waiting', version: 1, appointment_id: null },
  ])

  const remainingList = await list(request('GET', undefined, undefined, eastQuery))
  expect(remainingList.status).toBe(200)
  expect((await remainingList.json()).rows.map((row: { id: string }) => row.id)).toEqual([wl1, wl3])
  expect((await queuedWork()).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()

  // Post-promotion stale retry with a fresh idempotency key fails cleanly without booking again.
  const staleRetry = await promote(
    request('POST', { version: 1, confirmed: true, booking: wl2Suggestion.booking }, randomUUID()),
    { params: Promise.resolve({ entryId: wl2 }) },
  )
  expect(staleRetry.status).toBe(409)
  expect(await staleRetry.json()).toEqual({ code: 'WAITLIST_CHANGED' })
  expect((await activeAppointments()).rows).toEqual([
    { id: promoted.appointmentId, customer_id: secondCustomer, staff_user_id: a.staff, status: 'scheduled' },
  ])
  expect((await queuedWork()).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()
})

it('keeps fresh and replayed waitlist write receipts private without repeating their effects', async () => {
  const company = await seedBookingCompany(pg.query.bind(pg))
  login(company)
  const day = bookingFixtureDay()
  await seedBookingShift(pg.query.bind(pg), company, { day })
  const mobile = '+96550000004'
  await pg.query("UPDATE tenants SET country='KW' WHERE id=$1", [company.tenantId])
  await pg.query('UPDATE customers SET mobile_phone=$2 WHERE tenant_id=$1 AND id=$3',
    [company.tenantId, mobile, company.customer])
  jest.mocked(broadcastChange).mockClear()
  jest.mocked(sendEmailWithLogging).mockClear()

  async function verifyReceipt(write: () => Promise<Response>, status: number) {
    const fresh = await write()
    expect(fresh.status).toBe(status)
    expect(fresh.headers.get('Cache-Control')).toBe('private, no-store')
    expect(fresh.headers.has('Idempotent-Replay')).toBe(false)
    const body = await fresh.json()

    const replay = await write()
    expect(replay.status).toBe(status)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(body)
    return { body, replayCache: replay.headers.get('Cache-Control') }
  }

  async function verifyKeyMismatch(response: Response) {
    expect(response.status).toBe(422)
    expect(response.headers.has('Idempotent-Replay')).toBe(false)
    expect(await response.json()).toEqual({ error: 'Idempotency-Key reused with a different request' })
    return response.headers.get('Cache-Control')
  }

  const form = { branchId: company.east, itemId: company.item, preferredDate: day, customerId: company.customer }
  const joinKey = randomUUID()
  const joinRequest = () => join(request('POST', form, joinKey))
  const joined = await verifyReceipt(joinRequest, 201)
  expect(joined.body).toEqual({ id: expect.any(String), version: 1, state: 'waiting' })
  const joinMismatchCache = await verifyKeyMismatch(
    await join(request('POST', { ...form, preferredDate: bookingFixtureDay(31) }, joinKey)),
  )

  const withdrawKey = randomUUID()
  const withdrawal = { entryId: joined.body.id, version: 1 }
  const withdrawRequest = () => leave(request('PUT', withdrawal, withdrawKey))
  const withdrawn = await verifyReceipt(withdrawRequest, 200)
  expect(withdrawn.body).toEqual({ id: joined.body.id, version: 2, state: 'withdrawn' })
  const withdrawMismatchCache = await verifyKeyMismatch(
    await leave(request('PUT', { ...withdrawal, version: 2 }, withdrawKey)),
  )

  const reentered = await join(request('POST', form, randomUUID()))
  expect(reentered.status).toBe(201)
  const { id: entryId } = await reentered.json() as { id: string }
  expect(entryId).not.toBe(joined.body.id)
  const params = { params: Promise.resolve({ entryId }) }
  const previewKey = randomUUID()
  const draft = { version: 1, channel: 'whatsapp', locale: 'en' }
  const previewRequest = () => message(request('POST', draft, previewKey), params)
  const fetchAttempt = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected waitlist preview fetch'))
  let previewed: Awaited<ReturnType<typeof verifyReceipt>>
  let previewMismatchCache: string | null
  try {
    previewed = await verifyReceipt(previewRequest, 200)
    // Inspect the device handoff as data. The test never follows the URL.
    expect(previewed.body).toEqual({ id: entryId, url: expect.any(String) })
    const url = new URL(previewed.body.url)
    expect(url.origin).toBe('https://wa.me')
    expect(url.pathname).toBe('/' + mobile.slice(1))
    expect(url.searchParams.get('text')).toContain('Please contact reception to confirm your booking.')
    previewMismatchCache = await verifyKeyMismatch(
      await message(request('POST', { ...draft, locale: 'ar' }, previewKey), params),
    )
    expect(fetchAttempt).not.toHaveBeenCalled()
  } finally {
    fetchAttempt.mockRestore()
  }
  expect((await pg.query('SELECT state,version,appointment_id FROM service_waitlist_entries WHERE id=$1', [entryId])).rows)
    .toEqual([{ state: 'waiting', version: 1, appointment_id: null }])
  expect((await pg.query('SELECT id FROM service_appointments WHERE tenant_id=$1', [company.tenantId])).rows).toEqual([])

  const slot = await matches(request('GET', undefined, undefined, {
    branchId: company.east, preferredDate: day, staffUserId: company.staff,
    scheduledDate: day, scheduledTime: '09:00', availableMinutes: '40',
  }))
  expect(slot.status).toBe(200)
  const { rows } = await slot.json()
  expect(rows).toEqual([expect.objectContaining({ id: entryId, booking: expect.any(Object) })])

  const promotionKey = randomUUID()
  const confirmed = { version: 1, confirmed: true, booking: rows[0].booking }
  const promoteRequest = () => promote(request('POST', confirmed, promotionKey), params)
  const promoted = await verifyReceipt(promoteRequest, 201)
  expect(promoted.body).toEqual({ id: entryId, appointmentId: expect.any(String), state: 'booked', version: 2 })
  const promoteMismatchCache = await verifyKeyMismatch(
    await promote(request('POST', { ...confirmed, version: 2 }, promotionKey), params),
  )

  await pg.query("UPDATE users SET access_mode='scoped' WHERE id=$1", [company.actor])
  await pg.query('INSERT INTO user_scopes (tenant_id,user_id,branch_id) VALUES ($1,$2,$3)',
    [company.tenantId, company.actor, company.west])
  for (const retry of [joinRequest, withdrawRequest, previewRequest, promoteRequest]) {
    const response = await retry()
    expect(response.status).toBe(404)
    expect(response.headers.has('Idempotent-Replay')).toBe(false)
    expect(await response.json()).toEqual({ code: 'NOT_FOUND' })
  }

  const queue = await pg.query(
    'SELECT id,state,version,appointment_id FROM service_waitlist_entries WHERE tenant_id=$1',
    [company.tenantId],
  )
  expect(queue.rows).toHaveLength(2)
  expect(queue.rows).toEqual(expect.arrayContaining([
    { id: joined.body.id, state: 'withdrawn', version: 2, appointment_id: null },
    { id: entryId, state: 'booked', version: 2, appointment_id: promoted.body.appointmentId },
  ]))
  expect((await pg.query('SELECT id,status,version FROM service_appointments WHERE tenant_id=$1',
    [company.tenantId])).rows).toEqual([{ id: promoted.body.appointmentId, status: 'scheduled', version: 1 }])
  expect((await pg.query('SELECT kind,version FROM service_appointment_events WHERE tenant_id=$1',
    [company.tenantId])).rows).toEqual([{ kind: 'created', version: 1 }])
  expect((await pg.query(
    "SELECT action FROM activity_logs WHERE tenant_id=$1 AND entity_type='service-waitlist' ORDER BY action",
    [company.tenantId],
  )).rows).toEqual([{ action: 'create' }, { action: 'create' }, { action: 'update' }, { action: 'update' }])
  expect(jest.mocked(broadcastChange)).toHaveBeenCalledTimes(1)
  expect(jest.mocked(broadcastChange)).toHaveBeenCalledWith(
    company.tenantId, 'service-appointment', 'created', promoted.body.appointmentId, undefined, { branchIds: [company.east] },
  )
  expect((await pg.query('SELECT id FROM service_deposit_work WHERE tenant_id=$1', [company.tenantId])).rows).toEqual([])
  expect((await pg.query('SELECT id FROM service_deposits WHERE tenant_id=$1', [company.tenantId])).rows).toEqual([])
  expect(sendEmailWithLogging).not.toHaveBeenCalled()

  const privateCache = {
    join: 'private, no-store', withdraw: 'private, no-store',
    contactPreview: 'private, no-store', promote: 'private, no-store',
  }
  expect({
    replay: {
      join: joined.replayCache, withdraw: withdrawn.replayCache,
      contactPreview: previewed.replayCache, promote: promoted.replayCache,
    },
    mismatchedKey: {
      join: joinMismatchCache, withdraw: withdrawMismatchCache,
      contactPreview: previewMismatchCache, promote: promoteMismatchCache,
    },
  }).toEqual({ replay: privateCache, mismatchedKey: privateCache })
})
