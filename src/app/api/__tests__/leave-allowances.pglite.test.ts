/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { login, intent, pending, request, refused, path, reviewed } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
import { POST as create, GET as types } from '../leave/types/route'
import { POST as open, GET as get } from '../leave/allowances/route'
import { POST as adjust } from '../leave/allowances/[id]/adjustments/route'
import { POST as retire } from '../leave/types/[id]/retire/route'
import { POST as submit } from '../my/leave/route'
import { GET as mine } from '../my/leave/balances/route'

test('HR catalogue, annual immutability and revision, original-year cancellation, separate carryover edit', async () => {
  const { a } = f
  const userId = a.employee
  await f.grantPerson(a.companyUser)
  login(f, a.companyUser)
  await refused(await types(request()), 403)
  login(f, a.owner)
  const add = (name: string) => create(request({ name, paid: false }))
  await refused(await add('  '), 400)
  const { id: typeId } = await (await add(' Annual ')).json()
  await refused(await add('Annual'), 409)
  expect((await add('annual')).status).toBe(200)
  expect(await (await types(request())).json()).toMatchObject({ types: expect.arrayContaining([
    expect.objectContaining({ id: typeId, name: 'Annual', paid: false })]) })
  const annual = (year: number, openingDays: number) => ({ year, openingDays, typeId, userId })
  const view = async (year: number) => (await get(request(undefined, undefined,
    '?year=' + year + '&typeId=' + typeId + '&userId=' + userId))).json()
  await refused(await open(request({ ...annual(2026, 1), userId: a.owner })), 403)
  await refused(await open(request(annual(2026, 1.5))), 400)
  expect(await view(2026)).toMatchObject({ available: null })
  await f.setTime('2025-12-28T12:00:00Z')
  expect((await open(request(annual(2025, 5)))).status).toBe(200)
  await refused(await open(request(annual(2025, 6))), 409)
  const before = await (await open(request(annual(2026, 12)))).json()
  const id = await pending(f, intent(f, typeId, '2025-12-29', '2025-12-30'))
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  await f.setTime('2026-01-14T12:00:00Z')
  expect((await decide(id, 'cancel')).status).toBe(200)
  const credit = { calendarYear: 2025, daysReturned: 2, balanceBefore: 3, balanceAfter: 5 }
  expect((await view(2025)).history[1]).toMatchObject(credit)
  expect(await view(2026)).toMatchObject({ revision: before.revision, available: 12 })
  const edit = (deltaDays: number, key: string = randomUUID()) => adjust(request({
    deltaDays, reason: 'Carryover', expectedRevision: before.revision }, key), path(before.id))
  await refused(await edit(-13), 409)
  const key = randomUUID()
  expect(await (await edit(1, key)).json()).toMatchObject({ available: 13 })
  expect((await edit(1, key)).headers.get('Idempotent-Replay')).toBe('true')
  await refused(await edit(2, key), 422)
  await refused(await edit(1), 409, 'STALE_VERSION')
  expect(await view(2026)).toMatchObject({ opening: 12, available: 13, history: [{ reason: 'Carryover' }] })
  expect((await view(2025)).history[1]).toMatchObject(credit)
  login(f)
  const own = await (await mine(request(undefined, undefined, '?year=2025&typeId=' + typeId))).json()
  expect(own.balances[0].history[1]).toMatchObject(credit)
  expect(JSON.stringify(own)).not.toContain(a.owner)
  const missing = intent(f, typeId, '2027-01-01')
  await refused(await submit(request(await reviewed(missing))), 409, 'BALANCE_UNSET')
  login(f, a.owner)
  expect((await open(request(annual(2027, 0)))).status).toBe(200)
  login(f)
  await refused(await submit(request(await reviewed(missing))), 409, 'INSUFFICIENT_DAYS')
  login(f, a.owner)
  expect((await retire(request({}), path(typeId))).status).toBe(200)
  await refused(await open(request(annual(2028, 1))), 409)
  expect((await view(2025)).history[1]).toMatchObject(credit)
}, 30000)

test('an approver has no HR history or retry access, including after transfer and revocation', async () => {
  const { a, b, pg } = f
  const hr = await a.person('hr_manager', 'company', 'active')
  login(f, hr)
  const { id: typeId } = await (await create(request({ name: 'Other', paid: true }))).json()
  const userId = a.colleague
  const body = { userId, typeId, year: 2026, openingDays: 10 }
  await refused(await open(request({ ...body, userId: b.employee })), 403)
  await refused(await open(request({ ...body, userId: hr })), 403)
  const initial = await (await open(request(body))).json()
  const key = randomUUID()
  const edit = () => adjust(request({ reason: 'Carryover', deltaDays: 2, expectedRevision: initial.revision }, key), path(initial.id))
  expect(await (await edit()).json()).toMatchObject({ available: 12 })
  const read = () => get(request(undefined, undefined, '?year=2026&typeId=' + typeId + '&userId=' + userId))
  await pg.query('update user_scopes set activity_id=null,branch_id=$1 where user_id=$2', [a.second, userId])
  expect(await (await read()).json()).toMatchObject({ opening: 10, available: 12, history: [{ actorId: hr, deltaDays: 2 }] })
  await pg.query("update users set role='cashier' where id=$1", [hr])
  await f.grantPerson(hr)
  await refused(await read(), 403)
  await refused(await edit(), 403)
})
