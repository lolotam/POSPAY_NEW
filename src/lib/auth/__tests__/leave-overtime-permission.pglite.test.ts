/** @jest-environment node */
import { fixture, request } from '@/lib/attendance/test-support/routes'
import { randomUUID } from 'node:crypto'
import { authWithCompany } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { requireFreshPermission } from '../require-fresh-permission'
import { PUT } from '@/app/api/role-permissions/route'
import { POST } from '@/app/api/role-permissions/reset/route'

import { mayChangeStaffRole } from '@/lib/attendance/past-grants'
import { ROLE_PERMISSIONS } from '../roles'

jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn(), notifyUserScopeChanged: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const permission = 'approveLeaveOvertime'
const fresh = (userId:string) => withTenantTransaction(fixture.a.session(userId), tx =>
  requireFreshPermission(tx,{userId,permission}))

test('owner, explicit denials, custom precedence, direct revocation and real role module closure', async () => {
  const {a,pg} = fixture
  expect(ROLE_PERMISSIONS[permission]).toEqual(['owner'])
  expect(await fresh(a.owner)).toMatchObject({kind:'granted'})
  expect(await fresh(a.manager)).toMatchObject({kind:'refused'})
  await pg.query('insert into leave_approval_grants(tenant_id,user_id,enabled,updated_by,version) values ($1,$2,true,$3,1)',[a.tenantId,a.manager,a.owner])
  expect(await fresh(a.manager)).toMatchObject({kind:'granted',roleGranted:false})
  expect(await withTenantTransaction(a.session(a.manager),tx=>requireFreshPermission(tx,{
    userId:a.manager,permission:'correctPastAttendance'}))).toMatchObject({kind:'refused'})
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'manager',$2,false)",[a.tenantId,permission])
  expect(await fresh(a.manager)).toMatchObject({kind:'refused'})
  const {rows:[role]} = await pg.query<{id:string}>("insert into custom_roles(tenant_id,name,slug,base_role) values ($1,'Desk','desk','manager') returning id",[a.tenantId])
  await pg.query('update users set custom_role_id=$1 where tenant_id=$2 and id=$3',[role.id,a.tenantId,a.manager])
  await pg.query('insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted) values ($1,$2,$3,true)',[a.tenantId,role.id,permission])
  expect(await fresh(a.manager)).toMatchObject({kind:'granted'})
  await pg.query('update leave_approval_grants set enabled=false where tenant_id=$1',[a.tenantId])
  expect(await fresh(a.manager)).toMatchObject({kind:'granted'})
  await pg.query("insert into module_access(tenant_id,role,module_key,is_enabled) values ($1,'manager','hr',false)",[a.tenantId])
  expect(await fresh(a.manager)).toMatchObject({code:'MODULE_DISABLED'})
})

test('bulk change and reset require the current owner even with a stale owner session', async () => {
  const { a,pg } = fixture
  const login = (id:string) => jest.mocked(authWithCompany).mockResolvedValue({
    user:{...a.session(id).user, role:'owner'}
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const change = (enabled:boolean) => PUT(request('PUT',{role:'cashier',overrides:{[permission]:enabled}}))
  const reset = () => POST(request('POST',{role:'cashier'}))
  const manager = await a.person('manager','company')
  login(manager)
  expect((await change(true))?.status).toBe(403)
  login(a.owner)
  expect((await change(true))?.status).toBe(200)
  expect(await fresh(a.employee)).toMatchObject({kind:'granted'})
  login(manager)
  expect((await reset())?.status).toBe(403)
  login(a.owner)
  expect((await change(false))?.status).toBe(200)
  expect((await pg.query('select is_granted from role_permission_overrides where tenant_id=$1 and role=\'cashier\' and permission_key=$2',[a.tenantId,permission])).rows).toEqual([{is_granted:false}])
  expect((await reset())?.status).toBe(200)
  expect(await fresh(a.employee)).toMatchObject({kind:'refused'})
})

test('owner-only personal control, version, intent, audit and replay after revocation', async () => {
  const { a,pg } = fixture
  const grants = await import('@/app/api/leave/approval-grants/route')
  const userId = a.display, key = randomUUID()
  const login = (id:string) => jest.mocked(authWithCompany).mockResolvedValue({
    user:{...a.session(id).user, role:'owner'}
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const put = (token:string, enabled=true) => grants.PUT(request('PUT',{userId,enabled,expectedVersion:0},token))
  const get = () => grants.GET(request('GET',undefined,undefined,'?userId='+userId))
  login(a.companyUser)
  expect((await put(key)).status).toBe(403)
  expect((await get()).status).toBe(403)
  login(a.owner)
  expect(await (await get()).json()).toMatchObject({userId,version:0,enabled:false,effective:false})
  expect((await put(key)).status).toBe(200)
  expect(await (await get()).json()).toMatchObject({version:1,enabled:true,effective:true,roleGranted:false})
  expect((await put(key)).headers.get('Idempotent-Replay')).toBe('true')
  expect((await put(key,false)).status).toBe(422)
  expect(await (await put(randomUUID())).json()).toEqual({code:'STALE_VERSION'})
  expect((await pg.query("select * from activity_logs where entity_type='leave_approval_grant'")).rows).toHaveLength(1)
  await pg.query("update users set is_active=false where id=$1",[userId])
  expect((await put(key)).status).toBe(404)
})

test('balance role, custom denial and module closure have no personal bypass',async()=>{
  const {b,pg}=fixture
  const permission='manageLeaveBalances'
  const check=()=>withTenantTransaction(b.session(b.employee),tx=>requireFreshPermission(tx,{userId:b.employee,permission}))
  expect(ROLE_PERMISSIONS[permission]).toEqual([])
  expect(await check()).toMatchObject({kind:'refused'})
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'cashier',$2,true)",[b.tenantId,permission])
  expect(await check()).toMatchObject({kind:'granted'})
  const {rows:[role]}=await pg.query<{id:string}>("insert into custom_roles(tenant_id,name,slug,base_role) values ($1,'Desk','desk','cashier') returning id",[b.tenantId])
  await pg.query('update users set custom_role_id=$1 where id=$2',[role.id,b.employee])
  await pg.query('insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted) values ($1,$2,$3,false)',[b.tenantId,role.id,permission])
  expect(await check()).toMatchObject({kind:'refused'})
  await pg.query('update role_permission_overrides set is_granted=true where tenant_id=$1 and custom_role_id=$2',[b.tenantId,role.id])
  expect(await check()).toMatchObject({kind:'granted'})
  await pg.query("insert into module_access(tenant_id,role,module_key,is_enabled) values ($1,'cashier','hr',false)",[b.tenantId])
  expect(await check()).toMatchObject({code:'MODULE_DISABLED'})
  jest.mocked(authWithCompany).mockResolvedValue({user:{...b.session(b.companyUser).user,role:'owner'}} as Awaited<ReturnType<typeof authWithCompany>>)
  expect((await POST(request('POST',{role:'cashier'})))?.status).toBe(403)
})

test.each(['approveLeaveOvertime','manageLeaveBalances'])('custom inheritance, replacement, and activation of %s require actual owner', async key => {
  const { a, pg } = fixture
  const {rows:[role]} = await pg.query<{id:string}>("insert into custom_roles(tenant_id,name,slug,base_role) values ($1,$2,$3,'technician') returning id",
    [a.tenantId, key, key.toLowerCase()])
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'technician',$2,true)",[a.tenantId,key])
  const manager = await a.person('manager','company')
  for (const id of [manager,a.owner]) {
    const session = a.session(id)
    await withTenantTransaction(session,async tx=>{
      const allowed = id === a.owner
      const edit = { id:role.id, base:'technician', previous:'technician' }
      expect(await mayChangeStaffRole(tx,session,{base:'technician',creating:true})).toBe(allowed)
      expect(await mayChangeStaffRole(tx,session,{...edit,base:'chef'})).toBe(allowed)
      expect(await mayChangeStaffRole(tx,session,{...edit,activationChanged:true})).toBe(allowed)
      expect(await mayChangeStaffRole(tx,session,edit,{[key]:false})).toBe(allowed)
      expect(await mayChangeStaffRole(tx,session,edit)).toBe(true)
    })
  }
})

test('past-only personal grant never grants leave approval, and grant endpoints fail closed', async () => {
  const { a, b, pg } = fixture
  await pg.query('insert into attendance_past_grants(tenant_id,user_id,updated_by,enabled,version) values ($1,$2,$3,true,1)',
    [a.tenantId,a.colleague,a.owner])
  expect(await fresh(a.colleague)).toMatchObject({kind:'refused'})
  const grants = await import('@/app/api/leave/approval-grants/route')
  jest.mocked(authWithCompany).mockResolvedValue(null)
  expect((await grants.GET(request('GET'))).status).toBe(401)
  jest.mocked(authWithCompany).mockResolvedValue(a.session(a.owner) as Awaited<ReturnType<typeof authWithCompany>>)
  const body = {userId:a.employee,enabled:true,expectedVersion:0}
  for (const key of [undefined,'',randomUUID()+','+randomUUID()]) {
    const response = await grants.PUT(request('PUT',body,key))
    expect(response.status).toBe(400)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  for (const userId of [b.employee,a.revoked.id,a.inactive]) {
    expect((await grants.PUT(request('PUT',{...body,userId},randomUUID()))).status).toBe(404)
  }
  expect((await grants.PUT(request('PUT',{...body,tenantId:b.tenantId},randomUUID()))).status).toBe(400)
})
