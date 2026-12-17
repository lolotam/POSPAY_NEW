/** @jest-environment node */

/**
 * Station 1.9b.iii (section 6.3 & 6.6):
 * - Migration 0150 seeds `document_counters` with the maximum across all
 *   branches of a tenant for WO, PO (daily), PI (daily), PR (daily), HOLD, RO, ST (yearly).
 * - Creates RESTRICTIVE `branch_scope_policy` FOR ALL TO app_user on exactly the
 *   eight operational tables (and 5 money tables = RLS_BRANCH_TABLES, none on NON_RLS_BRANCH_TABLES).
 * - `stock_transfers` policy checks either `from_branch_id` or `to_branch_id`; the other
 *   seven check `branch_id`.
 * - Supporting `(tenant_id, branch_id)` / `(tenant_id, from_branch_id)` / `(tenant_id, to_branch_id)` indexes exist.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NON_RLS_BRANCH_TABLES, RLS_BRANCH_TABLES } from '@/lib/branches/scope-coverage'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const ACT_A = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const BRANCH_B = '33333333-3333-4333-8333-333333333332'
const WH_A = '44444444-4444-4444-8444-444444444441'
const WH_B = '44444444-4444-4444-8444-444444444442'
const SUPPLIER_A = '55555555-5555-4555-8555-555555555551'

const OPERATIONAL_RLS_TABLES = [
  'appointments',
  'day_end_sessions',
  'held_sales',
  'purchase_orders',
  'purchases',
  'restaurant_orders',
  'stock_transfers',
  'work_orders',
] as const

const OFFLINE_RLS_TABLES = [
  'pos_offline_action_events', 'pos_offline_actions', 'pos_offline_challenges',
  'pos_offline_credit_allocations', 'pos_offline_credit_decisions', 'pos_offline_credentials', 'pos_offline_devices', 'pos_offline_grants', 'pos_offline_reviews',
] as const

const BILL_SPLIT_RLS_TABLES = ['restaurant_bill_part_lines', 'restaurant_bill_parts'] as const

const MONEY_RLS_TABLES = [
  'payments',
  'pos_closing_entries',
  'pos_opening_entries',
  'refunds',
  'sales',
] as const

function toSnakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)
}

describe('Station 1.9b.iii: migration 0150 branch RLS and document counter seeds (PGlite)', () => {
  let pglite: PGliteType

  beforeAll(async () => {
    pglite = new PGlite()
    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    // Apply 0000..0149 first so we can seed multi-branch pre-0150 documents.
    for (const { tag } of journal.entries) {
      if (tag === '0150_branch_rls_operational') continue
      const statements = fs
        .readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean)
      for (const stmt of statements) {
        await pglite.exec(stmt)
      }
    }

    // Seed tenant, branches A & B, warehouses, supplier, and documents across both branches.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ($1, 'Mig0150 Co', 'mig0150-co', 'mig@test.com')`,
      [TENANT_A]
    )
    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES ($1, $2, 'Main', 'retail', true, true)`,
      [ACT_A, TENANT_A]
    )
    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
         ($1, $3, $4, 'Branch A', 'BR-A', true, true),
         ($2, $3, $4, 'Branch B', 'BR-B', false, true)`,
      [BRANCH_A, BRANCH_B, TENANT_A, ACT_A]
    )
    await pglite.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES
         ($1, $3, $4, 'WH A', 'WH-A', true, true),
         ($2, $3, $5, 'WH B', 'WH-B', false, true)`,
      [WH_A, WH_B, TENANT_A, BRANCH_A, BRANCH_B]
    )
    await pglite.query(
      `INSERT INTO suppliers (id, tenant_id, name) VALUES ($1, $2, 'Supplier 1')`,
      [SUPPLIER_A, TENANT_A]
    )

    // Work orders: Branch A has WO-000005, Branch B has WO-000012 (max = 12)
    await pglite.query(
      `INSERT INTO work_orders (tenant_id, order_no, branch_id) VALUES
         ($1, 'WO-000005', $2),
         ($1, 'WO-000012', $3)`,
      [TENANT_A, BRANCH_A, BRANCH_B]
    )
    // Purchase orders: 20261210 -> Branch A 003, Branch B 009 (max = 9)
    await pglite.query(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id) VALUES
         ($1, 'PO-20261210-003', $2, $3, $5),
         ($1, 'PO-20261210-009', $2, $4, $6)`,
      [TENANT_A, SUPPLIER_A, WH_A, WH_B, BRANCH_A, BRANCH_B]
    )
    // Purchases (PI and PR): PI max 7, PR max 14
    await pglite.query(
      `INSERT INTO purchases (tenant_id, purchase_no, branch_id, is_return) VALUES
         ($1, 'PI-20261210-004', $2, false),
         ($1, 'PI-20261210-007', $3, false),
         ($1, 'PR-20261210-014', $3, true)`,
      [TENANT_A, BRANCH_A, BRANCH_B]
    )
    // Held sales: max 8
    await pglite.query(
      `INSERT INTO held_sales (tenant_id, hold_number, branch_id, cart_items) VALUES
         ($1, 'HOLD-0002', $2, '[]'::jsonb),
         ($1, 'HOLD-0008', $3, '[]'::jsonb)`,
      [TENANT_A, BRANCH_A, BRANCH_B]
    )
    // Restaurant orders: max 15
    await pglite.query(
      `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id) VALUES
         ($1, 'RO-000003', $2),
         ($1, 'RO-000015', $3)`,
      [TENANT_A, BRANCH_A, BRANCH_B]
    )
    // Stock transfers: max 11 in year 2026
    await pglite.query(
      `INSERT INTO stock_transfers (tenant_id, transfer_no, from_warehouse_id, to_warehouse_id, from_branch_id, to_branch_id) VALUES
         ($1, 'ST202600004', $2, $3, $4, $5),
         ($1, 'ST202600011', $3, $2, $5, $4)`,
      [TENANT_A, WH_A, WH_B, BRANCH_A, BRANCH_B]
    )

    // Now execute 0150_branch_rls_operational.sql
    const sql0150 = fs
      .readFileSync(path.join(drizzleDir, '0150_branch_rls_operational.sql'), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const stmt of sql0150) {
      await pglite.exec(stmt)
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('seeds document_counters with the maximum across both branches for all 7 series', async () => {
    const res = await pglite.query<{ series: string; last_value: string }>(
      `SELECT series, last_value::text FROM document_counters WHERE tenant_id = $1 ORDER BY series`,
      [TENANT_A]
    )
    const map = new Map(res.rows.map((r) => [r.series, Number(r.last_value)]))

    expect(map.get('WO')).toBe(12)
    expect(map.get('PO-20261210')).toBe(9)
    expect(map.get('PI-20261210')).toBe(7)
    expect(map.get('PR-20261210')).toBe(14)
    expect(map.get('HOLD')).toBe(8)
    expect(map.get('RO')).toBe(15)
    expect(map.get('ST2026')).toBe(11)
  })

  it('creates RESTRICTIVE branch_scope_policy FOR ALL TO app_user on exactly the 8 operational tables (and 26 total with 0148 + 0150 + 0158 + 0166 + 0171 + 0172 + 0173 + 0175)', async () => {
    const res = await pglite.query<{
      tablename: string
      policyname: string
      permissive: string
      roles: string[] | string
      cmd: string
      qual: string
      with_check: string
    }>(
      `SELECT tablename, policyname, permissive, roles::text, cmd, qual, with_check
       FROM pg_policies
       WHERE schemaname = 'public' AND policyname = 'branch_scope_policy'
       ORDER BY tablename`
    )

    const allPolicyTables = res.rows.map((r) => r.tablename).sort()
    const expectedAll = [...MONEY_RLS_TABLES, ...OPERATIONAL_RLS_TABLES, 'salon_commission_entries', 'restaurant_order_item_voids',
      ...OFFLINE_RLS_TABLES, ...BILL_SPLIT_RLS_TABLES].sort()
    expect(allPolicyTables).toEqual(expectedAll)
    expect(allPolicyTables).toEqual(RLS_BRANCH_TABLES.map(toSnakeCase).sort())

    // Confirm NON_RLS_BRANCH_TABLES do not carry branch_scope_policy
    for (const nonRls of Object.keys(NON_RLS_BRANCH_TABLES)) {
      expect(allPolicyTables).not.toContain(toSnakeCase(nonRls))
    }

    const byTable = new Map(res.rows.map((r) => [r.tablename, r]))
    for (const table of [...OPERATIONAL_RLS_TABLES, ...OFFLINE_RLS_TABLES, ...BILL_SPLIT_RLS_TABLES]) {
      const policy = byTable.get(table)
      expect(policy).toBeDefined()
      expect(policy?.permissive).toBe('RESTRICTIVE')
      expect(policy?.roles).toBe('{app_user}')
      expect(policy?.cmd).toBe('ALL')
      expect(policy?.qual).toContain('pospay_branch_scope_all()')
      expect(policy?.with_check).toContain('pospay_branch_scope_all()')

      if (table === 'stock_transfers') {
        expect(policy?.qual).toContain('from_branch_id')
        expect(policy?.qual).toContain('to_branch_id')
        expect(policy?.with_check).toContain('from_branch_id')
        expect(policy?.with_check).toContain('to_branch_id')
      } else {
        expect(policy?.qual).toContain('branch_id')
        expect(policy?.with_check).toContain('branch_id')
      }
    }
  })

  it('creates supporting (tenant_id, branch_id) and stock_transfers branch indexes', async () => {
    const res = await pglite.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`
    )
    const names = new Set(res.rows.map((r) => r.indexname))

    expect(names.has('idx_held_sales_tenant_branch')).toBe(true)
    expect(names.has('idx_restaurant_orders_tenant_branch')).toBe(true)
    expect(names.has('idx_work_orders_tenant_branch')).toBe(true)
    expect(names.has('idx_appointments_tenant_branch')).toBe(true)
    expect(names.has('idx_purchases_tenant_branch')).toBe(true)
    expect(names.has('idx_purchase_orders_tenant_branch')).toBe(true)
    expect(names.has('idx_day_end_sessions_tenant_branch')).toBe(true)
    expect(names.has('idx_stock_transfers_tenant_from_branch')).toBe(true)
    expect(names.has('idx_stock_transfers_tenant_to_branch')).toBe(true)
  })
})
