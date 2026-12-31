/** @jest-environment node */
import { NextRequest } from 'next/server'
import { describeIf, isolatedPostgresRaces, fixture, mockPool, expectLocked } from '@/lib/db/test-support/offline-postgres'

import { call, origin } from '@/lib/db/test-support/offline-fixture'
import { PUT } from '@/app/api/pos/offline/settings/route'
import { POST as revoke } from '@/app/api/pos/offline/devices/[deviceId]/revoke/route'
import { DELETE as removeCustomer } from '@/app/api/customers/[id]/route'
import { PUT as changeOrder } from '@/app/api/restaurant-orders/[id]/route'

const {race,withoutLock}=isolatedPostgresRaces()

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
    const lock=/from "tenants"[\s\S]*for no key update/i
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
        const released=[{state:'released',consumed_amount:'2.000',released_amount:'3.000',archived_by:cashier}]
        const readAllocation=async()=> (await mockPool.query(
          'select state,consumed_amount,released_amount,archived_by from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',
          [a.tenantId,deviceId])).rows
        if(first==='customer'){
          expect(replies.map(r=>r.status)).toEqual([409,200])
          expect(await replies[0].json()).toMatchObject({code:'CUSTOMER_OPEN_ORDER'})
          expect(await readAllocation()).toEqual(released)
          expect((await mockPool.query('select archived_at from customers where tenant_id=$1 and id=$2',
            [a.tenantId,customerId])).rows).toEqual([{archived_at:null}])
          const retry=await customer()
          expect(retry.status).toBe(200)
          expect(retry.headers.get('Cache-Control')).toBe('private, no-store')
          expect(await retry.json()).toMatchObject({success:true,archived:true})
          expect((await mockPool.query(
            'select archived_by,archived_at is not null as archived from customers where tenant_id=$1 and id=$2',
            [a.tenantId,customerId])).rows).toEqual([{archived_by:cashier,archived:true}])
          expect(await readAllocation()).toEqual(released)
        }else{
          expect(replies.map(r=>r.status)).toEqual([200,200])
          expect((await mockPool.query('select state,consumed_amount,released_amount,archived_by from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',[a.tenantId,deviceId])).rows)
            .toEqual(released)
          expect((await mockPool.query('select archived_at is not null as archived from customers where tenant_id=$1 and id=$2',
            [a.tenantId,customerId])).rows).toEqual([{archived:true}])
        }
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

import { POST as collectPayment } from '@/app/api/sales/[id]/payments/route'
import { invalidateStorageCache } from '@/lib/db/storage-quota'
import { creditReview } from '@/lib/db/test-support/offline-credit-review'
import { POST as approve } from '@/app/api/pos/offline/reviews/[reviewId]/approve/route'
import { POST as reject } from '@/app/api/pos/offline/reviews/[reviewId]/reject/route'

describeIf('Credit decisions',()=>{
  it('exposes the order to a competing writer when the decision lock is removed',async()=>{
    const {decision,params,order}=await creditReview(fixture,'conflict')
    const response=await withoutLock(/from "restaurant_orders".*for update$/i,()=>call(reject,decision,params),async()=>{
      expect((await mockPool.query('select id from restaurant_orders where tenant_id=$1 and id=$2 for update nowait',
        [fixture.a.tenantId,order.id])).rowCount).toBe(1)
    })
    expect(response.status).toBe(200)
  },60000)
  it.each([true,false])('serializes competing credit decisions, approval first %s',async approving=>{
    const {decision,params,restoreBuyer,cmd,order}=await creditReview(fixture,'conflict')
    await restoreBuyer()
    const accept=()=>call(approve,decision,params)
    const decline=()=>call(reject,{...decision,decisionId:crypto.randomUUID()},params)
    const tenant=fixture.a.tenantId
    const replies=await race(/from "restaurant_orders".*for update/i,approving?accept:decline,approving?decline:accept,{
      verify:async()=>{
        await expectLocked('pos_offline_reviews',tenant,params.reviewId)
        await expectLocked('restaurant_orders',tenant,order.id)
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    expect((await mockPool.query('select state from pos_offline_actions where tenant_id=$1 and id=$2',[tenant,cmd.actionId])).rows)
      .toEqual([{state:approving?'confirmed':'resolved'}])
    expect((await mockPool.query('select consumed_amount from pos_offline_credit_allocations where tenant_id=$1 and device_id=$2',
      [tenant,fixture.deviceId])).rows).toEqual([{consumed_amount:approving?'2.500':'0.000'}])
  },60000)
})

import { POST as reconcile } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcile } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { POST as cancelJournal } from '@/app/api/accounting/journal-entries/[id]/cancel/route'
import { POST as invoiceOrder } from '@/app/api/sales-orders/[id]/create-invoice/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'

function post(path:string,body:object){
  return new NextRequest(origin+'/api/'+path,{method:'POST',headers:{...errorContractHeaders(),
    host:new URL(origin).host,'Content-Type':'application/json'},body:JSON.stringify(body)})
}

async function journalRace(){
  const {a,a1,cashier}=fixture
  const tenant=a.tenantId
  const [account,entry,item,first,second,customer]=Array.from({length:6},()=>crypto.randomUUID())
  await mockPool.query("insert into customers(tenant_id,id,name) values($1,$2,'Journal race customer')",[tenant,customer])
  await mockPool.query(`insert into chart_of_accounts(tenant_id,id,name,account_number,root_type,account_type)
    values($1,$2,'Receivable','1100','asset','receivable')`,[tenant,account])
  await mockPool.query(`insert into accounting_settings(tenant_id,default_receivable_account_id)
    values($1,$2) on conflict(tenant_id) do update
    set default_receivable_account_id=excluded.default_receivable_account_id`,[tenant,account])
  await mockPool.query(`insert into journal_entries(tenant_id,id,entry_number,posting_date,total_debit,total_credit,status,created_by)
    values($1,$2,'R3-JE',current_date,5,5,'submitted',$3)`,[tenant,entry,cashier])
  await mockPool.query(`insert into journal_entry_items(tenant_id,id,journal_entry_id,account_id,party_type,party_id,credit)
    values($1,$2,$3,$4,'customer',$5,5)`,[tenant,item,entry,account,customer])
  await mockPool.query(`insert into sales(tenant_id,branch_id,id,invoice_no,customer_id,total,subtotal)
    values($1,$2,$3,'R3-1',$5,5,5),($1,$2,$4,'R3-2',$5,5,5)`,[tenant,a1.branchId,first,second,customer])
  const target=crypto.randomUUID(),targetItem=crypto.randomUUID()
  await mockPool.query(`insert into journal_entries(tenant_id,id,entry_number,posting_date,total_debit,total_credit,status,created_by)
    values($1,$2,'R3-target',current_date,5,5,'submitted',$3)`,[tenant,target,cashier])
  await mockPool.query(`insert into journal_entry_items(tenant_id,id,journal_entry_id,account_id,party_type,party_id,debit)
    values($1,$2,$3,$4,'customer',$5,5)`,[tenant,targetItem,target,account,customer])
  const againstJournal=()=>reconcile(post('accounting/payment-reconciliation/reconcile',{
    allocations:[{referenceType:'journal_entry',referenceId:targetItem,sourceJeItemId:item,allocatedAmount:'5.000'}]}))
  const cancelTarget=()=>cancelJournal(post('accounting/journal-entries/'+target+'/cancel',{cancellationReason:'Duplicate'}),
    {params:Promise.resolve({id:target})})
  const apply=(referenceId:string)=>()=>reconcile(post('accounting/payment-reconciliation/reconcile',{
    allocations:[{referenceType:'sale',referenceId,sourceJeItemId:item,allocatedAmount:'5.000'}]}))
  const cancel=()=>cancelJournal(post('accounting/journal-entries/'+entry+'/cancel',{cancellationReason:'Duplicate'}),
    {params:Promise.resolve({id:entry})})
  const refs=async()=> (await mockPool.query('select id,reference_id from payment_entry_references where tenant_id=$1 and source_je_item_id=$2',[tenant,item])).rows
  const undo=async()=>{
    const [ref]=await refs()
    return ()=>unreconcile(post('accounting/payment-reconciliation/unreconcile',{paymentEntryReferenceIds:[ref.id]}))
  }
  const lock=/from "journal_entries"[\s\S]*for no key update$/i
  const probe=()=>mockPool.query('select id from journal_entries where tenant_id=$1 and id=$2 for update nowait',[tenant,entry])
  const verify=async()=>{await expect(probe()).rejects.toMatchObject({code:'55P03'})}
  const free=async()=>{expect((await probe()).rowCount).toBe(1)}
  const ledger=async()=> (await mockPool.query(
    `select party_id,against_voucher_id,amount::text as amount from payment_ledger
     where tenant_id=$1 and voucher_id=$2`,[tenant,entry])).rows
  return {againstJournal,cancelTarget,one:apply(first),two:apply(second),cancel,undo,refs,ledger,customer,first,second,lock,verify,free,target,targetItem,account}
}

describeIf('Journal allocations',()=>{
  it.each([true,false])('locks the target journal during allocation and reversal, reverse %s',async reverse=>{
    const j=await journalRace()
    const {a}=fixture
    const income=crypto.randomUUID(), fiscal=crypto.randomUUID()
    await mockPool.query("insert into chart_of_accounts(tenant_id,id,name,account_number,root_type,account_type) values($1,$2,'Income','4000','income','income_account')",
      [a.tenantId,income])
    await mockPool.query("insert into fiscal_years(tenant_id,id,name,start_date,end_date) values($1,$2,'Open',current_date-30,current_date+30)",
      [a.tenantId,fiscal])
    await mockPool.query("insert into journal_entry_items(tenant_id,journal_entry_id,account_id,credit) values($1,$2,$3,5)",
      [a.tenantId,j.target,income])
    await mockPool.query(`insert into gl_entries(tenant_id,account_id,posting_date,voucher_type,voucher_id,fiscal_year_id,party_type,party_id,debit,credit)
      values($1,$3,current_date,'journal_entry',$2,$5,'customer',$6,5,0),
            ($1,$4,current_date,'journal_entry',$2,$5,null,null,0,5)`,
      [a.tenantId,j.target,j.account,income,fiscal,j.customer])
    const targetGl=async()=> (await mockPool.query(
      'select account_id,debit,credit from gl_entries where tenant_id=$1 and voucher_type=$2 and voucher_id=$3 order by account_id,debit,credit',
      [a.tenantId,'journal_entry',j.target])).rows
    const startedWith=await targetGl()
    expect(startedWith).toHaveLength(2)

    if(reverse)expect((await j.againstJournal()).ok).toBe(true)
    const leader=reverse?await j.undo():j.againstJournal
    const replies=await race(j.lock,leader,j.cancelTarget,{waiting:j.lock,verify:j.verify})
    expect(replies.map(r=>r.status)).toEqual([200,reverse?200:409])
    const journal=await replies[1].json()
    const persisted=(await mockPool.query('select status from journal_entries where tenant_id=$1 and id=$2',[a.tenantId,j.target])).rows
    if(reverse){
      expect(journal).toMatchObject({status:'cancelled'})
      expect(persisted).toEqual([{status:'cancelled'}])
      const reversed=await targetGl()
      expect(reversed).toHaveLength(4)
      for(const row of startedWith)
        expect(reversed).toContainEqual({account_id:row.account_id,debit:row.credit,credit:row.debit})
      expect(await j.refs()).toEqual([])
      expect(await j.ledger()).toEqual([])
    }else{
      expect(journal).toMatchObject({code:'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS'})
      expect(persisted).toEqual([{status:'submitted'}])
      expect(await targetGl()).toEqual(startedWith)
      expect(await j.refs()).toEqual([{id:expect.any(String),reference_id:j.targetItem}])
      expect(await j.ledger()).toEqual([{party_id:j.customer,against_voucher_id:j.targetItem,amount:'-5.000'}])
    }
    expect(await (await j.againstJournal()).json()).toMatchObject({reconciled:0})
  },60000)
  it.each(['cancel','allocate','reverse'])('serializes %s against another invoice on the same journal',async kind=>{
    const j=await journalRace()
    if(kind==='reverse')expect((await j.one()).ok).toBe(true)
    const leader=kind==='reverse'?await j.undo():kind==='cancel'?j.cancel:j.one
    const responses=await race(j.lock,leader,j.two,{waiting:j.lock,verify:j.verify})
    // A source already settled on the first invoice cannot also cover a
    // second invoice: the second allocation is refused with the source error
    // (new-target overconsumption), keeping one reference and one posting
    // for the settled invoice and nothing for the refused one.
    expect(responses.map(r=>r.status)).toEqual([200,kind==='allocate'?400:200])
    if(kind==='allocate'){
      expect(await responses[1].json()).toMatchObject({
        error:expect.stringContaining('exceeds what remains on the payment source')})
      expect((await mockPool.query('select paid_amount::text as paid,status from sales where id=$1',[j.first])).rows)
        .toEqual([{paid:'5.000',status:'completed'}])
      expect((await mockPool.query('select paid_amount::text as paid,status from sales where id=$1',[j.second])).rows)
        .toEqual([{paid:'0.000',status:'pending'}])
      expect(await j.refs()).toHaveLength(1)
      expect(await j.ledger()).toEqual([{party_id:j.customer,against_voucher_id:j.first,amount:'-5.000'}])
      expect((await mockPool.query('select count(*)::int as n from payment_ledger where against_voucher_id=$1',[j.second])).rows)
        .toEqual([{n:0}])
    }else{
      expect(await responses[1].json()).toMatchObject({reconciled:kind==='reverse'?1:0})
    }
    expect((await j.refs()).map(r=>r.reference_id)).toEqual(kind==='cancel'?[]:[kind==='reverse'?j.second:j.first])
  },60000)
  it('allows the competing journal probe only with the production locks removed',async()=>{
    const j=await journalRace()
    expect((await withoutLock(j.lock,j.one,j.free)).ok).toBe(true)
    expect((await withoutLock(j.lock,await j.undo(),j.free)).ok).toBe(true)
  },60000)
})

describeIf('Sales order reservations',()=>{
  it.each(['invoice','void'])('serializes partial invoice and void on the order, %s first',async first=>{
    const {a,scope,line}=fixture
    const tenant=a.tenantId,customer=crypto.randomUUID(),id=crypto.randomUUID(),item=crypto.randomUUID()
    await mockPool.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',5)",[tenant,customer])
    await mockPool.query('update items set track_stock=false where tenant_id=$1 and id=$2',[tenant,line.itemId])
    await mockPool.query("insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status) values($1,$2,'Partial',$3,$4,'confirmed')",
      [tenant,id,scope.warehouseId,customer])
    await mockPool.query("insert into sales_order_items(tenant_id,id,sales_order_id,item_id,item_name,quantity,unit_price,total) values($1,$2,$3,$4,'Hummus',2,1.250,2.500)",
      [tenant,item,id,line.itemId])
    const invoice=async()=> (await invoiceOrder(post('sales-orders/'+id+'/create-invoice',{fulfilledQuantities:{[item]:1}}),
      {params:Promise.resolve({id})}))!
    const partial=await invoice()
    expect(partial.status).toBe(200)
    const {sale}=await partial.json()
    const cancel=()=>voidSale(new NextRequest(origin+'/api/sales/'+sale.id,{
      method:'PUT',headers:{host:new URL(origin).host,'Content-Type':'application/json'},
      body:JSON.stringify({voidReason:'Duplicate invoice'}),
    }),{params:Promise.resolve({id:sale.id})})

    // Pause after the first contested lock. With the old void order the
    // follower holds the other row when it blocks, so release triggers 40P01.
    const contested=/from "(sales_orders|customers)"[\s\S]*for (no key )?update$/i
    let orderLocked=false
    const replies=await race(contested,first==='invoice'?invoice:cancel,first==='invoice'?cancel:invoice,{
      waiting:contested,
      verify:async()=>{
        const probe=await mockPool.query('select id from sales_orders where tenant_id=$1 and id=$2 for update skip locked',[tenant,id])
        orderLocked=probe.rowCount===0
      },
    })
    expect(replies.map(r=>r.status)).toEqual([200,200])
    expect(orderLocked).toBe(true)
    expect((await mockPool.query(`select o.status,i.fulfilled_quantity::numeric as fulfilled
      from sales_orders o join sales_order_items i on i.tenant_id=o.tenant_id and i.sales_order_id=o.id
      where o.tenant_id=$1 and o.id=$2`,[tenant,id])).rows)
      .toEqual([{status:'partially_fulfilled',fulfilled:'1.000'}])
  },60000)
  it.each(['order','assignment','unlocked'])('checks NO KEY UPDATE with %s first',async kind=>{
    const {a,scope,line,deviceId}=fixture
    const customerId=crypto.randomUUID(),id=crypto.randomUUID()
    await mockPool.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',6.249)",[a.tenantId,customerId])
    await mockPool.query('update items set track_stock=false where tenant_id=$1 and id=$2',[a.tenantId,line.itemId])
    await mockPool.query("insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status) values($1,$2,'R3-SO',$3,$4,'confirmed')",
      [a.tenantId,id,scope.warehouseId,customerId])
    await mockPool.query("insert into sales_order_items(tenant_id,sales_order_id,item_id,item_name,quantity,unit_price,total) values($1,$2,$3,'Hummus',1,1.250,1.250)",
      [a.tenantId,id,line.itemId])
    const invoice=async()=> (await invoiceOrder(post('sales-orders/'+id+'/create-invoice',{}),{params:Promise.resolve({id})}))!
    const assign=()=>call(issueCredit,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',allocations:[{customerId,amount:'5.000'}]},{deviceId})
    const orderLock=/from "customers"[\s\S]*for no key update$/i
    const buyerLock=/from "customers"[\s\S]*for update$/i
    const probe=()=>mockPool.query('select id from customers where tenant_id=$1 and id=$2 for no key update nowait',[a.tenantId,customerId])
    if(kind==='unlocked'){
      expect((await withoutLock(orderLock,invoice,async()=>{expect((await probe()).rowCount).toBe(1)})).ok).toBe(true)
      return
    }
    const order=kind==='order'
    const replies=await race(order?orderLock:buyerLock,order?invoice:assign,order?assign:invoice,{
      waiting:order?buyerLock:orderLock,verify:async()=>{await expect(probe()).rejects.toMatchObject({code:'55P03'})},
    })
    expect(replies[0].ok).toBe(true)
    expect(replies[1].status).toBe(409)
    expect((await mockPool.query('select total from sales where tenant_id=$1 and customer_id=$2',[a.tenantId,customerId])).rows)
      .toEqual(order?[{total:'1.250'}]:[])
  },60000)
})

describeIf('Payment quota',()=>{
  it('reads cold quota with both pool connections occupied by issue and collection',async()=>{
    const {a,a1,deviceId}=fixture
    const tenant=a.tenantId,customerId=crypto.randomUUID(),id=crypto.randomUUID()
    await mockPool.query("insert into customers(tenant_id,id,name,credit_limit) values($1,$2,'Buyer',10)",[tenant,customerId])
    await mockPool.query(`insert into sales(tenant_id,branch_id,id,invoice_no,customer_id,total,subtotal,status)
      values($1,$2,$3,'R3-collection',$4,5,5,'pending')`,[tenant,a1.branchId,id,customerId])
    const assign=()=>call(issueCredit,{currency:'KWD',settingsRevision:'0',reason:'Dinner service',
      allocations:[{customerId,amount:'5.000'}]},{deviceId})
    const collect=()=>{
      invalidateStorageCache(tenant)
      return collectPayment(new NextRequest(origin+'/api/sales/'+id+'/payments',{method:'POST',
        headers:{host:new URL(origin).host,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({amount:1,method:'cash'})}),{params:Promise.resolve({id})})
    }
    const lock=/from "customers"[\s\S]*for update/i
    const reads=new Map<string,number>()
    const replies=await race(lock,assign,collect,{waiting:lock,observeFollower:(text,pid)=>{
      if(/insert into "idempotency_keys"/i.test(text))reads.set('reservation',pid)
      if(/from "tenant_usage"/i.test(text))reads.set('quota',pid)
    },verify:async()=>{
      await expect(mockPool.query('select id from customers where tenant_id=$1 and id=$2 for update nowait',
        [tenant,customerId])).rejects.toMatchObject({code:'55P03'})
    }})
    expect(replies.map(r=>r.status)).toEqual([200,200])
    expect(reads.get('reservation')).toEqual(expect.any(Number))
    expect(reads.get('quota')).toBe(reads.get('reservation'))
    expect((await mockPool.query('select amount from payments where tenant_id=$1 and sale_id=$2',[tenant,id])).rows)
      .toEqual([{amount:'1.000'}])
  },60000)
})
