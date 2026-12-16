/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture,login,request,result,challenge,scan } from '../test-support/routes'
import { controls, payroll, reading, seedAreas } from '../test-support/attendance-controls'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { lockAttendancePeriods, periodsProtected } from '../period-protection'
import { POST } from '@/app/api/attendance/manager-correction/route'
import { POST as clock } from '@/app/api/attendance/clock/route'

beforeAll(async () => {
  const {pg,a,b} = fixture
  await payroll(pg,a)
  await payroll(pg,b)
})

test('inclusive union, run states, uncertain filtered scope, independent slip protection and formal reversal', async () => {
  const {pg,a,b} = fixture
  const check = (from='2026-11-30',to='2026-12-01',id:string=a.employee) => withTenantTransaction(a.session(),async tx=>{
    await lockAttendancePeriods(tx,a.tenantId)
    return periodsProtected(tx,a.tenantId,id,[{from,to}])
  })
  await pg.query("update payroll_runs set status='completed' where tenant_id=$1",[b.tenantId])
  for (const status of ['processing','completed','draft','failed','cancelled']) {
    await pg.query(`update payroll_runs set status=$1,departments='["Former"]',employment_types='["other"]' where tenant_id=$2`,[status,a.tenantId])
    expect(await check()).toBe(['processing','completed'].includes(status))
    expect(await check('2026-12-01')).toBe(false)
  }
  for (const status of ['submitted','draft','cancelled']) {
    await pg.query('update salary_slips set status=$1 where tenant_id=$2',[status,a.tenantId])
    expect(await check()).toBe(status==='submitted')
  }
  await pg.query("update salary_slips set status='submitted',end_date='2026-12-10' where tenant_id=$1",[a.tenantId])
  expect(await check('2026-12-10','2026-12-10')).toBe(true)
  expect(await check('2026-12-11','2026-12-11')).toBe(false)
  await pg.query("update salary_slips set status='cancelled',end_date='2026-12-31' where tenant_id=$1",[a.tenantId])
  await pg.query('update salary_slips set paid_at=now() where tenant_id=$1',[a.tenantId])
  expect(await check()).toBe(true)
  expect(await check('2026-11-30','2026-11-30')).toBe(false)
  await pg.query('update salary_slips set paid_at=null where tenant_id=$1',[a.tenantId])
  expect(await check()).toBe(false)
  expect(await check('2026-12-02','2026-12-01')).toBe(true)
  expect(await check(undefined,undefined,b.employee)).toBe(true)
  await pg.query('update salary_slips set payroll_month=11 where tenant_id=$1',[a.tenantId])
  expect(await check()).toBe(true)
  await pg.query('update salary_slips set payroll_month=12 where tenant_id=$1',[a.tenantId])
})

test('same-day writes stop under protection, retained confirmations and live scans still work', async () => {
  const {pg,b} = fixture
  login(b,b.manager)
  const key = randomUUID()
  const save = (k:string)=>POST(request('POST',{action:'clock_in',branchId:b.branchId,employeeUserId:b.employee,reason:'Missing'},k))
  await result(await save(key))
  await pg.query("update salary_slips set status='submitted' where tenant_id=$1",[b.tenantId])
  expect((await save(key)).headers.get('Idempotent-Replay')).toBe('true')
  await pg.query("update payroll_runs set payroll_month=12,status='processing' where tenant_id=$1",[b.tenantId])
  const response = await POST(request('POST',{action:'clock_in',branchId:b.branchId,employeeUserId:b.colleague,reason:'Missing'},randomUUID()))
  expect(await result(response,409)).toMatchObject({code:'PERIOD_PROTECTED'})
  login(b,b.colleague)
  await seedAreas(pg, b)
  await result(await clock(scan(await challenge(b), undefined, undefined, reading(fixture.now()))))
})

test('a protected November working date blocks a December manual exit after midnight', async () => {
  const {a,pg,setTime} = fixture
  await controls(pg,a)
  await pg.query("update payroll_runs set status='completed' where tenant_id=$1",[a.tenantId])
  await setTime('2026-12-01T02:00:00Z')
  const {rows:[visit]} = await pg.query<{id:string}>(`insert into attendance_records(tenant_id,user_id,branch_id,
    clock_in_at,clock_in_timezone,clock_in_local_date,clock_in_local_time,clock_in_offset_minutes)
    values ($1,$2,$3,'2026-12-01 01:00Z','Asia/Kuwait','2026-12-01','04:00',180) returning id`,
  [a.tenantId,a.employee,a.branchId])
  login(a,a.manager)
  const response = await POST(request('POST',{action:'clock_out',expectedAttendanceId:visit.id,branchId:a.branchId,
    employeeUserId:a.employee,reason:'Missed finish'},randomUUID()))
  expect(await result(response,409)).toMatchObject({code:'PERIOD_PROTECTED'})
  expect((await pg.query('select clock_out_at from attendance_records where tenant_id=$1 and id=$2',[a.tenantId,visit.id])).rows)
    .toEqual([{clock_out_at:null}])
})
