/** @jest-environment node */
import {readFileSync} from 'node:fs'
import {bill, drawer, pg, f, PUT, request} from '@/lib/db/test-support/kitchen-settlement'
import {PUT as voidSale} from '../sales/[id]/route'
import {POST as create} from '../restaurant-orders/route'

async function diningBill() {
  const body = await bill()
  const id = body.restaurantOrderId
  const table = crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name,status,current_order_id) values ($1,$2,$4,'occupied',$3)", [table,f.a.tenantId,id,table])
  await pg.query("update restaurant_orders set order_type='dine_in',table_id=$1 where id=$2", [table,id])
  return {body,id,table}
}

it.each([false,true])('void reclaims only a free table (reused=%s)', async reused => {
  const {body,id,table} = await diningBill()
  expect((await drawer(body)).status).toBe(200)
  const saleId = (await pg.query<{sale_id:string}>('select sale_id from restaurant_orders where id=$1',[id])).rows[0].sale_id
  let owner=id
  if (reused) {
    owner=(await bill()).restaurantOrderId
    await pg.query("update restaurant_orders set order_type='dine_in',table_id=$1 where id=$2",[table,owner])
    await pg.query("update restaurant_tables set current_order_id=$1,status='occupied' where id=$2",[owner,table])
  }
  const response = await voidSale(request('sales/'+saleId,'PUT',{voidReason:'Incorrect tender'}),{params:Promise.resolve({id:saleId})})
  expect(response.status).toBe(200)
  expect((await response.json()).warningCode).toBe(reused?'TABLE_REASSIGN_REQUIRED':undefined)
  expect((await pg.query('select status,current_order_id from restaurant_tables where id=$1',[table])).rows)
    .toEqual([{status:'occupied',current_order_id:owner}])
  expect((await pg.query('select status,table_id,sale_id from restaurant_orders where id=$1',[id])).rows)
    .toEqual([{status:'closed',table_id:reused?null:table,sale_id:null}])
  if (reused) {
    const free=crypto.randomUUID()
    await pg.query('insert into restaurant_tables(id,tenant_id,name) values ($1,$2,$3)',[free,f.a.tenantId,free])
    const [row]=(await pg.query<{updated_at:Date}>('select updated_at from restaurant_orders where id=$1',[id])).rows
    const assigned=await PUT(request('restaurant-orders/'+id,'PUT',{tableId:free,expectedUpdatedAt:row.updated_at.toISOString()}),{params:Promise.resolve({id})})
    expect(assigned.status).toBe(200)
    expect(await assigned.json()).toMatchObject({tableId:free,status:'closed'})
  }
  expect((await pg.query('select status from restaurant_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([{status:'open'}])
})

it.each(['create','assign'])('maps the running table constraint on %s to a translated conflict',async path=>{
  const {table}=await diningBill()
  await pg.query("update restaurant_tables set current_order_id=null,status='available' where id=$1",[table])
  const data={orderType:'dine_in',tableId:table}
  const body=await bill(), id=body.restaurantOrderId
  await pg.query("update restaurant_orders set status='open' where id=$1",[id])
  const response=path==='create'
    ? await create(request('restaurant-orders','POST',{...data,posOpeningEntryId:f.openings[0].id,
        items:[{itemId:f.a1.line.itemId,itemName:'Hummus',quantity:1,unitPrice:'1.250'}]}))
    : await PUT(request('restaurant-orders/'+id,'PUT',{...data,expectedUpdatedAt:body.expectedUpdatedAt}),{params:Promise.resolve({id})})
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({code:'TABLE_UNAVAILABLE'})
  expect((await pg.query('select current_order_id from restaurant_tables where id=$1',[table])).rows).toEqual([{current_order_id:null}])
})

it.each(['ar','en'])('provides translated table conflict and reassignment messages in %s',locale=>{
  const sales=JSON.parse(readFileSync('messages/'+locale+'/sales.json','utf8'))
  const pos=JSON.parse(readFileSync('messages/'+locale+'/pos.json','utf8'))
  for(const message of [sales.salesList.voidTableInUse,pos.cart.tableUnavailable]){
    expect(message).toEqual(expect.stringMatching(locale==='ar'?/[ء-ي]/:/table/i))
  }
})

import {GET as activeKitchen} from '../kitchen-orders/route'
import {NextRequest} from 'next/server'

it('excludes legacy parents before loading lines or allocations',async()=>{
  const {rows}=await pg.query<{id:string}>(`with parents as (
    insert into restaurant_orders (tenant_id,branch_id,order_no,order_type,status,subtotal,total)
    select $1,$2,'ancient-'||i,case when i%3=0 then 'dine_in'::order_type else 'takeaway'::order_type end,
      case when i%3=1 then 'cancelled' else 'completed' end,1,1
    from generate_series(1,450) i returning id,tenant_id
  ), lines as (
    insert into restaurant_order_items(tenant_id,order_id,item_id,item_name,quantity,unit_price)
    select tenant_id,id,$3,'Legacy',1,1 from parents returning id,order_id
  ), tickets as (
    insert into kitchen_orders(tenant_id,restaurant_order_id) select tenant_id,id from parents
    returning tenant_id,id,restaurant_order_id
  ), allocations as (
    insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id)
    select t.tenant_id,t.id,l.id from tickets t join lines l on l.order_id=t.restaurant_order_id
  ) select id from parents`,[f.a.tenantId,f.a1.branchId,f.a1.line.itemId])
  expect(rows).toHaveLength(450)
  const ids=new Set(rows.map(r=>r.id))
  const queries=jest.spyOn(pg,'query')
  try {
    const response=await activeKitchen(new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'))
    expect(response.status).toBe(200)
    expect((await response.json()).some((r:{restaurantOrderId:string})=>ids.has(r.restaurantOrderId))).toBe(false)
    expect(queries.mock.calls.some(([,params])=>params?.some(value=>(Array.isArray(value)?value:[value]).some(v=>ids.has(String(v)))))).toBe(false)
  } finally {queries.mockRestore()}
})

import {PUT as correct} from '../restaurant-orders/[id]/items/[itemId]/route'

it.each(['correct','cancel'])('takes only shared opening locks before the bill on %s',async path=>{
  const body=await bill(), id=body.restaurantOrderId, itemId=body.cartItems[0].restaurantOrderItemId
  await pg.query("update restaurant_orders set status='open' where id=$1",[id])
  const version={expectedUpdatedAt:body.expectedUpdatedAt}
  const queries=jest.spyOn(pg,'query')
  try {
    const response=path==='correct'
      ? await correct(request('restaurant-orders/'+id+'/items/'+itemId,'PUT',{...version,quantity:2}),{params:Promise.resolve({id,itemId})})
      : await PUT(request('restaurant-orders/'+id,'PUT',{...version,status:'cancelled',cancellationReason:'Wrong order'}),{params:Promise.resolve({id})})
    expect(response.status).toBe(200)
    const locks=queries.mock.calls.map(([sql])=>sql).filter(sql=>/from "pos_opening_entries".*for (update|share)/i.test(sql))
    expect(locks.length).toBeGreaterThanOrEqual(2)
    expect(locks.every(sql=>/for share/i.test(sql))).toBe(true)
  } finally {queries.mockRestore()}
})

it('updates the stored preparation aggregate when settlement cancels pending items',async()=>{
  const {body,id}=await diningBill()
  const batch=crypto.randomUUID()
  await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no) values ($1,$2,$3,1)',[batch,f.a.tenantId,id])
  await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,1)',[f.a.tenantId,batch,body.cartItems[0].restaurantOrderItemId])
  expect((await drawer(body)).status).toBe(200)
  expect((await pg.query('select status from kitchen_orders where id=$1',[batch])).rows).toEqual([{status:'cancelled'}])
})

it.each(['void','recover'])('advances future bill versions on %s',async action=>{
  const body=await bill(),id=body.restaurantOrderId
  expect((await drawer(body)).status).toBe(200)
  const {rows}=await pg.query<{sale_id:string,updated_at:Date}>("update restaurant_orders set updated_at=timestamp '2099-01-02',tip_amount=0.125 where id=$1 returning sale_id,updated_at",[id])
  const saleId=rows[0].sale_id
  const response=action==='void'
    ? await voidSale(request('sales/'+saleId,'PUT',{voidReason:'Wrong payment'}),{params:Promise.resolve({id:saleId})})
    : await PUT(request('restaurant-orders/'+id,'PUT',{status:'completed',expectedUpdatedAt:rows[0].updated_at.toISOString(),skipSaleCreation:true,saleId}),{params:Promise.resolve({id})})
  expect(response.status).toBe(200)
  const saved=await pg.query<{updated_at:Date}>('select updated_at from restaurant_orders where id=$1',[id])
  expect(saved.rows[0].updated_at.getTime()).toBeGreaterThan(rows[0].updated_at.getTime())
})

import {logWarning} from '@/lib/ai/error-logger'
import {POST as send} from '../restaurant-orders/[id]/send/route'

it.each(['ancestry','overdrawn','oversent'])('logs and isolates %s on reads but refuses writes', async scenario=>{
  const body=await bill(), id=body.restaurantOrderId, batch=crypto.randomUUID(), allocation=crypto.randomUUID()
  const lineId=body.cartItems[0].restaurantOrderItemId
  await pg.query("update restaurant_orders set status='open' where id=$1",[id])
  await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id,batch_no) values ($1,$2,$3,1)',[batch,f.a.tenantId,id])
  await pg.query('insert into kitchen_order_items(id,tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,$4,$5)',
    [allocation,f.a.tenantId,batch,scenario==='ancestry'?f.a1.line.id:lineId,scenario==='oversent'?2:1])
  if (scenario==='overdrawn') await pg.query(`insert into restaurant_order_item_voids
    (tenant_id,branch_id,restaurant_order_id,restaurant_order_item_id,kitchen_order_item_id,correction_id,quantity,unit_price,value,reason,voided_by,voided_at)
    values ($1,$2,$3,$4,$5,gen_random_uuid(),2,1.250,2.500,'Wrong order',$6,now())`,[f.a.tenantId,f.a1.branchId,id,lineId,allocation,f.cashier])
  const good=await bill()
  expect((await drawer(good)).status).toBe(200)
  const response=await activeKitchen(new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'))
  expect(response.status).toBe(200)
  const tickets=await response.json()
  expect(tickets).toEqual(expect.arrayContaining([expect.objectContaining({restaurantOrderId:good.restaurantOrderId})]))
  expect(tickets).not.toEqual(expect.arrayContaining([expect.objectContaining({id:batch})]))
  expect(logWarning).toHaveBeenCalled()
  const refused=await send(request('restaurant-orders/'+id+'/send','POST',{expectedUpdatedAt:body.expectedUpdatedAt}),{params:Promise.resolve({id})})
  expect(refused.status).toBe(409)
  expect((await pg.query('select id from kitchen_orders where restaurant_order_id=$1',[id])).rows).toEqual([{id:batch}])
})


it('does not load an old legacy sibling beside a paid automatic batch',async()=>{
  const {body,id}=await diningBill()
  expect((await drawer(body)).status).toBe(200)
  const legacy=crypto.randomUUID()
  await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id) values ($1,$2,$3)',[legacy,f.a.tenantId,id])
  await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id) values ($1,$2,$3)',[f.a.tenantId,legacy,body.cartItems[0].restaurantOrderItemId])
  const queries=jest.spyOn(pg,'query')
  try {
    const response=await activeKitchen(new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'))
    const reads=await Promise.all(queries.mock.results.map(result=>result.value))
    expect(reads.some(result=>JSON.stringify(result).includes(legacy))).toBe(false)
    expect(await response.json()).toEqual(expect.arrayContaining([expect.objectContaining({restaurantOrderId:id,paid:true,batchNo:1})]))
  } finally {queries.mockRestore()}
})


async function settledDiningBill() {
  const {body,id,table}=await diningBill()
  expect((await drawer(body)).status).toBe(200)
  const saleId=(await pg.query<{sale_id:string}>('select sale_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,id])).rows[0].sale_id
  const voidInvoice=()=>voidSale(request('sales/'+saleId,'PUT',{voidReason:'Incorrect tender'}),{params:Promise.resolve({id:saleId})})
  return {id,table,saleId,voidInvoice}
}

it('locks the dining table after branch locks and before ledger planning on void',async()=>{
  const {voidInvoice}=await settledDiningBill()
  const queries=jest.spyOn(pg,'query')
  try {
    expect((await voidInvoice()).status).toBe(200)
    const statements=queries.mock.calls.map(([sql])=>sql)
    const branch=statements.findIndex(sql=>sql.includes('pos_open_table_bills'))
    const table=statements.findIndex(sql=>/from "restaurant_tables".*for update/i.test(sql))
    const ledger=statements.findIndex(sql=>sql.includes('from "gl_entries"'))
    expect(branch).toBeGreaterThanOrEqual(0)
    expect(table).toBeGreaterThan(branch)
    expect(ledger).toBeGreaterThan(table)
  } finally {queries.mockRestore()}
})

it.each(['ro_running_table','other_unique'])('recovers only the running table collision on reopen (%s)',async constraint=>{
  const {id,table,saleId,voidInvoice}=await settledDiningBill()
  // Simulate the unique-index result after the optimistic occupancy read.
  await pg.exec(`create function simulate_reopen_conflict() returns trigger language plpgsql as $$
    begin
      if old.status='completed' and new.status='closed' and new.table_id is not null then
        raise unique_violation using constraint='${constraint}';
      end if;
      return new;
    end $$;
    create trigger simulate_reopen before update on restaurant_orders
    for each row execute function simulate_reopen_conflict()`)
  try {
    const response=await voidInvoice()
    const conflict=constraint==='ro_running_table'
    expect(response.status).toBe(conflict?200:500)
    if(conflict) expect(await response.json()).toMatchObject({warningCode:'TABLE_REASSIGN_REQUIRED',status:'void'})
    expect((await pg.query('select status,table_id,sale_id from restaurant_orders where tenant_id=$1 and id=$2',[f.a.tenantId,id])).rows)
      .toEqual([conflict?{status:'closed',table_id:null,sale_id:null}:{status:'completed',table_id:table,sale_id:saleId}])
    expect((await pg.query('select status,current_order_id,occupied_at from restaurant_tables where tenant_id=$1 and id=$2',[f.a.tenantId,table])).rows)
      .toEqual([{status:'available',current_order_id:null,occupied_at:null}])
    expect((await pg.query('select status from restaurant_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([{status:'open'}])
  } finally {
    await pg.exec('drop trigger simulate_reopen on restaurant_orders; drop function simulate_reopen_conflict()')
  }
})

it.each(['closed','completed'])('returns TABLE_REQUIRED for detached dine-in transitions to %s',async status=>{
  const body=await bill(),id=body.restaurantOrderId
  await pg.query("update restaurant_orders set order_type='dine_in',status=$1 where tenant_id=$2 and id=$3",
    [status==='closed'?'open':'closed',f.a.tenantId,id])
  const response=status==='completed'?await drawer(body):await PUT(request('restaurant-orders/'+id,'PUT',
    {status,expectedUpdatedAt:body.expectedUpdatedAt}),{params:Promise.resolve({id})})
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({code:'TABLE_REQUIRED'})
  expect((await pg.query('select status from restaurant_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([{status:'open'}])
})
