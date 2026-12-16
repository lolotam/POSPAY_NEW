/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, pending, refused } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { randomUUID } from 'node:crypto'
import { request, range, path, transfer } from '@/lib/leave/test-support/routes'
import { GET as queue } from '../leave/requests/route'
import { GET as detail } from '../leave/requests/[id]/route'

test.each(['approve', 'reject'])('%s by new branch alone, fresh counts, cursor, privacy and replay', async action => {
  const { a, pg } = f
  const user = (await a.linked()).id
  const type = await opening(f, user)
  const id = await pending(f, intent(f, type), user)
  const second = await pending(f, intent(f, type, '2026-12-28'), user)
  const old = await a.person('manager', a.branchId)
  const current = await a.person('manager', a.second)
  await f.grantPerson(old)
  await f.grantPerson(current)
  const list = (extra = '') => queue(request(undefined, undefined, range + '&state=pending&userId=' + user + '&pageSize=1' + extra))
  login(f, old)
  const first = await (await list()).json()
  expect(first).toMatchObject({ total: 2, requests: [{ id }] })
  await transfer(f, user, a.second)
  expect(await (await list()).json()).toMatchObject({ total: 0, requests: [] })
  await refused(await list('&cursor=' + first.nextCursor), 400, 'INVALID_CURSOR')
  await refused(await detail(request(), path(id)), 404)
  await refused(await decide(id, action), 404)
  login(f, a.activityManager)
  await refused(await list(), 403)
  login(f, current)
  const visible = await (await list('&branchId=' + a.second)).json()
  expect(visible).toMatchObject({ total: 2, requests: [{ id, version: 1, decisionBranchId: a.second }] })
  const next = await (await list('&branchId=' + a.second + '&cursor=' + visible.nextCursor)).json()
  expect(next).toMatchObject({ requests: [{ id: second }], nextCursor: null })
  const item = await (await detail(request(), path(id))).json()
  expect(item).toMatchObject({ id, decisionBranchId: a.second, state: 'pending' })
  expect(JSON.stringify([visible, item])).not.toContain(a.branchId)
  expect(JSON.stringify([visible, item])).not.toMatch(/private|occurrenceId|bindingRevision/)
  const key = randomUUID()
  expect((await decide(id, action, key)).status).toBe(200)
  expect((await decide(id, action, key)).headers.get('Idempotent-Replay')).toBe('true')
  expect((await pg.query('select branch_id,version from leave_requests where id=$1', [id])).rows).toEqual([{ branch_id: a.branchId, version: 2 }])
  expect((await pg.query('select metadata from activity_logs where entity_id=$1 and metadata ? \'decisionBranchId\'', [id])).rows)
    .toMatchObject([{ metadata: { branchId: a.branchId, decisionBranchId: a.second } }])
  expect((await pg.query('select * from leave_movements where request_id=$1', [id])).rows).toHaveLength(action === 'approve' ? 1 : 0)
  await transfer(f, user, a.shop)
  await refused(await decide(id, action, key), 404)
})

test('shared employee retains submitted branch isolation even when eligible in both', async () => {
  const { a } = f
  const type = await opening(f, a.colleague)
  const id = await pending(f, intent(f, type, '2026-12-26', undefined, a.second), a.colleague)
  await f.grantPerson(a.manager)
  login(f, a.manager)
  await refused(await detail(request(), path(id)), 404)
  await refused(await decide(id), 404)
  expect(await (await queue(request(undefined, undefined, range + '&userId=' + a.colleague))).json()).toMatchObject({ requests: [], total: 0 })
})
