/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { applyPendingMigrations, createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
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

async function sale(tenantId: string, branchId: string, id = crypto.randomUUID(), isReturn = false) {
  await pg.query(
    `insert into sales (id, tenant_id, invoice_no, branch_id, status, is_return)
     values ($1,$2,$3,$4,'completed',$5)`,
    [id, tenantId, 'INV-' + id.slice(0, 8), branchId, isReturn],
  )
  return id
}

async function account(tenantId: string) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type)
     values ($1,$2,$3,'Service Revenue','income','income_account')`,
    [id, tenantId, 'SV' + id.slice(0, 8)],
  )
  return id
}

describe('migration 0185 compatibility', () => {
  it('upgrades a pre-0185 tenant with disabled defaults and keeps historical null evidence', async () => {
    const legacy = await createMigratedPglite({ until: '0182_service_deposits' })
    try {
      const { rows } = await legacy.query<{ id: string }>(
        `insert into tenants(slug,name,email,currency,business_type)
         values ('legacy-svc','Legacy','legacy-svc@example.test','KWD','restaurant') returning id`,
      )
      const tenantId = rows[0].id
      await applyPendingMigrations(legacy, '0182_service_deposits')
      const upgraded = await legacy.query<{ service_charge_enabled: boolean; service_charge_rate_bps: number | null; service_charge_revision: string }>(
        'select service_charge_enabled, service_charge_rate_bps, service_charge_revision::text from tenants where id=$1', [tenantId],
      )
      expect(upgraded.rows[0]).toEqual({ service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: '0' })
    } finally {
      await legacy.close()
    }
  })

  it('keeps legacy orders with null service evidence readable', async () => {
    const { rows } = await pg.query<{ service_policy_revision: string | null; service_amount: string | null }>(
      'select service_policy_revision, service_amount from restaurant_orders where id=$1', [f.a1.order.id],
    )
    expect(rows[0]).toEqual({ service_policy_revision: null, service_amount: null })
    await expect(pg.query('update restaurant_orders set subtotal=2.500, total=2.500 where id=$1', [f.a1.order.id])).resolves.toBeTruthy()
  })

  it('declares every constraint, trigger and index of the additive schema', async () => {
    const constraints = await pg.query<{ conname: string }>(
      `select conname from pg_constraint where conname in (
        'tenants_service_charge_rate_check','tenants_service_charge_revision_check',
        'restaurant_orders_service_snapshot_check','restaurant_orders_service_removal_check',
        'restaurant_bill_parts_service_amount_check','restaurant_bill_part_lines_service_eligible_base_check',
        'sales_service_amounts_check','sales_service_posting_exception_check',
        'sale_items_line_kind_check','sale_items_service_eligible_base_check','sale_items_service_line_check',
        'gl_entries_line_kind_check','gl_entries_service_line_check',
        'pos_payment_attempts_order_fk')`,
    )
    expect(constraints.rows.map(row => row.conname).sort()).toEqual([
      'gl_entries_line_kind_check', 'gl_entries_service_line_check',
      'pos_payment_attempts_order_fk', 'restaurant_bill_part_lines_service_eligible_base_check',
      'restaurant_bill_parts_service_amount_check', 'restaurant_orders_service_removal_check',
      'restaurant_orders_service_snapshot_check', 'sale_items_line_kind_check',
      'sale_items_service_eligible_base_check', 'sale_items_service_line_check',
      'sales_service_amounts_check', 'sales_service_posting_exception_check',
      'tenants_service_charge_rate_check', 'tenants_service_charge_revision_check',
    ])
    const indexes = await pg.query<{ indexname: string }>(
      `select indexname from pg_indexes where indexname in
        ('sale_items_service_line_once','ro_service_removal_uidx','pos_payment_attempts_order_idx')`,
    )
    expect(indexes.rows.map(row => row.indexname).sort()).toEqual([
      'pos_payment_attempts_order_idx', 'ro_service_removal_uidx', 'sale_items_service_line_once',
    ])
    const trigger = await pg.query<{ tgname: string }>(
      "select tgname from pg_trigger where tgname='guard_restaurant_service_removal'",
    )
    expect(trigger.rows).toHaveLength(1)
    const operationCheck = await pg.query<{ def: string }>(
      `select pg_get_constraintdef(oid) def from pg_constraint where conname='pos_offline_actions_rule_1'`,
    )
    expect(operationCheck.rows[0].def).toContain("'service.remove'")
  })
})

describe('tenant policy constraints', () => {
  it('accepts the exact rate boundaries and refuses invalid policy shapes', async () => {
    const tenantId = f.a.tenantId
    await pg.query('update tenants set service_charge_enabled=true, service_charge_rate_bps=1, service_charge_revision=1 where id=$1', [tenantId])
    await pg.query('update tenants set service_charge_rate_bps=10000 where id=$1', [tenantId])
    await expect(pg.query('update tenants set service_charge_enabled=true, service_charge_rate_bps=null where id=$1', [tenantId]))
      .rejects.toThrow(/tenants_service_charge_rate_check/)
    await expect(pg.query('update tenants set service_charge_enabled=true, service_charge_rate_bps=0 where id=$1', [tenantId]))
      .rejects.toThrow(/tenants_service_charge_rate_check/)
    await expect(pg.query('update tenants set service_charge_enabled=true, service_charge_rate_bps=10001 where id=$1', [tenantId]))
      .rejects.toThrow(/tenants_service_charge_rate_check/)
    await expect(pg.query('update tenants set service_charge_enabled=false, service_charge_rate_bps=500 where id=$1', [tenantId]))
      .rejects.toThrow(/tenants_service_charge_rate_check/)
    await expect(pg.query('update tenants set service_charge_revision=-1 where id=$1', [tenantId]))
      .rejects.toThrow(/tenants_service_charge_revision_check/)
    await pg.query('update tenants set service_charge_enabled=false, service_charge_rate_bps=null where id=$1', [tenantId])
  })
})

describe('order service evidence constraints', () => {
  async function insertOrder(overrides: Record<string, unknown> = {}) {
    const id = crypto.randomUUID()
    const values: Record<string, unknown> = {
      id, tenant_id: f.a.tenantId, branch_id: f.a1.branchId, order_no: 'SVC-' + id.slice(0, 8),
      order_type: 'dine_in', status: 'open', subtotal: '10.000', total: '11.250',
      service_policy_revision: 1, service_rate_bps: 1250, service_base: '10.000',
      service_amount: '1.250', service_currency: 'KWD', ...overrides,
    }
    const keys = Object.keys(values)
    const params = keys.map(key => values[key])
    await pg.query(
      `insert into restaurant_orders (${keys.join(',')}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')})`,
      params,
    )
    return id
  }

  it('stores three-decimal money and refuses partial snapshots or non-GCC currencies', async () => {
    const id = await insertOrder()
    const { rows } = await pg.query<{ service_base: string; service_amount: string }>(
      'select service_base, service_amount from restaurant_orders where id=$1', [id],
    )
    expect(rows[0]).toEqual({ service_base: '10.000', service_amount: '1.250' })
    await expect(insertOrder({ service_currency: 'USD' })).rejects.toThrow(/restaurant_orders_service_snapshot_check/)
    await expect(insertOrder({ service_base: null })).rejects.toThrow(/restaurant_orders_service_snapshot_check/)
    await expect(insertOrder({ service_rate_bps: 10001 })).rejects.toThrow(/restaurant_orders_service_snapshot_check/)
    await expect(insertOrder({ service_base: '-1.000' })).rejects.toThrow(/restaurant_orders_service_snapshot_check/)
  })

  it('rejects removal without a service snapshot', async () => {
    await expect(insertOrder({
      service_policy_revision: null, service_rate_bps: null, service_base: null, service_amount: null,
      service_currency: null, service_removed_at: new Date().toISOString(),
      service_removed_amount: '1.250', service_removal_id: crypto.randomUUID(),
    })).rejects.toThrow(/restaurant_orders_service_removal_check/)
  })

  it('protects an accepted removal identity and amount', async () => {
    const removalId = crypto.randomUUID()
    const id = await insertOrder({
      service_amount: '0.000', service_removed_at: new Date().toISOString(),
      service_removed_amount: '1.250', service_removal_id: removalId,
    })
    await expect(pg.query(
      'update restaurant_orders set service_removed_amount=2.000 where id=$1', [id],
    )).rejects.toThrow(/RESTAURANT_SERVICE_REMOVAL_IMMUTABLE/)
    await expect(insertOrder({
      service_removed_at: new Date().toISOString(), service_removed_amount: '1.250',
      service_removal_id: crypto.randomUUID(), service_amount: '1.250',
    })).rejects.toThrow(/restaurant_orders_service_removal_check/)
    await expect(insertOrder({
      service_removed_at: new Date().toISOString(), service_removed_amount: '1.250',
      service_removal_id: removalId, service_amount: '0.000',
    })).rejects.toThrow(/ro_service_removal_uidx/)
  })
})

describe('invoice line and ledger classification', () => {
  it('stores one positive service line per invoice and refuses merchandise fields on it', async () => {
    const tenantId = f.a.tenantId
    const saleId = await sale(tenantId, f.a1.branchId)
    await pg.query(
      `update sales set subtotal=1.250, total=2.500, service_policy_revision=1,
       service_rate_bps=10000, service_base=1.250, service_amount=1.250 where id=$1`, [saleId],
    )
    await pg.query(
      `insert into sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, line_kind)
       values ($1,$2,'Service charge','1.000','1.250','1.250','service_charge')`,
      [tenantId, saleId],
    )
    await expect(pg.query(
      `insert into sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, line_kind)
       values ($1,$2,'Service charge','1.000','1.250','1.250','service_charge')`,
      [tenantId, saleId],
    )).rejects.toThrow(/sale_items_service_line_once/)
    await expect(pg.query(
      `insert into sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, line_kind, item_id)
       values ($1,$2,'Service charge','1.000','1.250','1.250','service_charge',$3)`,
      [tenantId, saleId, f.a1.line.itemId],
    )).rejects.toThrow(/sale_items_service_line_check/)
    const goods = await pg.query(
      `insert into sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, line_kind, service_eligible_base)
       values ($1,$2,$3,'Hummus','1.000','1.250','1.250','goods','1.250') returning id`,
      [tenantId, saleId, f.a1.line.itemId],
    )
    expect(goods.rows).toHaveLength(1)
    await expect(pg.query(
      `insert into sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, line_kind)
       values ($1,$2,'Other','1.000','1.000','1.000','discount')`,
      [tenantId, saleId],
    )).rejects.toThrow(/sale_items_line_kind_check/)
  })

  it('stores the return posting exception marker and its allowed variants only', async () => {
    const tenantId = f.a.tenantId
    const returnId = await sale(tenantId, f.a1.branchId, crypto.randomUUID(), true)
    await pg.query(
      `update sales set service_return_posting_basis='current_income_mapping',
        service_posting_exception='SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        service_posting_evidence_status='missing' where id=$1`,
      [returnId],
    )
    await pg.query("update sales set service_return_posting_basis='original_posting', service_posting_exception=null, service_posting_evidence_status=null where id=$1", [returnId])
    await pg.query("update sales set service_return_posting_basis='posting_disabled', service_posting_exception='SERVICE_CHARGE_ORIGINAL_POSTING_MISSING', service_posting_evidence_status='unusable' where id=$1", [returnId])
    await expect(pg.query(
      "update sales set service_posting_exception='SERVICE_CHARGE_RATE_INVALID', service_posting_evidence_status='missing' where id=$1",
      [returnId],
    )).rejects.toThrow(/sales_service_posting_exception_check/)
    for (const field of ['service_posting_exception', 'service_posting_evidence_status', 'service_return_posting_basis']) {
      await expect(pg.query(`update sales set ${field}=null where id=$1`, [returnId]))
        .rejects.toThrow(/sales_service_posting_exception_check/)
    }
    const liveId = await sale(tenantId, f.a1.branchId)
    await expect(pg.query(
      `update sales set service_return_posting_basis='current_income_mapping',
        service_posting_exception='SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
        service_posting_evidence_status='missing' where id=$1`,
      [liveId],
    )).rejects.toThrow(/sales_service_posting_exception_check/)
  })

  it('classifies balanced one-sided service ledger entries only', async () => {
    const tenantId = f.a.tenantId
    const accountId = await account(tenantId)
    const voucherId = crypto.randomUUID()
    await pg.query(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, line_kind)
       values ($1,'2026-12-12',$2,1.250,0,'sale',$3,'service_charge')`,
      [tenantId, accountId, voucherId],
    )
    await expect(pg.query(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, line_kind)
       values ($1,'2026-12-12',$2,1.000,1.000,'sale',$3,'service_charge')`,
      [tenantId, accountId, voucherId],
    )).rejects.toThrow(/gl_entries_service_line_check/)
    await expect(pg.query(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, line_kind)
       values ($1,'2026-12-12',$2,1.000,0,'payment',$3,'service_charge')`,
      [tenantId, accountId, voucherId],
    )).rejects.toThrow(/gl_entries_service_line_check/)
    await expect(pg.query(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id, line_kind)
       values ($1,'2026-12-12',$2,1.000,0,'sale',$3,'discount')`,
      [tenantId, accountId, voucherId],
    )).rejects.toThrow(/gl_entries_line_kind_check/)
  })

  it('links a protected payment attempt to its order within the same tenant and branch', async () => {
    const insert = (orderId: string) => pg.query(
      `insert into pos_payment_attempts
        (tenant_id,branch_id,restaurant_order_id,attempt_key,actor,terms,amount,currency,state)
       values ($1,$2,$3,$4,$5,'{}',1.250,'KWD','pending') returning restaurant_order_id`,
      [f.a.tenantId, f.a1.branchId, orderId, crypto.randomUUID(), f.cashier],
    )
    const columns = await pg.query<{ column_name: string; is_nullable: string }>(
      `select column_name, is_nullable from information_schema.columns
       where table_name='pos_payment_attempts' and column_name in ('restaurant_order_id','branch_id','tenant_id')`,
    )
    expect(columns.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ column_name: 'restaurant_order_id', is_nullable: 'YES' }),
    ]))
    const result = await pg.query<{ conname: string }>(
      `select conname from pg_constraint where conname='pos_payment_attempts_order_fk'
       and pg_get_constraintdef(oid) like '%restaurant_orders%'`,
    )
    expect(result.rows).toHaveLength(1)
    expect((await insert(f.a1.order.id)).rows).toEqual([{ restaurant_order_id: f.a1.order.id }])
    await expect(insert(f.a2.order.id)).rejects.toThrow(/pos_payment_attempts_order_fk/)
    await expect(insert(f.b1.order.id)).rejects.toThrow(/pos_payment_attempts_order_fk/)
  })
})
