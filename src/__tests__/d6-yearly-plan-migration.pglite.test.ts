/** @jest-environment node */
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
const TIER_ID = '33333333-3333-4333-8333-333333333333'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const OLD_PLAN_ID = '55555555-5555-4555-8555-555555555555'
const OLD_PAYMENT_ID = '66666666-6666-4666-8666-666666666666'
const GUARD_ERROR_MESSAGE =
  'D6 PR 2a: subscription_plans or subscription_payments is not empty; refusing to drop it'

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(DRIZZLE_DIR, `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function applyMigration(pglite: PGliteType, tag: string): Promise<void> {
  await pglite.exec('BEGIN')
  try {
    for (const piece of statementsOf(tag)) {
      await pglite.exec(piece)
    }
    await pglite.exec('COMMIT')
  } catch (err) {
    await pglite.exec('ROLLBACK')
    throw err
  }
}

function findYearlyPlanMigrationIndex(entries: Array<{ tag: string }>): { index: number; tag: string } {
  const index = entries.findIndex(
    (entry) =>
      entry.tag.startsWith('0136_d6_yearly_plan') ||
      entry.tag.startsWith('0137_d6_yearly_plan')
  )
  if (index <= 0) {
    throw new Error('Could not find D6 yearly-plan migration in drizzle/meta/_journal.json')
  }
  return { index, tag: entries[index].tag }
}

describe('D6 yearly-plan migration (PGlite)', () => {
  let pglite: PGliteType
  let migrationTag: string

  beforeAll(async () => {
    pglite = new PGlite()
    const journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    const { index, tag } = findYearlyPlanMigrationIndex(journal.entries)
    migrationTag = tag

    for (const entry of journal.entries.slice(0, index)) {
      await applyMigration(pglite, entry.tag)
    }
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('throws and leaves old subscription_plans and subscription_payments in place when old subscription_plans has a row', async () => {
    await pglite.query(
      `INSERT INTO subscription_plans (id, name, price_monthly) VALUES ($1, $2, $3)`,
      [OLD_PLAN_ID, 'legacy-plan', '10.00']
    )

    await expect(applyMigration(pglite, migrationTag)).rejects.toThrow(GUARD_ERROR_MESSAGE)

    const tablesRes = await pglite.query<{ plans_reg: string | null; payments_reg: string | null }>(`
      SELECT
        to_regclass('public.subscription_plans')::text AS plans_reg,
        to_regclass('public.subscription_payments')::text AS payments_reg
    `)
    expect(tablesRes.rows[0]?.plans_reg).toBe('subscription_plans')
    expect(tablesRes.rows[0]?.payments_reg).toBe('subscription_payments')

    const countRes = await pglite.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM subscription_plans`
    )
    expect(countRes.rows[0]?.count).toBe('1')
  })

  it('throws and leaves old subscription_plans and subscription_payments in place when old subscription_payments has a row', async () => {
    await pglite.exec(`DELETE FROM subscription_plans;`)
    await pglite.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, phone) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
      [ACCOUNT_ID, 'owner@example.com', 'hash', 'Owner', '+96550000001']
    )
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
      [TENANT_ID, 'Migration Store', 'migration-store', 'store@example.com', ACCOUNT_ID]
    )
    await pglite.query(
      `INSERT INTO subscription_payments (id, tenant_id, amount) VALUES ($1, $2, $3)`,
      [OLD_PAYMENT_ID, TENANT_ID, '10.00']
    )

    await expect(applyMigration(pglite, migrationTag)).rejects.toThrow(GUARD_ERROR_MESSAGE)

    const tablesRes = await pglite.query<{ plans_reg: string | null; payments_reg: string | null }>(`
      SELECT
        to_regclass('public.subscription_plans')::text AS plans_reg,
        to_regclass('public.subscription_payments')::text AS payments_reg
    `)
    expect(tablesRes.rows[0]?.plans_reg).toBe('subscription_plans')
    expect(tablesRes.rows[0]?.payments_reg).toBe('subscription_payments')

    const countRes = await pglite.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM subscription_payments`
    )
    expect(countRes.rows[0]?.count).toBe('1')
  })

  it('succeeds when old tables are empty, seeds standard plan (50.000 KWD, 5 GB), drops subscription_payments, and backfills subscriptions.plan_id', async () => {
    await pglite.exec(`DELETE FROM subscription_payments;`)
    await pglite.exec(`DELETE FROM subscription_plans;`)

    await pglite.query(
      `INSERT INTO pricing_tiers (id, name, display_name, price_monthly, price_yearly) VALUES ($1, $2, $3, $4, $5)`,
      [TIER_ID, 'basic', 'Basic', '10.000', '100.000']
    )
    await pglite.query(
      `INSERT INTO subscriptions (id, tenant_id, billing_account_id, tier_id, status, billing_cycle, override_file_storage_bytes)
       VALUES ($1, $2, $3, $4, 'active', 'monthly', $5)`,
      [SUBSCRIPTION_ID, TENANT_ID, ACCOUNT_ID, TIER_ID, 9_663_676_416]
    )

    await applyMigration(pglite, migrationTag)

    const paymentsRegRes = await pglite.query<{ reg: string | null }>(
      `SELECT to_regclass('public.subscription_payments')::text AS reg`
    )
    expect(paymentsRegRes.rows[0]?.reg).toBeNull()

    const plansRes = await pglite.query<{
      id: string
      code: string
      price_yearly: string
      currency: string
      file_storage_cap_bytes: string | number
      version: number
    }>(
      `SELECT id, code, price_yearly, currency, file_storage_cap_bytes, version FROM subscription_plans`
    )
    expect(plansRes.rows).toHaveLength(1)
    const standardPlan = plansRes.rows[0]
    expect(standardPlan.code).toBe('standard')
    expect(standardPlan.price_yearly).toBe('50.000')
    expect(standardPlan.currency).toBe('KWD')
    expect(Number(standardPlan.file_storage_cap_bytes)).toBe(5368709120)
    expect(standardPlan.version).toBe(1)

    const subRes = await pglite.query<{ plan_id: string | null }>(
      `SELECT plan_id FROM subscriptions WHERE id = $1`,
      [SUBSCRIPTION_ID]
    )
    expect(subRes.rows[0]?.plan_id).toBe(standardPlan.id)

    const tenantRes = await pglite.query<{ file_storage_cap_override_bytes: string | number | null }>(
      `SELECT file_storage_cap_override_bytes FROM tenants WHERE id = $1`,
      [TENANT_ID]
    )
    expect(Number(tenantRes.rows[0]?.file_storage_cap_override_bytes)).toBe(9_663_676_416)

    // CHECK constraints reject non-positive price and negative storage caps
    await expect(
      pglite.query(`UPDATE subscription_plans SET price_yearly = 0 WHERE id = $1`, [standardPlan.id])
    ).rejects.toThrow()
    await expect(
      pglite.query(`UPDATE subscription_plans SET file_storage_cap_bytes = -1 WHERE id = $1`, [standardPlan.id])
    ).rejects.toThrow()
    await expect(
      pglite.query(`UPDATE tenants SET file_storage_cap_override_bytes = -1 WHERE id = $1`, [TENANT_ID])
    ).rejects.toThrow()
  })
})
