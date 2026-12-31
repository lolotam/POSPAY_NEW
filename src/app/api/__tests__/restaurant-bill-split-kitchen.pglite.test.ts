/** @jest-environment node */
import {freshSplitScenario,splitScenario} from '@/lib/db/test-support/split-scenario'

async function readSettlementState({f,t7,rows}:ReturnType<typeof splitScenario>,key:string){
  const order=[t7.order.id]
  const tenant=[f.a.tenantId]
  return {
    stock:await rows('select * from warehouse_stock where tenant_id=$1 order by id',tenant),
    movements:await rows('select * from stock_movements where tenant_id=$1 order by id',tenant),
    sales:await rows('select * from sales where restaurant_order_id=$1 order by id',order),
    saleItems:await rows(`select i.* from sale_items i join sales s on s.id=i.sale_id
      where s.restaurant_order_id=$1 order by i.id`,order),
    payments:await rows(`select p.*,p.terminal_business_date::text as terminal_date from payments p join sales s on s.id=p.sale_id
      where s.restaurant_order_id=$1 order by p.id`,order),
    gl:await rows('select * from gl_entries where tenant_id=$1 order by id',tenant),
    counter:await rows("select last_value from document_counters where tenant_id=$1 and series='INV'",tenant),
    parts:await rows('select * from restaurant_bill_parts where order_id=$1 order by part_no',order),
    order:await rows('select * from restaurant_orders where id=$1',order),
    table:await rows('select * from restaurant_tables where id=$1',[t7.order.tableId]),
    kitchen:await rows('select * from kitchen_orders where restaurant_order_id=$1 order by id',order),
    idempotency:await rows('select * from idempotency_keys where tenant_id=$1 and key=$2',[...tenant,key]),
  }
}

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
it('refuses the last cash payment on short recipe stock and settles once after restock',async()=>{
  const scenario=await freshSplitScenario()
  const {f,t7,rows,singleProduct,confirm,sale,partBody}=scenario
  await singleProduct(f.shared)
  const {saved,body}=await confirm(undefined,2)
  const first=await sale(body)
  expect(first.status).toBe(200)
  const issued=await first.json()
  const ingredient=await rows(`update warehouse_stock set current_stock=1 where warehouse_id=$1
    and item_id in (select ingredient_item_id from recipe_ingredients where recipe_id=$2) returning id`,
    [f.a1.warehouseId,f.recipe.id])
  expect(ingredient).toHaveLength(1)
  const payload=partBody(saved.split.parts[1],issued.updatedAt,body.allocationDigest)
  const key=crypto.randomUUID()
  const before=await readSettlementState(scenario,key)
  expect(before.stock).toEqual(expect.arrayContaining([expect.objectContaining({
    id:ingredient[0].id,current_stock:'1.000',reserved_stock:'0.000',
  })]))
  expect(before.sales).toMatchObject([{id:issued.id,restaurant_bill_part_id:body.restaurantBillPartId}])
  expect(before.payments).toMatchObject([{sale_id:issued.id,method:'cash',amount:body.total}])
  expect(before.order).toMatchObject([{status:'closed'}])
  expect(before.table).toMatchObject([{status:'occupied',current_order_id:t7.order.id}])

  const refused=await sale(payload,key)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({code:'INSUFFICIENT_STOCK'})
  expect(await readSettlementState(scenario,key)).toEqual(before)

  await rows('update warehouse_stock set current_stock=2 where id=$1',[ingredient[0].id])
  const last=await sale(payload,key)
  expect(last.status).toBe(200)
  const settled=await last.clone().json()
  expect(await rows('select amount from payments where sale_id=$1',[(await last.json()).id]))
    .toEqual([{amount:saved.split.parts[1].total}])
  expect(await rows('select current_stock from warehouse_stock where id=$1',[ingredient[0].id]))
    .toEqual([{current_stock:'0.000'}])
  expect(await rows('select status from restaurant_orders where id=$1',[t7.order.id])).toEqual([{status:'completed'}])
  expect(await rows('select current_order_id from restaurant_tables where id=$1',[t7.order.tableId]))
    .toEqual([{current_order_id:null}])
  const after=await readSettlementState(scenario,key)
  expect(after.sales).toHaveLength(2)
  expect(after.payments).toHaveLength(2)
  expect(after.payments).toContainEqual(before.payments[0])
  expect(after.movements.filter(m=>m.reference_type==='restaurant_order'&&m.reference_id===t7.order.id))
    .toMatchObject([{type:'out',quantity:'2.000'}])
  const replay=await sale(payload,key)
  expect(replay.status).toBe(200)
  expect(await replay.json()).toMatchObject({id:settled.id})
  expect(await readSettlementState(scenario,key)).toEqual(after)
},120000)

it('keeps KNET approval on recipe stock refusal and settles with the same approval after restock',async()=>{
  const scenario=await freshSplitScenario()
  const {f,t7,rows,singleProduct,confirm,sale,partBody,split}=scenario
  await singleProduct(f.shared)
  const {saved,body}=await confirm(undefined,2)
  const first=await sale(body)
  expect(first.status).toBe(200)
  const issued=await first.json()
  const part=saved.split.parts[1]
  const last=partBody(part,issued.updatedAt,body.allocationDigest)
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
  expect(receipt.state).toBe('approved')
  const ingredient=await rows(`update warehouse_stock set current_stock=1 where warehouse_id=$1
    and item_id in (select ingredient_item_id from recipe_ingredients where recipe_id=$2) returning id`,
    [f.a1.warehouseId,f.recipe.id])
  expect(ingredient).toHaveLength(1)
  const payload={...last,paymentMethod:undefined,amountPaid:undefined,attemptKey,
    intentDigest:receipt.intentDigest,expectedUpdatedAt:receipt.updatedAt,payments:[{...payment,reference}]}
  const before=await readSettlementState(scenario,attemptKey)
  expect(before.stock).toEqual(expect.arrayContaining([expect.objectContaining({
    id:ingredient[0].id,current_stock:'1.000',reserved_stock:'0.000',
  })]))
  expect(before.sales).toMatchObject([{id:issued.id,restaurant_bill_part_id:body.restaurantBillPartId}])
  expect(before.payments).toMatchObject([{sale_id:issued.id,method:'cash',amount:body.total}])
  expect(before.order).toMatchObject([{status:'closed'}])
  expect(before.table).toMatchObject([{status:'occupied',current_order_id:t7.order.id}])
  expect(before.parts[1]).toMatchObject({
    id:part.id,
    pending_attempt_key:attemptKey,
    pending_attempt:{
      state:'approved',revision:receipt.attemptRevision,version:receipt.updatedAt,intentDigest:receipt.intentDigest,
      results:{0:{outcome:'approved',reference,actualAmount:part.total,currency:'KWD'}},
    },
  })

  const refused=await sale(payload,attemptKey)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({code:'INSUFFICIENT_STOCK'})
  expect(await readSettlementState(scenario,attemptKey)).toEqual(before)

  await rows('update warehouse_stock set current_stock=2 where id=$1',[ingredient[0].id])
  const collected=await sale(payload,attemptKey)
  expect(collected.status).toBe(200)
  const settled=await collected.clone().json()
  expect(await rows('select method,amount from payments where sale_id=$1',[(await collected.json()).id]))
    .toEqual([{method:'knet',amount:part.total}])
  expect(await rows('select current_stock from warehouse_stock where id=$1',[ingredient[0].id]))
    .toEqual([{current_stock:'0.000'}])
  expect(await rows('select status from restaurant_orders where id=$1',[t7.order.id])).toEqual([{status:'completed'}])
  expect(await rows('select current_order_id from restaurant_tables where id=$1',[t7.order.tableId]))
    .toEqual([{current_order_id:null}])
  const after=await readSettlementState(scenario,attemptKey)
  expect(after.sales).toHaveLength(2)
  expect(after.payments).toHaveLength(2)
  expect(after.payments).toContainEqual(before.payments[0])
  expect(after.payments.filter(p=>p.method==='knet')).toMatchObject([{
    sale_id:settled.id,reference,terminal_id:terminal.terminalId,terminal_date:terminal.businessDate,
  }])
  expect(after.parts[1]).toMatchObject({id:part.id,pending_attempt_key:null,pending_attempt:null})
  expect(after.movements.filter(m=>m.reference_type==='restaurant_order'&&m.reference_id===t7.order.id))
    .toMatchObject([{type:'out',quantity:'2.000'}])
  const replay=await sale(payload,attemptKey)
  expect(replay.status).toBe(200)
  expect(await replay.json()).toMatchObject({id:settled.id})
  expect(await readSettlementState(scenario,attemptKey)).toEqual(after)
},120000)

it('R8 split POS settles a saved 250 g recipe as 0.250 kg once',async()=>{
  const {f,t7,rows,singleProduct,confirm,sale,partBody}=await freshSplitScenario()
  await singleProduct(f.shared)
  const [ingredient]=await rows('select * from recipe_ingredients where recipe_id=$1',[f.recipe.id])
  const [gram]=await rows(`insert into units_of_measure (tenant_id,code,name_en,name_ar)
    values ($1,'g','Gram','غرام') returning id`,[f.a.tenantId])
  const [flour]=await rows(`insert into items (tenant_id,name,unit,track_stock,cost_price)
    values ($1,'Recipe flour','kg',true,1.200) returning id`,[f.a.tenantId])
  const [mapping]=await rows(`insert into item_units (tenant_id,item_id,unit_id,conversion_factor,
    quantity_increment,allow_purchase,allow_sale,allow_consumption)
    values ($1,$2,$3,0.001,0.0001,true,false,true) returning id`,
  [f.a.tenantId,flour.id,gram.id])
  await rows(`update recipe_ingredients set quantity=250,unit='g',item_unit_id=$1,conversion_factor=0.001,
    base_quantity=0.250,base_unit_code='kg',unit_version=1,quantity_increment=0.0001,ingredient_item_id=$2 where id=$3`,
  [mapping.id,flour.id,ingredient.id])
  const stockKey=[f.a1.warehouseId,flour.id]
  await rows(`insert into warehouse_stock (tenant_id,warehouse_id,item_id,current_stock)
    values ($1,$2,$3,300)`,[f.a.tenantId,...stockKey])
  const stock=()=>rows('select current_stock from warehouse_stock where warehouse_id=$1 and item_id=$2',stockKey)
  const movements=()=>rows(`select quantity from stock_movements
    where reference_type='restaurant_order' and reference_id=$1 and item_id=$2`,[t7.order.id,flour.id])
  try {
    const {saved,body}=await confirm(undefined,2)
    const first=await sale(body)
    expect(first.status).toBe(200)
    expect(await stock()).toEqual([{current_stock:'300.000'}])
    expect(await movements()).toEqual([])
    const payload=partBody(saved.split.parts[1],(await first.json()).updatedAt,body.allocationDigest)
    const key=crypto.randomUUID()
    const final=await sale(payload,key)
    expect(final.status).toBe(200)
    const receipt=await final.json()
    expect({stock:await stock(),movements:await movements()}).toEqual({
      stock:[{current_stock:'299.750'}],movements:[{quantity:'0.250'}],
    })
    const replay=await sale(payload,key)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toMatchObject({id:receipt.id})
    expect(await movements()).toEqual([{quantity:'0.250'}])
  } finally {
    await rows(`update recipe_ingredients set quantity=$1,unit=$2,item_unit_id=$3,conversion_factor=$4,
      base_quantity=$5,base_unit_code=$6,unit_version=$7,quantity_increment=$8,ingredient_item_id=$9 where id=$10`,
    [ingredient.quantity,ingredient.unit,ingredient.item_unit_id,ingredient.conversion_factor,
      ingredient.base_quantity,ingredient.base_unit_code,ingredient.unit_version,ingredient.quantity_increment,
      ingredient.ingredient_item_id,ingredient.id])
  }
},120000)
