/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'

let pg: PGlite
let f: Awaited<ReturnType<typeof seedRestaurantFixture>>

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
}, 120000)

afterAll(async () => {
  await pg?.close()
})

async function policy(tenantId: string, enabled: boolean, rateBps: number | null, revision: number) {
  await pg.query(
    `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
      service_charge_revision=$3, service_charge_updated_at=now() where id=$4`,
    [enabled, rateBps, revision, tenantId],
  )
}

async function order(tenantId: string, branchId: string, overrides: Record<string, unknown> = {}) {
  const id = crypto.randomUUID()
  const values: Record<string, unknown> = {
    id, tenant_id: tenantId, branch_id: branchId, order_no: 'ISO-' + id.slice(0, 8),
    order_type: 'dine_in', status: 'open', subtotal: '10.000', total: '11.250',
    service_policy_revision: 1, service_rate_bps: 1250, service_base: '10.000',
    service_amount: '1.250', service_currency: 'KWD', ...overrides,
  }
  const keys = Object.keys(values)
  await pg.query(
    `insert into restaurant_orders (${keys.join(',')}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')})`,
    keys.map(key => values[key]),
  )
  return id
}

async function sale(tenantId: string, branchId: string, extra: Record<string, unknown> = {}) {
  const id = crypto.randomUUID()
  const values: Record<string, unknown> = {
    id, tenant_id: tenantId, invoice_no: 'INV-' + id.slice(0, 8), branch_id: branchId,
    status: 'completed', subtotal: '10.000', total: '11.250',
    service_policy_revision: 2, service_rate_bps: 1250, service_base: '10.000',
    service_amount: '1.250', ...extra,
  }
  const keys = Object.keys(values)
  await pg.query(
    `insert into sales (${keys.join(',')}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')})`,
    keys.map(key => values[key]),
  )
  return id
}

async function expectIsolated(sql: string, id: string, branchScoped = true) {
  const read = (tenantId: string, branches: string) => pg.transaction(async tx => {
    await tx.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids',$2,true)", [tenantId, branches])
    await tx.query('SET LOCAL ROLE app_user')
    return (await tx.query(sql, [id])).rows
  })
  expect(await read(f.a.tenantId, f.a1.branchId)).toHaveLength(1)
  // All branches isolates the tenant policy from the restrictive branch policy.
  expect(await read(f.b.tenantId, '*')).toEqual([])
  if (branchScoped) expect(await read(f.a.tenantId, f.a2.branchId)).toEqual([])
}

describe('two-tenant service charge isolation', () => {
  it('keeps the tenant policy independent', async () => {
    await policy(f.a.tenantId, true, 1250, 5)
    const { rows } = await pg.query<{ id: string; service_charge_enabled: boolean; service_charge_rate_bps: number | null; service_charge_revision: string }>(
      'select id, service_charge_enabled, service_charge_rate_bps, service_charge_revision::text from tenants where id = any($1::uuid[]) order by id',
      [[f.a.tenantId, f.b.tenantId]],
    )
    const a = rows.find(row => row.id === f.a.tenantId)!
    const b = rows.find(row => row.id === f.b.tenantId)!
    expect(a).toMatchObject({ service_charge_enabled: true, service_charge_rate_bps: 1250, service_charge_revision: '5' })
    expect(b).toMatchObject({ service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: '0' })
  })

  it('keeps order snapshots and removal identities isolated per tenant', async () => {
    const orderA = await order(f.a.tenantId, f.a1.branchId)
    const orderB = await order(f.b.tenantId, f.b1.branchId)
    const snapshot = await pg.query(
      'select service_amount, service_base, service_rate_bps, service_policy_revision from restaurant_orders where id = any($1::uuid[])',
      [[orderA, orderB]],
    )
    expect(snapshot.rows).toHaveLength(2)
    expect(snapshot.rows.every(row => (row as { service_amount: string }).service_amount === '1.250')).toBe(true)

    const removalId = crypto.randomUUID()
    const removedA = await order(f.a.tenantId, f.a1.branchId, {
      service_amount: '0.000', service_removed_at: new Date().toISOString(),
      service_removed_amount: '1.250', service_removal_id: removalId,
    })
    const removedB = await order(f.b.tenantId, f.b1.branchId, {
      service_amount: '0.000', service_removed_at: new Date().toISOString(),
      service_removed_amount: '1.250', service_removal_id: removalId,
    })
    expect(removedA).not.toBe(removedB)
    await expectIsolated('select service_removal_id from restaurant_orders where id=$1', removedA)
    await expect(order(f.a.tenantId, f.a1.branchId, {
      service_amount: '0.000', service_removed_at: new Date().toISOString(),
      service_removed_amount: '1.250', service_removal_id: removalId,
    })).rejects.toThrow(/ro_service_removal_uidx/)
  })

  it('persists part service shares per tenant and refuses references across tenants', async () => {
    const tenantId = f.a.tenantId
    const tableId = crypto.randomUUID()
    await pg.query('insert into restaurant_tables(id,tenant_id,name) values ($1,$2,$3)', [tableId, tenantId, tableId])
    const orderId = await order(tenantId, f.a1.branchId, { table_id: tableId })
    const lineId = crypto.randomUUID()
    const partId = crypto.randomUUID()
    await pg.transaction(async tx => {
      await tx.query(
        `insert into restaurant_order_items (id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
         values ($1,$2,$3,$4,'Hummus',2,5.000)`, [lineId, tenantId, orderId, f.a1.line.itemId],
      )
      await tx.query(
        `update restaurant_orders set split_mode='equal', split_currency='KWD',
         split_allocation_digest=repeat('a',64) where tenant_id=$1 and id=$2`, [tenantId, orderId],
      )
      for (const [index, id] of [partId, crypto.randomUUID()].entries()) {
        await tx.query(
          `insert into restaurant_bill_parts (id,tenant_id,branch_id,order_id,part_no,mode,subtotal,
             discount_amount,tax_amount,tax_breakdown,tip_amount,service_amount,total,created_by)
           values ($1,$2,$3,$4,$5,'equal',5.000,0,0,'[]',0,0.625,5.625,$6)`,
          [id, tenantId, f.a1.branchId, orderId, index + 1, f.cashier],
        )
        await tx.query(
          `insert into restaurant_bill_part_lines (tenant_id,branch_id,order_id,part_id,restaurant_order_item_id,
             quantity_numerator,quantity_denominator,posting_quantity,gross_amount,discount_amount,
             service_eligible_base,tax_amount,tax_breakdown,total)
           values ($1,$2,$3,$4,$5,1,1,1.000,5.000,0,5.000,0,'[]',5.000)`,
          [tenantId, f.a1.branchId, orderId, id, lineId],
        )
      }
    })
    const { rows } = await pg.query(
      `select p.service_amount, l.service_eligible_base from restaurant_bill_parts p
       join restaurant_bill_part_lines l on l.part_id = p.id where p.id=$1`, [partId],
    )
    expect(rows).toEqual([{ service_amount: '0.625', service_eligible_base: '5.000' }])
    await expectIsolated('select service_amount from restaurant_bill_parts where id=$1', partId)
    await expectIsolated('select service_eligible_base from restaurant_bill_part_lines where part_id=$1', partId)
    // A part of tenant b may not reference an order of tenant a.
    await expect(pg.query(
      `insert into restaurant_bill_parts
        (tenant_id, branch_id, order_id, part_no, mode, subtotal, discount_amount, tax_amount,
         tax_breakdown, tip_amount, service_amount, total, created_by)
       values ($1,$2,$3,1,'equal',5.000,0,0,'[]'::jsonb,0,'0.625',5.625,$4)`,
      [f.b.tenantId, f.b1.branchId, orderId, f.foreign],
    )).rejects.toThrow(/restaurant_bill_parts_tenant_id_branch_id_order_id_fkey/)
  })

  it('stores invoices, service lines and return links within their tenant', async () => {
    const tenantId = f.a.tenantId
    const originalId = await sale(tenantId, f.a1.branchId)
    await pg.query(
      `insert into sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, line_kind)
       values ($1,$2,'Service charge','1.000','1.250','1.250','service_charge')`,
      [tenantId, originalId],
    )
    const returnId = await sale(tenantId, f.a1.branchId, {
      is_return: true, return_against: originalId, original_branch_id: f.a1.branchId,
      restaurant_order_id: null, service_amount: '0.625', service_removal_id: null,
      service_return_posting_basis: 'original_posting',
    })
    const linked = await pg.query<{ id: string; return_against: string }>(
      'select id, return_against from sales where id=$1 and tenant_id=$2', [returnId, tenantId],
    )
    expect(linked.rows).toEqual([{ id: returnId, return_against: originalId }])
    await expectIsolated('select service_amount from sales where id=$1', returnId)
    await expectIsolated("select total from sale_items where sale_id=$1 and line_kind='service_charge'", originalId, false)
    // A sale of tenant b may not return an invoice of tenant a.
    await expect(sale(f.b.tenantId, f.b1.branchId, {
      is_return: true, return_against: originalId, original_branch_id: f.b1.branchId,
    })).rejects.toThrow(/sales_tenant_id_return_against_fkey|sales_tenant_id_original_branch_id_return_against_fkey/)
  })

  it('stores ledger service lines and accounting exception reports per tenant', async () => {
    const accountId = crypto.randomUUID()
    await pg.query(
      `insert into chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type)
       values ($1,$2,'SVC','Service Revenue','income','income_account')`,
      [accountId, f.a.tenantId],
    )
    const voucherId = crypto.randomUUID()
    await pg.query(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, line_kind)
       values ($1,'2026-12-12',$2,0,1.250,'sale',$3,'service_charge')`,
      [f.a.tenantId, accountId, voucherId],
    )
    const aRows = await pg.query<{ line_kind: string }>(
      'select line_kind from gl_entries where tenant_id=$1 and voucher_id=$2', [f.a.tenantId, voucherId],
    )
    expect(aRows.rows).toEqual([{ line_kind: 'service_charge' }])
    await expectIsolated('select line_kind from gl_entries where voucher_id=$1', voucherId, false)

    const originalId = await sale(f.a.tenantId, f.a1.branchId)
    const exceptionReturn = await sale(f.a.tenantId, f.a1.branchId, {
      is_return: true, return_against: originalId, original_branch_id: f.a1.branchId,
      restaurant_order_id: null,
      service_return_posting_basis: 'posting_disabled',
      service_posting_exception: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      service_posting_evidence_status: 'unusable',
    })
    const report = await pg.query<{ count: string }>(
      `select count(*)::text as count from sales
       where tenant_id=$1 and service_posting_exception='SERVICE_CHARGE_ORIGINAL_POSTING_MISSING'`, [f.a.tenantId],
    )
    expect(report.rows[0].count).toBe('1')
    await expectIsolated('select id from sales where id=$1 and service_posting_exception is not null', exceptionReturn)
  })

  it('binds protected payment attempts to orders inside the tenant and branch', async () => {
    const orderId = await order(f.a.tenantId, f.a1.branchId)
    const attemptKey = crypto.randomUUID()
    await pg.query(
      `insert into pos_payment_attempts
        (tenant_id, branch_id, restaurant_order_id, attempt_key, actor, terms, amount, currency, state)
       values ($1,$2,$3,$4,$5,'{}'::jsonb,'1.250','KWD','pending')`,
      [f.a.tenantId, f.a1.branchId, orderId, attemptKey, f.cashier],
    )
    const rows = await pg.query<{ restaurant_order_id: string }>(
      'select restaurant_order_id from pos_payment_attempts where tenant_id=$1 and attempt_key=$2',
      [f.a.tenantId, attemptKey],
    )
    expect(rows.rows).toEqual([{ restaurant_order_id: orderId }])
    await expectIsolated('select restaurant_order_id from pos_payment_attempts where attempt_key=$1', attemptKey)
    await expect(pg.query(
      `insert into pos_payment_attempts
        (tenant_id, branch_id, restaurant_order_id, attempt_key, actor, terms, amount, currency, state)
       values ($1,$2,$3,$4,$5,'{}'::jsonb,'1.250','KWD','pending')`,
      [f.b.tenantId, f.b1.branchId, orderId, crypto.randomUUID(), f.foreign],
    )).rejects.toThrow(/pos_payment_attempts_order_fk/)
  })

  it('keeps offline action rule and indexes scoped by tenant', async () => {
    const constraint = await pg.query<{ def: string }>(
      `select pg_get_constraintdef(oid) def from pg_constraint where conname='pos_offline_actions_rule_1'`,
    )
    expect(constraint.rows[0].def).toContain("'service.remove'")
    const indexes = await pg.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
       where tablename='pos_payment_attempts' and indexname='pos_payment_attempts_order_idx'`,
    )
    expect(indexes.rows[0].indexdef).toContain('tenant_id')
    expect(indexes.rows[0].indexdef).toContain('branch_id')
    expect(indexes.rows[0].indexdef).toContain('restaurant_order_id')
  })
})
