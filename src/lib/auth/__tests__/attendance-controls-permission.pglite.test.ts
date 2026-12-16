/** @jest-environment node */
import { fixture, request } from '@/lib/attendance/test-support/routes'
import { mayChangePastRole } from '@/lib/attendance/past-grants'
import { authWithCompany } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { requireFreshPermission } from '../require-fresh-permission'
import { PUT } from '@/app/api/role-permissions/route'
import { POST } from '@/app/api/role-permissions/reset/route'
import { PUT as updateRole, DELETE as deleteRole } from '@/app/api/custom-roles/[id]/route'
import { ROLE_PERMISSIONS } from '../roles'

jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const permission = 'correctPastAttendance'
const fresh = (userId:string) => withTenantTransaction(fixture.a.session(userId), tx =>
  requireFreshPermission(tx,{userId,permission}))

test('owner, explicit denials, custom precedence, direct revocation and real role module closure', async () => {
  const {a,pg} = fixture
  expect(ROLE_PERMISSIONS[permission]).toEqual(['owner'])
  expect(await fresh(a.owner)).toMatchObject({kind:'granted'})
  expect(await fresh(a.manager)).toMatchObject({kind:'refused'})
  await pg.query('insert into attendance_past_grants(tenant_id,user_id,enabled,updated_by,version) values ($1,$2,true,$3,1)',[a.tenantId,a.manager,a.owner])
  expect(await fresh(a.manager)).toMatchObject({kind:'granted'})
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'manager',$2,false)",[a.tenantId,permission])
  expect(await fresh(a.manager)).toMatchObject({kind:'refused'})
  const {rows:[role]} = await pg.query<{id:string}>("insert into custom_roles(tenant_id,name,slug,base_role) values ($1,'Desk','desk','manager') returning id",[a.tenantId])
  await pg.query('update users set custom_role_id=$1 where tenant_id=$2 and id=$3',[role.id,a.tenantId,a.manager])
  await pg.query('insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted) values ($1,$2,$3,true)',[a.tenantId,role.id,permission])
  expect(await fresh(a.manager)).toMatchObject({kind:'granted'})
  await pg.query('update attendance_past_grants set enabled=false where tenant_id=$1',[a.tenantId])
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

test('an owner cannot update or delete another tenant’s custom role by ID', async () => {
  const { pg, a, b } = fixture
  const { rows: [role] } = await pg.query<{ id: string }>(`INSERT INTO custom_roles(tenant_id,name,slug,base_role)
    VALUES ($1,'Other','other','cashier') RETURNING id`, [b.tenantId])
  await pg.query(`INSERT INTO role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted)
    VALUES ($1,$2,$3,true)`, [b.tenantId, role.id, permission])
  const original = async () => (await pg.query(`SELECT r.*, o.is_granted FROM custom_roles r
    JOIN role_permission_overrides o ON o.tenant_id=r.tenant_id AND o.custom_role_id=r.id
    WHERE r.tenant_id=$1 AND r.id=$2 AND o.permission_key=$3`, [b.tenantId, role.id, permission])).rows
  const before = await original()
  expect(before).toHaveLength(1)
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { ...a.session(a.owner).user, role: 'owner' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const target = { params: Promise.resolve({ id: role.id }) }
  const update = request('PUT', { name: 'Changed', permissions: { [permission]: false } })
  expect((await updateRole(update, target)).status).toBe(404)
  expect(await original()).toEqual(before)
  expect((await deleteRole(request('DELETE'), target)).status).toBe(404)
  expect(await original()).toEqual(before)
})

test.each([true, false])('an unrelated permission edit can retain correctPastAttendance=%s', async enabled => {
  const { a, pg } = fixture
  const manager = await a.person('manager', 'company')
  const login = (id: string) => jest.mocked(authWithCompany).mockResolvedValue({
    user: { ...a.session(id).user, role: 'owner' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  const update = (overrides: Record<string, boolean>) => PUT(request('PUT', { role: 'cashier', overrides }))
  login(a.owner)
  expect((await update({ [permission]: enabled }))?.status).toBe(200)
  login(manager)
  expect((await update({ [permission]: enabled, viewReports: true }))?.status).toBe(200)
  expect((await update({ [permission]: !enabled }))?.status).toBe(403)
  expect((await update({ viewReports: true }))?.status).toBe(403)
  expect((await pg.query(`SELECT permission_key, is_granted FROM role_permission_overrides
    WHERE tenant_id=$1 AND role='cashier' ORDER BY permission_key`, [a.tenantId])).rows).toEqual([
    { permission_key: permission, is_granted: enabled }, { permission_key: 'viewReports', is_granted: true },
  ])
  login(a.owner)
  expect((await update({}))?.status).toBe(200)
})

test('custom roles retain overrides on metadata edits and recheck changed inheritance', async () => {
  const { b, pg } = fixture
  const session = b.session(await b.person('manager', 'company'))
  const { rows: [role] } = await pg.query<{ id: string }>(`INSERT INTO custom_roles(tenant_id,name,slug,base_role)
    VALUES ($1,'Clerk','clerk','cashier') RETURNING id`, [b.tenantId])
  await pg.query(`INSERT INTO role_permission_overrides(tenant_id,role,custom_role_id,permission_key,is_granted)
    VALUES ($1,'manager',null,$3,true), ($1,null,$2,$3,false)`, [b.tenantId, role.id, permission])
  await withTenantTransaction(session, async tx => {
    const edit = { id: role.id, previous: 'cashier', base: 'manager' }
    expect(await mayChangePastRole(tx, session, edit)).toBe(true)
    expect(await mayChangePastRole(tx, session, edit, { [permission]: false, viewReports: true })).toBe(true)
    expect(await mayChangePastRole(tx, session, edit, { viewReports: true })).toBe(false)
    expect(await mayChangePastRole(tx, session, { base: 'manager', creating: true })).toBe(false)
  })
})

test('personal grants cannot reactivate an account with revoked membership', async () => {
  const {pg,a} = fixture
  await pg.query('insert into attendance_past_grants(tenant_id,user_id,updated_by,enabled,version) values ($1,$2,$3,true,1)',
    [a.tenantId,a.revoked.id,a.owner])
  expect(await fresh(a.revoked.id)).toMatchObject({kind:'refused'})
})
