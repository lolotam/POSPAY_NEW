/** @jest-environment node */
import { controls, controlTables } from '@/lib/attendance/test-support/attendance-controls'
import { evidence, interval } from '@/lib/attendance/test-support/fixtures'
import { cascadeDeleteTenant } from '../delete-tenant'
jest.mock('@/lib/auth', () => ({ authWithCompany:jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => ({ ...f.pool, query: async (q:string, values?:unknown[]) => (await f.pool.connect()).query(q,values) }),
  getTenantPool: () => f.pool,
}))
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'

let f: Fixture
beforeAll(async () => { f = await attendanceFixture() }, 120000)
afterAll(async () => { await f?.pg.close() })

test('normal triggers erase attendance dependencies before staff, keeping the second company intact', async () => {
  const { a,b,pg } = f
  for (const c of [a,b]) {
    await controls(pg,c)
    const id = await interval(pg,c,true)
    await evidence(pg,c,id,false)
    await evidence(pg,c,id,true)
    await pg.query(`insert into attendance_qr_settings(tenant_id,branch_id,updated_by) values ($1,$2,$3)`,
      [c.tenantId,c.branchId,c.manager])
    await pg.query(`insert into attendance_rate_limits values ($1,$2,'attendance-correction',now(),1)`,[c.tenantId,c.manager])
    await pg.query(`insert into activity_logs(tenant_id,user_id,action,entity_type,entity_id)
      values ($1,$2,'update','attendance_record',$3),($1,$2,'update','attendance_qr_settings',null)`,
    [c.tenantId,c.manager,id])
    for (const [scope,userId] of [['attendance.clock.v1',c.employee],['attendance.manager-correction.v1',c.manager]]) {
      await pg.query(`insert into idempotency_keys(tenant_id,scope,key,user_id,branch_id,request_hash,status,response_status,response_body,resource_id)
        values ($1,$2,gen_random_uuid(),$3,$4,repeat('a',64),'done',200,'{}',$5)`,[c.tenantId,scope,userId,c.branchId,id])
    }
  }
  await pg.exec(`create function check_attendance_order() returns trigger language plpgsql as $$
    begin
      if exists(select 1 from idempotency_keys where tenant_id=old.tenant_id and scope like 'attendance.%')
        or (tg_table_name='employee_profiles' and (
          exists(select 1 from attendance_records where tenant_id=old.tenant_id)
          or exists(select 1 from attendance_qr_settings where tenant_id=old.tenant_id)
          or exists(select 1 from attendance_rate_limits where tenant_id=old.tenant_id)))
        then raise exception 'attendance dependency out of order'; end if;
      return old;
    end $$;
    create trigger check_staff before delete on employee_profiles for each row execute function check_attendance_order();
    create trigger check_retry before delete on attendance_window_consumptions for each row execute function check_attendance_order();`)
  const tables = [...controlTables,'attendance_qr_settings','attendance_rate_limits','attendance_window_consumptions','attendance_records',
    'activity_logs','idempotency_keys','employee_profiles','users','branches']
  const snapshot = async (tenantId:string) => {
    const result = []
    for (const table of tables) result.push((await pg.query('select * from ' + table + ' where tenant_id=$1 order by 1,2',[tenantId])).rows)
    return result
  }
  const before = await snapshot(b.tenantId)
  await cascadeDeleteTenant(a.tenantId)
  expect(await snapshot(a.tenantId)).toEqual(tables.map(() => []))
  expect(await snapshot(b.tenantId)).toEqual(before)
},30000)
