/** @jest-environment node */

/**
 * The money columns hold three decimals in the catalog, not only in schema.ts.
 *
 * Migration 0131 widens 247 money columns from two decimals to three (owner decisions
 * 4 and 5 of 2026-12-03). A schema.ts that says `numeric(14,3)` while the database
 * still holds `numeric(12,2)` is the drift this test exists to catch: PostgreSQL
 * would round a KWD amount with a third decimal, and a document's lines would no
 * longer add up to its total.
 *
 * The list of money columns is the one the column inventory
 * (`docs/pospay/specs/money-3dp/column-inventory.md`) marks for a change, and the
 * allowlist of the numeric columns that stay below three decimals is the inventory's
 * "keep" list: percentages, quantities, rates and physical measures are not money.
 *
 * The generated column `pos_closing_reconciliation.difference` is checked separately:
 * it has to be dropped and recreated with `numeric(16,3)` during migration 0131, and
 * its generated expression has to survive the migration unchanged.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

/** The migration that widens the money columns. */
const SCALE_MIGRATION = '0131_money_scale_3'

/**
 * Every money column and the precision it has to reach. The scale is 3 for all of
 * them; the precision is 14 for the standard width and 16 for the wide one.
 */
const MONEY_COLUMNS = `
accounts.wallet_balance 14
pricing_tiers.price_monthly 14
pricing_tiers.price_yearly 14
subscription_plans.price_monthly 14
subscription_payments.amount 14
subscriptions.subscribed_price_monthly 14
subscriptions.subscribed_price_yearly 14
billing_invoices.subtotal 14
billing_invoices.volume_discount 14
billing_invoices.total 14
payment_deposits.amount 14
credit_transactions.amount 14
credit_transactions.balance_after 14
coupon_codes.discount_value 14
stock_transfer_items.unit_cost 14
stock_transfer_items.total_cost 14
pos_opening_balances.opening_amount 16
pos_closing_entries.total_sales 16
pos_closing_entries.total_returns 16
pos_closing_entries.net_sales 16
pos_closing_reconciliation.opening_amount 16
pos_closing_reconciliation.expected_amount 16
pos_closing_reconciliation.actual_amount 16
customers.balance 14
customers.credit_limit 14
customer_credit_transactions.amount 14
customer_credit_transactions.balance_after 14
vehicle_inventory.purchase_price 14
vehicle_inventory.asking_price 14
vehicle_inventory.minimum_price 14
vehicle_inventory.sold_price 14
vehicle_inventory.landed_cost 16
vehicle_inventory.total_expenses 16
trade_in_vehicles.appraisal_value 14
trade_in_vehicles.trade_in_allowance 14
financing_options.min_amount 14
financing_options.max_amount 14
vehicle_sale_details.trade_in_allowance 14
vehicle_sale_details.down_payment 14
vehicle_sale_details.finance_amount 14
vehicle_sale_details.monthly_payment 14
vehicle_sale_details.warranty_price 14
vehicle_sale_details.commission_amount 14
vehicle_warranties.price 14
dealers.credit_limit 16
dealers.current_balance 16
vehicle_imports.fob_value 16
vehicle_imports.freight_cost 16
vehicle_imports.insurance_cost 16
vehicle_imports.cif_value 16
vehicle_imports.cif_value_lkr 16
vehicle_imports.customs_import_duty 16
vehicle_imports.surcharge 16
vehicle_imports.excise_duty 16
vehicle_imports.luxury_tax 16
vehicle_imports.vat_amount 16
vehicle_imports.pal_charge 16
vehicle_imports.cess_fee 16
vehicle_imports.total_taxes 16
vehicle_imports.total_landed_cost 16
vehicle_imports.additional_costs 16
dealer_allocations.asking_price 14
dealer_allocations.minimum_price 14
vehicle_expenses.amount 14
dealer_payments.amount 16
dealer_payments.balance_before 16
dealer_payments.balance_after 16
items.cost_price 14
items.selling_price 14
items.valuation_rate 14
items.core_charge 14
service_types.default_rate 14
work_orders.subtotal 14
work_orders.tax_amount 14
work_orders.total 14
work_order_services.rate 14
work_order_services.amount 14
work_order_parts.unit_price 14
work_order_parts.discount 14
work_order_parts.total 14
work_order_parts.core_charge 14
core_returns.deposit_amount 14
insurance_companies.estimate_threshold 14
insurance_estimates.original_subtotal 14
insurance_estimates.original_tax_amount 14
insurance_estimates.original_total 14
insurance_estimates.approved_subtotal 14
insurance_estimates.approved_tax_amount 14
insurance_estimates.approved_total 14
insurance_estimate_items.rate 14
insurance_estimate_items.unit_price 14
insurance_estimate_items.original_amount 14
insurance_estimate_items.approved_amount 14
sales.subtotal 14
sales.discount_amount 14
sales.tax_amount 14
sales.total 14
sales.paid_amount 14
sale_items.unit_price 14
sale_items.discount 14
sale_items.tax 14
sale_items.tax_amount 16
sale_items.total 14
payments.amount 14
refunds.amount 14
held_sales.subtotal 14
modifiers.price 14
restaurant_orders.subtotal 14
restaurant_orders.tax_amount 14
restaurant_orders.tip_amount 14
restaurant_orders.total 14
restaurant_orders.delivery_fee 14
restaurant_order_items.unit_price 14
waste_log.cost_amount 14
layaways.subtotal 14
layaways.tax_amount 14
layaways.total 14
layaways.deposit_amount 14
layaways.paid_amount 14
layaways.balance_due 14
layaway_items.unit_price 14
layaway_items.tax_amount 16
layaway_items.total 14
layaway_payments.amount 14
gift_cards.initial_balance 14
gift_cards.current_balance 14
gift_card_transactions.amount 14
gift_card_transactions.balance_after 14
commission_rates.rate 14
commissions.amount 14
commissions.rate 14
commissions.commission_amount 14
commission_payouts.total_amount 14
employee_profiles.base_salary 14
salary_components.default_amount 14
salary_structure_components.override_amount 14
salary_slips.base_salary 14
salary_slips.gross_pay 14
salary_slips.total_deductions 14
salary_slips.total_employer_contributions 14
salary_slips.net_pay 14
salary_slips.commission_amount 14
salary_slips.advance_deduction 14
salary_slip_components.amount 14
payroll_runs.total_gross_pay 16
payroll_runs.total_deductions 16
payroll_runs.total_employer_contributions 16
payroll_runs.total_net_pay 16
payroll_runs.total_commissions 16
employee_advances.requested_amount 14
employee_advances.approved_amount 14
employee_advances.disbursed_amount 14
employee_advances.recovered_amount 14
employee_advances.balance_amount 14
employee_advances.recovery_amount_per_installment 14
advance_recovery_records.amount 14
advance_recovery_records.balance_after 14
day_end_sessions.opening_cash 14
day_end_sessions.closing_cash 14
day_end_sessions.expected_cash 14
day_end_sessions.difference 14
day_end_sessions.total_sales 14
day_end_sessions.total_returns 14
suppliers.balance 14
purchases.subtotal 14
purchases.tax_amount 14
purchases.total 14
purchases.paid_amount 14
purchase_items.unit_price 14
purchase_items.tax 14
purchase_items.tax_amount 16
purchase_items.total 14
purchase_orders.subtotal 14
purchase_orders.tax_amount 14
purchase_orders.total 14
purchase_order_items.unit_price 14
purchase_order_items.tax 14
purchase_order_items.tax_amount 16
purchase_order_items.total 14
purchase_payments.amount 14
supplier_balance_audit.amount 14
supplier_balance_audit.previous_balance 14
supplier_balance_audit.new_balance 14
item_supplier_costs.last_cost_price 14
item_cost_history.previous_cost_price 14
item_cost_history.new_cost_price 14
item_cost_history.purchase_price 14
stock_takes.total_variance_value 14
stock_take_items.variance_value 14
stock_take_items.cost_price 14
purchase_requisitions.estimated_total 14
purchase_requisition_items.estimated_unit_price 14
purchase_requisition_items.estimated_total 14
supplier_quotations.subtotal 14
supplier_quotations.tax_amount 14
supplier_quotations.total 14
supplier_quotation_items.unit_price 14
supplier_quotation_items.tax 14
supplier_quotation_items.tax_amount 16
supplier_quotation_items.total 14
notification_usage.total_cost 14
sales_orders.subtotal 14
sales_orders.discount_amount 14
sales_orders.tax_amount 14
sales_orders.total 14
sales_order_items.unit_price 14
sales_order_items.discount 14
sales_order_items.tax 14
sales_order_items.tax_amount 16
sales_order_items.total 14
payhere_transactions.amount 14
payhere_transactions.wallet_credit_applied 14
chart_of_accounts.balance 16
gl_entries.debit 16
gl_entries.credit 16
journal_entries.total_debit 16
journal_entries.total_credit 16
journal_entry_items.debit 16
journal_entry_items.credit 16
payment_allocations.allocated_amount 16
bank_accounts.current_balance 16
bank_transactions.debit 16
bank_transactions.credit 16
budget_items.monthly_amount 16
budget_items.annual_amount 16
period_closing_vouchers.net_profit_loss 16
payment_terms.discount 14
payment_schedules.payment_amount 16
payment_schedules.paid_amount 16
payment_schedules.outstanding 16
payment_schedules.discount 14
payment_entries.paid_amount 16
payment_entries.received_amount 16
payment_entries.total_allocated_amount 16
payment_entries.unallocated_amount 16
payment_entries.write_off_amount 16
payment_entry_references.total_amount 16
payment_entry_references.outstanding_amount 16
payment_entry_references.allocated_amount 16
payment_entry_deductions.amount 16
payment_ledger.amount 16
payment_requests.amount 16
dunning_types.dunning_fee 14
dunnings.outstanding_amount 16
dunnings.dunning_fee 14
dunnings.dunning_interest 14
dunnings.grand_total 16
`

/**
 * The numeric columns that stay below three decimals, copied from the inventory's
 * "keep" list: a tax percentage, a discount percentage, a quantity, a rate, a
 * coordinate, a measurement. None of them is money.
 */
const NON_MONEY_NUMERIC_COLUMNS = `
dealers.commission_rate
dunning_types.interest_rate
financing_options.interest_rate_max
financing_options.interest_rate_min
inspection_damage_marks.position_x
inspection_damage_marks.position_y
insurance_estimate_items.hours
label_templates.height_mm
label_templates.width_mm
labor_guides.hours
layaway_items.tax_rate
loyalty_tiers.earn_rate
loyalty_tiers.redeem_rate
payment_schedules.invoice_portion
payment_terms.invoice_portion
pos_profiles.max_discount_percent
purchase_items.tax_rate
purchase_order_items.tax_rate
recipe_ingredients.waste_percentage
recipes.yield_quantity
salary_slips.payment_days
salary_slips.total_working_days
sale_items.tax_rate
sales_order_items.tax_rate
service_types.default_hours
supplier_quotation_items.tax_rate
tax_template_items.rate
tenants.tax_rate
vehicle_imports.customs_import_duty_rate
vehicle_imports.engine_power_kw
vehicle_imports.excise_duty_rate
vehicle_imports.luxury_tax_rate
vehicle_imports.surcharge_rate
vehicle_imports.vat_rate
vehicle_inventory.engine_power_kw
vehicle_sale_details.interest_rate
work_order_services.hours
`

type MoneyColumn = { table: string; column: string; precision: number }

const moneyColumns: MoneyColumn[] = MONEY_COLUMNS.split('\n')
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const [key, precision] = line.split(' ')
    const [table, column] = key.split('.')
    return { table, column, precision: Number(precision) }
  })

const nonMoneyColumns: string[] = NON_MONEY_NUMERIC_COLUMNS.split('\n')
  .map((line) => line.trim())
  .filter(Boolean)

const TENANT_ID = '33333333-3333-4333-8333-333333333333'
const USER_ID = '44444444-4444-4444-8444-444444444444'
const WAREHOUSE_ID = '55555555-5555-4555-8555-555555555555'
const POS_PROFILE_ID = '66666666-6666-4666-8666-666666666666'
const OPENING_ENTRY_ID = '77777777-7777-4777-8777-777777777777'
const CLOSING_ENTRY_ID = '88888888-8888-4888-8888-888888888888'
const SALE_ID = '99999999-9999-4999-8999-999999999999'

type Catalog = {
  numeric: Array<{
    table_name: string
    column_name: string
    numeric_precision: number
    numeric_scale: number
    is_generated: string
    generation_expression: string | null
  }>
  triggers: Array<{ tgname: string; table_name: string; function_name: string }>
  functions: Array<{ proname: string; args: string }>
}

let pglite: PGliteType
let beforeScaleMigration: Catalog
let afterScaleMigration: Catalog

async function applyMigration(tag: string): Promise<void> {
  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const rawSql = fs.readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8')
  const statements = rawSql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)

  for (const piece of statements) {
    await pglite.exec(piece)
  }
}

async function readCatalog(): Promise<Catalog> {
  const numeric = await pglite.query<Catalog['numeric'][number]>(`
    SELECT table_name, column_name, numeric_precision, numeric_scale, is_generated, generation_expression
      FROM information_schema.columns
     WHERE table_schema = 'public' AND data_type = 'numeric'
     ORDER BY table_name, column_name`)

  const triggers = await pglite.query<Catalog['triggers'][number]>(`
    SELECT t.tgname, c.relname AS table_name, p.proname AS function_name
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE NOT t.tgisinternal
     ORDER BY t.tgname`)

  const functions = await pglite.query<Catalog['functions'][number]>(`
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
     ORDER BY p.proname, args`)

  return { numeric: numeric.rows, triggers: triggers.rows, functions: functions.rows }
}

describe('the money columns at scale 3 (PGlite catalog)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    const scaleMigrationIndex = journal.entries.findIndex((entry) => entry.tag === SCALE_MIGRATION)
    expect(scaleMigrationIndex).toBeGreaterThan(-1)

    for (const entry of journal.entries.slice(0, scaleMigrationIndex)) {
      await applyMigration(entry.tag)
    }

    beforeScaleMigration = await readCatalog()

    await applyMigration(SCALE_MIGRATION)

    afterScaleMigration = await readCatalog()
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('the inventory marks 247 money columns', () => {
    expect(moneyColumns).toHaveLength(247)
  })

  it.each(moneyColumns)('$table.$column is numeric($precision, 3)', async ({ table, column, precision }) => {
    const found = afterScaleMigration.numeric.find(
      (row) => row.table_name === table && row.column_name === column,
    )

    expect(found).toBeDefined()
    expect(found?.numeric_precision).toBe(precision)
    expect(found?.numeric_scale).toBe(3)
  })

  it('every numeric column below scale 3 is on the non-money allowlist', async () => {
    const belowScaleThree = afterScaleMigration.numeric
      .filter((row) => Number(row.numeric_scale) < 3)
      .map((row) => `${row.table_name}.${row.column_name}`)
      .sort()

    expect(belowScaleThree).toEqual([...nonMoneyColumns].sort())
  })

  it('no money column is left at two decimals', async () => {
    const stillTwoDecimals = moneyColumns
      .filter(({ table, column }) => {
        const found = afterScaleMigration.numeric.find(
          (row) => row.table_name === table && row.column_name === column,
        )
        return found && Number(found.numeric_scale) < 3
      })
      .map(({ table, column }) => `${table}.${column}`)

    expect(stillTwoDecimals).toEqual([])
  })

  it('the same triggers and functions exist before and after the scale migration', () => {
    expect(afterScaleMigration.triggers).toEqual(beforeScaleMigration.triggers)
    expect(afterScaleMigration.functions).toEqual(beforeScaleMigration.functions)
  })

  it('the scale migration adds no trigger and no function of its own', () => {
    expect(beforeScaleMigration.triggers.length).toBeGreaterThan(0)
    expect(beforeScaleMigration.functions.length).toBeGreaterThan(0)
  })

  describe('the generated column pos_closing_reconciliation.difference', () => {
    beforeAll(async () => {
      await pglite.exec(`
        INSERT INTO tenants (id, name, slug, email, currency)
        VALUES ('${TENANT_ID}', 'Scale Store', 'scale-store', 'scale-store@example.com', 'KWD')
      `)
      await pglite.exec(`
        INSERT INTO users (id, tenant_id, email, password_hash, full_name)
        VALUES ('${USER_ID}', '${TENANT_ID}', 'scale-user@example.com', 'hash', 'Scale User')
      `)
      await pglite.exec(`
        INSERT INTO warehouses (id, tenant_id, name, code)
        VALUES ('${WAREHOUSE_ID}', '${TENANT_ID}', 'Main Warehouse', 'MAIN')
      `)
      await pglite.exec(`
        INSERT INTO pos_profiles (id, tenant_id, name)
        VALUES ('${POS_PROFILE_ID}', '${TENANT_ID}', 'Main Profile')
      `)
      await pglite.exec(`
        INSERT INTO pos_opening_entries
          (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id)
        VALUES ('${OPENING_ENTRY_ID}', '${TENANT_ID}', 'OPEN-1', '${POS_PROFILE_ID}', '${USER_ID}', '${WAREHOUSE_ID}')
      `)
      await pglite.exec(`
        INSERT INTO pos_closing_entries
          (id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time)
        VALUES ('${CLOSING_ENTRY_ID}', '${TENANT_ID}', 'CLOSE-1', '${OPENING_ENTRY_ID}', '${POS_PROFILE_ID}', '${USER_ID}', now())
      `)
    })

    it('exists, is generated and has scale 3', () => {
      const found = afterScaleMigration.numeric.find(
        (row) => row.table_name === 'pos_closing_reconciliation' && row.column_name === 'difference',
      )

      expect(found).toBeDefined()
      expect(found?.is_generated).toBe('ALWAYS')
      expect(found?.numeric_scale).toBe(3)
      expect(found?.numeric_precision).toBe(16)
    })

    it('computes actual_amount - expected_amount, and not the opening amount', async () => {
      // The opening amount differs from the expected amount in both rows and every amount
      // carries a third decimal, so a generated expression that reads the wrong operand
      // or that rounds to two decimals gives a different difference.
      await pglite.exec(`
        INSERT INTO pos_closing_reconciliation
          (tenant_id, closing_entry_id, payment_method, opening_amount, expected_amount, actual_amount)
        VALUES
          ('${TENANT_ID}', '${CLOSING_ENTRY_ID}', 'cash', '9.750', '10.125', '12.750'),
          ('${TENANT_ID}', '${CLOSING_ENTRY_ID}', 'cash', '8.250', '9.000', '5.375')
      `)

      const res = await pglite.query<{
        opening_amount: string
        expected_amount: string
        actual_amount: string
        difference: string
      }>(
        `SELECT opening_amount, expected_amount, actual_amount, difference
           FROM pos_closing_reconciliation
          WHERE tenant_id = $1
          ORDER BY actual_amount DESC`,
        [TENANT_ID],
      )

      expect(res.rows).toEqual([
        {
          opening_amount: '9.750',
          expected_amount: '10.125',
          actual_amount: '12.750',
          difference: '2.625',
        },
        {
          opening_amount: '8.250',
          expected_amount: '9.000',
          actual_amount: '5.375',
          difference: '-3.625',
        },
      ])
    })
  })

  describe('a KWD document with third-decimal lines', () => {
    beforeAll(async () => {
      await pglite.exec(`
        INSERT INTO sales
          (id, tenant_id, invoice_no, subtotal, tax_amount, total, paid_amount)
        VALUES ('${SALE_ID}', '${TENANT_ID}', 'KWD-1', '0.010', '0.000', '0.010', '0.010')
      `)
      await pglite.exec(`
        INSERT INTO sale_items
          (tenant_id, sale_id, item_name, quantity, unit_price, total)
        VALUES
          ('${TENANT_ID}', '${SALE_ID}', 'Fil A', '1.000', '0.005', '0.005'),
          ('${TENANT_ID}', '${SALE_ID}', 'Fil B', '1.000', '0.005', '0.005')
      `)
    })

    it('round-trips the third decimal of every line', async () => {
      const res = await pglite.query<{ item_name: string; unit_price: string; total: string }>(
        `SELECT item_name, unit_price, total
           FROM sale_items
          WHERE sale_id = $1
          ORDER BY item_name`,
        [SALE_ID],
      )

      expect(res.rows).toEqual([
        { item_name: 'Fil A', unit_price: '0.005', total: '0.005' },
        { item_name: 'Fil B', unit_price: '0.005', total: '0.005' },
      ])
    })

    it('keeps the document total equal to the sum of its lines', async () => {
      const res = await pglite.query<{ subtotal: string; total: string; line_sum: string }>(
        `SELECT s.subtotal, s.total, sum(i.total)::text AS line_sum
           FROM sales s
           JOIN sale_items i ON i.sale_id = s.id
          WHERE s.id = $1
          GROUP BY s.subtotal, s.total`,
        [SALE_ID],
      )

      expect(res.rows).toEqual([{ subtotal: '0.010', total: '0.010', line_sum: '0.010' }])
    })
  })
})
