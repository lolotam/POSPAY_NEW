/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'
import {applyTenantSalePayment} from '@/lib/payments/gateways/tenant-sale-payment'

it('split payment later',async()=>{
  const {f,rows,sale,detail,collect,confirm,partBody}=splitScenario()
  const {body,saved}=await confirm(f.unlimited.id)
  const invoice=await (await sale({...body,amountPaid:'1.000'})).json()
  expect((await collect(invoice.id,'0.250',crypto.randomUUID(),'3.250')).status).toBe(409)
  const key=crypto.randomUUID()
  for(let i=0;i<2;i++)expect((await collect(invoice.id,'0.250',key,'2.250')).status).toBe(200)
  expect(await (await detail(invoice.id)).json()).toMatchObject({balanceDue:'2.000'})
  expect(await rows('select amount from payments where sale_id=$1 and amount=0.250',[invoice.id])).toHaveLength(1)
  const sibling=partBody(saved.split.parts[1],invoice.updatedAt,body.allocationDigest,f.unlimited.id)
  expect((await sale(sibling)).status).toBe(200)
  for(const method of ['card','knet','gift_card']){
    const rejected=await collect(invoice.id,'0.100',crypto.randomUUID(),'2.000',{method})
    expect(rejected.status).toBe(method==='gift_card'?400:409)
    expect(await rejected.json()).toMatchObject({error:method==='gift_card'?'SPLIT_UNSUPPORTED_TENDER':'SPLIT_APPROVAL_REQUIRED'})
  }
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  expect((await collect(invoice.id,'2.000',crypto.randomUUID(),'2.000',{method:'bank_transfer',reference:'WIRE'})).status).toBe(200)
  expect(await rows('select pos_opening_entry_id,split_collection_unassigned from payments where sale_id=$1 and reference=$2',[invoice.id,'WIRE']))
    .toEqual([{pos_opening_entry_id:null,split_collection_unassigned:true}])
  expect(await (await detail(invoice.id)).json()).toMatchObject({balanceDue:'0.000'})
  await rows("update pos_opening_entries set status='open' where id=$1",[f.openings[0].id])
},120000)

it.each(['card','knet'])('protects a later %s receipt from the provider and recovers after cleanup',async method=>{
  const {rows,f,confirm,sale,collect,split,t7}=await freshSplitScenario()
  const {body}=await confirm(f.unlimited.id)
  const invoice=await (await sale({...body,amountPaid:'1.000'})).json()
  const attemptKey=crypto.randomUUID()
  const leg={terminalId:'T7-'+method,businessDate:'2026-12-16'}
  const terms={action:'protect_payment',operation:'later_collection',attemptKey,saleId:invoice.id,
    currency:'KWD',allocationDigest:body.allocationDigest,expectedOutstanding:'2.250',total:'2.250',
    posOpeningEntryId:f.openings[0].id,payments:[{method,...leg,amount:'2.250'}]}
  for(const change of [{saleId:crypto.randomUUID()},{expectedOutstanding:'3.250'},{additionalTipAmount:'0.100'},
    {loyaltyPointsRedeemed:1},{restaurantBillPartId:body.restaurantBillPartId}]){
    const rejected=await split({...terms,...change})
    const stale='saleId' in change || 'expectedOutstanding' in change
    expect(rejected.status).toBe(stale?409:400)
    expect(await rejected.json()).toMatchObject({error:stale?'SPLIT_CHANGED':
      'SPLIT_TERMS'})
  }
  const prepared=await (await split(terms)).json()
  expect(prepared.attemptRevision).toBe(1)
  const orderRef=crypto.randomUUID()
  const row={id:crypto.randomUUID(),tenantId:f.a.tenantId,createdBy:f.cashier,saleId:invoice.id,
    orderRef,provider:'tap' as const,providerRef:null,amount:'2.250',currency:'KWD',status:'pending'}
  await rows(`insert into gateway_transactions(id,tenant_id,sale_id,created_by,order_ref,owner_scope,provider,connection_id,amount,period_months)
    values($1,$2,$3,$4,$5,'tenant','tap','split-fixture',2.250,null)`,[row.id,row.tenantId,row.saleId,row.createdBy,orderRef])
  const provider=()=>applyTenantSalePayment(row,null,{status:'paid',amountMinor:BigInt(2250),amount:row.amount,
    currency:'KWD',baseCurrency:'KWD',orderRef,providerRef:'PG-'+orderRef,paidAt:new Date()})
  expect(await provider()).toMatchObject({kind:'needs_review'})
  expect(await rows('select status,payment_id from gateway_transactions where id=$1',[row.id]))
    .toEqual([{status:'needs_review',payment_id:null}])
  const reference='00000'+(method==='card'?'5':'6')
  const proof={action:'record_terminal_evidence',attemptKey,legIndex:0,...leg,expectedAttemptRevision:1,
    reference,capturedAt:'2026-12-16T15:10:30+03:00',actualAmount:'2.250',currency:'KWD',outcome:'approved'}
  expect(await (await split(proof)).json()).toMatchObject({state:'approved',attemptRevision:2})
  const pay=()=>collect(invoice.id,'2.250',attemptKey,'2.250',{method,reference,attemptKey,intentDigest:prepared.intentDigest})
  expect((await pay()).status).toBe(200)
  await rows('delete from idempotency_keys where tenant_id=$1 and key=$2',[f.a.tenantId,attemptKey])
  expect((await pay()).status).toBe(200)
  expect(await rows('select reference,amount from payments where sale_id=$1 and method=$2',[invoice.id,method]))
    .toEqual([{reference,amount:'2.250'}])
  await expect(rows(`insert into payments(tenant_id,branch_id,sale_id,amount,method,reference,terminal_id,terminal_business_date)
    select tenant_id,branch_id,sale_id,amount,method,reference,'OTHER',terminal_business_date
    from payments where sale_id=$1 and method=$2`,[invoice.id,method]))
    .rejects.toMatchObject({code:'23505',constraint:'split_terminal_assignment'})
  expect(await rows('select count(*)::int n from sales where restaurant_order_id=$1',[t7.order.id])).toEqual([{n:1}])
},120000)

it('applies only the reviewed store balance and rolls back a failed receipt',async()=>{
  const {f,rows,sale,confirm,collect,detail}=await freshSplitScenario()
  const {body}=await confirm(f.member.id)
  const invoice=await (await sale({...body,paymentMethod:'credit',amountPaid:'0.000'})).json()
  const balance=()=>rows('select balance from customers where id=$1',[f.member.id])
  const before=await balance()
  const credit=()=>collect(invoice.id,'0.000',crypto.randomUUID(),'3.250',{method:undefined,creditAmount:'1.000'})
  await rows(`create function reject_later_receipt() returns trigger language plpgsql as $$
    begin raise exception 'receipt failure'; end $$`)
  await rows('create trigger reject_later before insert on payments for each row execute function reject_later_receipt()')
  try{
    expect((await credit()).status).toBeGreaterThanOrEqual(400)
    expect(await balance()).toEqual(before)
    expect(await rows('select id from payments where sale_id=$1',[invoice.id])).toEqual([])
  }finally{await rows('drop trigger reject_later on payments')}
  expect((await credit()).status).toBe(200)
  expect(await (await detail(invoice.id)).json()).toMatchObject({balanceDue:'2.250'})
  expect((await credit()).status).toBe(409)
},120000)
