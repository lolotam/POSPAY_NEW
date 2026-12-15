/** @jest-environment node */
import { NextRequest } from 'next/server'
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
    const version=async()=> (await pg.query<{updated_at:Date}>('select updated_at from restaurant_orders where tenant_id=$1 and id=$2',[a.tenantId,orderId])).rows[0].updated_at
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
      expect((await removeCustomer(request,{params:Promise.resolve({id:customerId})})).status).toBe(400)
      await pg.query('update vehicles set customer_id=null where tenant_id=$1 and customer_id=$2',[tenant,customerId])
      const res=await removeCustomer(request,{params:Promise.resolve({id:customerId})})
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({success:true,archived:true})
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
    const result=await (await allocate('8.000',key)).json()
    expect(result).toMatchObject({deviceCap:'50.000',allocations:[{customerId,customerCap:'8.000',amount:'8.000'}]})
    expect(await (await allocate('8.000',key)).json()).toEqual(result)
    expect((await allocate('1.000')).status).toBe(409)
    const close=(finalSequence:string,decisionId=crypto.randomUUID())=>call(reconcile,{
      generationId:result.generationId,expectedState:'active',finalSequence,confirmedActions:[],decisionId,reason:'Unused allowance confirmed',
    },{deviceId},decisionId)
    expect((await close('1')).status).toBe(409)
    const decision=crypto.randomUUID()
    const closed=await (await close('0',decision)).json()
    expect(closed).toMatchObject({state:'released',released:'8.000',consumed:'0.000'})
    expect(await (await close('0',decision)).json()).toEqual(closed)
    expect((await pg.query('select active_generation_id from pos_offline_devices where tenant_id=$1 and id=$2',[tenant,deviceId])).rows).toEqual([{active_generation_id:null}])
  }finally{await pg.close()}
},90000)

import { PUT as issueCredit } from '../pos/offline/devices/[deviceId]/credit/route'
import { POST as reconcileCredit } from '../pos/offline/devices/[deviceId]/credit/reconcile/route'

it('bounds assignments, refuses replacement and reconciles a final sequence exactly once',async()=>{
  const {a,deviceId,pg}=await commands()
  const customerId=crypto.randomUUID()
  const params={deviceId}
  const key=crypto.randomUUID()
  const assign=(amount:string,settingsRevision='0',id=crypto.randomUUID())=>call(issueCredit,{
    currency:'KWD',settingsRevision,allocations:[{customerId,amount}],reason:'Dinner service',
  },params,id)
  try{
    await pg.query("insert into customers(tenant_id,id,name,balance) values($1,$2,'Buyer',90)",[a.tenantId,customerId])
    expect((await assign('1.000')).status).toBe(409)
    await pg.query('update customers set credit_limit=5 where tenant_id=$1 and id=$2',[a.tenantId,customerId])
    expect((await assign('5.001')).status).toBe(409)
    expect((await assign('5.000','1')).status).toBe(409)
    const issued=await assign('5.000','0',key)
    expect(issued.status).toBe(200)
    const body=await issued.json()
    expect(body.allocations[0]).toMatchObject({customerId,customerCap:'5.000'})
    expect(await (await assign('5.000','0',key)).json()).toEqual(body)
    expect((await assign('1.000')).status).toBe(409)
    const decisionId=crypto.randomUUID()
    const close=(finalSequence:string)=>call(reconcileCredit,{generationId:body.generationId,expectedState:'active',
      finalSequence,confirmedActions:[],decisionId,reason:'Register checked'},params,decisionId)
    expect((await close('1')).status).toBe(409)
    expect((await close('0')).status).toBe(200)
    expect((await close('0')).status).toBe(200)
    expect((await pg.query('select outcome,amount from pos_offline_credit_decisions where tenant_id=$1 order by outcome',[a.tenantId])).rows)
      .toEqual([{outcome:'assigned',amount:'5.000'},{outcome:'released',amount:'5.000'}])
    expect((await assign('1.000')).status).toBe(200)
  }finally{await pg.close()}
},90000)

import { POST as snapshot } from '../pos/offline/snapshot/route'
import { cashBill, attempt } from '@/lib/db/test-support/offline-cash'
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
    expect([response.status,await response.json()]).toEqual([expect.any(Number),expect.objectContaining({id:expect.any(String)})])
    expect((await attempt(cmd)).ok).toBe(true)
    expect((await pg.query('select total,paid_amount from sales where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual([{total:'2.500',paid_amount:'0.000'}])
    expect((await pg.query('select consumed_amount from pos_offline_credit_allocations where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual([{consumed_amount:'2.500'}])
    await withAuthTenantTransaction(async (_session,tx)=>{
      await tx.execute(sql`update customers set credit_limit=10 where tenant_id=${a.tenantId} and id=${customerId}`)
      expect(await creditCapacity(tx,a.tenantId,customerId,'KWD','10.000','1.000','sale')).toMatchObject({reserved:'0.000'})
      expect(await creditCapacity(tx,a.tenantId,customerId,'KWD','10.000','1.000','allocation')).toBeNull()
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
