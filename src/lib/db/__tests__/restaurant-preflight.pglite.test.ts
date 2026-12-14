/** @jest-environment node */
import {readFileSync} from 'node:fs'
import {createMigratedPglite} from '../test-support/replay-migrations'
import {seedRestaurantFixture} from '../test-support/restaurant-fixture'

const migration=readFileSync('drizzle/0166_restaurant_kitchen_integrity.sql','utf8')
const checks=migration.split('--> statement-breakpoint')[1]
jest.setTimeout(120000)

it('identifies the tenant and first offending order or table for all three guards',async()=>{
  const pg=await createMigratedPglite({until:'0165_salon_staff_documents'})
  try {
    const {a1,a2,b1}=await seedRestaurantFixture(pg)
    const preflight=readFileSync('specs/002-order-to-kitchen-integrity/preflight.sql','utf8')
    await pg.exec(preflight)
    const {tenantId,id}=a1.order
    const table=crypto.randomUUID()
    await pg.query("insert into restaurant_tables(id,tenant_id,name,status) values ($1,$2,'Private label','available')",[table,tenantId])
    for (const scenario of ['ancestry','sale','table','duplicate']) {
      const attempt=pg.transaction(async tx=>{
        if (scenario==='ancestry') await tx.query(`with header as (
          insert into kitchen_orders(tenant_id,restaurant_order_id) values ($1,$2) returning id
        ) insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id)
          select $1,id,$3 from header`,[tenantId,id,b1.line.id])
        if (scenario==='sale') await tx.query(`with invoice as (
          insert into sales(tenant_id,branch_id,invoice_no) values ($1,$2,'Private invoice') returning id
        ) update restaurant_orders set sale_id=(select id from invoice) where id=$3`,[tenantId,a2.branchId,id])
        if (scenario==='table'||scenario==='duplicate') {
          if(scenario==='duplicate') await tx.query("update restaurant_tables set status='occupied' where id=$1",[table])
          await tx.query("update restaurant_orders set order_type='dine_in',table_id=$1 where id=any($2::uuid[])",[table,scenario==='table'?[id]:[id,a2.order.id]])
        }
        const reports=await tx.exec(preflight)
        const result=reports[scenario==='ancestry'?0:scenario==='sale'?1:2]
        expect(result.rows[0]).toMatchObject({tenant_id:tenantId,...(['duplicate','table'].includes(scenario)?{table_id:table}:{order_id:id})})
        await tx.exec(migration.split('--> statement-breakpoint')[0])
        await tx.exec(checks)
        throw new Error('Expected guard')
      })
      const record=['table','duplicate'].includes(scenario)?table:id
      await expect(attempt).rejects.toThrow(new RegExp(tenantId+'.*'+record))
      await expect(attempt).rejects.not.toThrow(/Private/)
    }
    // A duplicate on historical work must not inflate the running count.
    for(const site of [a1,a2,b1]){
      await pg.query(`with headers as (
        insert into kitchen_orders(tenant_id,restaurant_order_id)
        select $1,$2 from generate_series(1,2) returning id
      ) insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id)
        select $1,id,$3 from headers`,[site.order.tenantId,site.order.id,site.line.id])
    }
    await pg.query("update restaurant_orders set status='completed' where id=$1",[a2.order.id])
    const counts=(await pg.exec(preflight))[3].rows as {extras:unknown}[]
    expect(counts).toHaveLength(2)
    for(const row of counts) expect(Number(row.extras)).toBe(1)
    await pg.transaction(async tx=>{await tx.exec(migration)})
    const result=await pg.query<{indexdef:string}>("select indexdef from pg_indexes where indexname='void_shift'")
    expect(result.rows[0].indexdef).toContain('(tenant_id, pos_opening_entry_id, voided_by)')
  } finally {await pg.close()}
})

it('indexes opening reports by actor and counts only running legacy duplicates',()=>{
  expect(migration).toMatch(/void_shift ON restaurant_order_item_voids\(tenant_id,\s*pos_opening_entry_id,\s*voided_by\)/)
  expect(checks.slice(checks.indexOf('FOR duplicate IN'))).toMatch(/status IN \('open','closed'\)/)
})
