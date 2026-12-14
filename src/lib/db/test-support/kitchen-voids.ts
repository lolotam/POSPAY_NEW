import {pg,f} from './kitchen-settlement'
export async function withdrawal(actor:string,opening:string|null,at:Date,unitAmount='3.250',correction=crypto.randomUUID(),line=f.a1.line.id){
 const {a,a1}=f
 const batch=crypto.randomUUID(),allocation=crypto.randomUUID()
 await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id) values ($1,$2,$3)',[batch,a.tenantId,a1.order.id])
 await pg.query('insert into kitchen_order_items(id,tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity) values ($1,$2,$3,$4,1)',[allocation,a.tenantId,batch,line])
 await pg.query(`insert into restaurant_order_item_voids(tenant_id,branch_id,correction_id,restaurant_order_id,restaurant_order_item_id,kitchen_order_item_id,quantity,unit_price,value,reason,voided_by,voided_at,pos_opening_entry_id)
   values($1,$2,$3,$4,$5,$6,1,$7,$7,'Wrong order',$8,$9,$10)`,[a.tenantId,a1.branchId,correction,a1.order.id,line,allocation,unitAmount,actor,at.toISOString(),opening])
}
