/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import {
  createMigratedPglite,
  pgliteAsPool,
} from '@/lib/db/test-support/replay-migrations'
import { subscriptions } from '@/lib/db/schema'

/**
 * 036 T021 (US3, P1-3 / R-1) — read-only subscription isolation proof under
 * the real `app_user` role, plus the T031/S4 future-behavior red tests.
 *
 * `subscriptions` is deliberately RLS-exempt (migration 0041); the explicit
 * `eq(subscriptions.tenantId, tenantId)` predicate is the isolation wall.
 * Tenant B (paid) is inserted first and tenant A (trial) second so a read that
 * ignored the predicate could borrow B's `isPaid = true`. The standalone T021
 * case proves the explicit tenant-scoped read (paid/trial/missing, no writes);
 * it does not assert that the current allowance stub enforces anything. The
 * T031-prefixed cases are future S4 behavior and stay red until that slice.
 */

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const PLAN_ID = '44444444-4444-4444-8444-444444444444'
const TENANT_B_PAID = '20000000-0000-4000-8000-000000000002'
const TENANT_A_TRIAL = '10000000-0000-4000-8000-000000000001'
const TENANT_C_MISSING = '30000000-0000-4000-8000-000000000003'
const DAY_MS = 86_400_000

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

import { checkBranchAllowance } from '@/lib/branches/service'
import { __resetAppRoleCheckForTests, withTenantTransaction } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'

const originalAppRole = process.env.DATABASE_APP_ROLE

async function seedAccountAndPlan() {
  await pglite.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, phone, trial_used_at)
     VALUES ($1, 'owner@example.com', 'hash', 'Owner', NULL, '2026-01-01T00:00:00Z')`,
    [ACCOUNT_ID],
  )
  await pglite.query(
    `INSERT INTO subscription_plans
      (id, code, price_yearly, currency, file_storage_cap_bytes, version)
     VALUES ($1, 'standard', '50.000', 'KWD', 5368709120, 1)`,
    [PLAN_ID],
  )
}

async function seedTenant(input: {
  id: string
  slug: string
  withBranch: boolean
  subscription?: {
    status: 'trial' | 'active'
    isPaid: boolean
    price?: string | null
  }
}) {
  await pglite.query(
    `INSERT INTO tenants (id, name, slug, email, primary_owner_id, status, plan)
     VALUES ($1, $2, $3, $4, $5, 'active', $6)`,
    [
      input.id,
      `Tenant ${input.slug}`,
      input.slug,
      `${input.slug}@example.com`,
      ACCOUNT_ID,
      input.subscription?.isPaid ? 'standard' : 'trial',
    ],
  )

  if (input.withBranch) {
    const activityId = randomUUID()
    const branchId = randomUUID()
    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $2, 'Main', 'retail', true, true)`,
      [activityId, input.id],
    )
    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
       VALUES ($1, $2, $3, 'Main Branch', 'MAIN', true, true)`,
      [branchId, input.id, activityId],
    )
  }

  if (input.subscription) {
    const now = Date.now()
    await pglite.query(
      `INSERT INTO subscriptions
        (id, tenant_id, billing_account_id, plan_id, status, is_paid, subscribed_price_yearly,
         billing_cycle, current_period_start, current_period_end, trial_ends_at)
       VALUES ($1, $2, $3, $4, $5::subscription_status, $6, $7, 'yearly', $8, $9, $10)`,
      [
        randomUUID(),
        input.id,
        ACCOUNT_ID,
        PLAN_ID,
        input.subscription.status,
        input.subscription.isPaid,
        input.subscription.price ?? null,
        new Date(now - DAY_MS),
        new Date(now + 30 * DAY_MS),
        input.subscription.status === 'trial' ? new Date(now + 30 * DAY_MS) : null,
      ],
    )
  }
}

async function snapshotBranchesAndSubscriptions() {
  const branches = (
    await pglite.query('SELECT * FROM branches ORDER BY id')
  ).rows
  const subscriptions = (
    await pglite.query('SELECT * FROM subscriptions ORDER BY id')
  ).rows
  return { branches, subscriptions }
}

async function snapshotT021ReadState() {
  const readAll = async (table: string) =>
    (await pglite.query(`SELECT * FROM ${table} ORDER BY id`)).rows
  return {
    accounts: await readAll('accounts'),
    tenants: await readAll('tenants'),
    subscriptions: await readAll('subscriptions'),
    branches: await readAll('branches'),
  }
}

/** T021 proof only: explicit tenant predicate, no privileged fallback, read-only. */
async function readSubscriptionAsAppUser(tenantId: string) {
  return withTenantTransaction(
    systemTenant(tenantId, '036 T021 read-only subscription isolation proof'),
    async (tx) => {
      const actor = await tx.execute(sql`SELECT current_user AS actor`)
      expect((actor.rows[0] as { actor: string } | undefined)?.actor).toBe('app_user')
      const rows = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, tenantId))
        .limit(1)
      return rows[0] ?? null
    },
  )
}

async function callAllowanceAsAppUser(tenantId: string) {
  return withTenantTransaction(
    systemTenant(tenantId, '036 T021 two-tenant subscription isolation proof'),
    async (tx) => {
      const actor = await tx.execute(sql`SELECT current_user AS actor`)
      expect((actor.rows[0] as { actor: string } | undefined)?.actor).toBe('app_user')
      await checkBranchAllowance(tx, tenantId)
    },
  )
}

describe('branch allowance subscription isolation under app_user (PGlite)', () => {
  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }
    __resetAppRoleCheckForTests()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    await pglite.exec(
      'TRUNCATE TABLE accounts, tenants, subscription_plans CASCADE',
    )
    await seedAccountAndPlan()
  })

  it('T021: app_user withTenantTransaction reads subscriptions with explicit eq(tenantId) for paid, trial and missing tenants without writes', async () => {
    // Paid tenant B is inserted first, then trial A and missing C.
    await seedTenant({
      id: TENANT_B_PAID,
      slug: 'tenant-b-paid',
      withBranch: true,
      subscription: { status: 'active', isPaid: true, price: '50.000' },
    })
    await seedTenant({
      id: TENANT_A_TRIAL,
      slug: 'tenant-a-trial',
      withBranch: true,
      subscription: { status: 'trial', isPaid: false, price: null },
    })
    await seedTenant({
      id: TENANT_C_MISSING,
      slug: 'tenant-c-missing',
      withBranch: true,
    })
    const before = await snapshotT021ReadState()

    const paid = await readSubscriptionAsAppUser(TENANT_B_PAID)
    expect(paid).toMatchObject({
      tenantId: TENANT_B_PAID,
      status: 'active',
      isPaid: true,
      subscribedPriceYearly: '50.000',
    })

    const trial = await readSubscriptionAsAppUser(TENANT_A_TRIAL)
    expect(trial).toMatchObject({
      tenantId: TENANT_A_TRIAL,
      status: 'trial',
      isPaid: false,
      subscribedPriceYearly: null,
    })
    expect(trial?.isPaid).not.toBe(paid?.isPaid)

    const missing = await readSubscriptionAsAppUser(TENANT_C_MISSING)
    expect(missing).toBeNull()

    expect(await snapshotT021ReadState()).toEqual(before)
  })

  it('T031 future behavior: refuses a trial tenant A with one active branch without borrowing paid tenant B isPaid', async () => {
    // Paid tenant B is inserted first; a missing tenant predicate would see B's isPaid = true.
    await seedTenant({
      id: TENANT_B_PAID,
      slug: 'tenant-b-paid',
      withBranch: true,
      subscription: { status: 'active', isPaid: true, price: '50.000' },
    })
    await seedTenant({
      id: TENANT_A_TRIAL,
      slug: 'tenant-a-trial',
      withBranch: true,
      subscription: { status: 'trial', isPaid: false, price: null },
    })
    const before = await snapshotBranchesAndSubscriptions()

    await expect(callAllowanceAsAppUser(TENANT_A_TRIAL)).rejects.toMatchObject({
      code: 'BRANCH_UPGRADE_REQUIRED',
    })
    await expect(callAllowanceAsAppUser(TENANT_B_PAID)).resolves.toBeUndefined()

    expect(await snapshotBranchesAndSubscriptions()).toEqual(before)
    expect(before.branches).toHaveLength(2)
    expect(before.subscriptions).toHaveLength(2)
  })

  it('T031 future behavior: fails closed with SUBSCRIPTION_UNRESOLVED when tenant C has no subscription row', async () => {
    await seedTenant({
      id: TENANT_B_PAID,
      slug: 'tenant-b-paid',
      withBranch: true,
      subscription: { status: 'active', isPaid: true, price: '50.000' },
    })
    await seedTenant({
      id: TENANT_A_TRIAL,
      slug: 'tenant-a-trial',
      withBranch: true,
      subscription: { status: 'trial', isPaid: false, price: null },
    })
    await seedTenant({
      id: TENANT_C_MISSING,
      slug: 'tenant-c-missing',
      withBranch: true,
    })
    const before = await snapshotBranchesAndSubscriptions()

    await expect(callAllowanceAsAppUser(TENANT_C_MISSING)).rejects.toMatchObject({
      code: 'SUBSCRIPTION_UNRESOLVED',
    })

    expect(await snapshotBranchesAndSubscriptions()).toEqual(before)
    expect(before.branches).toHaveLength(3)
    expect(before.subscriptions).toHaveLength(2)
  })
})
