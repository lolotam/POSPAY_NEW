/** @jest-environment node */
import { resolveActor, authorizeAttendance, hasRecordedEndpoint } from '@/lib/attendance/access'
import { interval, evidence } from '@/lib/attendance/test-support/fixtures'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })
import { withTenantTransaction } from '@/lib/db/tenant-context'
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
beforeAll(() => { process.env.DATABASE_APP_ROLE = 'app_user' })

function access(id: string, branchId: string, subjectId = id, mode: 'qr' | 'manual' | 'display' = 'qr') {
  const session = f.a.session(id)
  return withTenantTransaction(session, tx => authorizeAttendance(tx, { session, actorId:id, branchId, subjectId, source:mode }))
}

test('session mapping, active membership, ambiguity and no provisioning', async () => {
  const { a,b,pg } = f
  const actor = (id:string, accountId?:string) => {
    const s = a.session(id,accountId)
    return withTenantTransaction(s, tx => resolveActor(tx,s))
  }
  const { accountId,id,membershipId } = a.member
  expect(await actor(accountId,accountId)).toMatchObject({ id, membershipId })
  expect(await actor(id,accountId)).toMatchObject({ id })
  for (const userId of [a.inactive,b.employee,a.revoked.id,b.member.id]) expect(await actor(userId)).toBeNull()
  expect(await actor(a.employee,accountId)).toBeNull()
  await pg.query('insert into account_tenants(tenant_id,account_id) values ($1,$2)',[a.tenantId,accountId])
  expect(await actor(accountId,accountId)).toBeNull()
  const linked = await a.linked()
  await a.person('cashier','company','active',true,linked.accountId)
  expect(await actor(linked.accountId,linked.accountId)).toBeNull()
  expect((await pg.query('select id from users where tenant_id=$1 and account_id=$2',[a.tenantId,b.member.accountId])).rows).toEqual([])
})

test('active salon hierarchy, profile, mixed business, direct and expanded activity grants', async () => {
  const { a,b } = f
  for (const id of [a.employee,a.colleague,a.companyUser]) expect((await access(id,a.branchId)).ok).toBe(true)
  expect((await access(a.colleague,a.second)).ok).toBe(true)
  for (const id of [a.manager,a.suspended,a.inactive,a.empty,a.otherBranch,a.revoked.id,b.employee]) {
    expect((await access(id,a.branchId)).ok).toBe(false)
  }
  for (const branch of [a.shop,a.inactiveBranch,a.inactiveParent,b.branchId]) expect((await access(a.companyUser,branch)).ok).toBe(false)
  expect((await access(a.employee,a.second)).ok).toBe(false)
})

test('manager needs fresh permission and both scopes, never a personal profile or POS assignment', async () => {
  const { a,b,pg } = f
  expect((await access(a.manager,a.branchId,a.employee,'manual')).ok).toBe(true)
  expect((await access(a.manager,a.branchId,a.manager,'display')).ok).toBe(true)
  expect((await access(a.employee,a.branchId,a.employee,'display')).ok).toBe(false)
  for (const target of [a.otherBranch,a.suspended,a.revoked.id,b.employee]) {
    expect((await access(a.manager,a.branchId,target,'manual')).ok).toBe(false)
  }
  expect((await access(a.managerWithProfile,a.branchId,a.managerWithProfile,'manual')).ok).toBe(false)
  expect((await access(a.manager,a.second,a.colleague,'manual')).ok).toBe(false)
  await pg.query("insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,'manager','manageEmployees',false)",[a.tenantId])
  expect((await access(a.manager,a.branchId,a.employee,'manual')).ok).toBe(false)
})

test('retained resource requires the original endpoint identity and source in this tenant', async () => {
  const { a,b,pg } = f
  const id = await interval(pg,a,true)
  const foreign = await interval(pg,b,true)
  await evidence(pg,a,id,true)
  await evidence(pg,b,foreign,true)
  const session = a.session(a.manager)
  const input = { session, actorId:a.manager, subjectId:a.employee, branchId:a.branchId,
    source:'manual' as const, action:'clock_out' as const }
  await withTenantTransaction(session, async tx => {
    expect(await hasRecordedEndpoint(tx,input,id)).toBe(true)
    expect(await hasRecordedEndpoint(tx,input,foreign)).toBe(false)
    expect(await hasRecordedEndpoint(tx,{ ...input,actorId:a.owner },id)).toBe(false)
    expect(await hasRecordedEndpoint(tx,{ ...input,action:'clock_in' },id)).toBe(false)
  })
})

test('refreshes branch grants even when the request has cached scope', async () => {
  const { a,pg } = f
  const session = a.session(a.colleague)
  const current = () => withTenantTransaction(session,tx => authorizeAttendance(tx,{
    session, actorId:a.colleague, subjectId:a.colleague, branchId:a.branchId, source:'qr',
  }))
  expect((await current()).ok).toBe(true)
  await pg.query('delete from user_scopes where tenant_id=$1 and user_id=$2',[a.tenantId,a.colleague])
  expect((await current()).ok).toBe(false)
})
