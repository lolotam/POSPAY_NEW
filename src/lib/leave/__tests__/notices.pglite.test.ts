/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { attendanceFixture } from '@/lib/attendance/test-support/fixtures'
import { asApp,publish,seedLeave } from '../test-support/leave-overtime'

test('only current verified events publish, no direct inbox writes or execution, rollback and dismissal',async()=>{
  const f=await attendanceFixture()
  const {a,b,pg}=f
  try {
    const {event,request}=await asApp(f,a,()=>seedLeave(f,a))
    const inbox=async()=> (await pg.query('select * from account_notifications')).rows
    expect((await pg.query(`select has_function_privilege('app_user','public.publish_leave_decision()','EXECUTE') direct,
      has_table_privilege('app_user','account_notifications','INSERT,UPDATE,DELETE') writable,
      exists(select from pg_trigger where tgname='staff_document_reminder_publish') reminder`)).rows)
      .toEqual([{direct:false,writable:false,reminder:true}])
    await expect(asApp(f,a,()=>publish(f,a,event,b.member.accountId))).rejects.toMatchObject({code:'23514'})
    await expect(asApp(f,b,()=>publish(f,b,event))).rejects.toMatchObject({code:'23503'})
    await pg.query("update leave_requests set state='cancelled',version=3 where id=$1",[request])
    await expect(asApp(f,a,()=>publish(f,a,event))).rejects.toMatchObject({code:'23514'})
    const pending = randomUUID()
    await pg.query("update leave_requests set state='pending',version=1 where id=$1",[request])
    await asApp(f,a,()=>pg.query(`insert into leave_events(id,tenant_id,user_id,branch_id,request_id,actor_id,state,request_version)
      values ($1,$2,$3,$4,$5,$3,'pending',1)`,[pending,a.tenantId,a.member.id,a.branchId,request]))
    await expect(asApp(f,a,()=>publish(f,a,pending))).rejects.toMatchObject({code:'23514'})
    await pg.query("update leave_requests set state='approved',version=2 where id=$1",[request])
    await pg.query('update account_tenants set is_active=false where account_id=$1',[a.member.accountId])
    await expect(asApp(f,a,()=>publish(f,a,event))).rejects.toMatchObject({code:'23514'})
    await pg.query('update account_tenants set is_active=true where account_id=$1',[a.member.accountId])
    await asApp(f,a,()=>publish(f,a,event),true)
    expect(await inbox()).toEqual([])
    const id=randomUUID()
    await asApp(f,a,()=>publish(f,a,event,a.member.accountId,id))
    expect(await inbox()).toMatchObject([{id,account_id:a.member.accountId,type:'salon_leave_decision',
      link:'/c/salon-a/leave',metadata:{tenantId:a.tenantId}}])
    await pg.query('delete from account_notifications where id=$1',[id])
    await expect(asApp(f,a,()=>publish(f,a,event))).rejects.toMatchObject({code:'23505'})
    expect(await inbox()).toEqual([])
  }finally{await pg.close()}
},120000)
