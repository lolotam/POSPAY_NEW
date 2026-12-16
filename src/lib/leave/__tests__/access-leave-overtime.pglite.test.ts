/** @jest-environment node */
import { sql } from 'drizzle-orm'
import { stationPgUrl, leaveFixture, type LeaveFixture } from '../test-support/leave-overtime'
import { withTenantTransaction, type TenantDb } from '@/lib/db/tenant-context'

jest.mock('server-only', () => ({}), { virtual: true })
let f: LeaveFixture
jest.mock('@/lib/auth', () => ({authWithCompany:jest.fn()}))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
},120000)
afterAll(async () => { await f?.pg.close() })

function run<T>(id:string, work:(tx:TenantDb)=>Promise<T>, company = f.a){
  return withTenantTransaction(company.session(id),async tx=>{
    expect((await tx.execute(sql`select current_user`)).rows).toEqual([{current_user:'app_user'}])
    return work(tx)
  })
}
import { gate } from '@/lib/attendance/test-support/attendance-controls'
import { companyHR, leaveAccess, personalBranches } from '../access'

test('live identities, hidden branches, active parents and every business type',async()=>{
  const {a,b}=f
  const personal=(id:string,c=a)=>run(id,tx=>personalBranches(tx,c.session(id)),c)
  for(const id of [a.revoked.id,a.inactive,a.suspended,a.empty,f.documentOnly,b.employee])
    expect(await personal(id)).toEqual([])
  expect((await personal(a.companyUser)).map(r=>r.id).sort()).toEqual([...f.all].sort())
  expect((await personal(a.colleague)).map(r=>r.id).sort()).toEqual([a.branchId,a.second].sort())
  expect(await personal(f.retailEmployee,b)).toMatchObject([{id:b.shop}])
  expect(await personal(a.member.id)).toMatchObject([{id:a.branchId}])
  const activity=gate(f.activityId)
  try { expect(await personal(f.employee)).toEqual([]) } finally { activity.mockRestore() }
  const tenant=gate(a.tenantId)
  try { expect(await personal(a.employee)).toEqual([]) } finally { tenant.mockRestore() }
})

test('company HR paths exclude scoped staff and approval-only users',async()=>{
  const {a}=f
  const hr=(id:string)=>run(id,tx=>companyHR(tx,a.session(id)))
  expect(await hr(a.owner)).toBeTruthy()
  expect(await hr(f.hr)).toBeTruthy()
  expect(await hr(await a.person('hr_manager',a.branchId))).toBeNull()
  await f.grantPerson(f.companyManager)
  expect(await hr(f.companyManager)).toBeNull()
  await f.grantRole('manager','manageLeaveBalances')
  expect(await hr(f.companyManager)).toBeTruthy()
  expect(await hr(a.manager)).toBeNull()
})

test('live pending transfer, concurrent assignments, inactive destination and replay branch binding',async()=>{
  const {a,pg}=f
  const decide=(actor:string,userId=a.employee,replayBranchId?:string)=>run(actor,tx=>
    leaveAccess(tx,a.session(actor),{kind:'pending',branchId:a.branchId,userId,replayBranchId}))
  await f.grantPerson(a.manager)
  await f.grantPerson(a.employee)
  expect(await decide(a.employee)).toBeNull()
  expect(await decide(a.manager,a.colleague)).toMatchObject({decisionBranchId:a.branchId})
  expect(await decide(a.manager,a.empty)).toBeNull()
  expect(await decide(a.manager,f.b.employee)).toBeNull()
  const transfer=(id:string)=>pg.query('update user_scopes set branch_id=$1 where user_id=$2',[id,a.employee])
  expect(await run(a.owner,tx=>leaveAccess(tx,a.session(a.owner),{
    kind:'pending',userId:a.employee,branchId:f.b.branchId}))).toBeNull()
  await transfer(a.second)
  expect(await decide(a.manager)).toBeNull()
  expect(await decide(a.owner)).toMatchObject({decisionBranchId:a.second})
  expect(await decide(a.owner,a.employee,a.branchId)).toBeNull()
  await transfer(a.inactiveParent)
  expect(await decide(a.owner)).toBeNull()
})

test('missing or blank disposable PG configuration fails the station gate', () => {
  const config = jest.replaceProperty(process, 'env', { ...process.env })
  try {
    delete process.env.SALON49_PG_URL
    expect(stationPgUrl).toThrow('SALON49_PG_URL')
    process.env.SALON49_PG_URL = '  '
    expect(stationPgUrl).toThrow('SALON49_PG_URL')
  } finally { config.restore() }
})
