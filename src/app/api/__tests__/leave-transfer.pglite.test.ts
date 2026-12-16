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
import { GET as mine } from '../my/leave/route'
import { GET as balances } from '../my/leave/balances/route'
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
  await refused(await decide(id, action === 'approve' ? 'reject' : 'approve', key), 422, 'IDEMPOTENCY_CONFLICT')
  const otherApprover = await a.person('manager', a.second)
  await f.grantPerson(otherApprover)
  login(f, otherApprover)
  await refused(await decide(id, action, key), 404, 'LEAVE_UNAVAILABLE')
  login(f, current)
  expect((await pg.query('select branch_id,version from leave_requests where id=$1', [id])).rows).toEqual([{ branch_id: a.branchId, version: 2 }])
  expect((await pg.query('select metadata from activity_logs where entity_id=$1 and metadata ? \'decisionBranchId\'', [id])).rows)
    .toMatchObject([{ metadata: { branchId: a.branchId, decisionBranchId: a.second } }])
  expect((await pg.query('select * from leave_movements where request_id=$1', [id])).rows).toHaveLength(action === 'approve' ? 1 : 0)
  await pg.query(`update idempotency_keys set status='in_progress',response_status=null,response_body=null
    where tenant_id=$1 and scope='leave.decision.v1' and key=$2`, [a.tenantId, key])
  await refused(await decide(id, action, key), 503, 'REQUEST_IN_PROGRESS')
  await transfer(f, user, a.shop)
  await refused(await decide(id, action, key), 404)
})

test.each(['approve', 'reject'])('%s at the original branch replays after transfer', async action => {
  const { a } = f
  const user = (await a.linked()).id
  const origin = await a.person('manager', a.branchId)
  await f.grantPerson(origin)
  const type = await opening(f, user)
  for (const [actor, day] of [[origin, '2026-12-30'], [a.owner, '2026-12-31']] as const) {
    await transfer(f, user, a.branchId)
    const id = await pending(f, intent(f, type, day), user)
    login(f, actor)
    const key = randomUUID()
    const first = await decide(id, action, key)
    expect(first.status).toBe(200)
    await transfer(f, user, a.second)
    const replay = await decide(id, action, key)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(await first.json())
    await refused(await decide(id, action === 'approve' ? 'reject' : 'approve', key), 422, 'IDEMPOTENCY_CONFLICT')
  }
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

test('only the original approver can read and cancel approved coverage after a move, restoring days once', async () => {
  const { a } = f
  const user = (await a.linked()).id
  const type = await opening(f, user)
  const id = await pending(f, intent(f, type, '2026-12-17', '2026-12-18'), user)
  const origin = await a.person('manager', a.branchId)
  const destination = await a.person('manager', a.second)
  await f.grantPerson(origin)
  await f.grantPerson(destination)
  const history = () => queue(request(undefined, undefined, range + '&userId=' + user + '&state=approved'))
  login(f, origin)
  const approvalKey = randomUUID()
  expect((await decide(id, 'approve', approvalKey)).status).toBe(200)
  await refused(await decide(id, 'reject', approvalKey), 422, 'IDEMPOTENCY_CONFLICT')
  await transfer(f, user, a.second)
  login(f, destination)
  expect(await (await history()).json()).toMatchObject({ total: 0, requests: [] })
  await refused(await detail(request(), path(id)), 404)
  await refused(await decide(id, 'cancel'), 404)
  const query = jest.spyOn(await f.pool.connect(), 'query')
  try {
    for (const action of ['approve', 'reject']) {
      await refused(await decide(id, action), 404, 'LEAVE_UNAVAILABLE')
    }
    const statements = query.mock.calls.map(([q]) => typeof q === 'string' ? q : q.text).join('\n')
    expect(statements).not.toMatch(/pg_advisory_xact_lock|for (no key )?update/i)
  } finally { query.mockRestore() }
  login(f, origin)
  for (const action of ['approve', 'reject']) {
    await refused(await decide(id, action), 409, 'REQUEST_STALE')
  }
  expect(await (await history()).json()).toMatchObject({ total: 1, requests: [{ id, decisionBranchId: a.branchId }] })
  expect((await detail(request(), path(id))).status).toBe(200)
  const key = randomUUID()
  const result = await decide(id, 'cancel', key)
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ quantities: [{ year: 2026, deltaDays: 2 }] })
  expect((await decide(id, 'cancel', key)).headers.get('Idempotent-Replay')).toBe('true')
  login(f, user)
  expect(await (await balances(request(undefined, undefined, '?year=2026&typeId=' + type))).json())
    .toMatchObject({ balances: [{ available: 5 }] })
})

import { publishNight } from '@/lib/leave/test-support/shifts'
import { revision } from '@/lib/leave/test-support/leave-overtime'
import { POST as overtimeDecision } from '../leave/overtime/[occurrenceId]/decision/route'
import { GET as grant } from '../leave/approval-grants/route'
import { GET as types } from '../leave/types/route'
import { POST as preview } from '../my/leave/preview/route'
import { GET as results } from '../attendance/results/route'
import { GET as myResults } from '../my/attendance/results/route'

test('request GET handlers start a read-only repeatable-read transaction', async () => {
  const { a } = f
  const id = await pending(f, intent(f, await opening(f, a.member.id)), a.member.id)
  const query = jest.spyOn(await f.pool.connect(), 'query')
  try {
    for (const [actor, read] of [
      [a.owner, () => queue(request(undefined, undefined, range))],
      [a.owner, () => detail(request(), path(id))],
      [a.member.id, () => mine(request(undefined, undefined, range))],
    ] as const) {
      login(f, actor)
      query.mockClear()
      expect((await read()).status).toBe(200)
      const [begin] = query.mock.calls[0]
      expect(typeof begin === 'string' ? begin : begin.text).toMatch(/isolation level repeatable read read only/i)
    }
  } finally { query.mockRestore() }
})

test('history reason comes from the version of the projected request', async () => {
  const { a, pg } = f
  const id = await pending(f, intent(f, await opening(f, a.member.id), '2026-12-29'), a.member.id)
  login(f, a.owner)
  expect((await decide(id)).status).toBe(200)
  // Represent an event read ahead of the request version.
  await pg.query(`insert into leave_events (tenant_id,user_id,branch_id,request_id,actor_id,state,request_version,reason)
    values ($1,$2,$3,$4,$5,'cancelled',3,'Later reason')`, [a.tenantId, a.member.id, a.branchId, id, a.owner])
  expect(await (await detail(request(), path(id))).json()).toMatchObject({ state: 'approved', version: 2, reason: null })
})

test('My Leave retains own dates across branches without granting old-branch withdrawal or picker access', async () => {
  const { a } = f
  const user = (await a.linked()).id
  const type = await opening(f, user)
  const old = await pending(f, intent(f, type, '2026-12-15'), user)
  await transfer(f, user, a.second)
  const current = await pending(f, intent(f, type, '2026-12-16', undefined, a.second), user)
  const list = (extra = '') => mine(request(undefined, undefined, range + extra))
  expect(await (await list()).json()).toMatchObject({ total: 2, branches: [{ id: a.second }], requests: [
    { id: old, branchId: a.branchId, canWithdraw: false }, { id: current, canWithdraw: true },
  ] })
  expect(await (await list('&branchId=' + a.second)).json()).toMatchObject({ total: 1, requests: [{ id: current }] })
  await refused(await list('&branchId=' + a.branchId), 404)
})

test('queue query count is independent of candidate employees before paging', async () => {
  const { a, pg } = f
  const add = async () => {
    const user = (await a.linked()).id
    await pending(f, intent(f, await opening(f, user), '2026-12-23'), user)
    await transfer(f, user, a.second)
  }
  const reviewer = await a.person('manager', a.second)
  await f.grantPerson(reviewer)
  const count = async (total: number) => {
    login(f, reviewer)
    const spy = jest.spyOn(pg, 'query')
    try {
      const res = await queue(request(undefined, undefined, '?from=2026-12-23&to=2026-12-23&state=pending&pageSize=1'))
      expect(await res.json()).toMatchObject({ total, requests: [{ decisionBranchId: a.second }] })
      return spy.mock.calls.length
    } finally { spy.mockRestore() }
  }
  await add()
  const one = await count(1)
  await add()
  await add()
  expect(await count(3)).toBe(one)
})

test('queue and detail agree on ambiguous transfers and inactive membership', async () => {
  const { a, pg } = f
  const { id: user, membershipId } = await a.linked()
  const id = await pending(f, intent(f, await opening(f, user)), user)
  const reviewer = await a.person('manager', a.second)
  await f.grantPerson(reviewer)
  await transfer(f, user, a.second)
  await pg.query('insert into user_scopes (tenant_id,user_id,branch_id) values ($1,$2,$3)', [a.tenantId, user, a.shop])
  login(f, reviewer)
  const list = async () => (await queue(request(undefined, undefined, range + '&userId=' + user))).json()
  expect(await list()).toMatchObject({ total: 0 })
  await refused(await detail(request(), path(id)), 404)
  await pg.query('delete from user_scopes where tenant_id=$1 and user_id=$2 and branch_id=$3', [a.tenantId, user, a.shop])
  expect(await list()).toMatchObject({ total: 1, requests: [{ id }] })
  await pg.query('update account_tenants set is_active=false where id=$1', [membershipId])
  expect(await list()).toMatchObject({ total: 0 })
  await refused(await detail(request(), path(id)), 404)
})

test('approval endpoints check authority before reading existing or unknown resources', async () => {
  const { a } = f
  const id = await pending(f, intent(f, await opening(f, a.member.id), '2026-12-22'), a.member.id)
  const occurrenceId = await publishNight(f, '2026-12-24', a.member.id)
  const actor = await a.person('manager', a.branchId)
  login(f, actor)
  const spy = jest.spyOn(await f.pool.connect(), 'query')
  try {
    for (const resource of [id, randomUUID()]) {
      await refused(await detail(request(), path(resource)), 403, 'LEAVE_FORBIDDEN')
      await refused(await decide(resource), 403, 'LEAVE_FORBIDDEN')
    }
    for (const resource of [occurrenceId, randomUUID()]) {
      await refused(await overtimeDecision(request({ action: 'approve', sourceRevision: revision }),
        { params: Promise.resolve({ occurrenceId: resource }) }), 403, 'LEAVE_FORBIDDEN')
    }
    expect(spy.mock.calls.map(([q]) => typeof q === 'string' ? q : q.text).join('\n'))
      .not.toMatch(/from "(leave_requests|attendance_occurrences)"/i)
  } finally { spy.mockRestore() }
})

test('grant, type, preview and both results readers use a read-only repeatable-read snapshot', async () => {
  const { a } = f
  const type = await opening(f)
  const dates = '?from=2026-12-23&to=2026-12-24'
  const spy = jest.spyOn(await f.pool.connect(), 'query')
  try {
    for (const [actor, read] of [
      [a.owner, () => grant(request(undefined, undefined, '?userId=' + a.employee))],
      [a.owner, () => types(request())],
      [a.employee, () => preview(request(intent(f, type, '2026-12-24')))],
      [a.owner, () => results(request(undefined, undefined, dates))],
      [a.employee, () => myResults(request(undefined, undefined, dates))],
    ] as const) {
      login(f, actor)
      spy.mockClear()
      expect((await read()).status).toBe(200)
      const [begin] = spy.mock.calls[0]
      expect(typeof begin === 'string' ? begin : begin.text).toMatch(/isolation level repeatable read read only/i)
    }
  } finally { spy.mockRestore() }
})
