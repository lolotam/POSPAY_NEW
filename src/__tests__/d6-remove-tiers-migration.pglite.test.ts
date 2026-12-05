/** @jest-environment node */
/**
 * D6 PR 2b - migration 0139_d6_remove_tiers (spec section 5.4).
 *
 * The migration is applied on top of a database that still has the old tiered billing:
 * a pricing tier, a subscription on that tier with no plan and a monthly cycle, a pending
 * company on that tier, a credit row on that tier and a historical card payment that
 * points at a tier. After the migration there is one yearly plan and no tier anywhere.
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

const DRIZZLE_DIR = path.join(process.cwd(), 'drizzle')
const JOURNAL_PATH = path.join(DRIZZLE_DIR, 'meta', '_journal.json')

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_TENANT_ID = '22222222-2222-4222-8222-222222222299'
const TIER_ID = '33333333-3333-4333-8333-333333333333'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const PENDING_ID = '55555555-5555-4555-8555-555555555555'
const CREDIT_ID = '66666666-6666-4666-8666-666666666666'
const PAYHERE_ID = '77777777-7777-4777-8777-777777777777'
const ORDER_ID = 'D6-REMOVE-TIERS-ORDER-1'
const SUBSCRIPTION_WITH_MONTHLY_ID = '44444444-4444-4444-8444-4444444444aa'
const SUBSCRIPTION_WITH_BOTH_ID = '44444444-4444-4444-8444-4444444444cc'
const SUBSCRIPTION_YEARLY_ID = '44444444-4444-4444-8444-4444444444dd'
const SUBSCRIPTION_TRIAL_ID = '44444444-4444-4444-8444-4444444444ee'
const BOTH_TENANT_ID = '22222222-2222-4222-8222-2222222222cc'
const YEARLY_TENANT_ID = '22222222-2222-4222-8222-2222222222dd'
const TRIAL_TENANT_ID = '22222222-2222-4222-8222-2222222222ee'
const SUBSCRIPTION_WITH_OVERRIDE_ID = '44444444-4444-4444-8444-4444444444bb'
const MONTHLY_CREDIT_ID = '66666666-6666-4666-8666-6666666666aa'
const COUPON_ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const PAID_CARD_TENANT_ID = '22222222-2222-4222-8222-2222222222f1'
const PAID_CARD_SUB_ID = '44444444-4444-4444-8444-4444444444f1'
const PAID_DEPOSIT_TENANT_ID = '22222222-2222-4222-8222-2222222222f2'
const PAID_DEPOSIT_SUB_ID = '44444444-4444-4444-8444-4444444444f2'
const WALLET_DEPOSIT_TENANT_ID = '22222222-2222-4222-8222-2222222222f3'
const WALLET_DEPOSIT_SUB_ID = '44444444-4444-4444-8444-4444444444f3'
const CREDIT_BUILT_TENANT_ID = '22222222-2222-4222-8222-2222222222f4'
const CREDIT_BUILT_SUB_ID = '44444444-4444-4444-8444-4444444444f4'
const CONSUMED_CREDIT_ID = '66666666-6666-4666-8666-6666666666f1'
const REACTIVATED_TENANT_ID = '22222222-2222-4222-8222-2222222222f5'
const REACTIVATED_SUB_ID = '44444444-4444-4444-8444-4444444444f5'
const MONTHLY_TENANT_ID = '22222222-2222-4222-8222-2222222222aa'
const OVERRIDE_TENANT_ID = '22222222-2222-4222-8222-2222222222bb'
const LOCKED_PRICE_TENANT_ID = '22222222-2222-4222-8222-2222222222f6'
const LOCKED_PRICE_SUB_ID = '44444444-4444-4444-8444-4444444444f6'

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** Index of 0139_d6_remove_tiers in the journal (the migration under test). */
function findRemoveTiersIndex(entries: Array<{ tag: string }>): number {
  const index = entries.findIndex((entry) => entry.tag.startsWith('0139_d6_remove_tiers'))
  if (index <= 0) {
    throw new Error('Could not find 0139_d6_remove_tiers in drizzle/meta/_journal.json')
  }
  return index
}

describe('D6 migration 0138 removes the pricing tiers (PGlite)', () => {
  let pglite: PGliteType
  let removeTiersTag: string

  beforeAll(async () => {
    pglite = new PGlite()
    const journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    const index = findRemoveTiersIndex(journal.entries)
    removeTiersTag = journal.entries[index].tag

    // Everything up to (but not including) the migration under test.
    for (const entry of journal.entries.slice(0, index)) {
      await pglite.exec('BEGIN')
      for (const piece of statementsOf(entry.tag)) {
        await pglite.exec(piece)
      }
      await pglite.exec('COMMIT')
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  // Each test runs inside a transaction that is rolled back afterwards, so every test
  // starts from the same pre-0138 database and can apply the migration on its own.
  beforeEach(async () => {
    await pglite.exec('BEGIN')
  })

  afterEach(async () => {
    await pglite.exec('ROLLBACK')
  })

  async function applyRemoveTiers() {
    for (const piece of statementsOf(removeTiersTag)) {
      await pglite.exec(piece)
    }
  }

  async function seedTierRows() {
    await pglite.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, phone) VALUES ($1, $2, $3, $4, $5)`,
      [ACCOUNT_ID, 'owner@example.com', 'hash', 'Tier Owner', '+96550000001']
    )
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, $2, $3, $4, $5)`,
      [TENANT_ID, 'Tier Company', 'tier-company', 'tier@example.com', ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, $2, $3, $4, $5)`,
      [OTHER_TENANT_ID, 'Other Tier Company', 'other-tier-company', 'other@example.com', ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO pricing_tiers (id, name, display_name, price_monthly, price_yearly, currency)
       VALUES ($1, 'legacy-professional', 'Legacy Professional', '10.000', '100.000', 'KWD')`,
      [TIER_ID]
    )
    // A subscription on the old tier: no plan yet, and still billed monthly.
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle)
       VALUES ($1, $2, $3, $4, 'active', 'monthly')`,
      [SUBSCRIPTION_ID, TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A pending company on the old tier, billed monthly.
    await pglite.query(
      `INSERT INTO pending_companies (id, account_id, name, slug, business_type, country, date_format, time_format, tier_id, billing_cycle, status, expires_at)
       VALUES ($1, $2, 'Pending Tier Co', 'pending-tier-co', 'retail', 'KW', 'YYYY-MM-DD', '12h', $3, 'monthly', 'pending_payment', NOW() + INTERVAL '7 days')`,
      [PENDING_ID, ACCOUNT_ID, TIER_ID]
    )
    // A credit row on the old tier.
    await pglite.query(
      `INSERT INTO account_subscription_credits (id, account_id, tier_id, billing_cycle, type, remaining_days, original_end)
       VALUES ($1, $2, $3, 'monthly', 'paid', 10, NOW() + INTERVAL '10 days')`,
      [CREDIT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A historical card payment that points at the tier.
    await pglite.query(
      `INSERT INTO payhere_transactions (id, account_id, order_id, amount, currency, status, new_tier_id)
       VALUES ($1, $2, $3, '100.000', 'KWD', 'success', $4)`,
      [PAYHERE_ID, ACCOUNT_ID, ORDER_ID, TIER_ID]
    )
    // A subscription with only a monthly price: the yearly snapshot has to be derived
    // from it before the monthly column goes.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Monthly Company', 'monthly-company', 'monthly@example.com', $2)`,
      [MONTHLY_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, subscribed_price_monthly, price_locked_at)
       VALUES ($1, $2, $3, $4, 'active', 'monthly', '10.000', NOW())`,
      [SUBSCRIPTION_WITH_MONTHLY_ID, MONTHLY_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A monthly subscription that also carries a yearly amount: the amount paid for
    // the period is the monthly one, so the yearly snapshot must end up with it.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Both Company', 'both-company', 'both@example.com', $2)`,
      [BOTH_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, subscribed_price_monthly, subscribed_price_yearly, price_locked_at)
       VALUES ($1, $2, $3, $4, 'active', 'monthly', '10.000', '120.000', NOW())`,
      [SUBSCRIPTION_WITH_BOTH_ID, BOTH_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A yearly subscription that carries both amounts: the yearly one was paid for.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Yearly Company', 'yearly-company', 'yearly@example.com', $2)`,
      [YEARLY_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, subscribed_price_monthly, subscribed_price_yearly, price_locked_at)
       VALUES ($1, $2, $3, $4, 'active', 'yearly', '10.000', '120.000', NOW())`,
      [SUBSCRIPTION_YEARLY_ID, YEARLY_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A trial that carries a yearly amount: it was never paid for.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Trial Company', 'trial-company', 'trial@example.com', $2)`,
      [TRIAL_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, subscribed_price_yearly)
       VALUES ($1, $2, $3, $4, 'trial', 'yearly', '120.000')`,
      [SUBSCRIPTION_TRIAL_ID, TRIAL_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A subscription with a storage override: it has to reach the tenant before the
    // column goes.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Override Company', 'override-company', 'override@example.com', $2)`,
      [OVERRIDE_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, override_file_storage_bytes)
       VALUES ($1, $2, $3, $4, 'active', 'monthly', '123456789')`,
      [SUBSCRIPTION_WITH_OVERRIDE_ID, OVERRIDE_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A credit row that still carries the old monthly cycle.
    await pglite.query(
      `INSERT INTO account_subscription_credits (id, account_id, tier_id, billing_cycle, type, remaining_days, original_end)
       VALUES ($1, $2, $3, 'monthly', 'paid', 5, NOW() + INTERVAL '5 days')`,
      [MONTHLY_CREDIT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A subscription that was paid for by card: the card payment is the evidence.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Paid Card Company', 'paid-card-company', 'paid-card@example.com', $2)`,
      [PAID_CARD_TENANT_ID, ACCOUNT_ID]
    )
    // No price and no locked price: the card payment alone is the evidence.
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle)
       VALUES ($1, $2, $3, $4, 'active', 'yearly')`,
      [PAID_CARD_SUB_ID, PAID_CARD_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    await pglite.query(
      `INSERT INTO payhere_transactions (id, account_id, subscription_id, order_id, amount, currency, status, billing_cycle)
       VALUES ($1, $2, $3, 'D6-PAID-CARD-ORDER-1', '120.000', 'KWD', 'success', 'yearly')`,
      ['77777777-7777-4777-8777-7777777777f1', ACCOUNT_ID, PAID_CARD_SUB_ID]
    )
    // A subscription that was paid for by a bank deposit: the approved deposit is the evidence.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Paid Deposit Company', 'paid-deposit-company', 'paid-deposit@example.com', $2)`,
      [PAID_DEPOSIT_TENANT_ID, ACCOUNT_ID]
    )
    // No price and no locked price: the approved deposit alone is the evidence.
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle)
       VALUES ($1, $2, $3, $4, 'active', 'yearly')`,
      [PAID_DEPOSIT_SUB_ID, PAID_DEPOSIT_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    await pglite.query(
      `INSERT INTO payment_deposits (id, account_id, subscription_id, amount, currency, deposit_date, period_months, is_wallet_deposit, status)
       VALUES ($1, $2, $3, '120.000', 'KWD', CURRENT_DATE, 12, false, 'approved')`,
      ['88888888-8888-4888-8888-8888888888f2', ACCOUNT_ID, PAID_DEPOSIT_SUB_ID]
    )
    // A wallet top-up is not a subscription payment: it never makes a subscription paid.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Wallet Deposit Company', 'wallet-deposit-company', 'wallet-deposit@example.com', $2)`,
      [WALLET_DEPOSIT_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, subscribed_price_yearly)
       VALUES ($1, $2, $3, $4, 'active', 'yearly', '120.000')`,
      [WALLET_DEPOSIT_SUB_ID, WALLET_DEPOSIT_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    await pglite.query(
      `INSERT INTO payment_deposits (id, account_id, subscription_id, amount, currency, deposit_date, period_months, is_wallet_deposit, status)
       VALUES ($1, $2, $3, '25.000', 'KWD', CURRENT_DATE, 0, true, 'approved')`,
      ['88888888-8888-4888-8888-8888888888f3', ACCOUNT_ID, WALLET_DEPOSIT_SUB_ID]
    )
    // A company rebuilt from a consumed paid credit: it was paid for, even though the
    // credit does not know the amount and the subscription carries no price at all.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Credit Built Company', 'credit-built-company', 'credit-built@example.com', $2)`,
      [CREDIT_BUILT_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle)
       VALUES ($1, $2, $3, $4, 'active', 'yearly')`,
      [CREDIT_BUILT_SUB_ID, CREDIT_BUILT_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    await pglite.query(
      `INSERT INTO account_subscription_credits (id, account_id, tier_id, billing_cycle, type, remaining_days, original_end, used_at, used_tenant_id)
       VALUES ($1, $2, $3, 'yearly', 'paid', 200, NOW() + INTERVAL '200 days', NOW(), $4)`,
      [CONSUMED_CREDIT_ID, ACCOUNT_ID, TIER_ID, CREDIT_BUILT_TENANT_ID]
    )
    // A trial an admin reactivated: it runs 'active', it carries the price the trial
    // carried, but nothing was ever paid for it.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Reactivated Trial Company', 'reactivated-trial-company', 'reactivated@example.com', $2)`,
      [REACTIVATED_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, subscribed_price_yearly)
       VALUES ($1, $2, $3, $4, 'active', 'yearly', '120.000')`,
      [REACTIVATED_SUB_ID, REACTIVATED_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A subscription that carries a locked price but no price at all: the price branch
    // must not make it NULL and break the NOT NULL flag.
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, 'Locked Price Company', 'locked-price-company', 'locked-price@example.com', $2)`,
      [LOCKED_PRICE_TENANT_ID, ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, price_locked_at)
       VALUES ($1, $2, $3, $4, 'active', 'yearly', NOW())`,
      [LOCKED_PRICE_SUB_ID, LOCKED_PRICE_TENANT_ID, ACCOUNT_ID, TIER_ID]
    )
    // A coupon that still carries the old tier list.
    await pglite.query(
      `INSERT INTO coupon_codes (id, code, description, discount_type, discount_value, applicable_tiers, min_billing_cycle)
       VALUES ($1, 'D6-OLD-COUPON', 'Coupon with the old tier list', 'percentage', '10.000', $2::jsonb, 'monthly')`,
      [COUPON_ID, JSON.stringify([TIER_ID])]
    )
  }

  it('drops pricing_tiers and the tier_id columns of subscriptions, pending_companies and account_subscription_credits', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const tableRes = await pglite.query<{ reg: string | null }>(
      `SELECT to_regclass('public.pricing_tiers')::text AS reg`
    )
    expect(tableRes.rows[0]?.reg).toBeNull()

    const columnRes = await pglite.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('subscriptions', 'pending_companies', 'account_subscription_credits')
         AND column_name = 'tier_id'`
    )
    expect(columnRes.rows).toHaveLength(0)
  })

  it('gives a subscription without a plan the standard plan, forces the yearly cycle and makes plan_id NOT NULL', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const planRes = await pglite.query<{ id: string; code: string }>(
      `SELECT id, code FROM subscription_plans WHERE code = 'standard'`
    )
    expect(planRes.rows).toHaveLength(1)

    const subRes = await pglite.query<{ plan_id: string; billing_cycle: string }>(
      `SELECT plan_id, billing_cycle FROM subscriptions WHERE id = $1`,
      [SUBSCRIPTION_ID]
    )
    expect(subRes.rows[0]?.plan_id).toBe(planRes.rows[0]?.id)
    expect(subRes.rows[0]?.billing_cycle).toBe('yearly')

    const columnRes = await pglite.query<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'plan_id'`
    )
    expect(columnRes.rows[0]?.is_nullable).toBe('NO')

    // A subscription without a plan can no longer be written.
    await expect(
      pglite.query(
        `INSERT INTO subscriptions (id, tenant_id, billing_account_id, status) VALUES ($1, $2, $3, 'active')`,
        ['44444444-4444-4444-8444-4444444444ff', OTHER_TENANT_ID, ACCOUNT_ID]
      )
    ).rejects.toThrow()
  })

  it('turns the seeded pending company into a yearly cycle and defaults every billing cycle column to yearly', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const pendingRes = await pglite.query<{ billing_cycle: string }>(
      `SELECT billing_cycle FROM pending_companies WHERE id = $1`,
      [PENDING_ID]
    )
    expect(pendingRes.rows[0]?.billing_cycle).toBe('yearly')

    const defaultsRes = await pglite.query<{ table_name: string; column_default: string | null }>(
      `SELECT table_name, column_default FROM information_schema.columns
       WHERE table_schema = 'public'
         AND column_name = 'billing_cycle'
         AND table_name IN ('subscriptions', 'pending_companies', 'account_subscription_credits', 'payhere_transactions')`
    )
    expect(defaultsRes.rows).toHaveLength(4)
    for (const row of defaultsRes.rows) {
      expect(row.column_default).toContain('yearly')
    }
  })

  it('copies the monthly price as the yearly snapshot before the monthly column goes, without inventing a price', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const subRes = await pglite.query<{ subscribed_price_yearly: string | null }>(
      `SELECT subscribed_price_yearly FROM subscriptions WHERE id = $1`,
      [SUBSCRIPTION_WITH_MONTHLY_ID]
    )
    // The amount that was paid for the period, not twelve times the monthly price
    expect(subRes.rows[0]?.subscribed_price_yearly).toBe('10.000')
  })

  it('keeps the amount that was paid for the period: a monthly subscription ends with the monthly price', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const res = await pglite.query<{ subscribed_price_yearly: string | null; billing_cycle: string }>(
      `SELECT subscribed_price_yearly, billing_cycle FROM subscriptions WHERE id = $1`,
      [SUBSCRIPTION_WITH_BOTH_ID]
    )
    // The monthly cycle says the money bought one month, so the yearly snapshot carries
    // the monthly amount, not the yearly one that was stored next to it.
    expect(res.rows[0]?.subscribed_price_yearly).toBe('10.000')
    expect(res.rows[0]?.billing_cycle).toBe('yearly')
  })

  it('keeps the yearly price of a subscription that was already billed yearly', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const res = await pglite.query<{ subscribed_price_yearly: string | null }>(
      `SELECT subscribed_price_yearly FROM subscriptions WHERE id = $1`,
      [SUBSCRIPTION_YEARLY_ID]
    )
    expect(res.rows[0]?.subscribed_price_yearly).toBe('120.000')
  })

  it('adds the is_paid flag with a false default', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const columnRes = await pglite.query<{ is_nullable: string; column_default: string | null }>(
      `SELECT is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'is_paid'`
    )
    expect(columnRes.rows).toHaveLength(1)
    expect(columnRes.rows[0]?.is_nullable).toBe('NO')
    expect(columnRes.rows[0]?.column_default).toContain('false')
  })

  async function isPaidById(ids: string[]): Promise<Map<string, boolean>> {
    const res = await pglite.query<{ id: string; is_paid: boolean }>(
      `SELECT id, is_paid FROM subscriptions WHERE id = ANY($1::uuid[])`,
      [ids]
    )
    return new Map(res.rows.map((row) => [row.id, row.is_paid]))
  }

  it('backfills is_paid from the payment evidence', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const byId = await isPaidById([
      SUBSCRIPTION_WITH_MONTHLY_ID,
      SUBSCRIPTION_WITH_BOTH_ID,
      SUBSCRIPTION_YEARLY_ID,
      PAID_CARD_SUB_ID,
      PAID_DEPOSIT_SUB_ID,
    ])
    // A payment locks the price it was paid at, and that is what says the company was paid for.
    expect(byId.get(SUBSCRIPTION_WITH_MONTHLY_ID)).toBe(true)
    expect(byId.get(SUBSCRIPTION_WITH_BOTH_ID)).toBe(true)
    expect(byId.get(SUBSCRIPTION_YEARLY_ID)).toBe(true)
    // A successful card payment is the evidence.
    expect(byId.get(PAID_CARD_SUB_ID)).toBe(true)
    // An approved subscription deposit is the evidence.
    expect(byId.get(PAID_DEPOSIT_SUB_ID)).toBe(true)
  })

  it('marks a company rebuilt from a consumed paid credit as paid, even without a price', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const byId = await isPaidById([CREDIT_BUILT_SUB_ID])
    // The credit was paid for and was consumed by this company, so the company was paid for,
    // even though the credit does not know the amount and the subscription carries no price.
    expect(byId.get(CREDIT_BUILT_SUB_ID)).toBe(true)

    const subRes = await pglite.query<{ subscribed_price_yearly: string | null }>(
      `SELECT subscribed_price_yearly FROM subscriptions WHERE id = $1`,
      [CREDIT_BUILT_SUB_ID]
    )
    expect(subRes.rows[0]?.subscribed_price_yearly).toBeNull()
  })

  it('leaves an admin-reactivated trial free: a stored price alone is not a payment', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const byId = await isPaidById([REACTIVATED_SUB_ID, SUBSCRIPTION_TRIAL_ID, SUBSCRIPTION_ID])
    // The reactivated trial carries the price the trial carried, but nothing was paid for it.
    expect(byId.get(REACTIVATED_SUB_ID)).toBe(false)
    // A trial was never paid for, and a subscription without any amount neither.
    expect(byId.get(SUBSCRIPTION_TRIAL_ID)).toBe(false)
    expect(byId.get(SUBSCRIPTION_ID)).toBe(false)

    const subRes = await pglite.query<{ subscribed_price_yearly: string | null }>(
      `SELECT subscribed_price_yearly FROM subscriptions WHERE id = $1`,
      [REACTIVATED_SUB_ID]
    )
    // The price is there, it simply does not say that anything was paid.
    expect(subRes.rows[0]?.subscribed_price_yearly).toBe('120.000')
  })

  it('leaves a subscription without a price unpaid, even when a price was locked', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const byId = await isPaidById([LOCKED_PRICE_SUB_ID])
    // A locked price without a price is not a payment, and the backfill must still be
    // a definite false, because is_paid is NOT NULL.
    expect(byId.get(LOCKED_PRICE_SUB_ID)).toBe(false)

    const subRes = await pglite.query<{ subscribed_price_yearly: string | null }>(
      `SELECT subscribed_price_yearly FROM subscriptions WHERE id = $1`,
      [LOCKED_PRICE_SUB_ID]
    )
    expect(subRes.rows[0]?.subscribed_price_yearly).toBeNull()
  })

  it('does not count an approved wallet top-up as a subscription payment', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const byId = await isPaidById([WALLET_DEPOSIT_SUB_ID])
    expect(byId.get(WALLET_DEPOSIT_SUB_ID)).toBe(false)
  })

  it('adds the expected amount and the match flag to the deposit table', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const res = await pglite.query<{
      column_name: string
      data_type: string
      numeric_precision: number | null
      numeric_scale: number | null
      is_nullable: string
    }>(
      `SELECT column_name, data_type, numeric_precision, numeric_scale, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'payment_deposits'
         AND column_name IN ('expected_amount', 'amount_matched')`
    )
    expect(res.rows).toHaveLength(2)

    const expected = res.rows.find((row) => row.column_name === 'expected_amount')
    expect(expected?.data_type).toBe('numeric')
    expect(expected?.numeric_precision).toBe(14)
    expect(expected?.numeric_scale).toBe(3)
    expect(expected?.is_nullable).toBe('YES')

    const matched = res.rows.find((row) => row.column_name === 'amount_matched')
    expect(matched?.data_type).toBe('boolean')
    expect(matched?.is_nullable).toBe('YES')
  })

  it('adds the paid price column to the credit table', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const columnRes = await pglite.query<{ data_type: string; numeric_precision: number; numeric_scale: number }>(
      `SELECT data_type, numeric_precision, numeric_scale FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'account_subscription_credits'
         AND column_name = 'paid_price_yearly'`
    )
    expect(columnRes.rows).toHaveLength(1)
    expect(columnRes.rows[0]?.data_type).toBe('numeric')
    expect(columnRes.rows[0]?.numeric_precision).toBe(14)
    expect(columnRes.rows[0]?.numeric_scale).toBe(3)
  })

  it('copies the storage override to the tenant before the subscription column goes', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const tenantRes = await pglite.query<{ file_storage_cap_override_bytes: string | null }>(
      `SELECT file_storage_cap_override_bytes::text AS file_storage_cap_override_bytes FROM tenants WHERE id = $1`,
      [OVERRIDE_TENANT_ID]
    )
    expect(tenantRes.rows[0]?.file_storage_cap_override_bytes).toBe('123456789')
  })

  it('turns a credit row that still carries the monthly cycle into a yearly one', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const creditRes = await pglite.query<{ billing_cycle: string }>(
      `SELECT billing_cycle FROM account_subscription_credits WHERE id = $1`,
      [MONTHLY_CREDIT_ID]
    )
    expect(creditRes.rows[0]?.billing_cycle).toBe('yearly')
  })

  it('drops the tier list and the minimum billing cycle from the coupon table', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const columnRes = await pglite.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'coupon_codes'
         AND column_name IN ('applicable_tiers', 'min_billing_cycle')`
    )
    expect(columnRes.rows).toHaveLength(0)

    // The coupon itself survives.
    const couponRes = await pglite.query<{ code: string }>(
      `SELECT code FROM coupon_codes WHERE id = $1`,
      [COUPON_ID]
    )
    expect(couponRes.rows[0]?.code).toBe('D6-OLD-COUPON')
  })

  it('keeps the historical new_tier_id on a card payment and leaves the column without a foreign key', async () => {
    await seedTierRows()

    await applyRemoveTiers()

    const rowRes = await pglite.query<{ new_tier_id: string | null }>(
      `SELECT new_tier_id FROM payhere_transactions WHERE id = $1`,
      [PAYHERE_ID]
    )
    expect(rowRes.rows[0]?.new_tier_id).toBe(TIER_ID)

    const fkRes = await pglite.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
       WHERE c.conrelid = 'public.payhere_transactions'::regclass
         AND c.contype = 'f'
         AND a.attname = 'new_tier_id'`
    )
    expect(fkRes.rows[0]?.count).toBe(0)
  })
})
