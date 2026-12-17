/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, path, pending, protect, range, refused, request, reviewed, transfer } from '@/lib/leave/test-support/routes'
import { GET, POST } from '../my/leave/route'
import { GET as balances } from '../my/leave/balances/route'
import { POST as preview } from '../my/leave/preview/route'
import { POST as withdraw } from '../my/leave/[id]/withdraw/route'
import { gate } from '@/lib/attendance/test-support/attendance-controls'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })

test('personal only, no foreign references, strict range and cap on both writes', async () => {
  const { a, b } = f
  login(f)
  const input = intent(f, await opening(f))
  await refused(await preview(request({ ...input, userId: a.manager })), 400)
  for (const patch of [{ branchId: b.branchId }, { typeId: b.owner }, { branchId: a.second }])
    await refused(await preview(request({ ...input, ...patch })), 404)
  const long = { ...input, startDate: '2028-01-01', endDate: '2029-01-01' }
  await refused(await preview(request(long)), 400, 'ROSTER_DAY_LIMIT')
  await refused(await POST(request({ ...long, previewRevision: 'a'.repeat(64) })), 400, 'ROSTER_DAY_LIMIT')
  expect((await preview(request({ ...long, endDate: '2028-12-31' }))).status).toBe(200)
  login(f, a.suspended)
  await refused(await GET(request(undefined, undefined, range)), 403)
})
test('four dates project one, pending reserves dates only, withdrawal replays under protection', async () => {
  const { a, pg } = f
  login(f)
  const input = intent(f, await opening(f, a.employee, 2027), '2027-01-30', '2027-02-02')
  const view = await (await preview(request(input))).json()
  expect(view.slices).toMatchObject([{ days: 4, available: 5, projected: 1 }])
  expect(view.dates).toHaveLength(4)
  const submit = { ...input, previewRevision: view.previewRevision }
  const key = randomUUID()
  const { id } = await (await POST(request(submit, key))).json()
  expect((await POST(request(submit, key))).headers.get('Idempotent-Replay')).toBe('true')
  await refused(await POST(request(submit)), 409, 'DATE_CONFLICT')
  expect(await (await GET(request(undefined, undefined, range))).json()).toMatchObject({ requests: [{ id, state: 'pending', requestReason: 'private' }] })
  expect(await (await balances(request(undefined, undefined, '?year=2027&typeId=' + input.typeId))).json())
    .toMatchObject({ balances: [{ pending: 4, available: 5 }] })
  await protect(f, 1, 2027)
  const retry = randomUUID()
  const release = () => withdraw(request({ expectedVersion: 1 }, retry), path(id))
  expect(await (await release()).json()).toMatchObject({ state: 'withdrawn' })
  expect((await release()).headers.get('Idempotent-Replay')).toBe('true')
  expect((await pg.query('select * from leave_dates where active')).rows).toHaveLength(0)
  expect((await pg.query('select * from leave_movements')).rows).toHaveLength(0)
  expect((await pg.query('select * from leave_events')).rows).toHaveLength(2)
})
test('stale preview, seven-day boundary, transfer and employee-only protection after the slip end date', async () => {
  const { a, pg } = f
  login(f)
  const type = await opening(f, a.employee, 2026, 7)
  const input = intent(f, type, '2026-12-06')
  const stale = await reviewed(input)
  await f.setTime('2026-12-14T00:00:00Z')
  await refused(await POST(request(stale)), 409, 'DATE_LIMIT')
  const day = intent(f, type, '2026-12-07')
  const old = await reviewed(day)
  await pg.query("update branches set timezone='Asia/Dubai' where id=$1", [a.branchId])
  await refused(await POST(request(old)), 409, 'ROSTER_CHANGED')
  const id = await pending(f, day)
  const late = await reviewed(intent(f, type, '2026-12-26', '2026-12-31'))
  await protect(f)
  await refused(await POST(request(late)), 409, 'PERIOD_PROTECTED')
  const excluded = a.member.id
  const other = await opening(f, excluded, 2026, 6)
  await pending(f, intent(f, other, '2026-12-26', '2026-12-31'), excluded)
  login(f)
  await transfer(f, a.employee, a.second)
  await refused(await withdraw(request({ expectedVersion: 1 }), path(id)), 404)
  expect((await pg.query('select day from leave_dates where active and request_id=$1', [id])).rows).toHaveLength(1)
})

test('unpaid missing or zero balance prevents the complete submission, 366 funded dates succeed', async () => {
  const { a, pg } = f
  const user = a.managerWithProfile
  login(f, user)
  const type = await opening(f, user, 2028, 366, randomUUID(), false)
  const input = intent(f, type, '2028-12-31', '2029-01-01')
  await refused(await POST(request(await reviewed(input))), 409, 'BALANCE_UNSET')
  await opening(f, user, 2029, 0, type)
  const denied = await POST(request(await reviewed(input)))
  expect(denied.status).toBe(409)
  expect(await denied.json()).toMatchObject({ code: 'INSUFFICIENT_DAYS', slices: [{ year: 2028, available: 366 }, { year: 2029, available: 0 }] })
  const long = intent(f, type, '2028-01-01', '2028-12-31')
  const id = await pending(f, long, user)
  expect((await pg.query('select count(*)::int n from leave_dates where request_id=$1', [id])).rows).toEqual([{ n: 366 }])
  expect((await pg.query('select * from leave_movements where user_id=$1', [user])).rows).toHaveLength(0)
}, 30000)

test('personal writes require eligibility before reading leave requests', async () => {
  const { a } = f
  const user = await a.person('cashier', a.branchId, 'active')
  const input = intent(f, await opening(f, user))
  login(f, user)
  const body = await reviewed(input)
  const id = await pending(f, input, user)
  const query = jest.spyOn(await f.pool.connect(), 'query')
  const verify = async () => {
    query.mockClear()
    const responses = [await POST(request(body))]
    for (const target of [id, randomUUID()]) {
      responses.push(await withdraw(request({ expectedVersion: 1 }), path(target)))
    }
    for (const response of responses) await refused(response, 403, 'LEAVE_FORBIDDEN')
    expect(query.mock.calls.map(([q]) => typeof q === 'string' ? q : q.text).join('\n')).not.toMatch(/leave_requests/i)
  }
  try {
    login(f, a.manager)
    await verify()
    login(f, a.suspended)
    await verify()
    login(f, user)
    const disabled = gate(a.tenantId)
    try { await verify() } finally { disabled.mockRestore() }
  } finally { query.mockRestore() }
})
