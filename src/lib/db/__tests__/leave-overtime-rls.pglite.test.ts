/** @jest-environment node */
import { attendanceFixture } from '@/lib/attendance/test-support/fixtures'
import { applyJournaledMigration, applyPendingMigrations } from '../test-support/replay-migrations'
import { controls } from '@/lib/attendance/test-support/attendance-controls'
import { asApp, leaveTables, publish, revision, seedLeave } from '@/lib/leave/test-support/leave-overtime'

test('all policies force tenant isolation, no existing table or column ACL changes', async () => {
  const f = await attendanceFixture('0175_restaurant_bill_split')
  const {pg,a,b} = f
  try {
    const acl = async () => (await pg.query(`select c.relname,c.relacl::text,a.attname,a.attacl::text
      from pg_class c join pg_attribute a on a.attrelid=c.oid where c.relnamespace='public'::regnamespace
      and c.relkind='r' and not(c.relname=any($1)) order by c.relname,a.attname`,[leaveTables])).rows
    const before = await acl()
    // Only the leave migration: later migrations may legitimately add columns elsewhere.
    await applyPendingMigrations(pg,'0175_restaurant_bill_split',
      (tx,tag) => tag === '0176_salon_leave_overtime' ? applyJournaledMigration(tx,tag) : Promise.resolve())
    expect(await acl()).toEqual(before)
    await pg.exec('set role app_user')
    for (const table of leaveTables) {
      expect((await pg.query(`select relrowsecurity,relforcerowsecurity,cmd,roles::text,qual,with_check from pg_class
        join pg_policies on tablename=relname where relname=$1 and policyname='tenant_isolation_policy'`,[table])).rows)
        .toEqual([{relrowsecurity:true,relforcerowsecurity:true,cmd:'ALL',roles:'{app_user}',
          qual:expect.stringContaining('app.tenant_id'),with_check:expect.stringContaining('app.tenant_id')}])
      expect((await pg.query('select * from '+table)).rows).toEqual([])
    }
    await expect(pg.query("insert into leave_types(tenant_id,name,paid,created_by) values($1,'x',true,$2)",
      [a.tenantId,a.owner])).rejects.toMatchObject({code:'42501'})
    await pg.exec('reset role')
    for (const c of [a,b]) {
      await controls(pg,c)
      await asApp(f,c,async () => {
        const { event } = await seedLeave(f,c)
        await publish(f,c,event)
        await pg.query('insert into leave_approval_grants(tenant_id,user_id,enabled,version,updated_by) values ($1,$2,true,1,$3)',
          [c.tenantId,c.employee,c.owner])
        await pg.query(`insert into overtime_decisions
          (tenant_id,occurrence_id,user_id,branch_id,source_revision,proposed_minutes,approved_minutes,decision,decided_by)
          select tenant_id,id,user_id,branch_id,$2,10,10,'approved',$3 from attendance_occurrences where tenant_id=$1`,
          [c.tenantId,revision,c.owner])
      })
    }
    for (const c of [a,b]) await asApp(f,c,async () => {
      for (const table of leaveTables) {
        expect((await pg.query('select tenant_id from '+table)).rows).toEqual([{tenant_id:c.tenantId}])
      }
    })
    await asApp(f,a,async()=>{
      expect((await pg.query('select tenant_id from leave_requests')).rows).toEqual([{tenant_id:a.tenantId}])
      expect((await pg.query('update leave_types set retired=true returning tenant_id')).rows).toEqual([{tenant_id:a.tenantId}])
    })
    for(const [tenant,owner,code] of [[b.tenantId,b.owner,'42501'],[a.tenantId,b.owner,'23503']]) {
      await expect(asApp(f,a,()=>pg.query("insert into leave_types(tenant_id,name,paid,created_by) values($1,'x',true,$2)",
        [tenant,owner]))).rejects.toMatchObject({code})
    }
    await expect(asApp(f,a,()=>pg.query('delete from leave_requests'))).rejects.toMatchObject({code:'42501'})
  } finally { await pg.close() }
},120000)
