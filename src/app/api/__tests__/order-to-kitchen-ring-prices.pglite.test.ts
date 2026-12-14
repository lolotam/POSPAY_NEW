/** @jest-environment node */
import {bill,drawer,pay,pg} from '@/lib/db/test-support/kitchen-settlement'
it.each(['drawer','pos'])('preserves the accepted cheese price via %s',async writer=>{
 const body=await bill(),line=body.cartItems[0],id=crypto.randomUUID()
 const modifiers=[{id,name:'Extra Cheese',price:'0.250'}]
 await pg.query("update restaurant_order_items set unit_price=3,modifiers=$1 where id=$2",[JSON.stringify(modifiers),line.restaurantOrderItemId])
 await pg.query("update restaurant_orders set total=3,subtotal=3 where id=$1",[body.restaurantOrderId])
 await pg.query("update items set selling_price=4 where id=$1",[line.itemId])
 Object.assign(body,{subtotal:'3.000',total:'3.000',payments:[{method:'cash',amount:'3.000'}]})
 Object.assign(line,{unitPrice:'3.000',total:'3.000',modifiers})
 expect((await (writer==='pos'?pay(body):drawer(body))).status).toBe(200)
 expect((await pg.query('select unit_price,restaurant_modifiers from sale_items where restaurant_order_item_id=$1',[line.restaurantOrderItemId])).rows)
  .toEqual([{unit_price:'3.000',restaurant_modifiers:modifiers}])
})
