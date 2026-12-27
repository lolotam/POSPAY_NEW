/** @jest-environment node */
import { NextRequest } from 'next/server'
// Register the shared checkout effect mocks before editOrder loads the sales route.
import { cashBill, attempt } from '@/lib/db/test-support/offline-cash'
import { commands,commandsFor } from '@/lib/db/test-support/offline-commands'
import { POST as createOrder } from '../restaurant-orders/route'
import { PUT as editOrder } from '../restaurant-orders/[id]/route'
import { GET as readCredit, POST as postCredit } from '../customers/[id]/credit/route'
import { POST as createCustomer } from '../customers/route'
import { GET as findCustomer, PUT as editCustomer, DELETE as removeCustomer } from '../customers/[id]/route'
import { POST as revoke } from '../pos/offline/devices/[deviceId]/revoke/route'
import { call, login, prove } from '@/lib/db/test-support/offline-fixture'
import { POST as transition } from '../pos/offline/devices/[deviceId]/transition/route'

it('excludes archived buyers from online order creation, header changes and credit',async()=>{
  const f=await commands()
  const {pg,a,a1,cashier}=f
  try{
    const customerId=crypto.randomUUID()
    await pg.query("insert into customers(tenant_id,id,name,archived_at,archived_by) values($1,$2,'Archived',now(),$3)",[a.tenantId,customerId,cashier])
    const request=(path:string,method:string,body?:object)=>new NextRequest('https://kitchen-a.test/api/'+path,{
      method,headers:{host:'kitchen-a.test','content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
      body:JSON.stringify(body)})
    const orderId=a1.order.id
    const version=async()=> (await pg.query<{updated_at:Date}>("select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where tenant_id=$1 and id=$2",[a.tenantId,orderId])).rows[0].updated_at
    const credit='customers/'+customerId+'/credit'
    const ctx={params:Promise.resolve({id:customerId})}
    const create=()=>createOrder(request('restaurant-orders','POST',{orderType:'takeaway',posOpeningEntryId:f.openings[0].id,customerId,
      items:[{itemId:a1.line.itemId,quantity:1,unitPrice:'1.250',modifiers:[]}]}))
    const edit=async()=>editOrder(request('restaurant-orders/'+orderId,'PUT',{customerId,expectedUpdatedAt:await version()}),{params:Promise.resolve({id:orderId})})
    const responses=[await create(),await edit(),await readCredit(request(credit,'GET'),ctx),await postCredit(request(credit,'POST',{type:'add',amount:'1.000'}),ctx)]
    expect(responses.map(r=>r.status)).toEqual([404,404,404,404])
    for(const table of ['restaurant_orders','customer_credit_transactions']){
      expect((await pg.query('select id from '+table+' where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows).toEqual([])
    }
    await pg.query('update customers set archived_at=null,archived_by=null where tenant_id=$1 and id=$2',[a.tenantId,customerId])
    expect((await create()).status).toBe(200)
    expect((await edit()).status).toBe(200)
  }finally{await pg.close()}
},90000)

it('refuses a move through partial reconciliation and preserves the installation after full release',async()=>{
  const f=await commands()
  try {
    const {deviceId,key}=f
    const params=[f.a.tenantId,deviceId]
    const move={branchId:f.a2.branchId,posProfileId:f.openings[2].posProfileId,expectedGrantVersion:1,reason:'Move',
      ...await prove(key,{deviceId,purpose:'prepare'})}
    await f.pg.transaction(async tx=>{
      await tx.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',params)
      await tx.query(`with customer as (insert into customers(tenant_id,name,credit_limit) values($1,'Credit buyer',20) returning id)
        insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
        select d.tenant_id,d.branch_id,d.id,d.active_generation_id,$3,c.id,0,'KWD',5,8,5,d.enrolled_by
        from pos_offline_devices d cross join customer c where d.tenant_id=$1 and d.id=$2`,[...params,f.grantId])
    })
    const release="update pos_offline_credit_allocations set state='released',released_amount=5,reconciled_at=now(),archived_at=now(),archived_by=assigned_by where tenant_id=$1 and device_id=$2"
    await expect(f.pg.query(release,params)).rejects.toMatchObject({code:'23514'})
    expect((await call(transition,move,{deviceId})).status).toBe(409)
    await f.pg.transaction(async tx=>{
      await tx.query(release,params)
      await tx.query('update pos_offline_devices set active_generation_id=null,active_device_cap=null where tenant_id=$1 and id=$2',params)
    })
    const next=await (await call(transition,move,{deviceId})).json()
    expect(next.installationId).toBe(f.installationId)
    expect(next.deviceId).not.toBe(deviceId)
  }finally{await f.pg.close()}
},90000)

it.each(['device','customer','grant'])('releases only remaining credit on %s removal and retains immutable evidence',async kind=>{
  const f=await commands()
  const {pg,deviceId,grantId,cashier}=f
  const tenant=f.a.tenantId
  try{
    const customerId=crypto.randomUUID()
    await pg.query("insert into customers(tenant_id,id,name,email,phone) values($1,$2,'Credit buyer','buyer@test.example','55551234')",[tenant,customerId])
    await pg.transaction(async tx=>{
      await tx.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',[tenant,deviceId])
      await tx.query(`insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by,assigned_at)
        select tenant_id,branch_id,id,active_generation_id,$3,$4,0,'KWD',5,8,5,enrolled_by,now()+interval '1 hour' from pos_offline_devices where tenant_id=$1 and id=$2`,[tenant,deviceId,grantId,customerId])
      await tx.query('update pos_offline_credit_allocations set consumed_amount=1.125 where tenant_id=$1 and device_id=$2',[tenant,deviceId])
    })
    const read=async()=> (await pg.query(`select state,assigned_amount,consumed_amount,released_amount,
      assigned_amount-consumed_amount-released_amount as open,archived_at,archived_by
      from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2`,[tenant,deviceId])).rows
    expect(await read()).toEqual([{state:'active',assigned_amount:'5.000',consumed_amount:'1.125',released_amount:'0.000',open:'3.875',archived_at:null,archived_by:null}])
    const [table,parent]=kind==='device'?['pos_offline_devices',deviceId]:kind==='grant'?['pos_offline_grants',grantId]:['customers',customerId]
    await expect(pg.query('delete from '+table+' where tenant_id=$1 and id=$2',[tenant,parent])).rejects.toMatchObject({code:'23001'})
    if(kind==='device'){
      expect((await call(revoke,{expectedGrantVersion:1,reason:'Decommissioned'},{deviceId})).status).toBe(200)
    }else if(kind==='customer'){
      const request=new NextRequest('https://kitchen-a.test/api/customers/'+customerId,{method:'DELETE',headers:{host:'kitchen-a.test'}})
      login(f.foreign,f.b.tenantId)
      expect((await removeCustomer(request,{params:Promise.resolve({id:customerId})})).status).toBe(404)
      expect(await read()).toEqual([expect.objectContaining({state:'active',open:'3.875'})])
      login(cashier,tenant)
      const blocked=async(code:string)=>{
        const res=await removeCustomer(new NextRequest(request.url,{method:'DELETE',headers:{host:'kitchen-a.test','X-PosPay-Error-Contract':'1'}}),{params:Promise.resolve({id:customerId})})
        expect(res.status).toBe(409)
        expect(await res.json()).toMatchObject({code,issue:{code}})
        expect(await read()).toEqual([expect.objectContaining({state:'active',open:'3.875'})])
        expect((await pg.query('select archived_at from customers where tenant_id=$1 and id=$2',[tenant,customerId])).rows).toEqual([{archived_at:null}])
      }
      // A generic dependency must not hide the more specific archive conflict.
      await pg.query("insert into vehicles(tenant_id,customer_id,make,model) values($1,$2,'Test','Buyer')",[tenant,customerId])
      const profile='update pos_profiles set default_customer_id=$3 where tenant_id=$1 and id=$2'
      await pg.query(profile,[tenant,f.openings[2].posProfileId,customerId])
      await blocked('CUSTOMER_POS_DEFAULT')
      await pg.query(profile,[tenant,f.openings[2].posProfileId,null])
      for(const status of ['open','closed','cancelled']){
        await pg.query('update restaurant_orders set customer_id=$3,status=$4 where tenant_id=$1 and id=$2',[tenant,f.a2.order.id,customerId,status])
        if(status!=='cancelled')await blocked('CUSTOMER_OPEN_ORDER')
      }
      // Cancelled order + existing vehicle: an active offline allocation alone must block at 409
      // CUSTOMER_OPEN_ORDER before the generic dependency 400, leaving customer and allocation intact.
      await blocked('CUSTOMER_OPEN_ORDER')
      expect((await pg.query('select archived_at from customers where tenant_id=$1 and id=$2',[tenant,customerId])).rows).toEqual([{archived_at:null}])
      expect(await read()).toEqual([{state:'active',assigned_amount:'5.000',consumed_amount:'1.125',released_amount:'0.000',open:'3.875',archived_at:null,archived_by:null}])
      // Release only the remaining exposure through the supported device revoke path.
      const revoked=await call(revoke,{expectedGrantVersion:1,reason:'Decommissioned'},{deviceId})
      expect(revoked.status).toBe(200)
      expect(await read()).toEqual([{state:'released',assigned_amount:'5.000',consumed_amount:'1.125',released_amount:'3.875',open:'0.000',archived_at:expect.anything(),archived_by:cashier}])
      // After release the old generic vehicle dependency contract is preserved (400).
      expect((await removeCustomer(request,{params:Promise.resolve({id:customerId})})).status).toBe(400)
      await pg.query('update vehicles set customer_id=null where tenant_id=$1 and customer_id=$2',[tenant,customerId])
      for(const status of ['scheduled','confirmed','arrived','completed','cancelled','no_show']) {
        const appointment=crypto.randomUUID()
        await pg.query(`insert into service_appointments (id,tenant_id,branch_id,staff_user_id,customer_id,created_by,
          status,scheduled_date,scheduled_time,time_zone,offset_minutes,starts_at,blocked_until,duration_minutes,buffer_minutes)
          values($1,$2,$3,$4,$5,$4,$6,'2026-12-20','09:00','UTC',0,'2026-12-20T09:00Z','2026-12-20T09:30Z',30,0)`,
        [appointment,tenant,f.a1.branchId,cashier,customerId,status])
        const params={params:Promise.resolve({id:customerId})}
        const plain=await removeCustomer(request,params)
        expect(plain.status).toBe(400)
        expect(await plain.json()).toMatchObject({dependencies:['1 service appointment(s)']})
        const typed=await removeCustomer(new NextRequest(request.url,{method:'DELETE',headers:{host:'kitchen-a.test','X-PosPay-Error-Contract':'1'}}),params)
        expect(typed.status).toBe(400)
        expect(await typed.json()).toMatchObject({issue:{code:'CUSTOMER_HAS_DEPENDENCIES',params:{dependencies:[{kind:'appointment',count:1}]}}})
        expect(await read()).toEqual([{state:'released',assigned_amount:'5.000',consumed_amount:'1.125',released_amount:'3.875',open:'0.000',archived_at:expect.anything(),archived_by:cashier}])
        await pg.query('delete from service_appointments where tenant_id=$1 and id=$2',[tenant,appointment])
      }
      const res=await removeCustomer(request,{params:Promise.resolve({id:customerId})})
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({success:true,archived:true})
      expect((await pg.query('select name,email,phone,archived_at,archived_by from customers where tenant_id=$1 and id=$2',[tenant,customerId])).rows)
        .toEqual([{name:'Credit buyer',email:'buyer@test.example',phone:'55551234',archived_at:expect.anything(),archived_by:cashier}])
      const create=(phone:string,email:string)=>createCustomer(new NextRequest('https://kitchen-a.test/api/customers',{
        method:'POST',headers:{host:'kitchen-a.test','content-type':'application/json'},body:JSON.stringify({name:'New buyer',phone,email})}))
      const replacement=await create('55551234','buyer@test.example')
      expect(replacement.status).toBe(200)
      const active=await replacement.json()
      expect(active.id).not.toBe(customerId)
      expect((await create('55551234','other@test.example')).status).toBe(400)
      const change=async(phone:string,expectedUpdatedAt:string)=>editCustomer(new NextRequest(request.url.replace(customerId,active.id),{
        method:'PUT',headers:{host:'kitchen-a.test','content-type':'application/json'},
        body:JSON.stringify({name:'Updated buyer',phone,expectedUpdatedAt})}),{params:Promise.resolve({id:active.id})})
      expect((await change('55551234',active.updatedAt)).status).toBe(200)
      expect((await findCustomer(new NextRequest(request.url),{params:Promise.resolve({id:customerId})})).status).toBe(404)
      expect((await removeCustomer(request,{params:Promise.resolve({id:customerId})})).status).toBe(404)
    }else{
      const wrongActor="update pos_offline_grants set revoked_by=$3,revoked_at=now(),revocation_reason='removed' where tenant_id=$1 and id=$2"
      await expect(pg.query(wrongActor,[tenant,grantId,f.foreign])).rejects.toMatchObject({code:'23503'})
      expect(await read()).toEqual([expect.objectContaining({state:'active',open:'3.875'})])
      await pg.query("update pos_offline_grants set revoked_by=$3,revoked_at=now(),revocation_reason='removed' where tenant_id=$1 and id=$2",[tenant,grantId,cashier])
    }
    expect(await read()).toEqual([{state:'released',assigned_amount:'5.000',consumed_amount:'1.125',released_amount:'3.875',open:'0.000',archived_at:expect.anything(),archived_by:cashier}])
    expect((await pg.query('select active_generation_id,active_device_cap from pos_offline_devices where tenant_id=$1 and id=$2',[tenant,deviceId])).rows)
      .toEqual([{active_generation_id:null,active_device_cap:null}])
    for(const statement of ['delete from pos_offline_credit_allocations','update pos_offline_credit_allocations set released_amount=0']){
      await expect(pg.query(statement+' where tenant_id=$1 and device_id=$2',[tenant,deviceId])).rejects.toMatchObject({code:'23514'})
    }
  }finally{await pg.close()}
},90000)

it('keeps a sibling grant active until its own removal and refuses a revoked assignment',async()=>{
  const f=await commands()
  const {pg,deviceId,grantId,cashier}=f
  const tenant=f.a.tenantId
  const other=crypto.randomUUID()
  try{
    await pg.query(`insert into pos_offline_grants(id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
      select $3,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,repeat('b',64),permissions,idle_minutes,expires_at
      from pos_offline_grants where tenant_id=$1 and id=$2`,[tenant,grantId,other])
    const assign=`with buyer as (insert into customers(tenant_id,name) values($1,'Credit buyer') returning id)
      insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
      select d.tenant_id,d.branch_id,d.id,d.active_generation_id,$3,b.id,0,'KWD',5,8,4,d.enrolled_by
      from pos_offline_devices d cross join buyer b where d.tenant_id=$1 and d.id=$2`
    await pg.transaction(async tx=>{
      await tx.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',[tenant,deviceId])
      for(const id of [grantId,other])await tx.query(assign,[tenant,deviceId,id])
    })
    const retire="update pos_offline_grants set revoked_at=now(),revoked_by=$3,revocation_reason='retired' where tenant_id=$1 and id=$2"
    await pg.query(retire,[tenant,grantId,cashier])
    const read=async()=> (await pg.query(`select a.grant_id,a.state,a.released_amount,d.active_device_cap
      from pos_offline_credit_allocations a join pos_offline_devices d on d.tenant_id=a.tenant_id and d.id=a.device_id
      where a.tenant_id=$1 and a.device_id=$2 order by a.state`,[tenant,deviceId])).rows
    expect(await read()).toEqual([
      {grant_id:other,state:'active',released_amount:'0.000',active_device_cap:'8.000'},
      {grant_id:grantId,state:'released',released_amount:'4.000',active_device_cap:'8.000'},
    ])
    await expect(pg.query(assign,[tenant,deviceId,grantId])).rejects.toMatchObject({code:'23514'})
    await pg.query(retire,[tenant,other,cashier])
    expect(await read()).toEqual([expect.objectContaining({state:'released',active_device_cap:null}),expect.objectContaining({state:'released',active_device_cap:null})])
  }finally{await pg.close()}
},90000)

it('requires both grant revocation fields even without allocations',async()=>{
  const f=await commands()
  try {
    const args=[f.a.tenantId,f.grantId]
    for(const update of ["revoked_at=now(),revocation_reason='retired'","revoked_by=user_id"]){
      await expect(f.pg.query('update pos_offline_grants set '+update+' where tenant_id=$1 and id=$2',args))
        .rejects.toMatchObject({code:'23514',constraint:'offline_grant_revocation_pair'})
    }
  }finally{await f.pg.close()}
},90000)

import { PUT as issue } from '../pos/offline/devices/[deviceId]/credit/route'
import { POST as reconcile } from '../pos/offline/devices/[deviceId]/credit/reconcile/route'

it('bounds a generation by cross-branch posted debt, rejects replacement and requires a complete final sequence',async()=>{
  const {pg,a,a2,deviceId,grantId}=await commands()
  const customerId=crypto.randomUUID()
  const tenant=a.tenantId
  try {
    await pg.query("insert into customers(id,tenant_id,name,balance) values($1,$2,'Buyer',100)",[customerId,tenant])
    await pg.query(`with invoice as (insert into sales(tenant_id,branch_id,customer_id,invoice_no,total,subtotal)
      values($1,$2,$3,'A2-private',15,15) returning id)
      insert into payments(tenant_id,branch_id,sale_id,amount,method) select $1,$2,id,3,'card' from invoice`,[tenant,a2.branchId,customerId])
    const allocate=(amount:string,key=crypto.randomUUID(),settingsRevision='0')=>call(issue,{
      grantId,currency:'KWD',settingsRevision,allocations:[{customerId,amount}],reason:'Dinner service',
    },{deviceId},key)
    expect((await allocate('1.000')).status).toBe(409)
    await pg.query('update customers set credit_limit=20 where tenant_id=$1 and id=$2',[tenant,customerId])
    expect((await allocate('8.001')).status).toBe(409)
    expect((await allocate('8.000',crypto.randomUUID(),'1')).status).toBe(409)
    const key=crypto.randomUUID()
    const result=await (await allocate('8.000',key.toUpperCase() as typeof key)).json()
    expect(result).toMatchObject({deviceCap:'50.000',allocations:[{customerId,customerCap:'8.000',amount:'8.000'}]})
    expect(await (await allocate('8.000',key)).json()).toEqual(result)
    expect((await allocate('1.000')).status).toBe(409)
    const close=(finalSequence:string,decisionId=crypto.randomUUID())=>call(reconcile,{
      generationId:result.generationId,expectedState:'active',finalSequence,confirmedActions:[],decisionId,reason:'Unused allowance confirmed',
    },{deviceId},decisionId)
    expect((await close('1')).status).toBe(409)
    // The register retries one decision under one Idempotency-Key (its decisionId)
    // with a refreshed finalSequence; the stored 409 must not be replayed.
    const decision=crypto.randomUUID()
    expect((await close('1',decision)).status).toBe(409)
    const closed=await (await close('0',decision)).json()
    expect(closed).toMatchObject({state:'released',released:'8.000',consumed:'0.000'})
    expect(await (await close('0',decision)).json()).toEqual(closed)
    expect((await pg.query('select decision_id,outcome,amount from pos_offline_credit_decisions where tenant_id=$1 order by outcome',[tenant])).rows)
      .toEqual([{decision_id:'assign:'+key+':'+customerId,outcome:'assigned',amount:'8.000'},
        {decision_id:'release:'+decision+':'+customerId,outcome:'released',amount:'8.000'}])
    expect((await pg.query('select active_generation_id from pos_offline_devices where tenant_id=$1 and id=$2',[tenant,deviceId])).rows).toEqual([{active_generation_id:null}])
    expect((await allocate('1.000')).status).toBe(200)
  }finally{await pg.close()}
},90000)

import { POST as snapshot } from '../pos/offline/snapshot/route'
import {withAuthTenantTransaction} from '@/lib/db/with-auth-tenant'
import {sql} from 'drizzle-orm'
import {creditCapacity} from '@/lib/customers/credit-limit'
it('replaces the original reservation once with an unpaid invoice at the limit',async()=>{
  const f=await commands()
  const {pg,a,deviceId,grantId}=f
  const customerId=crypto.randomUUID()
  try{
    await pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',2.500)",[a.tenantId,customerId])
    await pg.query("insert into loyalty_programs(tenant_id,name,collection_factor,conversion_factor,status) values($1,'Rewards',100,0.01,'active')",[a.tenantId])
    await pg.query("insert into loyalty_tiers(tenant_id,tier,name,min_points,earn_rate,redeem_rate,is_active) values($1,'bronze','Bronze',0,0.29,1,true)",[a.tenantId])
    const allocation=await (await call(issue,{currency:'KWD',settingsRevision:'0',grantId,reason:'Dinner service',
      allocations:[{customerId,amount:'2.500'}]},{deviceId})).json()
    const fresh=await (await call(snapshot,{deviceId,grantId,grant:f.token,openingId:f.scope.openingId,
      ...await prove(f.key,{deviceId,purpose:'prepare'})})).json()
    expect(fresh.content.credit.generationId).toBe(allocation.generationId)
    await pg.query('update customers set credit_limit=2.499 where tenant_id=$1 and id=$2',[a.tenantId,customerId])
    const reduced=await (await call(snapshot,{deviceId,grantId,grant:f.token,openingId:f.scope.openingId,
      ...await prove(f.key,{deviceId,purpose:'prepare'})})).json()
    expect(reduced.content.credit).toBeUndefined()
    // The earlier authorized receipt remains payable from its original assignment.
    const {order,body,common}=await cashBill(f)
    await pg.query('update restaurant_orders set customer_id=$1 where tenant_id=$2 and id=$3',[customerId,a.tenantId,order.id])
    const cmd=f.make(2,{...common,snapshotId:fresh.snapshotId,evidence:{manifest:fresh.manifest,prices:fresh.content.prices},
      origin:'online',operation:'sale.create',body:{...body,
      generationId:allocation.generationId,allocationId:allocation.allocations[0].allocationId,
      cashRetained:'0.000',cashTendered:'0.000',change:'0.000',
      request:{...body.request,customerId,payments:[{method:'credit',amount:'2.500'}]}}})
    const response=await attempt(cmd)
    expect([response.status,await response.json()]).toEqual([200,expect.objectContaining({id:expect.any(String)})])
    expect((await attempt(cmd)).ok).toBe(true)
    expect((await pg.query('select total,paid_amount from sales where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual([{total:'2.500',paid_amount:'0.000'}])
    expect((await pg.query('select consumed_amount from pos_offline_credit_allocations where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual([{consumed_amount:'2.500'}])
    await withAuthTenantTransaction(async (_session,tx)=>{
      await tx.execute(sql`update customers set credit_limit=10 where tenant_id=${a.tenantId} and id=${customerId}`)
      expect(await creditCapacity(tx,{tenantId:a.tenantId,customerId,currency:'KWD',limit:'10.000',increase:'1.000',mode:'sale'})).toMatchObject({reserved:'0.000'})
      expect(await creditCapacity(tx,{tenantId:a.tenantId,customerId,currency:'KWD',limit:'10.000',increase:'1.000',mode:'allocation'})).toBeNull()
    })
    const release=(confirmedActions:string[],decisionId=crypto.randomUUID())=>call(reconcile,{
      generationId:allocation.generationId,expectedState:'active',finalSequence:'2',confirmedActions,decisionId,
      reason:'Verified original sale',
    },{deviceId},decisionId)
    expect((await release([])).status).toBe(409)
    expect((await release([crypto.randomUUID()])).status).toBe(409)
    const decisionId=crypto.randomUUID()
    const complete=await (await release([cmd.actionId],decisionId)).json()
    expect(complete).toMatchObject({consumed:'2.500',released:'0.000',unresolved:'0.000'})
    expect(await (await release([cmd.actionId],decisionId)).json()).toEqual(complete)
    expect((await pg.query('select type,points from loyalty_transactions where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual([{type:'earn',points:72}])
  }finally{await pg.close()}
},90000)

it('earns once on a linked cash bill without redeeming offline',async()=>{
  const f=await commands()
  const {pg,a}=f
  const customerId=crypto.randomUUID()
  try{
    await pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',2.500)",[a.tenantId,customerId])
    await pg.query("insert into loyalty_programs(tenant_id,name,collection_factor,conversion_factor,status) values($1,'Rewards',100,0.01,'active')",[a.tenantId])
    await pg.query("insert into loyalty_tiers(tenant_id,tier,name,min_points,earn_rate,redeem_rate,is_active) values($1,'bronze','Bronze',0,0.29,1,true)",[a.tenantId])
    const {order,body,common}=await cashBill(f)
    await pg.query('update restaurant_orders set customer_id=$1 where tenant_id=$2 and id=$3',[customerId,a.tenantId,order.id])
    const cmd=f.make(2,{...common,origin:'online',operation:'sale.create',body:{...body,request:{...body.request,customerId}}})
    expect((await attempt(cmd)).ok).toBe(true)
    expect((await attempt(cmd)).ok).toBe(true)
    expect((await pg.query('select type,points from loyalty_transactions where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual([{type:'earn',points:72}])
  }finally{await pg.close()}
},90000)

it('holds expired A1 exposure against A2 and requires an authorized successor for final release',async()=>{
  const f=await commands()
  const {pg,a,deviceId,grantId}=f
  try{
    const other=await commandsFor({...f,a1:f.a2,openings:[f.openings[2]]},'1.250',f.server)
    const customerId=crypto.randomUUID()
    await pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Company buyer',100)",[a.tenantId,customerId])
    const allocate=(id:string,grant:string,amount:string)=>call(issue,{
      grantId:grant,currency:'KWD',settingsRevision:'0',allocations:[{customerId,amount}],reason:'Dinner service',
    },{deviceId:id})
    expect(await (await allocate(deviceId,grantId,'50.001')).json()).toMatchObject({error:'DEVICE_CAP_EXCEEDED'})
    expect((await allocate(deviceId,grantId,'5.0001')).status).toBe(422)
    expect((await allocate(deviceId,other.grantId,'5.000')).status).toBe(409)
    const issued=await (await allocate(deviceId,grantId,'6.000')).json()
    expect(issued.generationId).toBeTruthy()
    await pg.query("update pos_offline_grants set issued_at=now()-interval '25 hours',expires_at=now()-interval '1 hour' where tenant_id=$1 and id=$2",[a.tenantId,grantId])
    expect((await allocate(other.deviceId,other.grantId,'4.001')).status).toBe(409)
    expect((await allocate(other.deviceId,other.grantId,'4.000')).status).toBe(200)
    const decisionId=crypto.randomUUID()
    const release=()=>call(reconcile,{generationId:issued.generationId,expectedState:'active',confirmedActions:[],
      finalSequence:'0',decisionId,reason:'Unused allowance confirmed'},{deviceId},decisionId)
    login(f.colleague,a.tenantId,'cashier')
    expect((await release()).status).toBe(403)
    login(f.colleague,a.tenantId,'owner')
    expect(await (await release()).json()).toMatchObject({released:'6.000',state:'released'})
    expect((await pg.query("select actor_id from pos_offline_credit_decisions where tenant_id=$1 and device_id=$2 and outcome='released'",[a.tenantId,deviceId])).rows)
      .toEqual([{actor_id:f.colleague}])
  }finally{await pg.close()}
},90000)

it('includes active bill buyers only in their own branch without extending credit',async()=>{
  const f=await commands()
  const {pg,a,a1,a2,deviceId,grantId}=f
  try{
    const ids=[crypto.randomUUID(),crypto.randomUUID()]
    for(const [i,branch] of [a1,a2].entries()){
      await pg.query("insert into customers(tenant_id,id,name,tax_exempt) values($1,$2,'Exempt',true)",[a.tenantId,ids[i]])
      await pg.query('update restaurant_orders set customer_id=$3 where tenant_id=$1 and id=$2',[a.tenantId,branch.order.id,ids[i]])
    }
    const {content}=await (await call(snapshot,{deviceId,grantId,grant:f.token,openingId:f.scope.openingId,
      ...await prove(f.key,{deviceId,purpose:'prepare'})})).json()
    expect(content.customers).toContainEqual({id:ids[0],name:'Exempt',taxExempt:true})
    expect(content.customers).not.toContainEqual(expect.objectContaining({id:ids[1]}))
    expect(content.credit).toBeUndefined()
  }finally{await pg.close()}
},90000)

import { closeRequest } from '@/lib/db/test-support/shift-checkout'
import { POST as closeShift } from '../pos-opening-entries/[id]/close/route'
import { creditReview } from '@/lib/db/test-support/offline-credit-review'
import { POST as reject } from '../pos/offline/reviews/[reviewId]/reject/route'
import { GET as reviews } from '../pos/offline/reviews/route'
import { POST as approve } from '../pos/offline/reviews/[reviewId]/approve/route'

it('consumes a restored credit sale once through open conflict approval and reconciliation',async()=>{
  const f=await commands()
  const {pg,deviceId,scope:{tenantId,openingId}}=f
  try{
    const {cmd,allocation,restoreBuyer,params,decision}=await creditReview(f,'conflict')
    const allocationId=allocation.allocations[0].allocationId
    expect(allocationId).toEqual(expect.any(String))
    await restoreBuyer()
    const response=await call(approve,decision,params)
    expect(response.status).toBe(200)
    expect(await (await call(approve,decision,params)).json()).toEqual(await response.json())
    expect((await pg.query('select state,sale_id,allocation_id from pos_offline_actions where tenant_id=$1 and id=$2',
      [tenantId,cmd.actionId])).rows).toEqual([{state:'confirmed',sale_id:expect.any(String),allocation_id:allocationId}])
    expect((await pg.query('select decision_id,amount from pos_offline_credit_decisions where tenant_id=$1 and allocation_id=$2 and decision_id=$3',
      [tenantId,allocationId,'consume:'+cmd.actionId])).rows).toEqual([{decision_id:'consume:'+cmd.actionId,amount:'2.500'}])
    expect((await closeShift(closeRequest(openingId,'100.000'),{params:Promise.resolve({id:openingId})})).status).toBe(200)
    const closed=await call(reconcile,{generationId:allocation.generationId,expectedState:'active',
      finalSequence:cmd.deviceSequence,confirmedActions:[cmd.actionId],decisionId:crypto.randomUUID(),reason:'Verified credit sale'},{deviceId})
    expect(closed.status).toBe(200)
    expect(await closed.json()).toMatchObject({consumed:'2.500',released:'0.000'})
  }finally{await pg.close()}
},90000)

it('returns CREDIT_MISMATCH from settlement when the reserved allocation cannot be consumed',async()=>{
  const f=await commands()
  const {pg,scope:{tenantId}}=f
  try{
    const {order,allocation,restoreBuyer,params,decision}=await creditReview(f,'conflict')
    const allocationId=allocation.allocations[0].allocationId
    await restoreBuyer()
    // The allowance is already spent, so consuming this sale would overdraw it.
    await pg.query('update pos_offline_credit_allocations set consumed_amount=assigned_amount where tenant_id=$1 and id=$2',
      [tenantId,allocationId])
    const response=await call(approve,decision,params)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({error:'CREDIT_MISMATCH',code:'CREDIT_MISMATCH'})
    expect((await pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2',
      [tenantId,order.id])).rows).toEqual([])
  }finally{await pg.close()}
},90000)

it.each(['conflict','missing-parent'] as const)('offers only rejection before and after closing for %s with rejected or missing parent',async kind=>{
  const f=await commands()
  const {pg,scope:{tenantId,branchId,openingId}}=f
  try{
    const {cmd,order}=await creditReview(f,kind)
    const lookup=async()=>{
      const response=await reviews(new Request('https://kitchen-a.test/api/pos/offline/reviews?branchId='+branchId,{headers:{host:'kitchen-a.test'}}))
      const [row]=(await response.json()).results
      expect(row.actionId).toBe(cmd.actionId)
      return row
    }
    if(kind==='conflict'){
      await pg.query('update restaurant_orders set pending_offline_action_id=null where tenant_id=$1 and id=$2',[tenantId,order.id])
      expect((await lookup()).decisions).toEqual(['reject'])
      await pg.query('update restaurant_orders set pending_offline_action_id=$3 where tenant_id=$1 and id=$2',[tenantId,order.id,cmd.actionId])
      await pg.query("update pos_offline_actions set reason_code='PARENT_REJECTED' where tenant_id=$1 and id=$2",[tenantId,cmd.actionId])
    }
    expect(await lookup()).toMatchObject({restaurantOrderId:order.id,decisions:['reject']})
    await pg.query(`insert into pos_closing_entries(tenant_id,branch_id,opening_entry_id,entry_number,pos_profile_id,user_id,opening_time,status)
      select tenant_id,branch_id,id,'Late credit',pos_profile_id,user_id,opening_time,'submitted'
      from pos_opening_entries where tenant_id=$1 and id=$2`,[tenantId,openingId])
    expect(await lookup()).toMatchObject({closingEntryId:expect.any(String),decisions:['reject']})
    if(kind==='conflict'){
      await pg.query("update pos_offline_actions set reason_code='SHIFT_CLOSED' where tenant_id=$1 and id=$2",[tenantId,cmd.actionId])
      expect((await lookup()).decisions).toEqual(['reject','reconcile_late_sale'])
    }
  }finally{await pg.close()}
},90000)

it.each(['conflict','device','grant','stock','paid'] as const)('resolves open credit after %s without consuming or releasing twice',async kind=>{
  const f=await commands()
  const {pg,deviceId,scope:{tenantId,branchId}}=f
  try{
    const {cmd,order,allocation,params,decision,originalSale,resetDevice}=await creditReview(f,kind)
    const id=f.scope.openingId
    const finish=()=>closeShift(closeRequest(id,originalSale?'102.500':'100.000'),{params:Promise.resolve({id})})
    expect(await (await finish()).json()).toMatchObject({code:'OFFLINE_MONEY_PENDING'})
    const revoked=kind==='device'||kind==='grant'
    const list=await reviews(new Request('https://kitchen-a.test/api/pos/offline/reviews?branchId='+branchId,{headers:{host:'kitchen-a.test'}}))
    const [row]=(await list.json()).results
    expect(row.decisions).toEqual(revoked||originalSale?['reject']:['reject','approve'])
    expect((await call(reject,{...decision,chainDigest:'0'.repeat(64)},params)).status).toBe(409)
    const result=await (await call(reject,decision,params)).json()
    expect(result).toMatchObject({state:'resolved',remainingAmount:'0.000'})
    expect(await (await call(reject,decision,params)).json()).toEqual(result)
    expect((await pg.query('select state,sale_id from pos_offline_actions where tenant_id=$1 and id=$2',[tenantId,cmd.actionId])).rows)
      .toEqual([{state:'resolved',sale_id:null}])
    expect((await pg.query('select pending_offline_action_id,sale_id from restaurant_orders where tenant_id=$1 and id=$2',[tenantId,order.id])).rows)
      .toEqual([{pending_offline_action_id:null,sale_id:originalSale}])
    expect((await pg.query("select amount,reason from pos_offline_credit_decisions where tenant_id=$1 and decision_id=$2",
      [tenantId,'reject:'+cmd.actionId])).rows).toEqual([{amount:'0.000',reason:decision.reason}])
    expect((await finish()).status).toBe(200)
    if(kind==='device')expect((await resetDevice!()).status).toBe(200)
    if(revoked){
      const stale=await call(reconcile,{generationId:allocation.generationId,expectedState:'active',
        finalSequence:cmd.deviceSequence,confirmedActions:[cmd.actionId],decisionId:crypto.randomUUID(),reason:'Already retired'},{deviceId})
      expect(stale.status).toBe(kind==='device'?403:409)
    }
    if(!revoked){
      const close=(confirmedActions:string[])=>call(reconcile,{generationId:allocation.generationId,expectedState:'active',
        finalSequence:cmd.deviceSequence,confirmedActions,decisionId:crypto.randomUUID(),reason:'Reviewed register'},{deviceId})
      expect((await close([])).status).toBe(409)
      expect(await (await close([cmd.actionId])).json()).toMatchObject({released:'2.500',consumed:'0.000'})
    }
    expect((await pg.query('select consumed_amount,released_amount from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',
      [tenantId,deviceId])).rows).toEqual([{consumed_amount:'0.000',released_amount:'2.500'}])
  }finally{await pg.close()}
},90000)

it('refuses foreign customers and devices during credit issue and reconciliation',async()=>{
  const {pg,a,b,deviceId,openings}=await commands()
  const customerId=crypto.randomUUID(),foreignDevice=crypto.randomUUID()
  try{
    await pg.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Foreign',10)",[b.tenantId,customerId])
    await pg.query(`insert into pos_offline_devices(id,tenant_id,activity_id,branch_id,pos_profile_id,label,receipt_prefix,public_key,key_thumbprint,enrolled_by)
      select $3,o.tenant_id,b.activity_id,b.id,o.pos_profile_id,'Foreign','DEADBEEF','{}',repeat('a',64),o.user_id
      from pos_opening_entries o join branches b on b.tenant_id=$1 and b.id=o.branch_id where o.tenant_id=$1 and o.id=$2`,
      [b.tenantId,openings[3].id,foreignDevice])
    const assign=(id:string)=>call(issue,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',
      allocations:[{customerId,amount:'1.000'}]},{deviceId:id})
    expect((await assign(deviceId)).status).toBe(409)
    expect((await assign(foreignDevice)).status).toBe(404)
    expect((await call(reconcile,{generationId:crypto.randomUUID(),expectedState:'active',finalSequence:'0',
      confirmedActions:[],decisionId:crypto.randomUUID(),reason:'Register checked'},{deviceId:foreignDevice})).status).toBe(404)
    for(const tenant of [a,b])expect((await pg.query('select id from pos_offline_credit_decisions where tenant_id=$1',[tenant.tenantId])).rows).toEqual([])
  }finally{await pg.close()}
},90000)

it.each(['archived','missing'])('intentionally prevents customer enumeration by returning the same conflict for a %s buyer',async state=>{
  const {pg,a,deviceId,grantId,cashier}=await commands()
  try{
    const customerId=crypto.randomUUID()
    if(state==='archived'){
      await pg.query("insert into customers(tenant_id,id,name,credit_limit,archived_at,archived_by) values($1,$2,'Former buyer',100,now(),$3)",[a.tenantId,customerId,cashier])
    }
    const response=await call(issue,{grantId,currency:'KWD',settingsRevision:'0',
      allocations:[{customerId,amount:'1.000'}],reason:'Dinner service'},{deviceId})
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({error:'CUSTOMER_ARCHIVED'})
    expect((await pg.query('select id from pos_offline_credit_allocations where device_id=$1',[deviceId])).rows).toEqual([])
  }finally{await pg.close()}
},90000)
