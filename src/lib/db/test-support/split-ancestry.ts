import type { PGlite } from '@electric-sql/pglite'

export async function allocateFixture(pg: PGlite, orderId: string, actor: string) {
  const part = crypto.randomUUID()
  await pg.query(`with parent as (
    update restaurant_orders set split_mode='equal', split_currency='KWD',
      split_allocation_digest=repeat('a',64) where id=$3 returning *
  ) insert into restaurant_bill_parts
    (id,tenant_id,branch_id,order_id,part_no,mode,subtotal,discount_amount,tax_amount,tax_breakdown,tip_amount,total,created_by)
    select case when n=1 then $1::uuid else gen_random_uuid() end, tenant_id,branch_id,id,n,'equal',
      subtotal/2,0,0,'[]',0,total/2,$2 from parent cross join generate_series(1,2) n`,
  [part, actor, orderId])
  await pg.query(`insert into restaurant_bill_part_lines
    (tenant_id,branch_id,order_id,part_id,restaurant_order_item_id,quantity_numerator,quantity_denominator,
     posting_quantity,gross_amount,discount_amount,tax_amount,tax_breakdown,total)
    select p.tenant_id,p.branch_id,p.order_id,p.id,i.id,div(i.quantity,gcd(i.quantity,2)),div(2,gcd(i.quantity,2)),
      i.quantity/2.0,i.quantity*i.unit_price/2,0,0,'[]',i.quantity*i.unit_price/2
    from restaurant_bill_parts p join restaurant_order_items i using(tenant_id,order_id)
    where p.order_id=$1`, [orderId])
  return part
}

export const issueFixture = `insert into sales(tenant_id,branch_id,invoice_no,restaurant_order_id,
  restaurant_bill_part_id,restaurant_part_no,restaurant_part_count,restaurant_part_mode,
  restaurant_allocated_total,restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence,total)
  select tenant_id,branch_id,$2,order_id,id,part_no,2,mode,total,tip_amount,0,0,'{}',total
  from restaurant_bill_parts where id=$1 returning id`
