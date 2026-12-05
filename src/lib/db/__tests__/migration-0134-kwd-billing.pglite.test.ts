/** @jest-environment node */

/**
 * Migration 0134 moves platform billing from LKR to KWD at one recorded rate
 * (D6-1, D6-4). The database is built up to 0133, seeded with LKR billing rows, and
 * then 0134 runs on top, the way it will run on a dev or test database.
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

const MIGRATION_TAG = '0134_d6_kwd_platform_billing'
const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const TENANT = '22222222-2222-4222-8222-222222222222'
const TIER = '33333333-3333-4333-8333-333333333333'
const FREE_TIER = '44444444-4444-4444-8444-444444444444'

let pglite: PGliteType

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(process.cwd(), 'drizzle', `${tag}.sql`), 'utf8')
  return sql.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s.length > 0)
}

async function one<T>(sql: string): Promise<T> {
  const res = await pglite.query<T>(sql)
  return res.rows[0] as T
}

describe('migration 0134: platform billing LKR to KWD (PGlite)', () => {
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

    // LKR billing data as the platform wrote it before 0134. The second ledger row is
    // labelled USD: before 0130 the ledger was written under a 'USD' default.
    await pglite.exec(`
      INSERT INTO accounts (id, email, password_hash, full_name, phone, wallet_balance)
      VALUES ('${ACCOUNT}', 'owner@example.com', 'hash', 'Owner', '+96550000000', '15000.000');

      INSERT INTO pricing_tiers (id, name, display_name, price_monthly, price_yearly, currency)
      VALUES ('${TIER}', 'starter_t', 'Starter', '1990.000', '19900.000', 'LKR'),
             ('${FREE_TIER}', 'free_t', 'Free', NULL, NULL, 'LKR');

      INSERT INTO tenants (id, name, slug, email)
      VALUES ('${TENANT}', 'Shop', 'shop-0134', 'shop@example.com');


      INSERT INTO subscriptions (tenant_id, billing_account_id, tier_id, subscribed_price_monthly, subscribed_price_yearly)
      VALUES ('${TENANT}', '${ACCOUNT}', '${TIER}', '1990.000', NULL);

      INSERT INTO credit_transactions (account_id, type, amount, currency, description, balance_after)
      VALUES ('${ACCOUNT}', 'credit', '20000.000', 'LKR', 'Top up', '20000.000'),
             ('${ACCOUNT}', 'debit', '5000.000', 'USD', 'Renewal', '15000.000'),
             ('${ACCOUNT}', 'credit', '1000.000', 'KWD', 'Refund', '16000.000');

      INSERT INTO payment_deposits (account_id, amount, currency, deposit_date)
      VALUES ('${ACCOUNT}', '20000.000', 'LKR', '2026-11-01');

      INSERT INTO payhere_transactions (account_id, order_id, amount, currency, status, wallet_credit_applied)
      VALUES ('${ACCOUNT}', 'OPEN-1', '4990.000', 'LKR', 'pending', '1000.000'),
             ('${ACCOUNT}', 'PAID-1', '1990.000', 'LKR', 'success', '0');

      INSERT INTO billing_invoices (account_id, invoice_number, period_start, period_end, subtotal, volume_discount, total, line_items)
      VALUES ('${ACCOUNT}', 'INV-1', '2026-11-01', '2026-11-30', '10000.000', '500.000', '9500.000',
              '[{"tenantName": "Shop", "amount": 10000}, {"tenantName": "Note"}]'),
             ('${ACCOUNT}', 'INV-2', '2026-11-01', '2026-11-30', '0', '0', '0', 'null'::jsonb),
             ('${ACCOUNT}', 'INV-3', '2026-11-01', '2026-11-30', '1000.000', '0', '1000.000',
              '[{"tenantName": "A", "amount": 500}, {"tenantName": "B", "amount": 500}]');
    `)

    for (const piece of statementsOf(MIGRATION_TAG)) await pglite.exec(piece)
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('converts tier prices at the recorded rate and keeps a NULL price NULL', async () => {
    const paid = await one<{ price_monthly: string; price_yearly: string; currency: string }>(
      `SELECT price_monthly, price_yearly, currency FROM pricing_tiers WHERE id = '${TIER}'`
    )
    // 1990 × 0.00093113337554 = 1.85295… → 1.853; 19900 × … = 18.5295… → 18.530
    expect(paid).toEqual({ price_monthly: '1.853', price_yearly: '18.530', currency: 'KWD' })

    const free = await one<{ price_monthly: string | null; currency: string }>(
      `SELECT price_monthly, currency FROM pricing_tiers WHERE id = '${FREE_TIER}'`
    )
    expect(free).toEqual({ price_monthly: null, currency: 'KWD' })
  })

  it('converts the subscription price snapshot', async () => {
    const sub = await one<{ subscribed_price_monthly: string; subscribed_price_yearly: string | null }>(
      `SELECT subscribed_price_monthly, subscribed_price_yearly FROM subscriptions WHERE tenant_id = '${TENANT}'`
    )
    expect(sub).toEqual({ subscribed_price_monthly: '1.853', subscribed_price_yearly: null })
  })

  it('converts every ledger row, including one mislabelled USD, and keeps the wallet equal to the last balance', async () => {
    const rows = await pglite.query<{ amount: string; balance_after: string; currency: string }>(
      `SELECT amount, balance_after, currency FROM credit_transactions WHERE account_id = '${ACCOUNT}' ORDER BY balance_after`
    )
    // The third row was already labelled KWD but holds an LKR amount: it is converted too.
    expect(rows.rows).toEqual([
      { amount: '4.656', balance_after: '13.967', currency: 'KWD' },
      { amount: '0.931', balance_after: '14.898', currency: 'KWD' },
      { amount: '18.623', balance_after: '18.623', currency: 'KWD' },
    ])

    const account = await one<{ wallet_balance: string }>(
      `SELECT wallet_balance FROM accounts WHERE id = '${ACCOUNT}'`
    )
    expect(account.wallet_balance).toBe('13.967')
  })

  it('converts deposits', async () => {
    const dep = await one<{ amount: string; currency: string }>(
      `SELECT amount, currency FROM payment_deposits WHERE account_id = '${ACCOUNT}'`
    )
    expect(dep).toEqual({ amount: '18.623', currency: 'KWD' })
  })

  it('cancels open card checkouts and converts every PayHere row', async () => {
    const rows = await pglite.query<{ order_id: string; status: string; amount: string; wallet_credit_applied: string; currency: string }>(
      `SELECT order_id, status, amount, wallet_credit_applied, currency FROM payhere_transactions ORDER BY order_id`
    )
    expect(rows.rows).toEqual([
      { order_id: 'OPEN-1', status: 'cancelled', amount: '4.646', wallet_credit_applied: '0.931', currency: 'KWD' },
      { order_id: 'PAID-1', status: 'success', amount: '1.853', wallet_credit_applied: '0.000', currency: 'KWD' },
    ])
  })

  it('converts invoice totals and numeric line amounts, leaving other line items untouched', async () => {
    const inv = await one<{ subtotal: string; volume_discount: string; total: string; line_items: unknown }>(
      `SELECT subtotal, volume_discount, total, line_items FROM billing_invoices WHERE invoice_number = 'INV-1'`
    )
    expect(inv.subtotal).toBe('9.311')
    expect(inv.volume_discount).toBe('0.466')
    expect(inv.total).toBe('8.845') // 9.311 - 0.466, not round(9500 × rate) = 8.846
    expect(inv.line_items).toEqual([{ tenantName: 'Shop', amount: 9.311 }, { tenantName: 'Note' }])

    const empty = await one<{ line_items: unknown }>(
      `SELECT line_items FROM billing_invoices WHERE invoice_number = 'INV-2'`
    )
    expect(empty.line_items).toBeNull()
  })

  it('keeps an invoice adding up after per-line rounding', async () => {
    const inv = await one<{ subtotal: string; total: string; line_items: Array<{ amount: number }> }>(
      `SELECT subtotal, total, line_items FROM billing_invoices WHERE invoice_number = 'INV-3'`
    )
    // Each 500 LKR line is 0.466 KWD; the 1000 LKR subtotal alone would round to 0.931.
    expect(inv.line_items.map((l) => l.amount)).toEqual([0.466, 0.466])
    expect(inv.subtotal).toBe('0.932')
    expect(inv.total).toBe('0.932')
  })

  it('switches the four billing defaults to KWD', async () => {
    const res = await pglite.query<{ table_name: string; column_default: string }>(
      `SELECT table_name, column_default FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'currency'
          AND table_name IN ('pricing_tiers', 'payment_deposits', 'credit_transactions', 'payhere_transactions')`
    )
    expect(res.rows).toHaveLength(4)
    for (const row of res.rows) expect(row.column_default).toMatch(/^'KWD'::/)
  })
})
