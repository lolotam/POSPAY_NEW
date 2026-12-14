/** @jest-environment node */
import {mockPublication,bill,drawer,pay,pg,unchanged} from '@/lib/db/test-support/kitchen-settlement'
it.each(['kitchen_orders','kitchen_order_items','payments'])('rolls back failures at %s',async table=>{
 await pg.exec("create or replace function fail_settlement() returns trigger language plpgsql as $$ begin raise exception 'injected'; end $$; create trigger reject_insert after insert on "+table+" for each row execute function fail_settlement()")
 try{
  for(let i=0;i<10;i++){
   const body=await bill()
   const result=await (i%2?drawer(body):pay(body))
   expect(result.status).toBe(500)
   await unchanged(body.restaurantOrderId)
   expect(mockPublication).not.toHaveBeenCalled()
   for(const name of ['kitchen_orders','kitchen_order_items','sale_items','payments','stock_movements','gl_entries','idempotency_keys']) expect((await pg.query('select * from '+name)).rows).toEqual([])
  }
 }finally{await pg.exec('drop trigger reject_insert on '+table)}
})
