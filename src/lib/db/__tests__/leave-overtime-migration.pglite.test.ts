/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { controls } from '@/lib/attendance/test-support/attendance-controls'
import { asApp, leaveTables, revision, seedLeave } from '@/lib/leave/test-support/leave-overtime'
import { applyPendingMigrations } from '../test-support/replay-migrations'

let f: Fixture
beforeAll(async () => {
  f = await attendanceFixture('0175_restaurant_bill_split')
  await controls(f.pg,f.a)
  await applyPendingMigrations(f.pg,'0175_restaurant_bill_split')
  await asApp(f,f.a,()=>seedLeave(f,f.a,f.a.employee))
},120000)
afterAll(async () => { await f?.pg.close() })

test('existing occurrence survives the 0175-to-0176 upgrade, grants and tenant keys match the matrix', async () => {
  const {pg,a} = f
  const mutable: Record<string,string[]> = { leave_dates:['active','binding_revision','occurrence_id'],
    leave_approval_grants:['enabled','updated_at','updated_by','version'], leave_types:['retired'], leave_requests:['state','version'] }
  for (const table of leaveTables) {
    expect((await pg.query(`select has_table_privilege('app_user',$1,'SELECT') r,
      has_table_privilege('app_user',$1,'INSERT') i,has_table_privilege('app_user',$1,'DELETE,UPDATE,REFERENCES,TRUNCATE,TRIGGER') other,
      array(select attname::text from pg_attribute where attrelid=$1::regclass and attnum>0
        and has_column_privilege('app_user',attrelid,attnum,'UPDATE') order by attname) cols,
      exists(select from pg_constraint where conrelid=$1::regclass and confrelid='tenants'::regclass and confdeltype='c') fk`,
      [table])).rows).toEqual([{r:true,i:true,other:false,cols:mutable[table] ?? [],fk:true}])
  }
  expect((await pg.query("select indexdef from pg_indexes where tablename='leave_requests'")).rows)
    .toContainEqual({indexdef:expect.stringContaining('(tenant_id, user_id, state, start_date, id)')})
  expect((await pg.query('select user_id from attendance_occurrences where tenant_id=$1',[a.tenantId])).rows)
    .toEqual([{user_id:a.employee}])
})

test('date cap, immutable history, whitespace, enum pairs, conditional nulls and exact composite references', async () => {
  const {pg,a} = f
  const row = async (table:string) => (await pg.query<Record<string,unknown>>('select * from '+table)).rows[0]
  const type = await row('leave_types'), request = await row('leave_requests'), allowance = await row('leave_allowances')
  const event = await row('leave_events'), movement = await row('leave_movements'), day = await row('leave_dates')
  const occurrence = await row('attendance_occurrences')
  const insert = (table:string, base:Record<string,unknown>, patch:Record<string,unknown> = {}) => {
    const values = {...base,id:randomUUID(),...patch}
    return asApp(f,a,()=>pg.query('insert into '+table+' ('+Object.keys(values).join(',')+') values ('+
      Object.keys(values).map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(values)))
  }
  async function invalid(table:string, base:Record<string,unknown>, variants:Record<string,unknown>[], code='23514') {
    for(const v of variants) await expect(insert(table,base,v)).rejects.toMatchObject({code})
  }
  await invalid('leave_types',type,['','  ',' Annual','Annual\uFEFF','\u00a0X'].map(name=>({name})))
  await asApp(f,a,()=>pg.query('update leave_types set retired=true where tenant_id=$1',[a.tenantId]))
  await invalid('leave_types',type,[{}],'23505')
  await insert('leave_types',type,{name:'annual'})
  await invalid('leave_approval_grants',{tenant_id:a.tenantId,user_id:a.manager,enabled:true,updated_by:a.owner},[{version:0}])
  await invalid('leave_allowances',allowance,[{calendar_year:0},{calendar_year:10000},{opening_days:-1}])
  await invalid('leave_allowances',allowance,[{}],'23505')
  const range = {...request,start_date:'2024-01-01',end_date:'2024-12-31'}
  const parallel = randomUUID()
  await insert('leave_requests',range,{id:parallel,request_reason:'x'.repeat(500)})
  await invalid('leave_dates',day,[{request_id:parallel}],'23505')
  await insert('leave_dates',day,{request_id:parallel,active:false})
  await invalid('leave_events',event,[{}],'23505')
  await invalid('leave_events',event,[{branch_id:a.second,request_version:1,state:'pending',actor_id:a.employee}],'23503')
  await invalid('leave_movements',movement,[{kind:'adjust',request_id:null,reason:'x',delta_days:0},
    {kind:'credit',delta_days:1,request_id:null},{kind:'adjust',request_id:null,reason:'x'.repeat(501)}])
  await invalid('leave_requests',range,[{end_date:'2025-01-01'},{end_date:'2023-12-31'},{type_name:' '},{time_zone:'\t'},
    {state:'unknown'},{version:3},{state:'pending'},{request_reason:' x'},{request_reason:'a'.repeat(501)}])
  await invalid('leave_dates',day,[{binding_revision:'\t'}])
  await invalid('leave_dates',{...day,day:'2026-12-09'},[{occurrence_id:randomUUID()},{branch_id:a.second}],'23503')
  await invalid('leave_dates',day,[{active:false}],'23505')
  await insert('leave_dates',day,{day:'2026-11-30',occurrence_id:occurrence.id})
  await invalid('leave_events',event,[{actor_id:a.employee},{state:'withdrawn'},{state:'invalid'},{state:'pending',request_version:1},
    {reason:'x'},{state:'rejected'},{state:'cancelled',request_version:3,reason:' '},{request_version:1}])
  await invalid('leave_movements',movement,[{kind:'bogus'},{delta_days:0},{actor_id:a.employee},{kind:'credit'},
    {request_id:null},{reason:'x'},{kind:'adjust',request_id:null},{kind:'adjust',request_id:null,reason:'\t'}])
  await invalid('leave_movements',movement,[{kind:'credit',delta_days:1,calendar_year:2027}],'23503')
  await invalid('leave_movements',movement,[{}],'23505')
  const overtime = {tenant_id:a.tenantId,user_id:a.employee,branch_id:a.branchId,occurrence_id:occurrence.id,
    proposed_minutes:20,approved_minutes:20,decision:'approved',decided_by:a.owner,source_revision:revision}
  await invalid('overtime_decisions',overtime,[{decision:'invalid'},{reason:'x'},{approved_minutes:21},{approved_minutes:-1},
    {approved_minutes:0,proposed_minutes:0},{decision:'rejected',approved_minutes:0},{decision:'partial',approved_minutes:10},
    {decision:'partial',reason:'x'},{decision:'partial',approved_minutes:0,reason:'x'},{decided_by:a.employee},
    {replacement_reason:'why'},{supersedes_id:randomUUID()},{source_revision:revision.toUpperCase()},{source_revision:revision.slice(1)}])
  const id = randomUUID(), next = {...overtime,supersedes_id:id,replacement_reason:'correct'}
  await insert('overtime_decisions',overtime,{id})
  await invalid('overtime_decisions',overtime,[{}],'23505')
  await invalid('overtime_decisions',next,[{id},{replacement_reason:' '},{replacement_reason:null}])
  await invalid('overtime_decisions',next,[{source_revision:revision.replace('a','b')}],'23503')
  await insert('overtime_decisions',next,{decision:'partial',approved_minutes:12,reason:'review'})
  await invalid('overtime_decisions',next,[{}],'23505')
})
