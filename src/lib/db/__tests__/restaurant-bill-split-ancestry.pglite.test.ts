/** @jest-environment node */
import { createMigratedPglite } from '../test-support/replay-migrations'
import { seedSplitFixture } from '../test-support/restaurant-bill-split-fixture'
import { allocateFixture, issueFixture } from '../test-support/split-ancestry'

it('qualifies sources, checks reduced fractions and protects issued parts', async () => {
  const pg = await createMigratedPglite()
  try {
    const f = await seedSplitFixture(pg)
    const id = await allocateFixture(pg, f.t7.order.id, f.cashier)
    for (const [tenant,branch,visible] of [
      [f.a.tenantId,f.a1.branchId,true],[f.a.tenantId,f.a2.branchId,false],
      [f.b.tenantId,f.b1.branchId,false],[f.b.tenantId,f.b2.branchId,false],
    ] as const) {
      await pg.transaction(async tx => {
        await tx.query("select set_config('app.tenant_id',$1,true),set_config('app.branch_ids',$2,true)",[tenant,branch])
        await tx.query('set local role app_user')
        for (const table of ['restaurant_bill_parts','restaurant_bill_part_lines']) {
          const records=await tx.query('select id from '+table+' where order_id=$1',[f.t7.order.id])
          expect(records.rows.length>0).toBe(visible)
          if(!visible)expect((await tx.query('delete from '+table+' where order_id=$1 returning id',[f.t7.order.id])).rows).toEqual([])
        }
      })
    }
    for (const source of [f.a2.line.id, f.b1.line.id, f.maximum.sources[0].id]) {
      await expect(pg.query(`update restaurant_bill_part_lines set restaurant_order_item_id=$1
        where id=(select id from restaurant_bill_part_lines where part_id=$2 limit 1)`, [source, id]))
        .rejects.toMatchObject({ code: '23503' })
    }
    for (const n of ['0','-1','1.5','NaN','Infinity','2','1'.repeat(129)]) {
      await expect(pg.query(`update restaurant_bill_part_lines set quantity_numerator=$1,
        quantity_denominator=2 where part_id=$2`, [n, id])).rejects.toMatchObject({ code: '23514' })
    }
    await expect(pg.query('update restaurant_bill_parts set pending_attempt_key=gen_random_uuid() where id=$1', [id]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pg.query(`update restaurant_bill_parts set pending_attempt_key=gen_random_uuid(),
      pending_attempt='{}' where order_id=$1`, [f.t7.order.id])).rejects.toMatchObject({ code: '23505' })
    await expect(pg.query('update restaurant_bill_parts set order_id=$1 where id=$2',[f.maximum.order.id,id]))
      .rejects.toMatchObject({code:'23503'})
    await expect(pg.query('delete from restaurant_bill_parts where order_id=$1',[f.t7.order.id]))
      .rejects.toMatchObject({code:'23514'})
    const mismatch = { code: '23514', message: 'SPLIT_ORDER_MISMATCH' }
    const plain = `insert into sales(tenant_id,branch_id,invoice_no,restaurant_order_id,total,status)
      values ($1,$2,$3,$4,1,$5) returning id`
    const owner = [f.a.tenantId, f.a1.branchId]
    await expect(pg.query(plain, [...owner, 'PLAIN', f.t7.order.id, 'pending']))
      .rejects.toMatchObject(mismatch)
    const voided = await pg.query<{id:string}>(plain, [...owner, 'VOIDED', f.t7.order.id, 'void'])
    await expect(pg.query("update sales set status='pending' where id=$1", [voided.rows[0].id]))
      .rejects.toMatchObject(mismatch)
    const detached = await pg.query<{id:string}>(plain, [...owner, 'DETACHED', null, 'pending'])
    await expect(pg.query('update sales set restaurant_order_id=$1 where id=$2',
      [f.t7.order.id, detached.rows[0].id])).rejects.toMatchObject(mismatch)

    const mislabeledInvoice = issueFixture
      .replace('restaurant_bill_part_id,restaurant_part_no', 'restaurant_order_type,restaurant_bill_part_id,restaurant_part_no')
      .replace('order_id,id,part_no', "order_id,'delivery'::order_type,id,part_no")
    await expect(pg.query(mislabeledInvoice, [id, 'MISLABELED']))
      .rejects.toMatchObject({ code: '23514', message: 'SPLIT_DELIVERY_SNAPSHOT_MISMATCH' })

    await pg.query(issueFixture, [id, 'FIRST'])
    await expect(pg.query(`update sales set restaurant_order_type='delivery', status='void'
      where restaurant_bill_part_id=$1`, [id])).rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('update sales set delivery_fee_charged=1 where restaurant_bill_part_id=$1', [id]))
      .rejects.toMatchObject({ code: '23514', message: 'SPLIT_INVOICE_IMMUTABLE' })
    await expect(pg.query('delete from sales where restaurant_bill_part_id=$1', [id]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('update sales set restaurant_loyalty_reduction=1 where restaurant_bill_part_id=$1',[id]))
      .rejects.toMatchObject({code:'23514'})
    await expect(pg.transaction(async tx => {
      await tx.query('update restaurant_orders set split_automatic_batch_id=$1 where id=$2',
        [crypto.randomUUID(),f.t7.order.id])
      await tx.query('set constraints all immediate')
    })).rejects.toMatchObject({code:'23503'})
    await expect(pg.query(`insert into sales(tenant_id,branch_id,invoice_no,is_return,return_against,total)
      select tenant_id,branch_id,'BAD-RETURN',true,id,-1 from sales where restaurant_bill_part_id=$1`,[id]))
      .rejects.toMatchObject({code:'23503'})
    await expect(pg.query(`insert into refunds(tenant_id,sale_id,branch_id,amount,method)
      select tenant_id,id,branch_id,1,'cash' from sales where restaurant_bill_part_id=$1`,[id]))
      .rejects.toMatchObject({code:'23503'})
    await expect(pg.query(`insert into sale_items(tenant_id,sale_id,item_name,quantity,unit_price,total,
      restaurant_branch_id,restaurant_order_id,restaurant_bill_part_id,restaurant_bill_part_line_id,
      restaurant_order_item_id,serial_number_ids)
      select l.tenant_id,s.id,'Meal',l.posting_quantity,1,l.total,l.branch_id,l.order_id,l.part_id,l.id,
      l.restaurant_order_item_id,jsonb_build_array(gen_random_uuid())
      from restaurant_bill_part_lines l join sales s on s.restaurant_bill_part_id=l.part_id
      where l.part_id=$1 and l.posting_quantity=0.5 limit 1`,[id])).rejects.toMatchObject({code:'23514'})
    const receipt = `insert into payments(tenant_id,branch_id,sale_id,method,amount,reference,
      terminal_id,terminal_business_date,pos_opening_entry_id)
      select tenant_id,branch_id,id,'knet',1,'000042','T1',date '2026-12-12',$2
      from sales where restaurant_bill_part_id=$1`
    await pg.query(receipt, [id, f.openings[0].id])
    await expect(pg.query('update payments set branch_id=$1 where terminal_id=$2',[f.a2.branchId,'T1']))
      .rejects.toMatchObject({code:'23503'})
    await expect(pg.query(`insert into sale_items(tenant_id,sale_id,item_name,quantity,unit_price,total)
      select tenant_id,id,'unrelated',1,1,1 from sales where restaurant_bill_part_id=$1`,[id]))
      .rejects.toMatchObject({code:'23503'})
    await expect(pg.query(receipt, [id, f.openings[0].id])).rejects.toMatchObject({ code: '23505' })
    await expect(pg.query('update payments set split_collection_unassigned=true where tenant_id=$1',
      [f.a.tenantId])).rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('update restaurant_bill_parts set created_by=$1 where id=$2', [f.foreign, id]))
      .rejects.toMatchObject({ code: '23503' })
    await expect(pg.query('update restaurant_orders set split_automatic_batch_id=gen_random_uuid() where id=$1',
      [f.t7.order.id])).rejects.toMatchObject({ code: '23503' })
    await expect(pg.query(issueFixture, [id, 'SECOND'])).rejects.toMatchObject({ code: '23505' })
    await expect(pg.query('update restaurant_bill_parts set total=0 where id=$1', [id]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('update restaurant_bill_part_lines set posting_quantity=0 where part_id=$1', [id]))
      .rejects.toMatchObject({ code: '23514' })
    await expect(pg.query('delete from restaurant_bill_parts where id=$1', [id]))
      .rejects.toMatchObject({ code: '23503' })
    await expect(pg.query("update sales set status='void' where restaurant_bill_part_id=$1", [id]))
      .rejects.toMatchObject({ code: '23514' })
  } finally {
    await pg.close()
  }
}, 240_000)
