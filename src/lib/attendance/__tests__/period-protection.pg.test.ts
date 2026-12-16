/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { lockAttendancePeriods, lockPayrollPeriods, periodsProtected } from '../period-protection'

test('all payroll mutation handlers enter the exclusive barrier before touching payroll rows', () => {
  for (const path of ['payroll-runs','payroll-runs/[id]/process','payroll-runs/[id]/cancel',
    'salary-slips','salary-slips/[id]','salary-slips/[id]/submit','salary-slips/[id]/cancel']) {
    const code = readFileSync('src/app/api/'+path+'/route.ts','utf8')
    expect(code).toMatch(/withTenant(?:Transaction)?\(session, async \((?:db|tx)\) => \{\s*await lockPayrollPeriods\(/)
  }
})

// Only an explicitly provisioned, disposable local instance. Never inherit a shared target.
const port = Number(process.env.ATTENDANCE_TEST_PG_PORT)
const race = port ? describe : describe.skip
race('two real sessions on a disposable migrated attendance test database',()=>{
  const pool = new Pool({host:'127.0.0.1',port,database:'attendance_controls_test',max:3,statement_timeout:10000})
  afterAll(()=>pool.end())
  test.each(['creation','processing','submission','payment','cancellation'])('%s waits in either order',async mode=>{
    const [a,b] = await Promise.all([pool.connect(),pool.connect()])
    const tenantId=randomUUID(), userId=randomUUID(), profile=randomUUID()
    const left = drizzle(a,{schema}), right = drizzle(b,{schema})
    const check = () => periodsProtected(right,tenantId,userId,[{from:'2026-12-01',to:'2026-12-01'}])
    const begin = async () => {
      await a.query('begin')
      await b.query('begin')
      await Promise.all([a,b].map(client =>
        client.query("select set_config('app.tenant_id',$1,true)",[tenantId])))
    }
    const [{rows:[leftPid]}, {rows:[rightPid]}] = await Promise.all(
      [a,b].map(client => client.query('SELECT pg_backend_pid() AS pid')))
    const wait = async () => {
      for (let i=0;i<100;i++) {
        if ((await pool.query('select $1::int = any(pg_blocking_pids($2)) blocked',[leftPid.pid,rightPid.pid])).rows[0].blocked) return
        await delay(15)
      }
      throw new Error('expected blocked writer')
    }
    try {
      await a.query('insert into tenants(id,name,slug,email,business_type) values ($1,$2,$2,$3,\'retail\')',[tenantId,tenantId,tenantId+'@example.test'])
      await a.query("insert into users(id,tenant_id,full_name,email,password_hash,role) values ($1,$2,'Test',$3,$4,'cashier')",[userId,tenantId,userId+'@example.test',randomUUID()])
      await a.query('insert into employee_profiles(id,tenant_id,user_id) values ($1,$2,$3)',[profile,tenantId,userId])
      if(mode!=='creation') await a.query(`insert into payroll_runs(tenant_id,run_no,payroll_year,payroll_month,status)
        values ($1,'R',2026,12,$2)`,[tenantId,mode==='cancellation'?'completed':'draft'])
      await a.query(`insert into salary_slips(tenant_id,user_id,employee_profile_id,slip_no,employee_name,payroll_year,payroll_month,start_date,end_date,base_salary)
        values ($1,$2,$3,'S','Test',2026,12,'2026-12-01','2026-12-31',0)`,[tenantId,userId,profile])
      await begin()
      await lockAttendancePeriods(left,tenantId)
      const first = lockPayrollPeriods(right,tenantId)
      expect(await periodsProtected(left,tenantId,userId,[{from:'2026-12-01',to:'2026-12-01'}]))
        .toBe(mode==='cancellation')
      await wait()
      await a.query('commit')
      await first
      await b.query('commit')
      await begin()
      await lockPayrollPeriods(left,tenantId)
      const second = lockAttendancePeriods(right,tenantId)
      await wait()
      const changes = {
        creation:"insert into payroll_runs(tenant_id,run_no,payroll_year,payroll_month,status) values ($1,'R',2026,12,'processing')",
        processing:"update payroll_runs set status='processing' where tenant_id=$1",
        submission:"update salary_slips set status='submitted' where tenant_id=$1",
        payment:'update salary_slips set paid_at=now() where tenant_id=$1',
        cancellation:"update payroll_runs set status='cancelled' where tenant_id=$1",
      }
      await a.query(changes[mode as keyof typeof changes],[tenantId])
      await a.query('commit')
      await second
      expect(await check()).toBe(mode!=='cancellation')
      await b.query('commit')
    } finally {
      await Promise.all([a.query('rollback'),b.query('rollback')])
      a.release()
      b.release()
    }
  },30000)
})
