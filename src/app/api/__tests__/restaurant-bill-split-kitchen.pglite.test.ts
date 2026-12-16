/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

it('restaurant bill split kitchen',async()=>{
  const {rows,sale,confirm}=splitScenario()
  const {body}=await confirm()
  const issued=await sale(body)
  expect(issued.status).toBe(200)
  const result=await issued.json()
  expect(result.automaticBatchId).toBeTruthy()
  expect(await rows('select id,left_screen_at from kitchen_orders')).toEqual([{id:result.automaticBatchId,left_screen_at:null}])
  expect((await sale(body)).status).toBe(409)
  expect(await rows('select id from kitchen_orders')).toHaveLength(1)
},120000)

it('rolls back ten failed automatic submissions and keeps a single batch across twenty bills',async()=>{
  const {rows}=splitScenario()
  await rows(`create function fail_split_ticket() returns trigger language plpgsql as $$
    begin raise exception 'ticket rejected'; end $$`)
  for(let i=0;i<20;i++){
    const {t7,confirm,sale,partBody}=await freshSplitScenario(i%2===0)
    const {body,saved}=await confirm(undefined,i%4<2?2:undefined,i%2)
    const tickets=()=>rows('select id from kitchen_orders where restaurant_order_id=$1',[t7.order.id])
    const key=crypto.randomUUID()
    if(i<10){
      const stock=()=>rows('select id,current_stock,reserved_stock from warehouse_stock order by id')
      const before=await stock()
      await rows('create trigger reject_ticket before insert on kitchen_orders for each row execute function fail_split_ticket()')
      try {
        expect((await sale(body,key)).status).toBeGreaterThanOrEqual(400)
        expect(await tickets()).toEqual([])
        expect(await stock()).toEqual(before)
        expect(await rows('select id from sales where restaurant_order_id=$1',[t7.order.id])).toEqual([])
      } finally {await rows('drop trigger reject_ticket on kitchen_orders')}
    }
    const first=await sale(body,key)
    expect(first.status).toBe(200)
    const issued=await first.json()
    const last=partBody(saved.split.parts[1-i%2],issued.updatedAt,body.allocationDigest)
    expect((await sale(last)).status).toBe(200)
    expect(await tickets()).toEqual([{id:issued.automaticBatchId}])
  }
},360000)

it('consumes recipe ingredients once at final issuance and preserves table reuse on replay',async()=>{
  const {f,t7,rows,singleProduct,confirm,sale,partBody}=await freshSplitScenario()
  await singleProduct(f.shared)
  const {saved,body}=await confirm(undefined,3)
  const movements=()=>rows("select quantity from stock_movements where reference_type='restaurant_order' and reference_id=$1",[t7.order.id])
  let version=saved.updatedAt
  for(const part of saved.split.parts){
    expect(await movements()).toEqual([])
    const payload=partBody(part,version,body.allocationDigest)
    const key=crypto.randomUUID()
    const response=await sale(payload,key)
    expect(response.status).toBe(200)
    version=(await response.json()).updatedAt
    if(part.partNo===3){
      await rows("update restaurant_tables set current_order_id=$1,status='occupied' where id=$2",[f.t7.order.id,t7.order.tableId])
      expect((await sale(payload,key)).status).toBe(200)
      expect(await rows('select current_order_id from restaurant_tables where id=$1',[t7.order.tableId]))
        .toEqual([{current_order_id:f.t7.order.id}])
    }
  }
  expect(await movements()).toEqual([{quantity:'2.000'}])
},120000)
it('collects the last part and clamps short recipe stock to zero',async()=>{
  const {f,t7,rows,singleProduct,confirm,sale,partBody}=await freshSplitScenario()
  await singleProduct(f.shared)
  const {saved,body}=await confirm(undefined,2)
  const first=await sale(body)
  expect(first.status).toBe(200)
  const ingredient=await rows(`update warehouse_stock set current_stock=1 where warehouse_id=$1
    and item_id in (select ingredient_item_id from recipe_ingredients where recipe_id=$2) returning id`,
    [f.a1.warehouseId,f.recipe.id])
  expect(ingredient).toHaveLength(1)
  const last=await sale(partBody(saved.split.parts[1],(await first.json()).updatedAt,body.allocationDigest))
  expect(last.status).toBe(200)
  expect(await rows('select amount from payments where sale_id=$1',[(await last.json()).id]))
    .toEqual([{amount:saved.split.parts[1].total}])
  expect(await rows('select current_stock from warehouse_stock where id=$1',[ingredient[0].id]))
    .toEqual([{current_stock:'0.000'}])
  expect(await rows('select status from restaurant_orders where id=$1',[t7.order.id])).toEqual([{status:'completed'}])
  expect(await rows('select current_order_id from restaurant_tables where id=$1',[t7.order.tableId]))
    .toEqual([{current_order_id:null}])
},120000)

it('collects the last part after KNET approval and clamps short recipe stock to zero',async()=>{
  const {f,t7,rows,singleProduct,confirm,sale,partBody,split}=await freshSplitScenario()
  await singleProduct(f.shared)
  const {saved,body}=await confirm(undefined,2)
  const first=await sale(body)
  expect(first.status).toBe(200)
  const part=saved.split.parts[1]
  const last=partBody(part,(await first.json()).updatedAt,body.allocationDigest)
  const attemptKey=crypto.randomUUID()
  const terminal={terminalId:'TERM01',businessDate:'2026-12-16'}
  const payment={method:'knet',amount:part.total}
  const protection=await split({action:'protect_payment',operation:'pos_settlement',attemptKey,
    restaurantBillPartId:part.id,expectedUpdatedAt:last.expectedUpdatedAt,posOpeningEntryId:last.posOpeningEntryId,
    allocationDigest:last.allocationDigest,allocatedTotal:part.total,currency:'KWD',total:part.total,
    payments:[{...payment,...terminal}]})
  expect(protection.status).toBe(200)
  const reference='000051'
  const evidence=await split({action:'record_terminal_evidence',attemptKey,legIndex:0,...terminal,
    expectedAttemptRevision:(await protection.json()).attemptRevision,reference,actualAmount:part.total,
    currency:'KWD',outcome:'approved',capturedAt:'2026-12-16T10:00:00Z'})
  expect(evidence.status).toBe(200)
  const receipt=await evidence.json()
  const ingredient=await rows(`update warehouse_stock set current_stock=1 where warehouse_id=$1
    and item_id in (select ingredient_item_id from recipe_ingredients where recipe_id=$2) returning id`,
    [f.a1.warehouseId,f.recipe.id])
  expect(ingredient).toHaveLength(1)
  const collected=await sale({...last,paymentMethod:undefined,amountPaid:undefined,attemptKey,
    intentDigest:receipt.intentDigest,expectedUpdatedAt:receipt.updatedAt,payments:[{...payment,reference}]},attemptKey)
  expect(collected.status).toBe(200)
  expect(await rows('select method,amount from payments where sale_id=$1',[(await collected.json()).id]))
    .toEqual([{method:'knet',amount:part.total}])
  expect(await rows('select current_stock from warehouse_stock where id=$1',[ingredient[0].id]))
    .toEqual([{current_stock:'0.000'}])
  expect(await rows('select status from restaurant_orders where id=$1',[t7.order.id])).toEqual([{status:'completed'}])
  expect(await rows('select current_order_id from restaurant_tables where id=$1',[t7.order.tableId]))
    .toEqual([{current_order_id:null}])
},120000)
