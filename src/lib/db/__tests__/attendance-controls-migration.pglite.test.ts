/** @jest-environment node */
import { applyPendingMigrations } from '../test-support/replay-migrations'
import { attendanceFixture, evidence, interval, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { controls, controlTables } from '@/lib/attendance/test-support/attendance-controls'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })

test('0172 upgrade preserves both endpoints, retry evidence and keys', async () => {
  const tag = '0172_offline_pos_credit'
  const { pg,a } = await attendanceFixture(tag)
  try {
    const id = await interval(pg,a,true)
    await evidence(pg,a,id,false)
    await evidence(pg,a,id,true)
    await pg.query(`insert into idempotency_keys(tenant_id,scope,key,user_id,request_hash,status,response_status,response_body,resource_id)
      values ($1,'attendance.clock.v1',gen_random_uuid(),$2,repeat('b',64),'done',200,'{}',$3)`, [a.tenantId,a.employee,id])
    const history = async () => (await pg.query('select * from attendance_window_consumptions where tenant_id=$1 order by action',[a.tenantId])).rows
    const receipt = async () => (await pg.query('select * from idempotency_keys where tenant_id=$1',[a.tenantId])).rows
    const keys = async () => (await pg.query("select indexdef from pg_indexes where tablename='attendance_window_consumptions' order by indexname")).rows
    const legacyGrants = async () => (await pg.query(`
      SELECT c.relname, c.relacl::text, a.attname, a.attacl::text
      FROM pg_class c LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attacl IS NOT NULL
      WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
        AND c.relname IN ('attendance_records','attendance_window_consumptions','attendance_rate_limits','attendance_qr_settings')
      ORDER BY c.relname, a.attname`)).rows
    const old = await history(), retry = await receipt(), indexes = await keys()
    const previousGrants = await legacyGrants()
    expect(Object.keys(old[0] as object)).toHaveLength(16)
    await applyPendingMigrations(pg,tag)
    expect(await legacyGrants()).toEqual(previousGrants)
    const current = await pg.query(`
      SELECT has_column_privilege('app_user','attendance_window_consumptions','area_version','INSERT') writable,
        has_column_privilege('app_user','attendance_window_consumptions','area_version','UPDATE') editable`)
    expect(current.rows).toEqual([{ writable: true, editable: false }])
    expect(Object.keys((await history())[0] as object)).toHaveLength(17)
    expect(await history()).toEqual(old.map(row => ({ ...row as object, area_version: null })))
    expect(await keys()).toEqual(indexes)
    expect(await receipt()).toEqual(retry)
    for (const clause of ["area_version=0","area_version=-1","area_version=1,source='manual'"]) {
      await expect(pg.query("update attendance_window_consumptions set "+clause+" where tenant_id=$1 and source='manual'",[a.tenantId]))
        .rejects.toMatchObject({ code: '23514' })
    }
    await pg.query("update attendance_window_consumptions set area_version=1 where tenant_id=$1 and source='qr'",[a.tenantId])
  } finally { await pg.close() }
},120000)

test('catalog, keys, default radius and all conditional variants', async () => {
  const { pg,a } = f
  await controls(pg,a)
  const nullable = ['grace_minutes lookback_days','','','','cancelled_at cancelled_by',
    'attendance_id end_at end_local_date end_local_time end_offset_minutes end_timezone start_at start_local_date start_local_time start_offset_minutes start_timezone']
  const indexes = [[],['tenant_id, branch_id'],['tenant_id, user_id'],['branch_id, retired, name, id','id, branch_id'],
    ['user_id, working_date','user_id, starts_at, ends_at','branch_id, working_date, user_id, id','id, user_id, branch_id'],
    ['branch_id, recorded_at, id','attendance_id, kind','user_id, start_at, end_at']]
  for (const [i,table] of controlTables.entries()) {
    const cols = await pg.query<{column_name:string;is_nullable:string}>('select * from information_schema.columns where table_name=$1 order by column_name',[table])
    expect(cols.rows).toHaveLength([6,9,7,10,22,21][i])
    expect(cols.rows.filter(r=>r.is_nullable==='YES').map(r=>r.column_name).join(' ')).toBe(nullable[i])
    const keys = await pg.query<{def:string}>("select pg_get_constraintdef(oid) def from pg_constraint where conrelid=$1::regclass and contype='f'",[table])
    expect(keys.rows).toHaveLength([2,3,3,3,6,6][i])
    for (const {def} of keys.rows) expect(def).toMatch(/^FOREIGN KEY \(tenant_id/)
    const defs = (await pg.query<{indexdef:string}>('select indexdef from pg_indexes where tablename=$1',[table])).rows.map(r=>r.indexdef)
    for (const index of indexes[i]) expect(defs.some(d=>d.includes(index))).toBe(true)
    if (i) expect(defs.some(d=>d.includes('UNIQUE') && d.includes('(tenant_id, id)'))).toBe(true)
    expect(defs.filter(d=>d.includes('UNIQUE') && d.includes('WHERE'))).toHaveLength([0,0,0,0,1,2][i])
  }
  expect((await pg.query('select radius_m from attendance_areas where tenant_id=$1',[a.tenantId])).rows).toEqual([{radius_m:100}])
  const invalid = async (i:number, changes:string[]) => {
    for (const change of changes) await expect(pg.query('update '+controlTables[i]+' set '+change+' where tenant_id=$1',[a.tenantId]))
      .rejects.toMatchObject({ code:'23514' })
  }
  for (const i of [0,1,2,3]) await invalid(i,['version=0'])
  await invalid(0,['grace_minutes=-1','lookback_days=-1','grace_minutes=null'])
  await invalid(1,['latitude=91','longitude=-181','radius_m=24.99','radius_m=501',"longitude='NaN'","latitude='Infinity'"])
  for (const i of [3,4]) await invalid(i,["name=' '","name=' x'","start_time='24:00'","end_time='24:00'",'start_time=end_time'])
  await invalid(4,["time_zone=' '",'definition_version=0','policy_version=-1','grace_minutes=-1','start_offset_minutes=-721',
    'end_offset_minutes=841','end_date=working_date','ends_at=starts_at','cancelled_at=now()','cancelled_by=published_by',
    "cancelled_by=published_by,cancelled_at=published_at-interval '1 minute'"])
  const fields = ['start','end'].flatMap(prefix=>['at','timezone','local_date','local_time','offset_minutes'].map(k=>prefix+'_'+k))
  await invalid(5,['recorded_by=user_id',"reason=''","reason=' x'","reason=repeat('x',501)","kind='other'","kind='clock_in'",
    "before_results='{}'","after_results='null'","start_timezone=' '","end_timezone=' '",'start_offset_minutes=841',
    'end_offset_minutes=-721','start_at=end_at','recorded_at=start_at','attendance_id=gen_random_uuid()',...fields.map(k=>k+'=null')])
  const id = await interval(pg,a,true)
  await evidence(pg,a,id,true)
  const endpoint = "kind='clock_out',attendance_id='"+id+"',"
  for (const field of fields) await invalid(5,[endpoint+fields.filter(k=>k!==field).map(k=>k+'=null').join(',')])
  await pg.query('update attendance_past_corrections set '+endpoint+fields.map(k=>k+'=null').join(',')+' where tenant_id=$1',[a.tenantId])
  await expect(pg.query("update attendance_past_corrections set kind='clock_in' where tenant_id=$1",[a.tenantId])).rejects.toMatchObject({code:'23503'})
},30000)
