/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { restaurant,gate } from '@/lib/attendance/test-support/attendance-controls'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { authorizeControl } from '@/lib/attendance/access'
import { GET, PUT } from '../attendance/policy/route'
import { GET as options, POST as manual } from '../attendance/manager-correction/route'
import { GET as personal } from '../my/attendance/route'
import { GET as report } from '../attendance/results/route'

test('app_user excludes hidden work from employee totals, selectors and pagination', async () => {
  const { pg, b } = fixture
  const hidden = { ...b, branchId: b.second, employee: b.otherBranch }
  for (const subject of [b, hidden]) {
    const id = await interval(pg, subject, true)
    await evidence(pg, subject, id, false)
    await evidence(pg, subject, id, true)
  }
  const read = async (actor: typeof b.owner) => {
    login(b, actor)
    return result(await report(request('GET', undefined, undefined, '?from=2026-12-11&to=2026-12-12&pageSize=1')))
  }
  await pg.exec('SET ROLE app_user')
  try {
    const company = await read(b.owner)
    expect(company.nextCursor).toEqual(expect.any(String))
    expect(company.employees).toHaveLength(2)
    const scoped = await read(b.manager)
    expect(scoped.nextCursor).toBeNull()
    expect(scoped.employees).toEqual([expect.objectContaining({ id: b.employee })])
    expect(scoped.rows).toMatchObject([{ userId: b.employee, branchId: b.branchId, workedMinutes: 61 }])
    for (const id of [b.second, b.otherBranch]) expect(JSON.stringify(scoped)).not.toContain(id)
  } finally {
    await pg.exec('RESET ROLE')
  }
})

test('verified activity, employee and manager scopes before listing or accessing a target', async () => {
  const {pg,a,b} = fixture
  const p = await restaurant(pg,a), other = await restaurant(pg,b)
  const check = (id:string,branchId:string,subjectId?:string,kind:'manage'|'past'|'personal'='manage') =>
    withTenantTransaction(a.session(id),tx=>authorizeControl(tx,a.session(id),{kind,branchId,subjectId}))
  const spy = gate(other.activityId)
  try {
    for (const type of ['retail','restaurant','salon','auto_service','supermarket','dealership']) {
      await pg.query('update tenants set business_type=$1 where id=$2',[type,a.tenantId])
      expect(await check(p.manager,p.branchId,p.employee)).toMatchObject({ok:true})
      expect(await check(p.employee,p.branchId,p.employee,'personal')).toMatchObject({ok:true})
    }
    expect(spy).toHaveBeenCalledWith({tenantId:a.tenantId,activityId:p.activityId})
    for (const branch of [a.shop,a.inactiveBranch,a.inactiveParent,other.branchId]) expect(await check(p.manager,branch)).toMatchObject({ok:false})
    for (const user of [p.documentOnly,a.suspended,a.revoked.id,a.employee,b.employee]) expect(await check(p.manager,p.branchId,user)).toMatchObject({ok:false})
    expect(await check(a.owner,p.branchId,a.owner,'past')).toMatchObject({ok:false})
    expect(await check(p.manager,p.branchId,p.employee,'past')).toMatchObject({ok:false})
    login(a,p.manager)
    const branches = () => options(request('GET'))
    const staff = () => options(request('GET', undefined, undefined, '?branchId=' + p.branchId))
    expect(await result(await branches())).toEqual({ branches: [expect.objectContaining({ id: p.branchId })] })
    const available = await result(await staff())
    expect(available.employees).toContainEqual(expect.objectContaining({ id: p.employee }))
    expect(JSON.stringify(available)).not.toContain(p.documentOnly)
    const key = randomUUID()
    const record = (id:string)=>manual(request('POST',{action:'clock_in',branchId:p.branchId,
      employeeUserId:p.employee,reason:'Manager assist'},id))
    await result(await record(key))
    spy.mockImplementation(({activityId})=>activityId!==p.activityId)
    expect(await result(await branches())).toEqual({ branches: [] })
    await result(await staff(), 404)
    await result(await record(key),404)
    await result(await record(randomUUID()),404)
    expect(await check(p.manager,p.branchId)).toMatchObject({ok:false})
    expect(await check(a.owner,a.shop)).toMatchObject({ok:true})
    login(a,a.companyUser)
    const data = await result(await personal(request('GET')))
    expect(JSON.stringify(data)).not.toContain(p.branchId)
    expect(JSON.stringify(data)).toContain(a.shop)
  } finally { spy.mockRestore() }
})

test('tenant gate, inactive tenant and revoked role block direct reads, writes and receipt replay', async () => {
  const {a,pg} = fixture
  const manager = await a.person('manager','company')
  login(a,manager)
  const key = randomUUID()
  const save = (k:string) => PUT(request('PUT',{graceMinutes:5,expectedVersion:0},k))
  await result(await save(key))
  const spy = gate(a.tenantId)
  try {
    await result(await GET(request('GET')),403)
    await result(await save(key),403)
    await result(await save(randomUUID()),403)
  } finally { spy.mockRestore() }
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'manager','manageEmployees',false)",[a.tenantId])
  await result(await save(key),403)
  login(a,a.owner)
  await pg.query("update tenants set status='suspended' where id=$1",[a.tenantId])
  await result(await GET(request('GET')),403)
})
