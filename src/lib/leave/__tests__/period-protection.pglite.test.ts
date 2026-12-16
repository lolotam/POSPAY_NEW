/** @jest-environment node */
import { randomUUID } from 'node:crypto'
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
import { protect } from '../test-support/routes'
import { periodsProtected } from '@/lib/attendance/period-protection'
import { prepareDatedChange, startLeaveChange, finishLeaveLocks, protectedChange, affectedRanges } from '../access'
import { factsQuery, previewSchema, submissionSchema } from '@/lib/validation/schemas/leave'

test('real barrier precedes ordered users then resources, no settings, protected days off and overnight endpoints',async()=>{
  const {a,pg}=f
  await protect(f, 11)
  await pg.query(`insert into salary_slips (tenant_id,user_id,employee_profile_id,slip_no,employee_name,payroll_year,
    payroll_month,start_date,end_date,base_salary,status,paid_at)
    select tenant_id,user_id,id,'S','Test',2026,11,'2026-11-01','2026-11-30',0,'submitted',now()
    from employee_profiles where tenant_id=$1 and user_id=$2`, [a.tenantId,a.member.id])
  const day={from:'2026-11-30',to:'2026-11-30'}
  const ranges=affectedRanges([day],[{workingDate:'2026-10-31',endDate:'2026-11-01'}],['2026-12-02'])
  expect(ranges).toEqual([day,{from:'2026-10-31',to:'2026-11-01'},{from:'2026-12-02',to:'2026-12-02'}])
  const query=jest.spyOn(await f.pool.connect(), 'query')
  await run(a.owner,async tx=>{
    expect(await startLeaveChange(tx,a.tenantId,[a.owner,a.employee,a.owner],true)).toBe(true)
    await finishLeaveLocks(tx,a.tenantId,{grantUsers:[a.employee],allowances:[{userId:a.employee,typeId:a.owner,year:2026}]})
    expect(await periodsProtected(tx,a.tenantId,a.member.id,[day])).toBe(true)
    expect(await periodsProtected(tx,a.tenantId,a.colleague,[day])).toBe(true)
    for(const op of ['submit','approve','cancel','overtime'] as const){
      expect(await protectedChange(tx,a.tenantId,a.employee,op,[day])).toBe(true)
      expect(await protectedChange(tx,a.tenantId,a.member.id,op,[day])).toBe(false)
      expect(await protectedChange(tx,a.tenantId,a.colleague,op,[day])).toBe(false)
      expect(await protectedChange(tx,a.tenantId,a.employee,op,[ranges[1]])).toBe(true)
      expect(await protectedChange(tx,a.tenantId,a.employee,op,[])).toBe(true)
    }
    expect(await protectedChange(tx,a.tenantId,a.employee,'submit',[ranges[2]])).toBe(false)
    for(const op of ['withdraw','reject'] as const) expect(await protectedChange(tx,a.tenantId,a.employee,op,ranges)).toBe(false)
  })
  const statements=query.mock.calls.map(([q])=>typeof q==='string'?q:q.text).join('\n')
  expect(statements).toMatch(/pg_advisory_xact_lock_shared[^\n]*[\s\S]+order by "users"."id" for no key update[\s\S]+leave_approval_grants[\s\S]+pg_advisory_xact_lock\(/i)
  expect(statements).not.toMatch(/attendance_qr_settings|branch_settings/)
  query.mockRestore()
})
test('366 Gregorian dates before expansion, strict inputs',()=>{
  const {a}=f
  const facts={userId:a.employee,from:'2024-01-01',to:'2024-12-31',asOf:f.now()}
  expect(factsQuery.safeParse(facts).success).toBe(true)
  expect(factsQuery.safeParse({...facts,to:'2025-01-01'}).success).toBe(false)
  const preview={branchId:a.branchId,typeId:a.owner,startDate:facts.from,endDate:facts.to}
  for(const [schema,input] of [[previewSchema,preview],[submissionSchema,{...preview,previewRevision:'a'.repeat(64)}]] as const){
    expect(schema.safeParse(input).success).toBe(true)
    expect(schema.safeParse({...input,tenantId:a.tenantId}).success).toBe(false)
    expect(schema.safeParse({...input,endDate:'2025-01-01'}).error?.issues[0].message).toBe('ROSTER_DAY_LIMIT')
  }
})

test('users, intent, live attendance and resource locks run in order before post-wait protection',async()=>{
  const {a} = f
  const target = {kind:'pending' as const, userId:a.employee, branchId:a.branchId}
  const steps:string[]=[]
  const key = randomUUID()
  await expect(run(a.owner,tx=>prepareDatedChange(tx,a.session(a.owner),target,{
    key, operation:'leave.decision.v1', resources:{requestId:a.owner}, intent:{expectedVersion:1},
    authorizeReplay:async()=>{throw new Error('Unexpected replay')},
    write:async()=>{throw new Error('Protected write was reached')},
  },async read=>{
    expect((await tx.execute(sql`select key from idempotency_keys where tenant_id=${a.tenantId} and key=${key}`)).rows)
      .toEqual([{key}])
    steps.push('intent')
    steps.push('facts')
    await read({from:'2026-11-30',to:'2026-11-30'},f.now())
    return {grantUsers:[a.owner],types:[a.owner],requests:[a.owner],claimRequests:[a.owner],
      decisions:[{occurrenceId:a.owner,revision:'fixture'}]}
  },async now=>{
    steps.push('recheck')
    expect(now).toBe(new Date(f.now()).toISOString())
    return [{from:'2026-11-30',to:'2026-11-30'}]
  },'approve'))).rejects.toThrow('PERIOD_PROTECTED')
  expect(steps).toEqual(['intent','facts','recheck'])
  expect((await f.pg.query('select key from idempotency_keys where key=$1',[key])).rows).toEqual([])
})

test('only linked slips in processing or completed run months protect the employee', async () => {
  const { a, pg } = f
  const payrollId = await protect(f, 1, 2027, [a.colleague])
  const dates = [{ from: '2026-12-31', to: '2027-01-31' }]
  for (const status of ['draft', 'processing', 'completed', 'failed', 'cancelled']) {
    await pg.query('update payroll_runs set status=$1 where id=$2', [status, payrollId])
    await run(a.owner, async tx => {
      await startLeaveChange(tx, a.tenantId, [a.owner, a.colleague, a.employee], true)
      expect(await protectedChange(tx, a.tenantId, a.colleague, 'overtime', dates))
        .toBe(status === 'processing' || status === 'completed')
      expect(await protectedChange(tx, a.tenantId, a.employee, 'overtime', dates)).toBe(false)
    })
  }
})
