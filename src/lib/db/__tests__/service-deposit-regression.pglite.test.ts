/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { createMigratedPglite } from '../test-support/replay-migrations'
import { seedDepositTenants } from '@/lib/appointments/test-support/service-deposit'
import { deleteServiceAppointments } from '@/lib/appointments/booking/cleanup'
import type { PoolClient } from 'pg'

it('replays the journal and keeps platform and sale targets isolated from pending deposit cleanup',async()=>{
  const db=await createMigratedPglite()
  try{
    const {eligible:a,ineligible:b}=await seedDepositTenants(db.query.bind(db))
    const account=randomUUID(),sale=randomUUID(),deposit=randomUUID()
    await db.query("INSERT INTO accounts (id,email,password_hash,full_name) VALUES ($1,'regression@example.test','fixture','Platform')",[account])
    await db.query("INSERT INTO sales (id,tenant_id,branch_id,invoice_no,subtotal,total) VALUES ($1,$2,$3,'Reg',8,8)",[sale,a.tenantId,a.east])
    await db.query(`INSERT INTO gateway_transactions (owner_scope,tenant_id,account_id,sale_id,provider,connection_id,order_ref,amount,period_months)
      VALUES ('platform',NULL,$1,NULL,'tap','platform-fixture','platform-regression',4,12),
      ('tenant',$2,NULL,$3,'tap','tenant-fixture','sale-regression',8,12)`,[account,a.tenantId,sale])
    await db.query(`INSERT INTO service_deposits (id,tenant_id,appointment_id,customer_id,quote_lines,quoted_total,agreed_amount,currency,state,created_by)
      VALUES ($1,$2,$3,$4,'[]',8,2,'KWD','link_pending',$5)`,[deposit,a.tenantId,a.appointment,a.customer,a.actor])
    await db.query(`INSERT INTO gateway_transactions (owner_scope,tenant_id,provider,connection_id,order_ref,amount,period_months,
      deposit_id,deposit_branch_id,deposit_expires_at) VALUES ('tenant',$1,'tap','tenant-fixture','deposit-regression',2,NULL,$2,$3,now()+interval '1 hour')`,[a.tenantId,deposit,a.east])
    const cleanup=()=>db.transaction(tx=>deleteServiceAppointments({query:tx.query.bind(tx)} as unknown as PoolClient,a.tenantId))
    await expect(cleanup()).rejects.toThrow('SERVICE_DEPOSIT_WORK_UNRESOLVED')
    await db.query("UPDATE gateway_transactions SET status='cancelled',deposit_closed_at=now(),deposit_close_reason='fixture' WHERE deposit_id=$1",[deposit])
    await db.query("UPDATE service_deposits SET state='unpaid_closed' WHERE id=$1",[deposit])
    await cleanup()
    expect((await db.query('SELECT order_ref FROM gateway_transactions ORDER BY order_ref')).rows)
      .toEqual([{order_ref:'platform-regression'},{order_ref:'sale-regression'}])
    expect((await db.query('SELECT count(*)::int AS count FROM service_appointments WHERE tenant_id=$1',[b.tenantId])).rows).toEqual([{count:2}])
  }finally{await db.close()}
},60000)
