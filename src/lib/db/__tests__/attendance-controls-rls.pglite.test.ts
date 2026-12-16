/** @jest-environment node */
import { attendanceFixture } from '@/lib/attendance/test-support/fixtures'
import { controls, controlTables } from '@/lib/attendance/test-support/attendance-controls'

test('forced isolation, tenant-qualified relationships and exact update grants', async () => {
  const { pg,a,b } = await attendanceFixture()
  try {
    const metadata = 'updated_at updated_by version'
    const updates = ['grace_minutes lookback_days '+metadata,'latitude longitude radius_m '+metadata,
      'enabled '+metadata,'end_time name retired start_time '+metadata,'cancelled_at cancelled_by','']
    for (const [i,table] of controlTables.entries()) {
      const {rows} = await pg.query(`select relrowsecurity, relforcerowsecurity, policyname,cmd,roles::text,qual,with_check
        from pg_class join pg_policies on tablename=relname where relname=$1`,[table])
      expect(rows).toEqual([{relrowsecurity:true,relforcerowsecurity:true,policyname:'tenant_isolation_policy',cmd:'ALL',
        roles:'{app_user}',qual:expect.stringContaining('app.tenant_id'),with_check:expect.stringContaining('app.tenant_id')}])
      expect((await pg.query(`select has_table_privilege('app_user',$1,'DELETE,TRUNCATE,TRIGGER,REFERENCES,UPDATE') denied,
        has_table_privilege('app_user',$1,'SELECT') readable,has_table_privilege('app_user',$1,'INSERT') writable`,[table])).rows)
        .toEqual([{denied:false,readable:true,writable:true}])
      const cols = await pg.query<{column_name:string}>(`select column_name from information_schema.column_privileges
        where table_name=$1 and grantee='app_user' and privilege_type='UPDATE' order by column_name`,[table])
      expect(cols.rows.map(r=>r.column_name).join(' ')).toBe(updates[i])
    }
    for (const table of ['attendance_window_consumptions','rate_limit_attempts']) {
      expect((await pg.query("select has_any_column_privilege('app_user',$1,'UPDATE') allowed",[table])).rows).toEqual([{allowed:false}])
    }
    await pg.exec('SET ROLE app_user')
    for (const table of controlTables) expect((await pg.query('select * from '+table)).rows).toEqual([])
    await expect(controls(pg,a)).rejects.toMatchObject({code:'42501'})
    for (const [c,other] of [[a,b],[b,a]]) {
      await pg.query("select set_config('app.tenant_id',$1,false)",[c.tenantId])
      await controls(pg,c)
      for (const table of controlTables) {
        expect((await pg.query('select tenant_id from '+table)).rows).toEqual([{tenant_id:c.tenantId}])
        await expect(pg.query('insert into '+table+' select (jsonb_populate_record(null::'+table+',to_jsonb(t)||jsonb_build_object(\'tenant_id\',$1::uuid))).* from '+table+' t',[other.tenantId])).rejects.toMatchObject({code:'42501'})
      }
      await expect(pg.query('update attendance_areas set updated_by=$1 where tenant_id=$2',[other.manager,c.tenantId])).rejects.toMatchObject({code:'23503'})
    }
    await pg.exec('RESET ROLE')
    for (const [i,field] of ['updated_by','branch_id','user_id','branch_id','published_by','recorded_by'].entries()) {
      await expect(pg.query('update '+controlTables[i]+' set '+field+'=$1 where tenant_id=$2',[field==='branch_id'?b.branchId:b.owner,a.tenantId]))
        .rejects.toMatchObject({code:'23503'})
    }
  } finally { await pg.close() }
},120000)
