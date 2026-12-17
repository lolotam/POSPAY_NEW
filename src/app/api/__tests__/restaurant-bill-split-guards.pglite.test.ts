/** @jest-environment node */
import {splitScenario} from '@/lib/db/test-support/split-scenario'
import {NextRequest} from 'next/server'
import {POST as add} from '../restaurant-orders/[id]/items/route'
import {PUT as edit,DELETE as remove} from '../restaurant-orders/[id]/items/[itemId]/route'
import {POST as group} from '../restaurant-tables/merge/route'
import {PUT as progress} from '../kitchen-orders/[id]/route'
import {createHeldSaleSchema} from '@/lib/validation/schemas/held-sales'

it('restaurant bill split guards',async()=>{
  const {f,rows,sale,order,confirm,partBody}=splitScenario()
  const {saved,body}=await confirm()
  const cartItems=body.cartItems.map(l=>({...l,quantity:1}))
  expect(createHeldSaleSchema.safeParse({cartItems,restaurantOrderId:f.t7.order.id}).success).toBe(false)
  expect(createHeldSaleSchema.safeParse({cartItems}).success).toBe(false)
  const request=(method:string,data:object)=>new NextRequest('http://localhost/api/restaurant-orders',{
    method,headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(data)})
  const params=Promise.resolve({id:f.t7.order.id,itemId:f.t7.sources[0].id})
  const version={expectedUpdatedAt:saved.updatedAt}
  expect((await add(request('POST',{...version,itemId:f.t7.sources[0].itemId,unitPrice:'3.000',quantity:1}),{params})).status).toBe(409)
  expect((await edit(request('PUT',{...version,quantity:2}),{params})).status).toBe(409)
  expect((await remove(request('DELETE',{...version,cancellationReason:'withdraw'}),{params})).status).toBe(409)
  expect((await group(request('POST',{tableIds:[f.t7.order.tableId,f.maximum.order.tableId]}))).status).toBe(409)
  const whole={...body,restaurantBillPartId:undefined,allocationDigest:undefined,cartItems:f.t7.sources.map(line=>({
    restaurantOrderItemId:line.id,itemId:line.itemId,name:line.itemName,quantity:line.quantity,unitPrice:line.unitPrice,
    total:line.itemName==='Tea'?'0.750':line.unitPrice})),subtotal:'5.250',total:'5.250',amountPaid:'5.250'}
  expect((await sale(whole)).status).toBe(409)
  expect((await order({status:'cancelled',expectedUpdatedAt:saved.updatedAt,cancellationReason:'probe'})).status).toBe(409)
  for(const change of [{customerId:f.member.id},{discountAmount:'1.000'},{tableId:crypto.randomUUID()},
    {orderType:'takeaway'},{status:'completed'},{items:[]}]){
    const result=await order({...change,expectedUpdatedAt:saved.updatedAt})
    const malformed='discountAmount' in change || 'items' in change
    expect(result.status).toBe(malformed?400:409)
    expect(await result.json()).toMatchObject(malformed
      ? {issue:{code:'VALIDATION_FAILED'}} : {error:'SPLIT_ALLOCATION_ACTIVE'})
  }
  expect(await rows('select customer_id,table_id,total,status from restaurant_orders where id=$1',[f.t7.order.id]))
    .toEqual([{customer_id:null,table_id:f.t7.order.tableId,total:'5.250',status:'open'}])
  expect(await rows('select id from sales')).toHaveLength(0)
  const issued=await sale(body)
  expect(issued.status).toBe(200)
  const first=await issued.json()
  const advance=(action:string)=>progress(request('PUT',{action}),{params:Promise.resolve({id:first.automaticBatchId})})
  expect((await advance('all_ready')).status).toBe(200)
  const premature=await advance('bump')
  expect(premature.status).toBe(409)
  expect(await premature.json()).toMatchObject({error:'Paid ticket required'})
  expect(await rows('select id from sales where restaurant_order_id=$1',[f.t7.order.id])).toEqual([{id:first.id}])
  expect((await sale(partBody(saved.split.parts[1],first.restaurantOrderUpdatedAt,body.allocationDigest))).status).toBe(200)
  expect((await advance('bump')).status).toBe(200)
},120000)
