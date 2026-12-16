import { randomUUID } from 'node:crypto'
import { verifyDeletion as verifyAttendance } from '@/lib/attendance/test-support/deletion'
import type { Fixture } from '@/lib/attendance/test-support/fixtures'
import { asApp, leaveTables, publish, revision, seedLeave } from './leave-overtime'

export async function verifyDeletion(f:Fixture, remove:()=>Promise<boolean>, rollback:boolean) {
  const {pg,a,b}=f
  for(const c of [a,b]) await asApp(f,c,async()=>{
    const {event}=await seedLeave(f,c)
    await publish(f,c,event)
    await pg.query('insert into leave_approval_grants(tenant_id,user_id,enabled,version,updated_by) values ($1,$2,true,1,$3)',
      [c.tenantId,c.employee,c.owner])
    await pg.query("insert into activity_logs(tenant_id,user_id,action,entity_type) values ($1,$2,'create','leave_approval_grant')",[c.tenantId,c.owner])
    await pg.query(`insert into idempotency_keys(tenant_id,scope,key,user_id,request_hash,status,response_status,response_body)
      values ($1,'leave.approval-grant.v1',$2,$3,repeat('a',64),'done',200,'{}')`,[c.tenantId,randomUUID(),c.owner])
  })
  await pg.query(`insert into account_notifications(account_id,type,title,message) values ($1,'other','other','other')`,[a.member.accountId])
  await pg.exec(`create sequence leave_deletes;
    create function verify_leave_cleanup() returns trigger language plpgsql as $$
    begin
      if not exists(select from account_tenants where tenant_id=old.tenant_id) or
        current_setting('session_replication_role') <> 'origin' or
        current_setting('app.tenant_id',true) is distinct from old.tenant_id::text or
        exists(select from activity_logs where tenant_id=old.tenant_id and entity_type='leave_approval_grant') or
        exists(select from idempotency_keys where tenant_id=old.tenant_id and scope='leave.approval-grant.v1')
        then raise exception 'wrong cleanup order'; end if;
      perform nextval('leave_deletes');
      return old;
    end $$`)
  for(const table of leaveTables) await pg.exec('create trigger verify_leave before delete on '+table+
    ' for each row execute function verify_leave_cleanup()')
  const snapshot=async(tenant:string)=>{
    const data=[]
    for(const table of leaveTables) data.push((await pg.query('select * from '+table+' where tenant_id=$1',[tenant])).rows)
    data.push((await pg.query("select * from account_notifications where metadata->>'tenantId'=$1",[tenant])).rows)
    return data
  }
  // The attendance fixture creates the occurrences immediately before invoking remove.
  await verifyAttendance(f,async()=>{
    for(const c of [a,b]) await asApp(f,c,()=>pg.query(`insert into overtime_decisions
      (tenant_id,occurrence_id,user_id,branch_id,source_revision,proposed_minutes,approved_minutes,decision,decided_by)
      select tenant_id,id,user_id,branch_id,$2,10,10,'approved',$3 from attendance_occurrences where tenant_id=$1`,
      [c.tenantId,revision,c.owner]))
    const before=await snapshot(a.tenantId), survivor=await snapshot(b.tenantId)
    for(const rows of [...before,...survivor]) expect(rows).toHaveLength(1)
    const ok=await remove()
    expect(await snapshot(a.tenantId)).toEqual(rollback?before:before.map(()=>[]))
    expect(await snapshot(b.tenantId)).toEqual(survivor)
    expect((await pg.query("select * from account_notifications where type='other'")).rows).toHaveLength(1)
    expect((await pg.query('select last_value::int n from leave_deletes')).rows).toEqual([{n:9}])
    return ok
  },rollback)
}
