/** @jest-environment node */
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { recalculateDocumentTax } from '../tax-recalculate'

it('sums rounded components as text under tenant RLS without changing numeric consumers', async () => {
  const pg = await createMigratedPglite()
  try {
    const { a, b, a1, b1 } = await seedRestaurantFixture(pg)
    for (const [tenant, site, rate] of [[a, a1, '5'], [b, b1, '20']] as const) {
      const id = crypto.randomUUID()
      await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,'VAT')", [id, tenant.tenantId])
      await pg.query("insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate) values ($1,$2,'VAT',$3)",
        [tenant.tenantId, id, rate])
      await pg.query('update items set tax_template_id=$1 where tenant_id=$2 and id=$3', [id, tenant.tenantId, site.line.itemId])
    }
    const db = drizzle(pg, { schema })
    await db.transaction(async tx => {
      await tx.execute(sql`set local role app_user`)
      await tx.execute(sql`select set_config('app.tenant_id',${a.tenantId},true),set_config('app.branch_ids','*',true)`)
      const lines = [a1, a1].map(site => ({ itemId: site.line.itemId, lineTotal: '0.010' }))
      const numeric = await recalculateDocumentTax(tx, a.tenantId, lines, { type: 'sales' })
      expect(numeric).toMatchObject({ subtotal: 0.02, totalTax: 0.002, exclusiveTax: 0.002, total: 0.022 })
      const options = { type: 'sales', result: 'exact' } as const
      const exact = await recalculateDocumentTax(tx, a.tenantId, lines, options)
      expect(exact).toMatchObject({
        subtotal: '0.020', totalTax: '0.002', exclusiveTax: '0.002', total: '0.022',
        taxBreakdown: [{ amount: '0.002' }],
      })
      expect(exact.perItemTax).toHaveLength(2)
      for (const line of exact.perItemTax) {
        expect(line).toMatchObject({ baseAmount: '0.010', taxAmount: '0.001', totalAmount: '0.011' })
      }
    })
  } finally {
    await pg.close()
  }
}, 120000)
