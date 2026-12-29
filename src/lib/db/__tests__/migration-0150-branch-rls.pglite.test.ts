/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'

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
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NON_RLS_BRANCH_TABLES, RLS_BRANCH_TABLES } from '@/lib/branches/scope-coverage'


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

const DELIVERY_RLS_TABLES = ['restaurant_delivery_areas', 'restaurant_delivery_calendar_exceptions', 'restaurant_delivery_policies'] as const

const CUSTOMER_DISPLAY_RLS_TABLES = [
  'restaurant_customer_collection_items',
  'restaurant_customer_collections',
  'restaurant_customer_display_policies',
  'restaurant_customer_display_readiness',
  'restaurant_customer_displays',
] as const

const KITCHEN_STATIONS_RLS_TABLES = [
  'kitchen_stations',
  'kitchen_station_assignments',
  'kitchen_station_portions',
] as const

const DELIVERY_PLATFORM_RLS_TABLES = [
  'restaurant_delivery_platform_branches',
  'restaurant_platform_financials',
  'restaurant_platform_financial_lines',
] as const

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
    pglite = createReplayPglite()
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

  it('creates RESTRICTIVE branch_scope_policy FOR ALL TO app_user on exactly the 8 operational tables (and 46 total with 0148 + 0150 + 0158 + 0166 + 0171 + 0172 + 0173 + 0175 + 0180 + 0187 + 0188 + 0190 + 0191 + 0192 + 0194 + 0196)', async () => {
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
      ...OFFLINE_RLS_TABLES, ...BILL_SPLIT_RLS_TABLES, ...DELIVERY_RLS_TABLES, ...CUSTOMER_DISPLAY_RLS_TABLES, ...KITCHEN_STATIONS_RLS_TABLES, ...DELIVERY_PLATFORM_RLS_TABLES, 'pos_payment_attempts', 'mobile_operations', 'mobile_management_results',
      'mobile_print_destinations', 'mobile_print_jobs',
      'customer_order_operations', 'customer_source_reviews', 'pos_offline_policy_receipts'].sort()
    expect(allPolicyTables).toEqual(expectedAll)
    expect(allPolicyTables).toEqual(RLS_BRANCH_TABLES.map(toSnakeCase).sort())

    // Confirm NON_RLS_BRANCH_TABLES do not carry branch_scope_policy
    for (const nonRls of Object.keys(NON_RLS_BRANCH_TABLES)) {
      expect(allPolicyTables).not.toContain(toSnakeCase(nonRls))
    }

    const byTable = new Map(res.rows.map((r) => [r.tablename, r]))
    for (const table of [...OPERATIONAL_RLS_TABLES, ...OFFLINE_RLS_TABLES, ...BILL_SPLIT_RLS_TABLES, ...DELIVERY_RLS_TABLES, ...CUSTOMER_DISPLAY_RLS_TABLES, ...KITCHEN_STATIONS_RLS_TABLES, ...DELIVERY_PLATFORM_RLS_TABLES, 'customer_order_operations', 'customer_source_reviews', 'pos_offline_policy_receipts']) {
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

  it('hides the attempt of another branch from a scoped person and shows the attempt of the own branch', async () => {
    // The attempt table carries the same RESTRICTIVE policy as the money tables:
    // the settings are the ones withTenant sets (app.tenant_id, then the csv of
    // app.branch_ids, then SET LOCAL ROLE app_user).
    const attemptA = '66666666-6666-4666-8666-666666666661'
    const attemptB = '66666666-6666-4666-8666-666666666662'
    await pglite.query(
      `INSERT INTO pos_payment_attempts (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state)
       VALUES ($1, $2, $3, $4, '{}', 1.250, 'KWD', 'pending'),
              ($1, $5, $6, $4, '{}', 1.250, 'KWD', 'pending')`,
      [TENANT_A, BRANCH_A, attemptA, ACT_A, BRANCH_B, attemptB],
    )

    const visible = async (branchIds: string) => {
      await pglite.query('BEGIN')
      try {
        await pglite.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_A])
        await pglite.query(`SELECT set_config('app.branch_ids', $1, true)`, [branchIds])
        await pglite.query('SET LOCAL ROLE app_user')
        const res = await pglite.query<{ attempt_key: string }>(
          'SELECT attempt_key FROM pos_payment_attempts WHERE tenant_id = $1 ORDER BY attempt_key', [TENANT_A])
        await pglite.query('COMMIT')
        return res.rows.map(row => row.attempt_key)
      } catch (error) {
        await pglite.query('ROLLBACK')
        throw error
      }
    }

    expect(await visible('*')).toEqual([attemptA, attemptB].sort())
    expect(await visible(BRANCH_A)).toEqual([attemptA])
    expect(await visible(BRANCH_B)).toEqual([attemptB])
    // A scope without branches reads nothing, the way the money tables do.
    expect(await visible('')).toEqual([])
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
