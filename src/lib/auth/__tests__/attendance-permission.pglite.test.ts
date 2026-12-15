/** @jest-environment node */
import { PERMISSION_CATEGORIES, PERMISSION_LABELS, ROLE_PERMISSIONS } from '../roles'
import { requireFreshPermission } from '../require-fresh-permission'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })
import { withTenantTransaction } from '@/lib/db/tenant-context'
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
beforeAll(() => { process.env.DATABASE_APP_ROLE = 'app_user' })

const permission = 'displayAttendanceQr'
function check(userId: string) {
  return withTenantTransaction(f.a.session(userId), tx => requireFreshPermission(tx,{ userId, permission }))
}

test('display defaults and category are independent of employee management', () => {
  expect(ROLE_PERMISSIONS.displayAttendanceQr).toEqual(['owner','manager','hr_manager'])
  expect(ROLE_PERMISSIONS.manageEmployees).toEqual(['owner','manager','hr_manager'])
  expect(PERMISSION_LABELS.displayAttendanceQr).toBeTruthy()
  expect(PERMISSION_CATEGORIES['HR & Payroll']).toContain(permission)
})

test('fresh grants, revocation, owner and tenant boundaries', async () => {
  const { a,b,pg } = f
  expect((await check(a.manager)).kind).toBe('granted')
  expect((await check(a.display)).kind).toBe('refused')
  await pg.query(`insert into role_permission_overrides (tenant_id,role,permission_key,is_granted)
    values ($1,'cashier',$2,true),($1,'manager',$2,false),($1,'owner',$2,false)`,[a.tenantId,permission])
  expect((await check(a.owner)).kind).toBe('granted')
  expect((await check(a.manager)).kind).toBe('refused')
  expect((await check(a.display)).kind).toBe('granted')
  expect((await withTenantTransaction(b.session(), tx => requireFreshPermission(tx,{ userId:b.employee, permission }))).kind).toBe('refused')
})

test('explicit custom role overrides company and base defaults in both directions', async () => {
  const { a,pg } = f
  const { rows: [role] } = await pg.query<{ id:string }>(`insert into custom_roles (tenant_id,name,slug,base_role)
    values ($1,'Display','display','cashier') returning id`,[a.tenantId])
  await pg.query('update users set custom_role_id=$1 where tenant_id=$2 and id=$3',[role.id,a.tenantId,a.display])
  for (const granted of [false,true]) {
    await pg.query(`insert into role_permission_overrides (tenant_id,custom_role_id,permission_key,is_granted)
      values ($1,$2,$3,$4) on conflict (tenant_id,custom_role_id,permission_key) where custom_role_id is not null
      do update set is_granted=excluded.is_granted`,[a.tenantId,role.id,permission,granted])
    expect((await check(a.display)).kind).toBe(granted ? 'granted':'refused')
  }
})
