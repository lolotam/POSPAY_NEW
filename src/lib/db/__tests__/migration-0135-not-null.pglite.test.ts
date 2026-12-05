/** @jest-environment node */

/**
 * Migration 0135 backfills NULLs (preserving pre-migration runtime behaviour)
 * and sets NOT NULL on the 47 columns across 11 tables that schema.ts already
 * declares `.notNull()`.
 *
 * The database is built up to 0134, seeded with:
 * - one row per affected table containing explicit NULLs in all 47 columns, and
 * - control rows with non-default, non-NULL values in affected tables,
 * then 0135 runs as a single transaction on top (matching drizzle-kit).
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const MIGRATION_TAG = '0135_drift_b_not_null'

const TENANT_1 = '11111111-1111-4111-8111-111111111111'
const TENANT_2 = '11111111-1111-4111-8111-222222222222'
const USER_1 = '22222222-2222-4222-8222-111111111111'
const WAREHOUSE_1 = '33333333-3333-4333-8333-111111111111'
const SALE_1 = '44444444-4444-4444-8444-111111111111'
const PROFILE_1 = '55555555-5555-4555-8555-111111111111'
const PROFILE_CTRL = '55555555-5555-4555-8555-222222222222'
const OPENING_1 = '66666666-6666-4666-8666-111111111111'
const OPENING_CTRL = '66666666-6666-4666-8666-222222222222'
const CLOSING_1 = '77777777-7777-4777-8777-111111111111'
const CLOSING_CTRL = '77777777-7777-4777-8777-222222222222'
const LOYALTY_1 = '88888888-8888-4888-8888-111111111111'
const LOYALTY_CTRL = '88888888-8888-4888-8888-222222222222'
const TEMPLATE_1 = '99999999-9999-4999-8999-111111111111'
const LOG_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-111111111111'
const PM_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-111111111111'
const PM_CTRL = 'bbbbbbbb-bbbb-4bbb-8bbb-222222222222'
const PU_1 = 'cccccccc-cccc-4ccc-8ccc-111111111111'
const SALE_ITEM_1 = 'dddddddd-dddd-4ddd-8ddd-111111111111'
const SALE_ITEM_CTRL = 'dddddddd-dddd-4ddd-8ddd-222222222222'
const EMAIL_1 = 'eeeeeeee-eeee-4eee-8eee-111111111111'
const SMS_1 = 'ffffffff-ffff-4fff-8fff-111111111111'

const FIXED_CREATED_AT = '2026-01-15 10:30:00'
const FIXED_UPDATED_AT = '2026-02-20 14:45:00'

let pglite: PGliteType

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(process.cwd(), 'drizzle', `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function one<T>(sql: string): Promise<T> {
  const res = await pglite.query<T>(sql)
  return res.rows[0] as T
}

function expectValidTimestamp(value: unknown): void {
  expect(value).not.toBeNull()
  expect(Object.prototype.toString.call(value)).toBe('[object Date]')
  expect(Number.isNaN((value as Date).getTime())).toBe(false)
}

describe('migration 0135: drift B NOT NULL enforcement (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()
    const journal = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    const tags = journal.entries.map((e) => e.tag)
    const index = tags.indexOf(MIGRATION_TAG)
    expect(index).toBeGreaterThan(0)

    for (const tag of tags.slice(0, index)) {
      for (const piece of statementsOf(tag)) await pglite.exec(piece)
    }

    // Minimal parent seeds + NULL-seeded rows + non-default, non-NULL control rows.
    await pglite.exec(`
      INSERT INTO tenants (id, name, slug, email)
      VALUES ('${TENANT_1}', 'Shop 1', 'shop-0135-1', 'shop1@example.com'),
             ('${TENANT_2}', 'Shop 2', 'shop-0135-2', 'shop2@example.com');

      INSERT INTO users (id, tenant_id, email, password_hash, full_name)
      VALUES ('${USER_1}', '${TENANT_1}', 'cashier@example.com', 'hash', 'Cashier');

      INSERT INTO warehouses (id, tenant_id, name, code)
      VALUES ('${WAREHOUSE_1}', '${TENANT_1}', 'Main Warehouse', 'MAIN');

      INSERT INTO sales (id, tenant_id, invoice_no)
      VALUES ('${SALE_1}', '${TENANT_1}', 'INV-0135-1');

      INSERT INTO email_settings (id, tenant_id, created_at, updated_at)
      VALUES ('${EMAIL_1}', '${TENANT_1}', NULL, NULL);

      INSERT INTO sms_settings (id, tenant_id, created_at, updated_at)
      VALUES ('${SMS_1}', '${TENANT_1}', NULL, NULL);

      INSERT INTO notification_templates (id, tenant_id, name, channel, created_at, updated_at)
      VALUES ('${TEMPLATE_1}', '${TENANT_1}', 'Welcome', 'sms', NULL, NULL);

      INSERT INTO notification_logs (id, tenant_id, channel, recipient_contact, content, created_at)
      VALUES ('${LOG_1}', '${TENANT_1}', 'sms', '+96550000000', 'Hello', NULL);

      INSERT INTO loyalty_programs (
        id, tenant_id, name, collection_factor, conversion_factor,
        min_redemption_points, points_expire, expiry_days, status, created_at, updated_at
      ) VALUES (
        '${LOYALTY_1}', '${TENANT_1}', 'Standard Loyalty',
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
      ), (
        '${LOYALTY_CTRL}', '${TENANT_2}', 'VIP Loyalty',
        '2.5000', '0.0500', 250, true, 180, 'active',
        '${FIXED_CREATED_AT}'::timestamp, '${FIXED_UPDATED_AT}'::timestamp
      );

      INSERT INTO pos_profiles (
        id, tenant_id, name, is_default, apply_discount_on, allow_rate_change,
        allow_discount_change, max_discount_percent, allow_negative_stock,
        validate_stock_on_save, hide_unavailable_items, auto_add_item_to_cart,
        print_receipt_on_complete, receipt_print_format, show_logo_on_receipt,
        default_payment_method, allow_credit_sale, status, created_at, updated_at
      ) VALUES (
        '${PROFILE_1}', '${TENANT_1}', 'Counter 1',
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
      ), (
        '${PROFILE_CTRL}', '${TENANT_2}', 'Counter Control',
        true, 'net_total', false, false, '25.50', true,
        false, false, true,
        true, '58mm', false,
        'card', false, 'active',
        '${FIXED_CREATED_AT}'::timestamp, '${FIXED_UPDATED_AT}'::timestamp
      );

      INSERT INTO pos_profile_payment_methods (
        id, tenant_id, pos_profile_id, payment_method, is_default, allow_in_returns, sort_order
      ) VALUES (
        '${PM_1}', '${TENANT_1}', '${PROFILE_1}', 'cash', NULL, NULL, NULL
      ), (
        '${PM_CTRL}', '${TENANT_2}', '${PROFILE_CTRL}', 'card', true, true, 5
      );

      INSERT INTO pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default, created_at)
      VALUES ('${PU_1}', '${TENANT_1}', '${PROFILE_1}', '${USER_1}', NULL, NULL);

      INSERT INTO pos_opening_entries (
        id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, status, created_at
      ) VALUES (
        '${OPENING_1}', '${TENANT_1}', 'OPN-0135', '${PROFILE_1}', '${USER_1}', '${WAREHOUSE_1}', NULL, NULL
      ), (
        '${OPENING_CTRL}', '${TENANT_2}', 'OPN-CTRL', '${PROFILE_CTRL}', '${USER_1}', '${WAREHOUSE_1}',
        'closed', '${FIXED_CREATED_AT}'::timestamp
      );

      INSERT INTO pos_closing_entries (
        id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time,
        total_sales, total_returns, net_sales, total_transactions, status, created_at
      ) VALUES (
        '${CLOSING_1}', '${TENANT_1}', 'CLS-0135', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(),
        NULL, NULL, NULL, NULL, NULL, NULL
      ), (
        '${CLOSING_CTRL}', '${TENANT_2}', 'CLS-CTRL', '${OPENING_CTRL}', '${PROFILE_CTRL}', '${USER_1}', now(),
        '250.500', '10.250', '240.250', 7, 'submitted', '${FIXED_CREATED_AT}'::timestamp
      );

      INSERT INTO sale_items (
        id, tenant_id, sale_id, item_name, quantity, unit_price, total, tax_amount, tax_rate
      ) VALUES (
        '${SALE_ITEM_1}', '${TENANT_1}', '${SALE_1}', 'Widget', '1.000', '10.000', '10.000', NULL, NULL
      ), (
        '${SALE_ITEM_CTRL}', '${TENANT_2}', '${SALE_1}', 'Control Widget', '2.000', '12.500', '26.250', '1.250', '5.00'
      );
    `)

    // Run 0135 as ONE transaction like drizzle-kit does.
    await pglite.transaction(async (tx) => {
      for (const piece of statementsOf(MIGRATION_TAG)) {
        await tx.exec(piece)
      }
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('backfills email_settings, sms_settings, notification_templates, and notification_logs timestamps', async () => {
    const emailRow = await one<{ created_at: Date; updated_at: Date }>(
      `SELECT created_at, updated_at FROM email_settings WHERE id = '${EMAIL_1}'`
    )
    expectValidTimestamp(emailRow.created_at)
    expectValidTimestamp(emailRow.updated_at)

    const smsRow = await one<{ created_at: Date; updated_at: Date }>(
      `SELECT created_at, updated_at FROM sms_settings WHERE id = '${SMS_1}'`
    )
    expectValidTimestamp(smsRow.created_at)
    expectValidTimestamp(smsRow.updated_at)

    const tplRow = await one<{ created_at: Date; updated_at: Date }>(
      `SELECT created_at, updated_at FROM notification_templates WHERE id = '${TEMPLATE_1}'`
    )
    expectValidTimestamp(tplRow.created_at)
    expectValidTimestamp(tplRow.updated_at)

    const logRow = await one<{ created_at: Date }>(
      `SELECT created_at FROM notification_logs WHERE id = '${LOG_1}'`
    )
    expectValidTimestamp(logRow.created_at)
  })

  it('backfills loyalty_programs NULLs while preserving pre-migration NULL behaviour', async () => {
    const row = await one<{
      collection_factor: string
      conversion_factor: string
      min_redemption_points: number
      points_expire: boolean
      expiry_days: number
      status: string
      created_at: Date
      updated_at: Date
    }>(`SELECT collection_factor, conversion_factor, min_redemption_points, points_expire, expiry_days, status, created_at, updated_at FROM loyalty_programs WHERE id = '${LOYALTY_1}'`)

    expect(Number(row.collection_factor)).toBe(0)
    expect(Number(row.conversion_factor)).toBe(0.01)
    expect(row.min_redemption_points).toBe(0)
    expect(row.points_expire).toBe(false)
    expect(row.expiry_days).toBe(365)
    expect(row.status).toBe('inactive')
    expectValidTimestamp(row.created_at)
    expectValidTimestamp(row.updated_at)
  })

  it('backfills pos_profiles, pos_profile_payment_methods, and pos_profile_users while preserving NULL behaviour', async () => {
    const profile = await one<{
      is_default: boolean
      apply_discount_on: string
      allow_rate_change: boolean
      allow_discount_change: boolean
      max_discount_percent: string
      allow_negative_stock: boolean
      validate_stock_on_save: boolean
      hide_unavailable_items: boolean
      auto_add_item_to_cart: boolean
      print_receipt_on_complete: boolean
      receipt_print_format: string
      show_logo_on_receipt: boolean
      default_payment_method: string
      allow_credit_sale: boolean
      status: string
      created_at: Date
      updated_at: Date
    }>(`SELECT is_default, apply_discount_on, allow_rate_change, allow_discount_change, max_discount_percent, allow_negative_stock, validate_stock_on_save, hide_unavailable_items, auto_add_item_to_cart, print_receipt_on_complete, receipt_print_format, show_logo_on_receipt, default_payment_method, allow_credit_sale, status, created_at, updated_at FROM pos_profiles WHERE id = '${PROFILE_1}'`)

    expect(profile.is_default).toBe(false)
    expect(profile.apply_discount_on).toBe('grand_total')
    expect(profile.allow_rate_change).toBe(true)
    expect(profile.allow_discount_change).toBe(true)
    expect(Number(profile.max_discount_percent)).toBe(100)
    expect(profile.allow_negative_stock).toBe(false)
    expect(profile.validate_stock_on_save).toBe(true)
    expect(profile.hide_unavailable_items).toBe(true)
    expect(profile.auto_add_item_to_cart).toBe(false)
    expect(profile.print_receipt_on_complete).toBe(false)
    expect(profile.receipt_print_format).toBe('80mm')
    expect(profile.show_logo_on_receipt).toBe(true)
    expect(profile.default_payment_method).toBe('cash')
    expect(profile.allow_credit_sale).toBe(true)
    expect(profile.status).toBe('inactive')
    expectValidTimestamp(profile.created_at)
    expectValidTimestamp(profile.updated_at)

    const pm = await one<{ is_default: boolean; allow_in_returns: boolean; sort_order: number }>(
      `SELECT is_default, allow_in_returns, sort_order FROM pos_profile_payment_methods WHERE id = '${PM_1}'`
    )
    expect(pm).toEqual({ is_default: false, allow_in_returns: false, sort_order: 0 })

    const pu = await one<{ is_default: boolean; created_at: Date }>(
      `SELECT is_default, created_at FROM pos_profile_users WHERE id = '${PU_1}'`
    )
    expect(pu.is_default).toBe(false)
    expectValidTimestamp(pu.created_at)
  })

  it('backfills pos_opening_entries, pos_closing_entries, and sale_items while preserving NULL behaviour', async () => {
    const opening = await one<{ status: string; created_at: Date }>(
      `SELECT status, created_at FROM pos_opening_entries WHERE id = '${OPENING_1}'`
    )
    expect(opening.status).toBe('cancelled')
    expectValidTimestamp(opening.created_at)

    const closing = await one<{
      total_sales: string
      total_returns: string
      net_sales: string
      total_transactions: number
      status: string
      created_at: Date
    }>(`SELECT total_sales, total_returns, net_sales, total_transactions, status, created_at FROM pos_closing_entries WHERE id = '${CLOSING_1}'`)
    expect(Number(closing.total_sales)).toBe(0)
    expect(Number(closing.total_returns)).toBe(0)
    expect(Number(closing.net_sales)).toBe(0)
    expect(closing.total_transactions).toBe(0)
    expect(closing.status).toBe('cancelled')
    expectValidTimestamp(closing.created_at)

    const saleItem = await one<{ tax_amount: string; tax_rate: string }>(
      `SELECT tax_amount, tax_rate FROM sale_items WHERE id = '${SALE_ITEM_1}'`
    )
    expect(Number(saleItem.tax_amount)).toBe(0)
    expect(Number(saleItem.tax_rate)).toBe(0)
  })

  it('leaves non-default, non-NULL control rows unchanged after 0135', async () => {
    const saleItemCtrl = await one<{ tax_amount: string; tax_rate: string }>(
      `SELECT tax_amount, tax_rate FROM sale_items WHERE id = '${SALE_ITEM_CTRL}'`
    )
    expect(saleItemCtrl.tax_amount).toBe('1.250')
    expect(saleItemCtrl.tax_rate).toBe('5.00')

    const closingCtrl = await one<{
      total_sales: string
      total_returns: string
      net_sales: string
      total_transactions: number
      status: string
      created_at_text: string
    }>(`SELECT total_sales, total_returns, net_sales, total_transactions, status, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at_text FROM pos_closing_entries WHERE id = '${CLOSING_CTRL}'`)
    expect(closingCtrl.total_sales).toBe('250.500')
    expect(closingCtrl.total_returns).toBe('10.250')
    expect(closingCtrl.net_sales).toBe('240.250')
    expect(closingCtrl.total_transactions).toBe(7)
    expect(closingCtrl.status).toBe('submitted')
    expect(closingCtrl.created_at_text).toBe(FIXED_CREATED_AT)

    const openingCtrl = await one<{ status: string; created_at_text: string }>(
      `SELECT status, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at_text FROM pos_opening_entries WHERE id = '${OPENING_CTRL}'`
    )
    expect(openingCtrl.status).toBe('closed')
    expect(openingCtrl.created_at_text).toBe(FIXED_CREATED_AT)

    const profileCtrl = await one<{
      is_default: boolean
      apply_discount_on: string
      allow_rate_change: boolean
      allow_discount_change: boolean
      max_discount_percent: string
      allow_negative_stock: boolean
      validate_stock_on_save: boolean
      hide_unavailable_items: boolean
      auto_add_item_to_cart: boolean
      print_receipt_on_complete: boolean
      receipt_print_format: string
      show_logo_on_receipt: boolean
      default_payment_method: string
      allow_credit_sale: boolean
      status: string
      created_at_text: string
      updated_at_text: string
    }>(`SELECT is_default, apply_discount_on, allow_rate_change, allow_discount_change, max_discount_percent, allow_negative_stock, validate_stock_on_save, hide_unavailable_items, auto_add_item_to_cart, print_receipt_on_complete, receipt_print_format, show_logo_on_receipt, default_payment_method, allow_credit_sale, status, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at_text, to_char(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS updated_at_text FROM pos_profiles WHERE id = '${PROFILE_CTRL}'`)
    expect(profileCtrl.is_default).toBe(true)
    expect(profileCtrl.apply_discount_on).toBe('net_total')
    expect(profileCtrl.allow_rate_change).toBe(false)
    expect(profileCtrl.allow_discount_change).toBe(false)
    expect(profileCtrl.max_discount_percent).toBe('25.50')
    expect(profileCtrl.allow_negative_stock).toBe(true)
    expect(profileCtrl.validate_stock_on_save).toBe(false)
    expect(profileCtrl.hide_unavailable_items).toBe(false)
    expect(profileCtrl.auto_add_item_to_cart).toBe(true)
    expect(profileCtrl.print_receipt_on_complete).toBe(true)
    expect(profileCtrl.receipt_print_format).toBe('58mm')
    expect(profileCtrl.show_logo_on_receipt).toBe(false)
    expect(profileCtrl.default_payment_method).toBe('card')
    expect(profileCtrl.allow_credit_sale).toBe(false)
    expect(profileCtrl.status).toBe('active')
    expect(profileCtrl.created_at_text).toBe(FIXED_CREATED_AT)
    expect(profileCtrl.updated_at_text).toBe(FIXED_UPDATED_AT)

    const loyaltyCtrl = await one<{
      collection_factor: string
      conversion_factor: string
      min_redemption_points: number
      points_expire: boolean
      expiry_days: number
      status: string
      created_at_text: string
      updated_at_text: string
    }>(`SELECT collection_factor, conversion_factor, min_redemption_points, points_expire, expiry_days, status, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at_text, to_char(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS updated_at_text FROM loyalty_programs WHERE id = '${LOYALTY_CTRL}'`)
    expect(loyaltyCtrl.collection_factor).toBe('2.5000')
    expect(loyaltyCtrl.conversion_factor).toBe('0.0500')
    expect(loyaltyCtrl.min_redemption_points).toBe(250)
    expect(loyaltyCtrl.points_expire).toBe(true)
    expect(loyaltyCtrl.expiry_days).toBe(180)
    expect(loyaltyCtrl.status).toBe('active')
    expect(loyaltyCtrl.created_at_text).toBe(FIXED_CREATED_AT)
    expect(loyaltyCtrl.updated_at_text).toBe(FIXED_UPDATED_AT)

    const pmCtrl = await one<{ is_default: boolean; allow_in_returns: boolean; sort_order: number }>(
      `SELECT is_default, allow_in_returns, sort_order FROM pos_profile_payment_methods WHERE id = '${PM_CTRL}'`
    )
    expect(pmCtrl).toEqual({ is_default: true, allow_in_returns: true, sort_order: 5 })
  })

  it('drops the temporary chk_sale_items_tax_not_null CHECK constraint after enforcing NOT NULL', async () => {
    const res = await pglite.query<{ conname: string }>(`
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.sale_items'::regclass
        AND conname = 'chk_sale_items_tax_not_null'
    `)
    expect(res.rows).toHaveLength(0)
  })

  const nullInsertCases: Array<{ label: string; column: string; sql: string }> = [
    {
      label: 'email_settings.created_at',
      column: 'created_at',
      sql: `INSERT INTO email_settings (tenant_id, created_at) VALUES ('${TENANT_2}', NULL)`,
    },
    {
      label: 'email_settings.updated_at',
      column: 'updated_at',
      sql: `INSERT INTO email_settings (tenant_id, updated_at) VALUES ('${TENANT_2}', NULL)`,
    },
    {
      label: 'sms_settings.created_at',
      column: 'created_at',
      sql: `INSERT INTO sms_settings (tenant_id, created_at) VALUES ('${TENANT_2}', NULL)`,
    },
    {
      label: 'sms_settings.updated_at',
      column: 'updated_at',
      sql: `INSERT INTO sms_settings (tenant_id, updated_at) VALUES ('${TENANT_2}', NULL)`,
    },
    {
      label: 'notification_templates.created_at',
      column: 'created_at',
      sql: `INSERT INTO notification_templates (tenant_id, name, channel, created_at) VALUES ('${TENANT_2}', 'T', 'sms', NULL)`,
    },
    {
      label: 'notification_templates.updated_at',
      column: 'updated_at',
      sql: `INSERT INTO notification_templates (tenant_id, name, channel, updated_at) VALUES ('${TENANT_2}', 'T', 'sms', NULL)`,
    },
    {
      label: 'notification_logs.created_at',
      column: 'created_at',
      sql: `INSERT INTO notification_logs (tenant_id, channel, recipient_contact, content, created_at) VALUES ('${TENANT_2}', 'sms', '+965', 'Hi', NULL)`,
    },
    {
      label: 'loyalty_programs.collection_factor',
      column: 'collection_factor',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, collection_factor) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.conversion_factor',
      column: 'conversion_factor',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, conversion_factor) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.min_redemption_points',
      column: 'min_redemption_points',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, min_redemption_points) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.points_expire',
      column: 'points_expire',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, points_expire) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.expiry_days',
      column: 'expiry_days',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, expiry_days) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.status',
      column: 'status',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, status) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.created_at',
      column: 'created_at',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, created_at) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'loyalty_programs.updated_at',
      column: 'updated_at',
      sql: `INSERT INTO loyalty_programs (tenant_id, name, updated_at) VALUES ('${TENANT_2}', 'L', NULL)`,
    },
    {
      label: 'pos_profiles.is_default',
      column: 'is_default',
      sql: `INSERT INTO pos_profiles (tenant_id, name, is_default) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.apply_discount_on',
      column: 'apply_discount_on',
      sql: `INSERT INTO pos_profiles (tenant_id, name, apply_discount_on) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.allow_rate_change',
      column: 'allow_rate_change',
      sql: `INSERT INTO pos_profiles (tenant_id, name, allow_rate_change) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.allow_discount_change',
      column: 'allow_discount_change',
      sql: `INSERT INTO pos_profiles (tenant_id, name, allow_discount_change) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.max_discount_percent',
      column: 'max_discount_percent',
      sql: `INSERT INTO pos_profiles (tenant_id, name, max_discount_percent) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.allow_negative_stock',
      column: 'allow_negative_stock',
      sql: `INSERT INTO pos_profiles (tenant_id, name, allow_negative_stock) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.validate_stock_on_save',
      column: 'validate_stock_on_save',
      sql: `INSERT INTO pos_profiles (tenant_id, name, validate_stock_on_save) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.hide_unavailable_items',
      column: 'hide_unavailable_items',
      sql: `INSERT INTO pos_profiles (tenant_id, name, hide_unavailable_items) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.auto_add_item_to_cart',
      column: 'auto_add_item_to_cart',
      sql: `INSERT INTO pos_profiles (tenant_id, name, auto_add_item_to_cart) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.print_receipt_on_complete',
      column: 'print_receipt_on_complete',
      sql: `INSERT INTO pos_profiles (tenant_id, name, print_receipt_on_complete) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.receipt_print_format',
      column: 'receipt_print_format',
      sql: `INSERT INTO pos_profiles (tenant_id, name, receipt_print_format) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.show_logo_on_receipt',
      column: 'show_logo_on_receipt',
      sql: `INSERT INTO pos_profiles (tenant_id, name, show_logo_on_receipt) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.default_payment_method',
      column: 'default_payment_method',
      sql: `INSERT INTO pos_profiles (tenant_id, name, default_payment_method) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.allow_credit_sale',
      column: 'allow_credit_sale',
      sql: `INSERT INTO pos_profiles (tenant_id, name, allow_credit_sale) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.status',
      column: 'status',
      sql: `INSERT INTO pos_profiles (tenant_id, name, status) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.created_at',
      column: 'created_at',
      sql: `INSERT INTO pos_profiles (tenant_id, name, created_at) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profiles.updated_at',
      column: 'updated_at',
      sql: `INSERT INTO pos_profiles (tenant_id, name, updated_at) VALUES ('${TENANT_2}', 'P', NULL)`,
    },
    {
      label: 'pos_profile_payment_methods.is_default',
      column: 'is_default',
      sql: `INSERT INTO pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method, is_default) VALUES ('${TENANT_1}', '${PROFILE_1}', 'card', NULL)`,
    },
    {
      label: 'pos_profile_payment_methods.allow_in_returns',
      column: 'allow_in_returns',
      sql: `INSERT INTO pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method, allow_in_returns) VALUES ('${TENANT_1}', '${PROFILE_1}', 'card', NULL)`,
    },
    {
      label: 'pos_profile_payment_methods.sort_order',
      column: 'sort_order',
      sql: `INSERT INTO pos_profile_payment_methods (tenant_id, pos_profile_id, payment_method, sort_order) VALUES ('${TENANT_1}', '${PROFILE_1}', 'card', NULL)`,
    },
    {
      label: 'pos_profile_users.is_default',
      column: 'is_default',
      sql: `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, is_default) VALUES ('${TENANT_1}', '${PROFILE_1}', '${USER_1}', NULL)`,
    },
    {
      label: 'pos_profile_users.created_at',
      column: 'created_at',
      sql: `INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id, created_at) VALUES ('${TENANT_1}', '${PROFILE_1}', '${USER_1}', NULL)`,
    },
    {
      label: 'pos_opening_entries.status',
      column: 'status',
      sql: `INSERT INTO pos_opening_entries (tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, status) VALUES ('${TENANT_1}', 'OPN-2', '${PROFILE_1}', '${USER_1}', '${WAREHOUSE_1}', NULL)`,
    },
    {
      label: 'pos_opening_entries.created_at',
      column: 'created_at',
      sql: `INSERT INTO pos_opening_entries (tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, created_at) VALUES ('${TENANT_1}', 'OPN-2', '${PROFILE_1}', '${USER_1}', '${WAREHOUSE_1}', NULL)`,
    },
    {
      label: 'pos_closing_entries.total_sales',
      column: 'total_sales',
      sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, total_sales) VALUES ('${TENANT_1}', 'CLS-2', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(), NULL)`,
    },
    {
      label: 'pos_closing_entries.total_returns',
      column: 'total_returns',
      sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, total_returns) VALUES ('${TENANT_1}', 'CLS-2', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(), NULL)`,
    },
    {
      label: 'pos_closing_entries.net_sales',
      column: 'net_sales',
      sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, net_sales) VALUES ('${TENANT_1}', 'CLS-2', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(), NULL)`,
    },
    {
      label: 'pos_closing_entries.total_transactions',
      column: 'total_transactions',
      sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, total_transactions) VALUES ('${TENANT_1}', 'CLS-2', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(), NULL)`,
    },
    {
      label: 'pos_closing_entries.status',
      column: 'status',
      sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, status) VALUES ('${TENANT_1}', 'CLS-2', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(), NULL)`,
    },
    {
      label: 'pos_closing_entries.created_at',
      column: 'created_at',
      sql: `INSERT INTO pos_closing_entries (tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, opening_time, created_at) VALUES ('${TENANT_1}', 'CLS-2', '${OPENING_1}', '${PROFILE_1}', '${USER_1}', now(), NULL)`,
    },
    {
      label: 'sale_items.tax_amount',
      column: 'tax_amount',
      sql: `INSERT INTO sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, tax_amount) VALUES ('${TENANT_1}', '${SALE_1}', 'W2', '1.000', '1.000', '1.000', NULL)`,
    },
    {
      label: 'sale_items.tax_rate',
      column: 'tax_rate',
      sql: `INSERT INTO sale_items (tenant_id, sale_id, item_name, quantity, unit_price, total, tax_rate) VALUES ('${TENANT_1}', '${SALE_1}', 'W2', '1.000', '1.000', '1.000', NULL)`,
    },
  ]

  it.each(nullInsertCases)('rejects NULL insert into $label with SQLSTATE 23502', async ({ column, sql }) => {
    let caught: unknown
    try {
      await pglite.query(sql)
    } catch (err) {
      caught = err
    }

    expect(caught).toBeDefined()
    const pgErr = caught as { code?: string; message?: string }
    expect(pgErr.code).toBe('23502')
    expect(pgErr.message).toMatch(new RegExp(`null value in column "${column}"`, 'i'))
  })
})
