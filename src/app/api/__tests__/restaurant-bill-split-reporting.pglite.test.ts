/** @jest-environment node */
import {addMoney} from '@/lib/money'
import {COMPANY_SCOPE} from '@/lib/branches/scope'
import {getSalesSummary,getSalesByItem,getPaymentCollection,type SalesByItemRow} from '@/lib/reports/sales'
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split reporting',async()=>{
  const {f,rows,sale,confirm}=splitScenario()
  const {body}=await confirm()
  expect((await sale(body)).status).toBe(200)
  expect(await rows('select sum(restaurant_allocated_total) issued from sales where restaurant_order_id=$1',[f.t7.order.id]))
    .toEqual([{issued:'3.250'}])
  expect(await rows('select count(*)::int n from restaurant_orders where id=$1',[f.t7.order.id])).toEqual([{n:1}])
},120000)

it('reconciles twenty orders independently of sixty invoices and multiple tender rows',async()=>{
  const {rows,f,db}=splitScenario()
  const filters={fromDate:'2020-01-01',toDate:'2099-12-31'}
  const baseline=await getSalesSummary(db,f.a.tenantId,filters,'KWD',COMPANY_SCOPE)
  const before=await getSalesByItem(db,f.a.tenantId,filters,'KWD',COMPANY_SCOPE)
  const burgers=before.find((item:SalesByItemRow)=>item.itemName==='Burger')?.qtySold??0
  const ids:string[]=[]
  for(let i=0;i<20;i++){
    const {t7,confirm,sale,partBody}=await freshSplitScenario()
    ids.push(t7.order.id)
    const {saved}=await confirm(undefined,3)
    let version=saved.updatedAt
    for(const part of saved.split.parts){
      const body=partBody(part,version,saved.split.allocationDigest)
      const invoice=await sale({...body,paymentMethod:undefined,amountPaid:undefined,
        payments:[{method:'cash',amount:'1.250'},{method:'bank_transfer',amount:'0.500',reference:'B-'+i}]})
      expect(invoice.status).toBe(200)
      version=(await invoice.json()).updatedAt
    }
  }
  const args=[ids]
  expect(await rows('select count(*)::int n,sum(total) total from restaurant_orders where id=any($1::uuid[])',args))
    .toEqual([{n:20,total:'105.000'}])
  expect(await rows(`select count(*)::int n,sum(total+restaurant_loyalty_reduction-restaurant_added_tip) total
    from sales where restaurant_order_id=any($1::uuid[]) and not is_return`,args)).toEqual([{n:60,total:'105.000'}])
  expect(await rows(`select count(*)::int n,sum(amount) total from payments where sale_id in
    (select id from sales where restaurant_order_id=any($1::uuid[]))`,args)).toEqual([{n:120,total:'105.000'}])
  const report=await getSalesSummary(db,f.a.tenantId,filters,'KWD',COMPANY_SCOPE)
  expect(report.summary.splitAllocated).toBe(addMoney(baseline.summary.splitAllocated,'105.000','KWD').toString())
  expect(report.summary.splitUnissuedCount).toBe(baseline.summary.splitUnissuedCount)
  expect(report.summary.splitReceivable).toBe(baseline.summary.splitReceivable)
  expect(report.summary.splitRefundCount).toBe(baseline.summary.splitRefundCount)
  const items=await getSalesByItem(db,f.a.tenantId,filters,'KWD',COMPANY_SCOPE)
  expect(items).toEqual(expect.arrayContaining([expect.objectContaining({itemName:'Burger',qtySold:burgers+20,qtySoldExact:(burgers+20)+'/1'})]))
},420000)

it('uses collection and refund dates independently of invoice dates and filters by branch',async()=>{
  const {f,db,rows,sale,confirm,collect,detail}=await freshSplitScenario()
  const {body}=await confirm(f.unlimited.id)
  const invoice=await (await sale({...body,paymentMethod:'credit',amountPaid:'0.000'})).json()
  await rows("update pos_opening_entries set status='closed' where id=$1",[f.openings[0].id])
  try{
    expect((await collect(invoice.id,'3.250',crypto.randomUUID(),'3.250',{method:'bank_transfer',reference:'WIRE-LATE'})).status).toBe(200)
  }finally{await rows("update pos_opening_entries set status='open' where id=$1",[f.openings[0].id])}
  const [line]=await rows('select id,item_id from sale_items where sale_id=$1 and item_name=$2',[invoice.id,'Burger'])
  const returned=await sale({warehouseId:f.a1.warehouseId,posOpeningEntryId:f.openings[0].id,isReturn:true,
    customerId:f.unlimited.id,returnAgainst:invoice.id,subtotal:'-3.000',total:'-3.000',refundAmount:'3.000',refundMethod:'credit',
    cartItems:[{itemId:line.item_id,name:'Burger',originalSaleItemId:line.id,unitPrice:'3.000',quantity:-1}]})
  expect(returned.status).toBe(200)
  const copy=await returned.json()
  expect(await (await detail(invoice.id)).json()).toMatchObject({returns:[{id:copy.id}]})
  expect(await (await detail(copy.id)).json()).toMatchObject({returnAgainst:invoice.id})
  await rows("update payments set created_at='2030-04-01 20:59:59.999999' where sale_id=$1 and tenant_id=$2",[invoice.id,f.a.tenantId])
  await rows("update refunds set created_at='2030-04-02 20:59:59.999999' where sale_id=$1 and tenant_id=$2",[copy.id,f.a.tenantId])
  const day=(date:string)=>({fromDate:date,toDate:date,timeZone:'Asia/Kuwait'})
  const paid=await getPaymentCollection(db,f.a.tenantId,day('2030-04-01'),'KWD',COMPANY_SCOPE)
  expect(paid.split).toMatchObject({count:1,unassigned:'3.250',receipts:'3.250'})
  expect((await getPaymentCollection(db,f.a.tenantId,day('2030-04-02'),'KWD',COMPANY_SCOPE)).split.count).toBe(0)
  const report=await getSalesSummary(db,f.a.tenantId,day('2030-04-02'),'KWD',COMPANY_SCOPE)
  expect(report.summary).toMatchObject({splitRefundCount:1,splitRefunded:'3.000',orderCount:0})
  const other=await getSalesSummary(db,f.a.tenantId,day('2030-04-02'),'KWD',{mode:'scoped',branchIds:[f.a2.branchId]})
  expect(other.summary.splitRefundCount).toBe(0)
},120000)
