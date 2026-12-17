/** @jest-environment node */
import { sql } from 'drizzle-orm'
import { leaveFixture, type LeaveFixture } from '../test-support/leave-overtime'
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
import { seedLeave, asApp } from '../test-support/leave-overtime'
import { allowanceProjection, checkSlices, yearSlices, movementPlan } from '../allowances'
import { findLeaveType } from '../types'

test('paid and unpaid openings, signed movements, isolated years, retention and no borrowing',async()=>{
  const {a,b,pg}=f
  const {type,user,allowance,request}=await asApp(f,a,()=>seedLeave(f,a))
  const {rows:[other]}=await pg.query<{id:string}>("insert into leave_types(tenant_id,name,paid,created_by) values ($1,'Other',false,$2) returning id",[a.tenantId,a.owner])
  const read=(typeId:string,actor=user)=>run(actor,tx=>allowanceProjection(tx,a.session(actor),{userId:user,typeId,year:2026}))
  expect(await read(other.id)).toMatchObject({available:null})
  await pg.query(`insert into leave_allowances(tenant_id,user_id,type_id,calendar_year,opening_days,created_by)
    values ($1,$2,$3,2026,0,$4)`,[a.tenantId,user,other.id,a.owner])
  expect(await read(other.id)).toMatchObject({available:0})
  await pg.query(`insert into leave_movements(tenant_id,user_id,type_id,calendar_year,allowance_id,actor_id,kind,delta_days,reason)
    values ($1,$2,$3,2026,$4,$5,'adjust',2,'extra'),($1,$2,$3,2026,$4,$5,'adjust',-1,'fix')`,
    [a.tenantId,user,type,allowance,a.owner])
  expect(await read(type)).toMatchObject({opening:5,available:5,pending:0})
  expect(await read(type,f.hr)).toMatchObject({available:5})
  expect(await read(type,a.manager)).toBeNull()
  expect(await run(b.owner,tx=>allowanceProjection(tx,b.session(b.owner),{userId:user,typeId:type,year:2026}),b)).toBeNull()
  const key = { userId:user, typeId:type, year:2026 }
  const plan = (change: Parameters<typeof movementPlan>[4]) =>
    run(a.owner,tx=>movementPlan(tx,a.tenantId,key,request,change))
  expect(await plan({kind:'debit',days:1})).toBeNull()
  expect(await plan({kind:'credit'})).toMatchObject({allowanceId:allowance, calendarYear:2026,
    deltaDays:1, balanceBefore:5, balanceAfter:6})
  const slices=yearSlices(['2026-12-31','2027-01-01','2027-01-02'])
  expect(slices).toEqual([{year:2026,days:1},{year:2027,days:2}])
  const check=(id:string,days:number)=>run(a.owner,tx=>checkSlices(tx,a.tenantId,user,id,[{year:2026,days}]))
  expect(await check(type,5)).toBe(true)
  expect(await check(type,6)).toBe(false)
  expect(await check(other.id,1)).toBe(false)
  expect(await run(a.owner,tx=>checkSlices(tx,a.tenantId,user,type,slices))).toBe(false)
  await pg.query('update leave_types set retired=true where id=$1',[type])
  expect(await run(user,tx=>findLeaveType(tx,a.tenantId,type))).toBeNull()
  expect(await read(type)).toMatchObject({available:5})
})
