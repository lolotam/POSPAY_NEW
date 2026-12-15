/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture as f, login, request, result } from '@/lib/attendance/test-support/routes'
import { interval } from '@/lib/attendance/test-support/fixtures'
import { GET, POST } from '../attendance/manager-correction/route'
import * as scopes from '@/lib/branches/scope'

const get = (query = '') => GET(request('GET', undefined, undefined, query))
const base = () => ({ employeeUserId: f.a.employee, branchId: f.a.branchId, action: 'clock_in', reason: 'Camera' })
const send = (body: object, key: string = randomUUID()) => POST(request('POST', body, key))

test('replay binds all resources, preserves historical evidence and checks recorder scope and permission afresh', async () => {
  const { a, pg } = f
  const manager = await a.person('manager', 'activity')
  const employeeUserId = await a.person('cashier', 'activity', 'active')
  login(a, manager)
  const key = randomUUID()
  const body = { ...base(), employeeUserId, reason: '  Camera  ' }
  const first = await result(await send(body, key))
  const { id } = first
  await pg.query("update branches set timezone='Europe/London' where tenant_id=$1 and id=$2", [a.tenantId, a.branchId])
  try {
    expect(await result(await send({ ...body, reason: 'Camera' }, key))).toEqual(first)
    for (const delta of [{ employeeUserId: a.colleague }, { branchId: a.second }, { occurredAt: first.occurredAt },
      { reason: 'Different' }, { action: 'clock_out', expectedAttendanceId: id }]) {
      expect((await result(await send({ ...body, ...delta }, key), 422)).code).toBe('IDEMPOTENCY_CONFLICT')
    }
    await pg.query("insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,'manager','manageEmployees',false)", [a.tenantId])
    try { expect(JSON.stringify(await result(await send(body, key), 403))).not.toContain(id) }
    finally { await pg.query("delete from role_permission_overrides where tenant_id=$1 and role='manager' and permission_key='manageEmployees'", [a.tenantId]) }
    await pg.query('delete from user_scopes where tenant_id=$1 and user_id=$2', [a.tenantId, manager])
    expect(JSON.stringify(await result(await send(body, key), 403))).not.toContain(id)
    expect((await pg.query('select action from activity_logs where tenant_id=$1 and entity_id=$2', [a.tenantId, id])).rows).toEqual([{ action: 'create' }])
  } finally { await pg.query('update branches set timezone=null where tenant_id=$1 and id=$2', [a.tenantId, a.branchId]) }
})

test('selection and mutation fail closed when request scope was not loaded', async () => {
  login(f.a, f.a.manager)
  const scope = jest.spyOn(scopes, 'scopeOf').mockImplementation(() => { throw new Error('scope missing') })
  try {
    expect((await result(await get(), 403)).code).toBe('SCOPE_UNAVAILABLE')
    expect((await result(await send(base()), 403)).code).toBe('SCOPE_UNAVAILABLE')
  } finally { scope.mockRestore() }
})

test('strict GET and POST, required single key, reason, instant and discriminated action', async () => {
  const { a } = f
  login(a, a.manager)
  for (const query of ['?foo=1', '?employeeUserId=' + a.employee, '?branchId=x', '?branchId=' + a.shop + '&branchId=' + a.shop]) {
    await result(await get(query), 400)
  }
  for (const key of [undefined, '', 'abc', randomUUID() + ',' + randomUUID()]) {
    expect((await result(await POST(request('POST', base(), key)), 400)).code).toBe('INVALID_IDEMPOTENCY_KEY')
  }
  for (const change of [{ action: 'clock_out' }, { expectedAttendanceId: randomUUID() }, { timeZone: 'UTC' },
    { businessDate: '2026-12-13' }, { source: 'manual' }, { recordedBy: a.manager }, { token: 'x' }]) {
    expect((await result(await send({ ...base(), ...change }), 400)).code).toBe('INVALID_REQUEST')
  }
  for (const reason of [undefined, null, ' ', 'a\u0000b', '\ud800', '🙂'.repeat(501)]) {
    expect((await result(await send({ ...base(), reason }), 400)).code).toBe('INVALID_REASON')
  }
  for (const occurredAt of ['2026-02-30T00:00:00Z', '2026-12-12T10:30:00', '2026-12-12T12:00:00+24:00']) {
    expect((await result(await send({ ...base(), occurredAt }), 400)).code).toBe('INVALID_OCCURRED_AT')
  }
})

test('minimal scoped choices, company retail and active eligible employees only', async () => {
  const { a, b } = f
  login(a, a.manager)
  expect((await result(await get())).branches).toEqual([{ id: a.branchId, name: 'first', nameAr: null, code: 'first', timeZone: 'Asia/Kuwait' }])
  const query = '?branchId=' + a.branchId
  const { employees } = await result(await get(query))
  expect(employees).toContainEqual({ id: a.employee, fullName: 'cashier' })
  for (const employeeUserId of [a.inactive, a.suspended, a.revoked.id, a.otherBranch, b.employee, a.manager, a.empty]) {
    expect(employees).not.toContainEqual(expect.objectContaining({ id: employeeUserId }))
    await result(await get(query + '&employeeUserId=' + employeeUserId), employeeUserId === a.manager ? 403 : 404)
  }
  await result(await get('?branchId=' + b.branchId), 404)
  await result(await get('?branchId=' + a.second), 403)
  login(a, a.owner)
  expect(await result(await get('?branchId=' + a.second + '&employeeUserId=' + a.companyUser))).toEqual({
    branchId: a.second, employeeUserId: a.companyUser, businessDate: '2026-12-13', timeZone: 'Asia/Dubai',
    serverNow: '2026-12-12T20:05:00.000Z', allowedActions: ['clock_in'], expectedAttendanceId: null,
  })
  const key = randomUUID()
  const body = { ...base(), branchId: a.shop, employeeUserId: a.companyUser }
  const { id } = await result(await send(body, key))
  expect(await result(await get('?branchId=' + a.shop + '&employeeUserId=' + a.companyUser))).toMatchObject({
    expectedAttendanceId: id, allowedActions: ['clock_out'],
  })
  const hidden = await result(await get(query + '&employeeUserId=' + a.companyUser))
  expect(hidden).toMatchObject({ reason: 'ASSISTANCE_REQUIRED', expectedAttendanceId: null, allowedActions: [] })
  expect(JSON.stringify(hidden)).not.toContain(id)
  await result(await send({ ...body, reason: 'changed' }, key), 422)
  await f.pg.query('update employee_profiles set employment_status=$1 where tenant_id=$2 and user_id=$3', ['suspended', a.tenantId, a.companyUser])
  await result(await send(body, key), 404)
})

test('fresh manager without profile, permission and module refusals, stale interval and self exclusion', async () => {
  const { b, a, pg } = f
  login(b, b.employee)
  await result(await get(), 403)
  login(b, b.managerWithProfile)
  const body = { ...base(), branchId: b.branchId, employeeUserId: b.employee }
  await result(await send({ ...body, employeeUserId: b.managerWithProfile }), 403)
  await result(await send({ ...body, employeeUserId: a.employee }), 404)
  await result(await send({ ...body, branchId: b.second }), 403)
  await interval(pg, b)
  await result(await send({ ...body, action: 'clock_out', expectedAttendanceId: randomUUID() }), 409)
  login(b, b.manager)
  await result(await get())
  await pg.query("insert into module_access(tenant_id,role,module_key,is_enabled) values ($1,'manager','hr',false)", [b.tenantId])
  await result(await get(), 403)
  await result(await send(body), 403)
  await pg.query('delete from module_access where tenant_id=$1', [b.tenantId])
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'manager','manageEmployees',false)", [b.tenantId])
  await result(await send(body), 403)
})

test('admission follows recorder, not employee or branch, and GET is free', async () => {
  const { a } = f
  login(a, a.activityManager)
  for (let i = 0; i < 10; i++) {
    await result(await get())
    await result(await send({ ...base(), employeeUserId: a.suspended }), 404)
  }
  const limited = await send({ ...base(), branchId: a.second, employeeUserId: a.colleague })
  await result(limited, 429)
  expect(limited.headers.get('Retry-After')).toBe('60')
  login(a, a.manager)
  await result(await send(base()))
})
