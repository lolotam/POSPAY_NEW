/** @jest-environment node */

/**
 * Station 4.5, step 7: the upgrade of a populated 0153 database and the
 * privileges the writer runs with (docs/pospay/specs/salon-4-5-plan.md,
 * sections 2.2 to 2.4 and the acceptance of step 3 and step 7).
 *
 * Migration 0158 is applied on a database that already carries what station 4.4 and
 * the auto service wrote: a plan head and a frozen version in the old body, a
 * service override, a legacy rate and commission, and a sale with its return.
 * Nothing of that history may be rewritten by the upgrade, and the ledger the
 * upgrade installs has to start empty.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { applyJournaledMigration, createMigratedPglite } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

const TENANT = '11111111-1111-4111-8111-111111114721'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114721'
const BRANCH = 'bbbb1111-1111-4111-8111-111111114721'
const WAREHOUSE = 'cccc1111-1111-4111-8111-111111114721'
const USER = 'dddd1111-1111-4111-8111-111111114721'
const CUSTOMER = 'eeee1111-1111-4111-8111-111111114721'
const SERVICE = 'ffff1111-1111-4111-8111-111111114721'

const PLAN = '9999aaaa-1111-4111-8111-111111114721'
const VERSION = '9999bbbb-1111-4111-8111-111111114722'
const OVERRIDE = '9999cccc-1111-4111-8111-111111114723'

const SALE = '8888aaaa-1111-4111-8111-111111114721'
const SALE_LINE = '8888bbbb-1111-4111-8111-111111114722'
const RETURN = '8888cccc-1111-4111-8111-111111114723'
const RETURN_LINE = '8888dddd-1111-4111-8111-111111114724'
const COMMISSION = '7777aaaa-1111-4111-8111-111111114721'

/** A body of station 4.4: it carries no scope at all. */
const OLD_BODY = {
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
}

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

/** Writes what a company of station 4.4 already had before the fence. */
async function seedPopulated0153(): Promise<void> {
  await query(
    "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
      " ($1, 'Salon 4.5 upgrade', 'salon-45-upgrade', 'upgrade@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')",
    [TENANT],
  )
  await query(
    "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default) VALUES" +
      " ($1, $2, 'Salon', 'salon', true)",
    [ACTIVITY, TENANT],
  )
  await query(
    'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone) VALUES' +
      " ($1, $2, $3, 'Kuwait', 'KW', 'Asia/Kuwait')",
    [BRANCH, TENANT, ACTIVITY],
  )
  await query(
    'INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default) VALUES' +
      " ($1, $2, $3, 'WH', 'WH', true)",
    [WAREHOUSE, TENANT, BRANCH],
  )
  await query(
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role) VALUES' +
      " ($1, $2, 'stylist@upgrade.test', 'h', 'Stylist', 'cashier')",
    [USER, TENANT],
  )
  await query('INSERT INTO public.customers (id, tenant_id, name) VALUES ($1, $2, $3)', [
    CUSTOMER,
    TENANT,
    'Noura',
  ])
  await query(
    'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock)' +
      " VALUES ($1, $2, 'Blowout', '10.000', '0', 'service', 30, false)",
    [SERVICE, TENANT],
  )

  await query(
    'INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, $3, $4::jsonb)',
    [PLAN, TENANT, 'Old plan', JSON.stringify(OLD_BODY)],
  )
  await query(
    'INSERT INTO public.commission_plan_versions' +
      ' (id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan)' +
      ' VALUES ($1, $2, $3, $4, 1, $5::date, true, $6::jsonb)',
    [VERSION, TENANT, PLAN, USER, '2024-01-01', JSON.stringify(OLD_BODY)],
  )
  await query(
    'INSERT INTO public.commission_service_overrides' +
      ' (id, tenant_id, user_id, service_id, rule_kind, rule_pct_bps, effective_from)' +
      " VALUES ($1, $2, $3, $4, 'PCT', 1500, '2024-01-01')",
    [OVERRIDE, TENANT, USER, SERVICE],
  )

  // The legacy calculator of the auto service: a rate and a commission it wrote.
  await query(
    'INSERT INTO public.commission_rates (tenant_id, user_id, rate, rate_type) VALUES ($1, $2, $3, $4)',
    [TENANT, USER, '10.000', 'percentage'],
  )
  await query(
    'INSERT INTO public.commissions (id, tenant_id, user_id, sale_id, item_name, amount, rate, rate_type, commission_amount, status)' +
      " VALUES ($1, $2, $3, NULL, 'Labour', '100.000', '10.000', 'percentage', '10.000', 'approved')",
    [COMMISSION, TENANT, USER],
  )

  // An invoice and the return that answers it, both written before the fence.
  await query(
    'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, customer_id, warehouse_id,' +
      ' subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return)' +
      " VALUES ($1, $2, 'INV-OLD-1', $3, $4, $5, '10.000', '0.000', '0.000', '10.000', '10.000'," +
      " 'completed', false)",
    [SALE, TENANT, BRANCH, CUSTOMER, WAREHOUSE],
  )
  await query(
    'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)' +
      " VALUES ($1, $2, $3, $4, 'Blowout', '1.000', '10.000', '10.000')",
    [SALE_LINE, TENANT, SALE, SERVICE],
  )
  await query(
    'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps) VALUES ($1, $2, $3, 10000)',
    [TENANT, SALE_LINE, USER],
  )
  await query(
    'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, customer_id, warehouse_id,' +
      ' subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return)' +
      " VALUES ($1, $2, 'RTN-OLD-1', $3, $4, $5, '-10.000', '0.000', '0.000', '-10.000', '0.000'," +
      " 'completed', true)",
    [RETURN, TENANT, BRANCH, CUSTOMER, WAREHOUSE],
  )
  // A return names its invoice and the branch of that invoice together.
  await query(
    'UPDATE public.sales SET return_against = $1, original_branch_id = $2 WHERE id = $3 AND tenant_id = $4',
    [SALE, BRANCH, RETURN, TENANT],
  )
  await query(
    'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, original_sale_item_id)' +
      " VALUES ($1, $2, $3, $4, 'Blowout', '-1.000', '10.000', '-10.000', $5)",
    [RETURN_LINE, TENANT, RETURN, SERVICE, SALE_LINE],
  )
}

describe('station 4.5 step 7: the upgrade of a populated 0153 database (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite({ until: '0156_accounts_phone_optional' })
    await seedPopulated0153()
    // The whole point of the suite: 0158 goes in on top of that history.
    await applyJournaledMigration(pglite, '0158_salon_automatic_commission')
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('leaves every historical invoice on epoch 0 with no writer, no owner and no expected staff', async () => {
    const sales = await query<{
      id: string
      salon_posting_epoch: number
      salon_posting_writer: string | null
      salon_commission_owner: string | null
    }>(
      'SELECT id, salon_posting_epoch, salon_posting_writer, salon_commission_owner' +
        ' FROM public.sales WHERE tenant_id = $1 ORDER BY id',
      [TENANT],
    )
    expect(sales).toHaveLength(2)
    for (const sale of sales) {
      expect(sale.salon_posting_epoch).toBe(0)
      expect(sale.salon_posting_writer).toBeNull()
      expect(sale.salon_commission_owner).toBeNull()
    }

    const lines = await query<{
      id: string
      salon_commission_expected_count: number | null
      salon_commission_expected_staff: unknown
    }>(
      'SELECT id, salon_commission_expected_count, salon_commission_expected_staff' +
        ' FROM public.sale_items WHERE tenant_id = $1 ORDER BY id',
      [TENANT],
    )
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(line.salon_commission_expected_count).toBeNull()
      expect(line.salon_commission_expected_staff).toBeNull()
    }
  })

  it('keeps the old plan bodies as they were and accepts the three scopes of decision A', async () => {
    const bodies = await query<{ plan: Record<string, unknown> }>(
      'SELECT plan FROM public.commission_plans WHERE id = $1',
      [PLAN],
    )
    expect(bodies[0].plan).toEqual(OLD_BODY)

    const frozen = await query<{ plan: Record<string, unknown>; whole_period: boolean }>(
      'SELECT plan, whole_period FROM public.commission_plan_versions WHERE id = $1',
      [VERSION],
    )
    expect(frozen[0].plan).toEqual(OLD_BODY)
    expect(frozen[0].whole_period).toBe(true)

    // An explicit null and an unknown value are refused; the three values pass.
    await expect(
      pglite.exec(
        "UPDATE public.commission_plans SET plan = plan || '{\"commissionableLines\": null}'::jsonb" +
          ' WHERE id = ' + "'" + PLAN + "'",
      ),
    ).rejects.toThrow()
    await expect(
      pglite.exec(
        "UPDATE public.commission_plans SET plan = plan || '{\"commissionableLines\": \"everything\"}'::jsonb" +
          ' WHERE id = ' + "'" + PLAN + "'",
      ),
    ).rejects.toThrow()
    await pglite.exec(
      "UPDATE public.commission_plans SET plan = plan || '{\"commissionableLines\": \"both\"}'::jsonb" +
        ' WHERE id = ' + "'" + PLAN + "'",
    )
    const updated = await query<{ plan: Record<string, unknown> }>(
      'SELECT plan FROM public.commission_plans WHERE id = $1',
      [PLAN],
    )
    expect(updated[0].plan.commissionableLines).toBe('both')
  })

  it('installs an empty ledger, provisions the activation record of the company and keeps the legacy commissions of the auto service', async () => {
    const counts = await query<{ table_name: string; rows: string }>(
      "SELECT 'entries' AS table_name, count(*)::text AS rows FROM public.salon_commission_entries" +
        " UNION ALL SELECT 'periods', count(*)::text FROM public.salon_commission_periods" +
        " UNION ALL SELECT 'activations', count(*)::text FROM public.salon_commission_activations",
    )
    expect(counts).toEqual([
      { table_name: 'entries', rows: '0' },
      { table_name: 'periods', rows: '0' },
      // Review round 1, P0-2: the cutover of 0158 provisions one
      // activation record with the fixed pool zone for every committed
      // company, so the table is no longer empty after the upgrade.
      { table_name: 'activations', rows: '1' },
    ])

    const legacy = await query<{ id: string; commission_amount: string; status: string }>(
      'SELECT id, commission_amount, status FROM public.commissions WHERE tenant_id = $1',
      [TENANT],
    )
    expect(legacy).toEqual([{ id: COMMISSION, commission_amount: '10.000', status: 'approved' }])
  })

  it('creates the keys of the ledger and the isolation of its three tables', async () => {
    const indexes = await query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'sc\_%'",
    )
    const names = indexes.map((row) => row.indexname)
    for (const expected of [
      'sc_earn_once',
      'sc_return_once',
      'sc_void_once',
      'sc_by_parent',
      'sc_by_source',
      'sc_by_event',
      'sc_statement',
      'sc_line_document_uq',
      'sc_return_line_origin_uq',
      'sc_line_item_uq',
      'sc_return_sale_origin_uq',
      'sc_version_staff_uq',
      'sc_override_staff_item_uq',
    ]) {
      expect(names).toContain(expected)
    }

    const isolation = await query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      'SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class' +
        " WHERE relname IN ('salon_commission_entries', 'salon_commission_periods', 'salon_commission_activations')" +
        ' ORDER BY relname',
    )
    expect(isolation).toHaveLength(3)
    for (const table of isolation) {
      expect(table.relrowsecurity).toBe(true)
      expect(table.relforcerowsecurity).toBe(true)
    }
  })

  it('gives app_user the privileges of the writer and nothing more', async () => {
    const privileges = await query<{
      entries_select: boolean
      entries_insert: boolean
      entries_update: boolean
      entries_delete: boolean
      periods_select: boolean
      periods_insert: boolean
      periods_delete: boolean
      activations_select: boolean
      activations_insert: boolean
      activations_update: boolean
      activations_delete: boolean
    }>(
      "SELECT has_table_privilege('app_user', 'public.salon_commission_entries', 'SELECT') AS entries_select," +
        " has_table_privilege('app_user', 'public.salon_commission_entries', 'INSERT') AS entries_insert," +
        " has_table_privilege('app_user', 'public.salon_commission_entries', 'UPDATE') AS entries_update," +
        " has_table_privilege('app_user', 'public.salon_commission_entries', 'DELETE') AS entries_delete," +
        " has_table_privilege('app_user', 'public.salon_commission_periods', 'SELECT') AS periods_select," +
        " has_table_privilege('app_user', 'public.salon_commission_periods', 'INSERT') AS periods_insert," +
        " has_table_privilege('app_user', 'public.salon_commission_periods', 'DELETE') AS periods_delete," +
        " has_table_privilege('app_user', 'public.salon_commission_activations', 'SELECT') AS activations_select," +
        " has_table_privilege('app_user', 'public.salon_commission_activations', 'INSERT') AS activations_insert," +
        " has_table_privilege('app_user', 'public.salon_commission_activations', 'UPDATE') AS activations_update," +
        " has_table_privilege('app_user', 'public.salon_commission_activations', 'DELETE') AS activations_delete",
    )

    expect(privileges[0]).toEqual({
      entries_select: true,
      entries_insert: true,
      entries_update: false,
      entries_delete: false,
      periods_select: true,
      periods_insert: true,
      periods_delete: false,
      activations_select: true,
      activations_insert: false,
      activations_update: false,
      activations_delete: false,
    })

    // A period advances only through its three balance columns.
    const columns = await query<{
      qualifying: boolean
      sessions: boolean
      last_seq: boolean
      tier_month: boolean
      user_id: boolean
    }>(
      "SELECT has_column_privilege('app_user', 'public.salon_commission_periods', 'qualifying_amount', 'UPDATE') AS qualifying," +
        " has_column_privilege('app_user', 'public.salon_commission_periods', 'sessions', 'UPDATE') AS sessions," +
        " has_column_privilege('app_user', 'public.salon_commission_periods', 'last_seq', 'UPDATE') AS last_seq," +
        " has_column_privilege('app_user', 'public.salon_commission_periods', 'tier_month', 'UPDATE') AS tier_month," +
        " has_column_privilege('app_user', 'public.salon_commission_periods', 'user_id', 'UPDATE') AS user_id",
    )
    expect(columns[0]).toEqual({
      qualifying: true,
      sessions: true,
      last_seq: true,
      tier_month: false,
      user_id: false,
    })
  })

  it('refuses an invoice of a company without an activation record that claims the live epoch', async () => {
    // The cutover of 0158 provisions a record for every committed company,
    // so the state this case needs is rebuilt here: a company without a record
    // still may not write an invoice that claims the live epoch.
    await pglite.exec(
      "DELETE FROM public.salon_commission_activations WHERE tenant_id = '" + TENANT + "'",
    )
    await expect(
      pglite.exec(
        'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, customer_id, warehouse_id,' +
          ' subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return,' +
          ' salon_posting_epoch, salon_posting_writer, salon_commission_owner)' +
          " VALUES ('8888eeee-1111-4111-8111-111111114725', '" + TENANT + "', 'INV-LIVE-1', '" + BRANCH + "', '" + CUSTOMER + "', '" + WAREHOUSE + "'," +
          " '10.000', '0.000', '0.000', '10.000', '10.000', 'completed', false, 1, 'pos', 'salon_v1')",
      ),
    ).rejects.toThrow(/cannot claim the live epoch/)
  })
})
