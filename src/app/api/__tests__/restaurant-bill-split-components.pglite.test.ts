/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split components',async()=>{
  const {f,sale,confirm}=splitScenario()
  await splitScenario().rows("update restaurant_orders set status='closed' where id=$1",[f.t7.order.id])
  await splitScenario().rows('update loyalty_programs set min_redemption_points=0 where id=$1 and tenant_id=$2',
    [f.program.id, f.a.tenantId])
  const {body}=await confirm(f.member.id)
  const invoice=await sale({...body,tipAmount:'0',additionalTipAmount:'0.200',total:'3.160',amountPaid:'3.160',loyaltyPointsRedeemed:29})
  expect(invoice.status).toBe(200)
  const result=await invoice.json()
  expect(result).toMatchObject({restaurantLoyaltyReduction:'0.290',restaurantAllocatedTotal:'3.250',restaurantAddedTip:'0.200',
    restaurantReceiptEvidence:{loyaltyReduction:'0.290'}})
  expect(result.remainingTotal).toBe('2.000')
  const {rows,order}=splitScenario()
  const [other]=await rows('select id from restaurant_bill_parts where order_id=$1 and part_no=2',[body.restaurantOrderId])
  expect(await rows(`select sum(p.total) allocated,
    sum(coalesce(s.total+s.restaurant_loyalty_reduction-s.restaurant_added_tip,p.total)) reconciled
    from restaurant_bill_parts p left join sales s on s.tenant_id=p.tenant_id and s.restaurant_bill_part_id=p.id
    where p.order_id=$1`,[body.restaurantOrderId])).toEqual([{allocated:'5.250',reconciled:'5.250'}])
  const zero={status:'completed',restaurantBillPartId:other.id,allocationDigest:body.allocationDigest,
    expectedUpdatedAt:result.updatedAt,posOpeningEntryId:f.openings[0].id,total:'0.000',payments:[],loyaltyPointsRedeemed:200}
  expect((await order(zero)).status).toBe(400)
  const overCap = await order({...zero, loyaltyPointsRedeemed: 201, confirmZero: true})
  expect(overCap.status).toBe(400)
  expect(await overCap.json()).toMatchObject({ code: 'LOYALTY_OVER_PRE_TIP_CAP' })
  const complete=await order({...zero,confirmZero:true})
  expect(complete.status).toBe(200)
  const final=await complete.json()
  expect(final.unsettledPartCount).toBe(0)
  expect(await rows('select id from payments where sale_id=$1',[final.id])).toHaveLength(0)
  expect(await rows("select sum(total+restaurant_loyalty_reduction-restaurant_added_tip) reconciled from sales where restaurant_order_id=$1",[body.restaurantOrderId]))
    .toEqual([{reconciled:'5.250'}])
},120000)

it('issues a free tracked line only with explicit confirmation and posts its saved cost',async()=>{
  const {f,t7,rows,sale,confirm}=await freshSplitScenario()
  const burger=t7.sources[0]
  await rows('update restaurant_order_items set item_id=$1,item_name=$2,unit_price=0 where id=$3',[f.free.id,f.free.name,burger.id])
  Object.assign(burger,{itemId:f.free.id,itemName:f.free.name,unitPrice:'0.000'})
  await rows('update restaurant_orders set subtotal=2.25,total=2.25 where id=$1',[t7.order.id])
  t7.parts[0].lines.pop()
  t7.parts[1].lines[1].quantity='3'
  const {body}=await confirm()
  const zero={...body,paymentMethod:undefined,amountPaid:undefined}
  expect(body.total).toBe('0.000')
  expect((await sale(zero)).status).toBeGreaterThanOrEqual(400)
  const result=await sale({...zero,confirmZero:true})
  expect(result.status).toBe(200)
  const invoice=await result.json()
  expect(await rows('select id from payments where sale_id=$1',[invoice.id])).toEqual([])
  expect(await rows('select restaurant_allocated_cost from sale_items where sale_id=$1',[invoice.id]))
    .toEqual([{restaurant_allocated_cost:'0.025'}])
  const [voucher]=await rows('select sum(debit) debit,sum(credit) credit from gl_entries where voucher_id=$1',[invoice.id])
  expect(voucher.debit).not.toBeNull()
  expect(voucher.credit).toEqual(voucher.debit)
},120000)
