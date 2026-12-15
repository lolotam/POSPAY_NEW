/** @jest-environment node */
import { NextRequest } from 'next/server'
import { commands } from '@/lib/db/test-support/offline-commands'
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
