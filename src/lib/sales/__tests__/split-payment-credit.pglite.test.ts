/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('split payment credit',async()=>{
  const {f,rows,sale,confirm}=splitScenario()
  const {body}=await confirm(f.limited.id)
  expect((await sale({...body,paymentMethod:'credit',amountPaid:'0'})).status).toBeGreaterThanOrEqual(400)
  expect(await rows('select id from sales')).toHaveLength(0)
  expect(await rows('select balance from customers where id=$1',[f.limited.id])).toEqual([{balance:'0.000'}])
  expect(await rows('select id from payments')).toEqual([])
  expect((await sale({...body,amountPaid:'1.250'})).status).toBe(200)
  expect(await rows('select total-paid_amount balance_due from sales where restaurant_bill_part_id=$1',[body.restaurantBillPartId]))
    .toEqual([{balance_due:'2.000'}])
},120000)


it.each(['pos','orders'])('checks identity and unlimited admission on %s',async writer=>{
  for(const customer of ['missing','limited','unlimited'] as const){
    const {f,rows,sale,order,confirm}=await freshSplitScenario(true)
    const {body}=await confirm(customer==='missing'?undefined:f[customer].id)
    const result=writer==='pos'?await sale({...body,paymentMethod:'credit',amountPaid:'0.000'}):
      await order({status:'completed',restaurantBillPartId:body.restaurantBillPartId,allocationDigest:body.allocationDigest,
        expectedUpdatedAt:body.expectedUpdatedAt,posOpeningEntryId:f.openings[0].id,total:body.total,
        payments:[{method:'credit',amount:body.total}]})
    const invoices=await rows('select paid_amount from sales where restaurant_bill_part_id=$1',[body.restaurantBillPartId])
    if(customer==='unlimited'){
      expect(result.status).toBe(200)
      expect(invoices).toEqual([{paid_amount:'0.000'}])
    }else{
      expect(result.status).toBeGreaterThanOrEqual(400)
      expect(invoices).toEqual([])
    }
  }
},120000)

it('uses the same limit for an unsplit order as for its part invoices',async()=>{
  for(const kind of ['limited','unlimited'] as const){
    const {f,t7,sale,rows}=await freshSplitScenario()
    await rows('update restaurant_orders set customer_id=$1 where id=$2',[f[kind].id,t7.order.id])
    const result=await sale({restaurantOrderId:t7.order.id,orderType:'dine_in',customerId:f[kind].id,
      posOpeningEntryId:f.openings[0].id,warehouseId:f.a1.warehouseId,expectedUpdatedAt:t7.order.updatedAt.toISOString(),
      subtotal:'5.250',total:'5.250',paymentMethod:'credit',amountPaid:'0.000',
      cartItems:t7.sources.map(line=>({restaurantOrderItemId:line.id,itemId:line.itemId,name:line.itemName,
        quantity:line.quantity,unitPrice:line.unitPrice,total:line.itemName==='Tea'?'0.750':line.unitPrice}))})
    if(kind==='limited')expect(result.status).toBeGreaterThanOrEqual(400)
    else expect(result.status).toBe(200)
    expect(await rows('select id from sales where restaurant_order_id=$1',[t7.order.id])).toHaveLength(kind==='limited'?0:1)
  }
},120000)
