/** @jest-environment node */
import { restaurant, gate } from '@/lib/attendance/test-support/attendance-controls'
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { authWithCompany } from '@/lib/auth'
import * as scopes from '@/lib/branches/scope'
import { GET } from '../my/attendance/navigation/route'

const read = async (status = 200) => result(await GET(request('GET')), status)

test('requires a company session and rejects foreign, inactive or revoked identities', async () => {
  const { a, b } = fixture
  jest.mocked(authWithCompany).mockResolvedValueOnce(null)
  await read(401)
  for (const id of [b.manager, a.inactive, a.revoked.id]) {
    login(a, id)
    await read(403)
  }
  login(b, a.employee)
  await read(403)
  login(b, b.employee)
  await result(await GET(request('GET', undefined, undefined, '?tenantId=' + a.tenantId)), 400)
})

test('fails closed when the branch scope cannot be loaded', async () => {
  login(fixture.a)
  const scope = jest.spyOn(scopes, 'scopeOf').mockImplementation(() => { throw new Error() })
  try { await read(403) } finally { scope.mockRestore() }
})

test.each(['salon', 'retail', 'restaurant', 'supermarket', 'auto_service', 'dealership'])(
  'only exposes authorized flags for %s', async type => {
    const { a, pg } = fixture
    await pg.query('UPDATE tenants SET business_type=$1 WHERE id=$2', [type, a.tenantId])
    await pg.query('UPDATE activities SET business_type=$1 WHERE tenant_id=$2 AND is_active', [type, a.tenantId])
    login(a)
    expect(await read()).toEqual({ personal: true, display: false, correction: false,
    settings: false, personalRoster: true, management: false, past: false, myLeave: true, leaveRequests: false, leavePeriod: false, leaveAllowances: false })
    login(a, a.manager)
    expect(await read()).toEqual({ personal: false, display: true, correction: true,
    settings: true, personalRoster: false, management: true, past: false, myLeave: false, leaveRequests: false, leavePeriod: false, leaveAllowances: false })
  })

test('empty branch scope and tenant-specific overrides cannot grant management links', async () => {
  const { a, b, pg } = fixture
  login(a, await a.person('manager', 'empty'))
  expect(await read()).toEqual({ personal: false, display: false, correction: false,
    settings: false, personalRoster: false, management: false, past: false, myLeave: false, leaveRequests: false, leavePeriod: false, leaveAllowances: false })
  await pg.query(`INSERT INTO role_permission_overrides(tenant_id,role,permission_key,is_granted)
    VALUES ($1,'manager','manageEmployees',false)`, [a.tenantId])
  login(a, a.manager)
  expect(await read()).toEqual({ personal: false, display: true, correction: false,
    settings: false, personalRoster: false, management: false, past: false, myLeave: false, leaveRequests: false, leavePeriod: false, leaveAllowances: false })
  login(b, b.manager)
  expect(await read()).toEqual({ personal: false, display: true, correction: true,
    settings: true, personalRoster: false, management: true, past: false, myLeave: false, leaveRequests: false, leavePeriod: false, leaveAllowances: false })
})

test('restaurant manager, employee, direct grant, revocation and disabled gate', async () => {
  const {pg,b} = fixture
  const p = await restaurant(pg,b)
  login(b,p.manager)
  expect(await read()).toMatchObject({management:true,personalRoster:false,past:false})
  login(b,p.companyManager)
  expect(await read()).toMatchObject({settings:true})
  login(b,p.employee)
  expect(await read()).toMatchObject({personalRoster:true,management:false,past:false})
  await pg.query('insert into attendance_past_grants(tenant_id,user_id,enabled,version,updated_by) values ($1,$2,true,1,$3)',[b.tenantId,p.employee,b.owner])
  expect(await read()).toMatchObject({past:true,management:false})
  await pg.query('update attendance_past_grants set enabled=false where tenant_id=$1',[b.tenantId])
  expect(await read()).toMatchObject({past:false})
  const spy = gate(p.activityId)
  try {
    expect(await read()).toMatchObject({personalRoster:false,past:false})
    spy.mockImplementation(()=>false)
    await read(403)
  } finally { spy.mockRestore() }
})

test('app_user navigation separates a restaurant recorder from an employee manager with a profile', async () => {
  const { pg, a, b } = fixture
  const cafe = await restaurant(pg, a)
  const recorder = await a.person('cashier', cafe.branchId)
  await pg.query(`INSERT INTO attendance_past_grants(tenant_id,user_id,enabled,version,updated_by)
    VALUES ($1,$2,true,1,$3)`, [a.tenantId, recorder, a.owner])
  await pg.exec('SET ROLE app_user')
  try {
    login(a, recorder)
    expect(await read()).toEqual({
      personal: false, display: false, correction: false, settings: false,
      personalRoster: false, management: false, past: true, myLeave: false, leaveRequests: false, leavePeriod: false, leaveAllowances: false,
    })
    const disabled = gate(cafe.activityId)
    try {
      expect(await read()).toMatchObject({ past: false })
      expect(disabled).toHaveBeenCalledWith({ tenantId: a.tenantId, activityId: cafe.activityId })
    } finally {
      disabled.mockRestore()
    }
    login(b, b.managerWithProfile)
    expect(await read()).toMatchObject({ personalRoster: true, management: true, settings: true, past: false })
  } finally {
    await pg.exec('RESET ROLE')
  }
})
