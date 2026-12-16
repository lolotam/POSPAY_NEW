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
import { intent, login, opening, path, pending, refused, request, reviewed } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
import { POST as retire } from '../leave/types/[id]/retire/route'
import { POST as submit } from '../my/leave/route'
import { POST as preview } from '../my/leave/preview/route'

test('HR retires once, pending use and balance history survive, stale previews cannot submit', async () => {
  const { a, pg } = f
  const typeId = await opening(f)
  const id = await pending(f, intent(f, typeId))
  const other = intent(f, typeId, '2026-12-27')
  const stale = await reviewed(other)
  const key = randomUUID()
  const change = () => retire(new Request('http://localhost/', {
    method: 'POST', headers: { 'Idempotency-Key': key },
  }), path(typeId))
  await refused(await change(), 403)
  login(f, a.owner)
  await refused(await retire(request({ retired: false }), path(typeId)), 400)
  await refused(await retire(request({}), path(f.b.owner)), 404)
  expect(await (await change()).json()).toEqual({ id: typeId, retired: true })
  expect((await retire(request({}, key), path(typeId))).headers.get('Idempotent-Replay')).toBe('true')
  await refused(await retire(request({}), path(typeId)), 409)
  expect((await decide(id)).status).toBe(200)
  expect((await decide(id, 'cancel')).status).toBe(200)
  login(f)
  await refused(await preview(request(other)), 404)
  await refused(await submit(request(stale)), 404)
  expect((await pg.query('select name,paid,retired from leave_types where id=$1', [typeId])).rows)
    .toEqual([{ name: typeId, paid: true, retired: true }])
  expect((await pg.query('select delta_days from leave_movements where request_id=$1 order by delta_days', [id])).rows)
    .toEqual([{ delta_days: -1 }, { delta_days: 1 }])
  expect((await pg.query('select id from activity_logs where entity_id=$1', [typeId])).rows).toHaveLength(1)
})
