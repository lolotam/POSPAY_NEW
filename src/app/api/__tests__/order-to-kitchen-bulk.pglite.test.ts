/** @jest-environment node */
import {bill,drawer,request,pg,f} from '@/lib/db/test-support/kitchen-settlement'
import {PUT,GET} from '../kitchen-orders/[id]/route'
async function ticket(){
 const body=await bill()
 expect((await drawer(body)).status).toBe(200)
 const row=await pg.query<{id:string}>('select id from kitchen_orders where restaurant_order_id=$1',[body.restaurantOrderId])
 const id=row.rows[0].id, ctx={params:Promise.resolve({id})}
 const read=async()=> (await GET(request('kitchen-orders/'+id,'PUT',{}),ctx)).json()
 const act=(action:string,key=crypto.randomUUID())=>{
   const req=request('kitchen-orders/'+id,'PUT',{action})
   req.headers.set('Idempotency-Key',key)
   return PUT(req,ctx)
 }
 expect((await pg.query('select id from kitchen_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
 return {id,read,act,body}
}

it('rolls back one line to pending and replays the partial result exactly',async()=>{
 const {id,act,read,body}=await ticket()
 const failed=(await read()).items[0].id
 const line=crypto.randomUUID()
 await pg.query("insert into restaurant_order_items(id,tenant_id,order_id,item_name,quantity,unit_price) values ($1,$2,$3,'Extra',2,1)",[line,f.a.tenantId,body.restaurantOrderId])
 await pg.query('insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,2)',[f.a.tenantId,id,line])
 await pg.exec("create function fail_ready() returns trigger language plpgsql as $$ begin if new.status='ready' and new.id='"+failed+"' then raise exception 'retry line'; end if; return new; end $$; create trigger fail_ready before update on kitchen_order_items for each row execute function fail_ready()")
 const key=crypto.randomUUID()
 const result=await (await act('all_ready',key)).json()
 expect(result).toMatchObject({outcome:'partial',pendingItems:1,readyItems:2,results:expect.arrayContaining([expect.objectContaining({itemId:failed,outcome:'failed',status:'pending'})])})
 await pg.exec('drop trigger fail_ready on kitchen_order_items')
 expect(await (await act('all_ready',key)).json()).toEqual(result)
 expect(await (await act('all_ready')).json()).toMatchObject({outcome:'complete',readyItems:3,results:expect.arrayContaining([expect.objectContaining({outcome:'skipped'})])})
})

it('skips ineligible work and rolls back a fatal database error',async()=>{
 const {act,read}=await ticket()
 expect(await (await act('mark_served')).json()).toMatchObject({outcome:'skipped',pendingItems:1})
 await pg.exec("create function fail_fatal() returns trigger language plpgsql as $$ begin if new.status='ready' then raise exception 'fatal' using errcode='XX000'; end if; return new; end $$; create trigger fail_fatal before update on kitchen_order_items for each row execute function fail_fatal()")
 try{expect((await act('all_ready')).status).toBe(500)}
 finally{await pg.exec('drop trigger fail_fatal on kitchen_order_items')}
 expect(await read()).toMatchObject({pendingItems:1,readyItems:0})
 expect(await (await act('all_ready')).json()).toMatchObject({outcome:'complete',readyItems:1})
})
