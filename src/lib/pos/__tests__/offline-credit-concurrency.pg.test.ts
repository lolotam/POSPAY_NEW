/** @jest-environment node */
import { NextRequest } from 'next/server'
import { describeIf, isolatedPostgresRaces, fixture, mockPool, expectLocked } from '@/lib/db/test-support/offline-postgres'

import { call, origin } from '@/lib/db/test-support/offline-fixture'
import { PUT } from '@/app/api/pos/offline/settings/route'
import { POST as revoke } from '@/app/api/pos/offline/devices/[deviceId]/revoke/route'
import { DELETE as removeCustomer } from '@/app/api/customers/[id]/route'
import { PUT as changeOrder } from '@/app/api/restaurant-orders/[id]/route'

const {race}=isolatedPostgresRaces()

async function buyerWithAllocation(){
  const {a,deviceId,grantId}=fixture
  const customerId=crypto.randomUUID()
  const client=await mockPool.connect()
  try{
    await client.query('begin')
    await client.query("insert into customers(tenant_id,id,name) values($1,$2,'Archive')",[a.tenantId,customerId])
    await client.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',[a.tenantId,deviceId])
    await client.query(`insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
      select tenant_id,branch_id,id,active_generation_id,$3,$4,0,'KWD',5,8,5,enrolled_by from pos_offline_devices where tenant_id=$1 and id=$2`,
      [a.tenantId,deviceId,grantId,customerId])
    await client.query('update pos_offline_credit_allocations set consumed_amount=2 where tenant_id=$1 and device_id=$2',[a.tenantId,deviceId])
    await client.query('commit')
  }finally{await client.query('rollback');client.release()}
  const customer=()=>removeCustomer(new NextRequest(origin+'/api/customers/'+customerId,{
    method:'DELETE',headers:{host:new URL(origin).host},
  }),{params:Promise.resolve({id:customerId})})
  return {customerId,customer}
}

// The production BEFORE INSERT trigger takes the device lock. The deferred
// constraint must see the winner's committed assignment when the loser commits.
describeIf('PostgreSQL offline device ceiling',()=>{
  it('locks the settings revision before simultaneous cap changes',async()=>{
    const f=fixture
    const lock=/from "tenants"[\s\S]*for update/i
    const host=new URL(origin).host
    const update=(customerCap:string)=>PUT(new NextRequest('https://'+host+'/api/pos/offline/settings',{
      method:'PUT',headers:{host,origin:'https://'+host,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
      body:JSON.stringify({expectedRevision:'0',currency:'KWD',reason:'Review ceiling',credit:{customerCap,deviceCap:'8.000'}}),
    }))
    const replies=await race(lock,()=>update('4.000'),()=>update('5.000'),{
      waiting:lock,
      verify:async()=>{
        await expect(mockPool.query('select id from tenants where id=$1 for update nowait',[f.a.tenantId])).rejects.toMatchObject({code:'55P03'})
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    expect((await mockPool.query("select value from settings where tenant_id=$1 and key='pos_offline_customer_cap'",[f.a.tenantId])).rows)
      .toEqual([{value:'4.000'}])
  },60000)
  it('serializes different customers sharing one frozen generation',async()=>{
    const params=[fixture.a.tenantId,fixture.deviceId]
    const buyers=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()]
    for(const id of buyers)await mockPool.query("insert into customers(tenant_id,id,name) values($1,$2,'Generation buyer')",[params[0],id])
    const begin=async(client:import('pg').PoolClient)=>{
      await client.query('begin')
      await client.query('set local role app_user')
      await client.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",[params[0],fixture.a1.branchId])
      expect((await client.query("select current_user as actor,row_security_active('pos_offline_credit_allocations') as active")).rows)
        .toEqual([{actor:'app_user',active:true}])
    }
    const insert=`insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
      select tenant_id,branch_id,id,active_generation_id,$4,$3,0,'KWD',5,8,3,enrolled_by
      from pos_offline_devices where tenant_id=$1 and id=$2`
    const first=await mockPool.connect()
    try {
      await begin(first)
      await first.query('update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=8 where tenant_id=$1 and id=$2',params)
      expect((await first.query(insert,[...params,buyers[0],fixture.grantId])).rowCount).toBe(1)
      await first.query('commit')
      await begin(first)
      expect((await first.query(insert,[...params,buyers[1],fixture.grantId])).rowCount).toBe(1)
      await expectLocked('pos_offline_devices',params[0],params[1])
      const second=await mockPool.connect()
      try {
        await begin(second)
        const pid=(await second.query('select pg_backend_pid() pid')).rows[0].pid
        const loser=second.query(insert,[...params,buyers[2],fixture.grantId]).then(async result=>{
          expect(result.rowCount).toBe(1)
          await second.query('commit')
          return null
        }).catch(error=>error)
        const deadline=Date.now()+5000
        let waiting=false
        while(!waiting&&Date.now()<deadline){
          waiting=(await first.query('select pg_backend_pid()=any(pg_blocking_pids($1)) waiting',[pid])).rows[0].waiting
          if(!waiting)await new Promise(resolve=>setTimeout(resolve,25))
        }
        await first.query('commit')
        expect(await loser).toMatchObject({code:'23514'})
        expect(waiting).toBe(true)
        expect((await first.query('select sum(assigned_amount)::text as total from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',params)).rows).toEqual([{total:'6.000'}])
      } finally {await second.query('rollback');second.release()}
    } finally {await first.query('rollback');first.release()}
  },60000)
})

describeIf('PostgreSQL allocation archival',()=>{
  it('keeps a newly linked buyer active while customer archival waits for the order header',async()=>{
    const {a,a1}=fixture
    const {customerId,customer}=await buyerWithAllocation()
    const id=a1.order.id
    // Use the client's server-issued version. Raw pg interprets a timestamp
    // without time zone in the runner's local zone, unlike Drizzle.
    const order=fixture.content.bills.find((bill:{id:string})=>bill.id===id)
    expect(order?.updatedAt).toEqual(expect.any(String))
    const link=()=>changeOrder(new NextRequest(origin+'/api/restaurant-orders/'+id,{
      method:'PUT',headers:{host:new URL(origin).host,'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
      body:JSON.stringify({customerId,expectedUpdatedAt:order.updatedAt}),
    }),{params:Promise.resolve({id})})
    // Pause after pricing reads eligibility but before UPDATE can take an implicit FK lock.
    const replies=await race(/"tax_exempt" from "customers"/i,link,customer,{
      waiting:/from "customers"[^;]*for update/i,
      verify:async()=>{
        await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait',[a.tenantId,customerId]))
          .rejects.toMatchObject({code:'55P03'})
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    expect(await replies[1].json()).toMatchObject({code:'CUSTOMER_OPEN_ORDER'})
  },60000)

  for(const first of ['customer','device']){
    describe(first+' first',()=>{
      it('serializes both production removals at the issuing device and releases exactly once',async()=>{
        const {a,deviceId,cashier}=fixture
        const {customerId,customer}=await buyerWithAllocation()
        const device=()=>call(revoke,{expectedGrantVersion:1,reason:'Removed'},{deviceId})
        const lock=/from "pos_offline_devices"[\s\S]*for no key update/i
        const replies=await race(lock,first==='customer'?customer:device,first==='device'?customer:device,{
          waiting:lock,verify:()=>expectLocked('pos_offline_devices',a.tenantId,deviceId),
        })
        expect(replies.map(r=>r.status)).toEqual([200,200])
        expect((await mockPool.query('select state,consumed_amount,released_amount,archived_by from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',[a.tenantId,deviceId])).rows)
          .toEqual([{state:'released',consumed_amount:'2.000',released_amount:'3.000',archived_by:cashier}])
        expect((await device()).status).toBe(409)
        await expect(mockPool.query('delete from customers where tenant_id=$1 and id=$2',[a.tenantId,customerId]))
          .rejects.toMatchObject({constraint:'offline_credit_customer_fk'})
      },60000)
    })
  }
})

import { commandsFor } from '@/lib/db/test-support/offline-commands'
import { PUT as issueCredit } from '@/app/api/pos/offline/devices/[deviceId]/credit/route'
import { POST as sell } from '@/app/api/sales/route'
import { errorContractHeaders } from '@/lib/errors/contract'

describeIf('R3-OFFLINE-RESERVATIONS',()=>{
  it.each([false,true])('serializes A1/A2 reservations, second branch first %s',async reverse=>{
    const f=fixture
    const other=await commandsFor({...f,a1:f.a2,openings:[f.openings[2]]},'1.250',f.server)
    const customerId=crypto.randomUUID()
    await mockPool.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Shared',8)",[f.a.tenantId,customerId])
    const allocate=(deviceId:string)=>()=>call(issueCredit,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',
      allocations:[{customerId,amount:'5.000'}]},{deviceId})
    const [first,second]=reverse?[other,f]:[f,other]
    const lock=/from "customers"[\s\S]*for update/i
    const replies=await race(lock,allocate(first.deviceId),allocate(second.deviceId),{
      waiting:lock,verify:async()=>{
        await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait',
          [f.a.tenantId,customerId])).rejects.toMatchObject({code:'55P03'})
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    expect((await mockPool.query('select device_id,assigned_amount from pos_offline_credit_allocations where tenant_id=$1 and customer_id=$2',
      [f.a.tenantId,customerId])).rows).toEqual([{device_id:first.deviceId,assigned_amount:'5.000'}])
  },60000)
  it.each(['sale','allocation'])('serializes a winning %s against the same buyer',async winner=>{
    const {a,deviceId,line,scope}=fixture
    const customerId=crypto.randomUUID()
    await mockPool.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',6.249)",[a.tenantId,customerId])
    await mockPool.query('update items set track_stock=false where tenant_id=$1 and id=$2',[a.tenantId,line.itemId])
    const sale=()=>sell(new NextRequest(origin+'/api/sales',{method:'POST',headers:{
      ...errorContractHeaders(),host:new URL(origin).host,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID(),
    },body:JSON.stringify({customerId,warehouseId:scope.warehouseId,posOpeningEntryId:scope.openingId,
      cartItems:[{itemId:line.itemId,name:'Hummus',quantity:1,unitPrice:'1.250',discount:0}],
      subtotal:'1.250',total:'1.250',discount:0,tax:0,payments:[{method:'credit',amount:'1.250'}]})}))
    const allocate=()=>call(issueCredit,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',
      allocations:[{customerId,amount:'5.000'}]},{deviceId})
    const lock=/from "customers"[\s\S]*for update/i
    const replies=await race(lock,winner==='sale'?sale:allocate,winner==='sale'?allocate:sale,{
      waiting:lock,verify:async()=>{
        await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait',
          [a.tenantId,customerId])).rejects.toMatchObject({code:'55P03'})
      },
    })
    expect(replies[0].ok).toBe(true)
    expect(replies[1].status).toBe(409)
    expect(await replies[1].json()).toMatchObject(winner==='sale'
      ? {error:'CREDIT_LIMIT_EXCEEDED'}
      : {code:'CREDIT_LIMIT_EXCEEDED'})
    expect((await mockPool.query(`select
      coalesce((select sum(total) from sales where tenant_id=$1 and customer_id=$2),0)
      + coalesce((select sum(assigned_amount-consumed_amount-released_amount) from pos_offline_credit_allocations
        where tenant_id=$1 and customer_id=$2),0) as exposure`,[a.tenantId,customerId])).rows)
      .toEqual([{exposure:winner==='sale'?'1.250':'5.000'}])
  },60000)
})
