/** @jest-environment node */
import {draftRegister} from '@/lib/db/test-support/offline-draft'
import {login} from '@/lib/db/test-support/offline-fixture'

let f:Awaited<ReturnType<typeof draftRegister>>
let nowSpy:jest.SpyInstance<number,[]>|undefined
beforeAll(async()=>{
 const realNow=Date.now()
 const today=new Date(realNow)
 const todayCutoff=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate(),19,45)
 // Stay strictly after real now (so migration 0171 keeps fresh challenges) without
 // jumping past the 24-hour DB grant expiry (real DB now() + 24h in offline-commands.ts).
 const fixedNow=todayCutoff>realNow?todayCutoff:todayCutoff+86_400_000
 nowSpy=jest.spyOn(Date,'now').mockReturnValue(fixedNow)
 try{
   f=await draftRegister()
 }catch(error){
   nowSpy.mockRestore()
   nowSpy=undefined
   throw error
 }
},120000)
afterAll(async()=>{
 try{await f?.pg.close()}finally{nowSpy?.mockRestore();nowSpy=undefined}
})
const manual={policyMode:'manual',feeProvenance:'manual',manualFee:'0.500',provisionalFee:'0.500',provisionalTotal:'6.500'}
const unknown={feeProvenance:'unknown',provisionalFee:null,provisionalTotal:null,policyMode:null}
const run=async(patch:object={})=>(await f.send({...f.draft(),...patch})).json()

it.each(['absent','disabled'])('allows manual pricing when %s',async mode=>{
 if(mode==='disabled')await f.policy(false,{mode:'closed'})
 expect(await run({...manual,destination:{}})).toMatchObject({outcome:'CONFIRMED',amountDue:'6.500'})
 expect(await run(unknown)).toMatchObject({outcome:'FEE_CHANGED',previousFee:null,deliveryFee:null})
 expect(await run({})).toMatchObject({outcome:'FEE_CHANGED',deliveryFee:null})
})

it('rejects an inactive kitchen grant before creating a delivery',async()=>{
 const d=f.draft()
 await f.query("update pos_offline_grants set permissions='[\"order.create\"]' where id=$1",[f.grantId])
 try{
   expect((await f.send(d)).status).toBe(403)
   expect(await f.query('select id from restaurant_orders where client_order_id=$1',[d.clientOrderId])).toEqual([])
 }finally{
   await f.query("update pos_offline_grants set permissions=$1 where id=$2",[JSON.stringify(f.content.allowedActions),f.grantId])
 }
})

it('reviews activation and a second tariff change on the original key',async()=>{
 await f.policy()
 const draft={...f.draft(),...manual}
 const review=await run(draft)
 expect(review).toMatchObject({outcome:'FEE_CHANGED',previousFee:'0.500',deliveryFee:'0.750',amountDue:'6.750'})
 await f.query('update restaurant_delivery_areas set fee=1 where id=$1',[draft.destination.areaId])
 const next=await run({...draft,reviewedQuotationFingerprint:review.quoteFingerprint})
 expect(next).toMatchObject({outcome:'FEE_CHANGED',amountDue:'7.000'})
 const approved={...draft,reviewedQuotationFingerprint:next.quoteFingerprint}
 const first=await run(approved)
 expect(first).toMatchObject({outcome:'CONFIRMED',amountDue:'7.000'})
 expect(await run(approved)).toEqual(first)
 await f.query('update restaurant_delivery_areas set fee=0.750 where id=$1',[draft.destination.areaId])
})

it.each<[string,object,string]>([
 ['unchanged',{},'CONFIRMED'],['stale revision',{policyRevision:99},'CONFIRMED'],
 ['unknown',unknown,'FEE_CHANGED'],['manual',manual,'FEE_CHANGED'],
 ['total',{provisionalTotal:'6.500'},'FEE_CHANGED'],['fee',{provisionalFee:'0.000'},'FEE_CHANGED'],
 ['tip',{tipAmount:'0.500'},'FEE_CHANGED'],['missing',{destination:{}},'DELIVERY_AREA_REQUIRED'],
 ['uncovered',{destination:{areaName:'West',address:'a',phone:'9'}},'DELIVERY_OUT_OF_ZONE'],
 ['disabled area',{destination:{areaId:crypto.randomUUID(),address:'a',phone:'9'}},'DELIVERY_OUT_OF_ZONE'],
 ['invalid quantity',{items:[{itemId:crypto.randomUUID(),quantity:0,unitPrice:'1.000'}]},'INVALID_DRAFT'],
 ['precision',{...manual,manualFee:'0.1234'},'INVALID_DRAFT'],
 ['scheduled',{scheduledAt:new Date(Date.now()+2*86400000).toISOString().slice(0,10)},'DELIVERY_SCHEDULING_UNSUPPORTED'],
 ['customer',{customerId:crypto.randomUUID()},'REJECTED'],
 ['opening',{posOpeningEntryId:crypto.randomUUID()},'REJECTED'],
 ['warehouse',{warehouseId:crypto.randomUUID()},'REJECTED'],
 ['address',{destination:{areaName:'East',phone:'9'}},'DELIVERY_ADDRESS_REQUIRED'],
 ['phone',{destination:{areaName:'East',address:'a'}},'DELIVERY_PHONE_REQUIRED'],
])('revalidates %s',async(_,patch,expected)=>{
 await f.policy()
 const d={...f.draft(),...patch}
 const result=await run(d)
 expect([result.code,result.outcome,result.error]).toContain(expected)
 expect(await f.query('select id from restaurant_orders where client_order_id=$1',[d.clientOrderId]))
   .toHaveLength(expected==='CONFIRMED'?1:0)
})

it('rejects a future scheduledServiceAt draft without creating an order or kitchen work',async()=>{
 await f.policy()
 const counts=()=>f.query(`select (select count(*)::int from restaurant_orders) orders,
   (select count(*)::int from kitchen_orders) batches,
   (select count(*)::int from kitchen_order_items) lines`)
 const before=await counts()
 const scheduled={...f.draft(),scheduledServiceAt:new Date(Date.now()+86400000).toISOString()}
 const first=await f.send(scheduled)
 expect(first.status).toBe(400)
 const firstBody=await first.json()
 expect(firstBody.code??firstBody.error).toBe('DELIVERY_SCHEDULING_UNSUPPORTED')
 const replay=await f.send(scheduled)
 expect(replay.status).toBe(400)
 const replayBody=await replay.json()
 expect(replayBody.code??replayBody.error).toBe('DELIVERY_SCHEDULING_UNSUPPORTED')
 expect(await f.query('select id from restaurant_orders where client_order_id=$1',[scheduled.clientOrderId])).toEqual([])
 expect(await counts()).toEqual(before)

 const malformed={...f.draft(),items:[{itemId:f.line.itemId,quantity:0,unitPrice:'3.000'}]}
 const invalid=await f.send(malformed)
 expect(invalid.status).toBe(400)
 const invalidBody=await invalid.json()
 expect(invalidBody.code??invalidBody.error).toBe('INVALID_DRAFT')
 expect(await f.query('select id from restaurant_orders where client_order_id=$1',[malformed.clientOrderId])).toEqual([])
 expect(await counts()).toEqual(before)
})

it('reviews catalogue changes and deactivation',async()=>{
 await f.policy()
 await f.query('update items set selling_price=3.250 where id=$1',[f.line.itemId])
 expect(await run()).toMatchObject({outcome:'FEE_CHANGED',previousTotal:'6.750',amountDue:'7.250',deliveryFee:'0.750'})
 await f.policy(false)
 expect(await run()).toMatchObject({outcome:'FEE_CHANGED',deliveryFee:null,amountDue:null})
 expect(await run({...manual,provisionalTotal:'7.000',items:[{...f.draft().items[0],unitPrice:'3.250'}]})).toMatchObject({outcome:'CONFIRMED',amountDue:'7.000'})
})

it.each(['cutoff','closed'])('refuses %s without scheduling',async mode=>{
 await f.policy(true,mode==='closed'?{mode:'closed'}:{mode:'periods',periods:[{open:'09:00',close:'23:00'}]})
 expect(await run()).toMatchObject({outcome:'REJECTED',code:mode==='closed'?'DELIVERY_BRANCH_CLOSED':'DELIVERY_PREP_CUTOFF'})
})

it('rejects another tenant item, key and role',async()=>{
 const d=f.draft()
 expect((await f.send(d,crypto.randomUUID())).status).toBe(409)
 expect(await run({items:[{...d.items[0],itemId:f.b1.line.itemId}]})).toMatchObject({outcome:'REJECTED'})
 expect(await run({items:[{...d.items[0],modifiers:[{id:crypto.randomUUID()}]}]})).toMatchObject({outcome:'REJECTED'})
 login(f.cashier,f.a.tenantId,'waiter',{businessType:'restaurant'})
 expect((await f.send(d)).status).toBe(403)
 expect(await f.query('select id from restaurant_orders where tenant_id=$1 and client_order_id is not null',[f.b.tenantId])).toEqual([])
})
