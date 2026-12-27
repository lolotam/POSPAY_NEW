/** @jest-environment node */
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ACCOUNT_ID = '22222222-2222-4222-8222-222222222222'
const UNKNOWN_ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const PLAN_ID = '44444444-4444-4444-8444-444444444444'

const TENANT_A = '10000000-0000-4000-8000-000000000001'
const TENANT_B = '20000000-0000-4000-8000-000000000002'
const TENANT_C = '30000000-0000-4000-8000-000000000003'
const TENANT_PAID = '40000000-0000-4000-8000-000000000004'

const DAY_MS = 86_400_000
const JAN = new Date('2026-01-01T00:00:00.000Z')
const FEB = new Date('2026-02-01T00:00:00.000Z')
const MAR = new Date('2026-03-01T00:00:00.000Z')
const TRIAL_USED_AT = new Date('2026-01-15T00:00:00.000Z')

type SubscriptionStatus = 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked'
type TenantStatus = 'active' | 'suspended' | 'cancelled' | 'locked'
type MembershipRole = 'owner' | 'manager' | 'cashier'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let nextReadFailure: { match: RegExp; error: Error } | null = null

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  if (nextReadFailure && nextReadFailure.match.test(text)) {
    const failure = nextReadFailure
    nextReadFailure = null
    throw failure.error
  }
  const params =
    values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
  const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

  const res = await pglite.query(
    text,
    params,
    rowMode === 'array' ? { rowMode: 'array' } : undefined,
  )

  return {
    rows: res.rows,
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

import { GET } from '@/app/api/account/companies/eligibility/route'
import { accountAuth } from '@/lib/auth/account-auth'
import * as errorLogger from '@/lib/ai/error-logger'

function signInAs(accountId: string | null) {
  ;(accountAuth as unknown as jest.Mock).mockResolvedValue(
    accountId ? { user: { accountId } } : null,
  )
}

const COUNTED_TABLES = [
  'ai_error_logs',
  'account_tenants',
  'subscriptions',
  'tenants',
  'tenant_usage',
  'account_subscription_credits',
  'credit_transactions',
  'pending_companies',
  'gateway_transactions',
  'payment_deposits',
  'plan_price_history',
  'branches',
  'activities',
  'users',
] as const

/**
 * A compact reading of every row this read endpoint could conceivably mutate:
 * account/credit/plan fields that do not change row counts are read explicitly.
 */
async function snapshotMutableState() {
  if (!pglite) throw new Error('PGlite instance is not initialized yet')

  const counts: Record<string, number> = {}
  for (const table of COUNTED_TABLES) {
    const result = await pglite.query(`SELECT COUNT(*)::int AS count FROM ${table}`)
    counts[table] = Number((result.rows[0] as { count: number }).count)
  }

  const accounts = await pglite.query(
    'SELECT id, is_active, trial_used_at, is_super_admin, wallet_balance, last_active_at, updated_at FROM accounts ORDER BY id',
  )
  const credits = await pglite.query(
    'SELECT id, type, remaining_days, original_end, paid_price_yearly, used_at, used_tenant_id FROM account_subscription_credits ORDER BY id',
  )
  const plan = await pglite.query(
    'SELECT code, price_yearly, currency, file_storage_cap_bytes, version, updated_at FROM subscription_plans ORDER BY code',
  )
  const subscriptions = await pglite.query(
    'SELECT tenant_id, status, is_paid, subscribed_price_yearly, current_period_end, trial_ends_at, updated_at FROM subscriptions ORDER BY tenant_id',
  )
  const tenants = await pglite.query(
    'SELECT id, status, plan, plan_expires_at, currency, locked_at, locked_reason, updated_at FROM tenants ORDER BY id',
  )
  const aiErrorLogs = await pglite.query(
    'SELECT id, source, message, context FROM ai_error_logs ORDER BY id',
  )

  return {
    counts,
    accounts: accounts.rows,
    credits: credits.rows,
    plan: plan.rows,
    subscriptions: subscriptions.rows,
    tenants: tenants.rows,
    aiErrorLogs: aiErrorLogs.rows,
  }
}

async function readEligibility() {
  const before = await snapshotMutableState()
  const response = await GET()
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const body = await response.json()
  const after = await snapshotMutableState()
  expect(after).toEqual(before)
  return { response, body }
}

async function seedAccount(input: {
  id: string
  email: string
  trialUsedAt?: Date | null
  isSuperAdmin?: boolean
  isActive?: boolean
}) {
  await testDb.insert(schema.accounts).values({
    id: input.id,
    email: input.email,
    passwordHash: 'hash',
    fullName: 'Owner',
    phone: null,
    trialUsedAt: input.trialUsedAt ?? null,
    isSuperAdmin: input.isSuperAdmin ?? false,
    isActive: input.isActive ?? true,
  })
}

async function seedTenant(input: {
  id: string
  name: string
  slug: string
  ownerAccountId: string
  status?: TenantStatus
  plan?: 'trial' | 'basic' | 'standard' | 'premium'
  createdAt?: Date
  lockedAt?: Date | null
  lockedReason?: string | null
}) {
  await testDb.insert(schema.tenants).values({
    id: input.id,
    name: input.name,
    slug: input.slug,
    email: `${input.slug}@example.com`,
    primaryOwnerId: input.ownerAccountId,
    status: input.status ?? 'active',
    plan: input.plan ?? 'trial',
    createdAt: input.createdAt ?? JAN,
    lockedAt: input.lockedAt ?? null,
    lockedReason: input.lockedReason ?? null,
  })
}

async function seedMembership(input: {
  accountId: string
  tenantId: string
  isOwner: boolean
  isActive?: boolean
  role?: MembershipRole
  invitedBy?: string | null
}) {
  await testDb.insert(schema.accountTenants).values({
    accountId: input.accountId,
    tenantId: input.tenantId,
    role: input.role ?? 'owner',
    isOwner: input.isOwner,
    isActive: input.isActive ?? true,
    invitedBy: input.invitedBy ?? null,
  })
}

async function seedSubscription(input: {
  tenantId: string
  billingAccountId: string
  status: SubscriptionStatus
  isPaid: boolean
  subscribedPriceYearly?: string | null
  currentPeriodEnd?: Date | null
  trialEndsAt?: Date | null
}) {
  await testDb.insert(schema.subscriptions).values({
    tenantId: input.tenantId,
    billingAccountId: input.billingAccountId,
    planId: PLAN_ID,
    status: input.status,
    isPaid: input.isPaid,
    subscribedPriceYearly: input.subscribedPriceYearly ?? null,
    billingCycle: 'yearly',
    currentPeriodStart: JAN,
    currentPeriodEnd:
      input.currentPeriodEnd === undefined ? new Date(Date.now() + 30 * DAY_MS) : input.currentPeriodEnd,
    trialEndsAt:
      input.trialEndsAt === undefined
        ? input.status === 'trial'
          ? new Date(Date.now() + 30 * DAY_MS)
          : null
        : input.trialEndsAt,
    priceLockedAt: input.isPaid ? JAN : null,
  })
}

async function seedOwnedCompany(input: {
  ownerAccountId: string
  tenantId: string
  name: string
  slug: string
  createdAt?: Date
  tenantStatus?: TenantStatus
  lockedAt?: Date | null
  lockedReason?: string | null
  subscriptionStatus?: SubscriptionStatus
  isPaid?: boolean
  subscribedPriceYearly?: string | null
  currentPeriodEnd?: Date | null
}) {
  const isPaid = input.isPaid ?? false
  const subscriptionStatus = input.subscriptionStatus ?? (isPaid ? 'active' : 'trial')

  await seedTenant({
    id: input.tenantId,
    name: input.name,
    slug: input.slug,
    ownerAccountId: input.ownerAccountId,
    status: input.tenantStatus,
    plan: isPaid ? 'standard' : 'trial',
    createdAt: input.createdAt,
    lockedAt: input.lockedAt,
    lockedReason: input.lockedReason,
  })
  await seedMembership({
    accountId: input.ownerAccountId,
    tenantId: input.tenantId,
    isOwner: true,
    isActive: true,
  })
  await seedSubscription({
    tenantId: input.tenantId,
    billingAccountId: input.ownerAccountId,
    status: subscriptionStatus,
    isPaid,
    subscribedPriceYearly: input.subscribedPriceYearly,
    currentPeriodEnd: input.currentPeriodEnd,
  })
}

async function seedCredit(input: {
  accountId: string
  type: 'trial' | 'paid'
  originalEnd: Date | null
  paidPriceYearly?: string | null
}) {
  await testDb.insert(schema.accountSubscriptionCredits).values({
    accountId: input.accountId,
    billingCycle: 'yearly',
    type: input.type,
    remainingDays: 10,
    originalEnd: input.originalEnd,
    paidPriceYearly: input.paidPriceYearly ?? null,
  })
}

describe('GET /api/account/companies/eligibility (PGlite)', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    signInAs(ACCOUNT_ID)

    await pglite.exec(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      DELETE FROM ai_error_logs;
      DELETE FROM payment_deposits;
      DELETE FROM gateway_transactions;
      DELETE FROM credit_transactions;
      DELETE FROM pending_companies;
      DELETE FROM account_subscription_credits;
      DELETE FROM account_tenants;
      DELETE FROM subscriptions;
      DELETE FROM tenant_usage;
      DELETE FROM tenants;
      DELETE FROM accounts;
      DELETE FROM plan_price_history;
      DELETE FROM subscription_plans;
      COMMIT;
    `)

    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '50.000',
      currency: 'KWD',
      fileStorageCapBytes: 5368709120,
      version: 1,
    })
  })

  afterEach(() => {
    nextReadFailure = null
    jest.restoreAllMocks()
  })

  it('returns 401 Unauthorized and touches nothing without an account session', async () => {
    signInAs(null)

    const { response, body } = await readEligibility()

    expect(response.status).toBe(401)
    expect(body).toEqual({ error: 'Unauthorized' })
  })

  it('returns 401 Unauthorized for an inactive account holding a stale session', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'inactive@example.com',
      isActive: false,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(401)
    expect(body).toEqual({ error: 'Unauthorized' })
  })

  it('returns 404 Account not found for a session account that no longer exists', async () => {
    signInAs(UNKNOWN_ACCOUNT_ID)

    const { response, body } = await readEligibility()

    expect(response.status).toBe(404)
    expect(body).toEqual({ error: 'Account not found' })
  })

  it('logs only the fixed safe marker on an unexpected read failure without logError or ai_error_logs writes, then restores the reader', async () => {
    await seedAccount({ id: ACCOUNT_ID, email: 'owner-email@example.com' })
    const before = await snapshotMutableState()
    expect(before.counts.ai_error_logs).toBe(0)
    expect(before.aiErrorLogs).toEqual([])

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const logErrorSpy = jest.spyOn(errorLogger, 'logError')
    nextReadFailure = {
      match: /from\s+"?account_tenants"?\b/i,
      error: new Error(
        'sensitive-token owner-email@example.com SQLSTATE 42P01 tenant-secret-name',
      ),
    }

    try {
      const response = await GET()
      const body = await response.json()
      await new Promise((resolve) => setImmediate(resolve))

      expect(response.status).toBe(500)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(body).toEqual({
        error: 'Failed to load eligibility. Please try again.',
      })
      expect(JSON.stringify(body)).not.toContain('sensitive-token')
      expect(JSON.stringify(body)).not.toContain('owner-email@example.com')
      expect(JSON.stringify(body)).not.toContain('SQLSTATE 42P01')
      expect(JSON.stringify(body)).not.toContain('tenant-secret-name')

      expect(consoleErrorSpy.mock.calls).toEqual([
        ['[api/account/companies/eligibility] read failed'],
      ])
      expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain('sensitive-token')
      expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain('owner-email@example.com')
      expect(logErrorSpy).not.toHaveBeenCalled()
      expect(await snapshotMutableState()).toEqual(before)
    } finally {
      nextReadFailure = null
      logErrorSpy.mockRestore()
      consoleErrorSpy.mockRestore()
    }

    const recovered = await readEligibility()
    expect(recovered.response.status).toBe(200)
    expect(recovered.body).toMatchObject({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [],
    })
  })

  it('blocks a trial owner from creating another company and provides the current upgrade quote', async () => {
    await seedAccount({ id: ACCOUNT_ID, email: 'owner@example.com' })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      name: 'Alpha Company',
      slug: 'alpha-company',
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_A,
          name: 'Alpha Company',
          slug: 'alpha-company',
          subscriptionStatus: 'trial',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '50.000', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })
  })

  it('allows a new company when the owned paid company is expired and locked', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_PAID,
      name: 'Expired Paid Company',
      slug: 'expired-paid-company',
      tenantStatus: 'locked',
      lockedAt: JAN,
      lockedReason: 'subscription_expired',
      subscriptionStatus: 'locked',
      isPaid: true,
      subscribedPriceYearly: '40.000',
      currentPeriodEnd: JAN,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Expired Paid Company',
          slug: 'expired-paid-company',
          subscriptionStatus: 'locked',
          isPaid: true,
          locked: true,
          historicalPaidAmount: '40.000',
          historicalCurrency: 'KWD',
          upgradeQuote: null,
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
  })

  it('lists only active owned companies, ignoring invitations and inactive owner links across tenants', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedAccount({
      id: OTHER_ACCOUNT_ID,
      email: 'other@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })

    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      name: 'Alpha Company',
      slug: 'alpha-company',
      createdAt: FEB,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_C,
      name: 'Inactive Link Company',
      slug: 'inactive-link-company',
      createdAt: JAN,
    })
    await testDb
      .update(schema.accountTenants)
      .set({ isActive: false })
      .where(eq(schema.accountTenants.tenantId, TENANT_C))

    await seedOwnedCompany({
      ownerAccountId: OTHER_ACCOUNT_ID,
      tenantId: TENANT_B,
      name: 'Foreign Company',
      slug: 'foreign-company',
      createdAt: JAN,
      isPaid: true,
      subscribedPriceYearly: '40.000',
    })
    await seedMembership({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_B,
      isOwner: false,
      isActive: true,
      role: 'owner',
      invitedBy: OTHER_ACCOUNT_ID,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_A,
          name: 'Alpha Company',
          slug: 'alpha-company',
          subscriptionStatus: 'trial',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '50.000', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })
  })

  it('lets an invited-only account use its own unused trial without exposing the inviting company', async () => {
    await seedAccount({ id: ACCOUNT_ID, email: 'invitee@example.com' })
    await seedAccount({
      id: OTHER_ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: OTHER_ACCOUNT_ID,
      tenantId: TENANT_B,
      name: 'Inviting Company',
      slug: 'inviting-company',
      isPaid: true,
      subscribedPriceYearly: '40.000',
    })
    await seedMembership({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_B,
      isOwner: false,
      isActive: true,
      role: 'owner',
      invitedBy: OTHER_ACCOUNT_ID,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'trial',
      upgradeTargetTenantId: null,
    })
  })

  it.each([
    {
      scenario: 'usable deletion credit',
      withCredit: true,
      expectedFlow: 'credit',
    },
    {
      scenario: 'paid flow without a credit',
      withCredit: false,
      expectedFlow: 'paid',
    },
  ])(
    'ignores an unpaid trial host when an invited-only account uses its own $scenario',
    async ({ withCredit, expectedFlow }) => {
      await seedAccount({
        id: ACCOUNT_ID,
        email: 'invitee@example.com',
        trialUsedAt: TRIAL_USED_AT,
      })
      if (withCredit) {
        await seedCredit({
          accountId: ACCOUNT_ID,
          type: 'paid',
          originalEnd: new Date(Date.now() + 30 * DAY_MS),
          paidPriceYearly: '40.000',
        })
      }

      await seedAccount({
        id: OTHER_ACCOUNT_ID,
        email: 'host@example.com',
        trialUsedAt: TRIAL_USED_AT,
      })
      await seedOwnedCompany({
        ownerAccountId: OTHER_ACCOUNT_ID,
        tenantId: TENANT_B,
        name: 'Unpaid Host Company',
        slug: 'unpaid-host-company',
      })
      await seedMembership({
        accountId: ACCOUNT_ID,
        tenantId: TENANT_B,
        isOwner: false,
        isActive: true,
        role: 'owner',
        invitedBy: OTHER_ACCOUNT_ID,
      })

      const { response, body } = await readEligibility()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        canCreateCompany: true,
        reason: 'none',
        existingCompanies: [],
        nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
        nextCompanyFlow: expectedFlow,
        upgradeTargetTenantId: null,
      })

      if (withCredit) {
        const credits = await testDb.select().from(schema.accountSubscriptionCredits)
        expect(credits).toHaveLength(1)
        expect(credits[0].usedAt).toBeNull()
        expect(credits[0].usedTenantId).toBeNull()
      }
    },
  )

  it('collapses duplicate active owner memberships for the same tenant into one company', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      name: 'Duplicate Owner Company',
      slug: 'duplicate-owner-company',
    })
    await seedMembership({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      isOwner: true,
      isActive: true,
      role: 'owner',
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_A,
          name: 'Duplicate Owner Company',
          slug: 'duplicate-owner-company',
          subscriptionStatus: 'trial',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '50.000', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })
  })

  it('uses a usable deletion credit only when the account owns no company and leaves the credit unspent', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedCredit({
      accountId: ACCOUNT_ID,
      type: 'paid',
      originalEnd: new Date(Date.now() + 30 * DAY_MS),
      paidPriceYearly: '40.000',
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'credit',
      upgradeTargetTenantId: null,
    })

    const credits = await testDb.select().from(schema.accountSubscriptionCredits)
    expect(credits).toHaveLength(1)
    expect(credits[0].usedAt).toBeNull()
    expect(credits[0].usedTenantId).toBeNull()
  })

  it('does not use a credit flow when the account already owns a paid company, and leaves the credit unused', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedCredit({
      accountId: ACCOUNT_ID,
      type: 'paid',
      originalEnd: new Date(Date.now() + 30 * DAY_MS),
      paidPriceYearly: '40.000',
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_PAID,
      name: 'Paid Company',
      slug: 'paid-company',
      isPaid: true,
      subscribedPriceYearly: '40.000',
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      canCreateCompany: true,
      reason: 'none',
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
    expect(body.existingCompanies).toHaveLength(1)

    const credits = await testDb.select().from(schema.accountSubscriptionCredits)
    expect(credits[0].usedAt).toBeNull()
  })

  it('does not grant a second trial or borrow another account or expired credit after the trial is used', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedCredit({
      accountId: ACCOUNT_ID,
      type: 'trial',
      originalEnd: new Date(Date.now() - 30 * DAY_MS),
    })

    await seedAccount({
      id: OTHER_ACCOUNT_ID,
      email: 'other@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedCredit({
      accountId: OTHER_ACCOUNT_ID,
      type: 'paid',
      originalEnd: new Date(Date.now() + 30 * DAY_MS),
      paidPriceYearly: '40.000',
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })

    const credits = await testDb.select().from(schema.accountSubscriptionCredits)
    expect(credits.every((credit) => credit.usedAt === null)).toBe(true)
  })

  it('returns the superadmin refusal without granting a company flow', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'admin@example.com',
      isSuperAdmin: true,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'superadmin',
      existingCompanies: [],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    })
  })

  it('never fabricates a historical paid amount when a paid subscription has no snapshot', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_PAID,
      name: 'Legacy Paid Company',
      slug: 'legacy-paid-company',
      subscriptionStatus: 'active',
      isPaid: true,
      subscribedPriceYearly: null,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: true,
      reason: 'none',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Legacy Paid Company',
          slug: 'legacy-paid-company',
          subscriptionStatus: 'active',
          isPaid: true,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: null,
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: 'paid',
      upgradeTargetTenantId: null,
    })
  })

  it('keeps literal historical snapshots separate from current KWD prices and tracks plan version changes', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_PAID,
      name: 'Old Paid Company',
      slug: 'old-paid-company',
      createdAt: JAN,
      isPaid: true,
      subscribedPriceYearly: '40.000',
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      name: 'Trial Company',
      slug: 'trial-company',
      createdAt: FEB,
    })

    const first = await readEligibility()
    expect(first.response.status).toBe(200)
    expect(first.body).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Old Paid Company',
          slug: 'old-paid-company',
          subscriptionStatus: 'active',
          isPaid: true,
          locked: false,
          historicalPaidAmount: '40.000',
          historicalCurrency: 'KWD',
          upgradeQuote: null,
        },
        {
          tenantId: TENANT_A,
          name: 'Trial Company',
          slug: 'trial-company',
          subscriptionStatus: 'trial',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '50.000', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })

    await testDb
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '75.125', version: 7 })
      .where(eq(schema.subscriptionPlans.code, 'standard'))

    const second = await readEligibility()
    expect(second.response.status).toBe(200)
    expect(second.body).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_PAID,
          name: 'Old Paid Company',
          slug: 'old-paid-company',
          subscriptionStatus: 'active',
          isPaid: true,
          locked: false,
          historicalPaidAmount: '40.000',
          historicalCurrency: 'KWD',
          upgradeQuote: null,
        },
        {
          tenantId: TENANT_A,
          name: 'Trial Company',
          slug: 'trial-company',
          subscriptionStatus: 'trial',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '75.125', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '75.125', currency: 'KWD', planVersion: 7 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })
  })

  it('fails closed with subscription_unresolved when an owned company has no subscription row', async () => {
    await seedAccount({ id: ACCOUNT_ID, email: 'owner@example.com' })
    await seedTenant({
      id: TENANT_A,
      name: 'Missing Subscription Company',
      slug: 'missing-subscription-company',
      ownerAccountId: ACCOUNT_ID,
    })
    await seedMembership({
      accountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      isOwner: true,
      isActive: true,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'subscription_unresolved',
      existingCompanies: [],
      nextCompanyCost: null,
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    })
  })

  it('fails closed with subscription_unresolved when the standard plan row is missing', async () => {
    await seedAccount({ id: ACCOUNT_ID, email: 'owner@example.com' })
    await testDb.delete(schema.subscriptionPlans)

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'subscription_unresolved',
      existingCompanies: [],
      nextCompanyCost: null,
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    })
  })

  it('fails closed with subscription_unresolved when the standard plan uses a non-KWD currency', async () => {
    await seedAccount({ id: ACCOUNT_ID, email: 'owner@example.com' })
    await testDb
      .update(schema.subscriptionPlans)
      .set({ currency: 'USD' })
      .where(eq(schema.subscriptionPlans.code, 'standard'))

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'subscription_unresolved',
      existingCompanies: [],
      nextCompanyCost: null,
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    })
  })

  it('treats a credit-built active subscription with isPaid false as unpaid and never uses its stray snapshot', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      name: 'Credit Built Company',
      slug: 'credit-built-company',
      subscriptionStatus: 'active',
      isPaid: false,
      subscribedPriceYearly: '40.000',
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies: [
        {
          tenantId: TENANT_A,
          name: 'Credit Built Company',
          slug: 'credit-built-company',
          subscriptionStatus: 'active',
          isPaid: false,
          locked: false,
          historicalPaidAmount: null,
          historicalCurrency: null,
          upgradeQuote: { amount: '50.000', currency: 'KWD' },
        },
      ],
      nextCompanyCost: { amount: '50.000', currency: 'KWD', planVersion: 1 },
      nextCompanyFlow: null,
      upgradeTargetTenantId: TENANT_A,
    })
  })

  it('chooses the upgrade target deterministically by company creation date and tenant id', async () => {
    await seedAccount({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      trialUsedAt: TRIAL_USED_AT,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_PAID,
      name: 'Paid Company',
      slug: 'paid-company',
      createdAt: JAN,
      isPaid: true,
      subscribedPriceYearly: '40.000',
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_C,
      name: 'Charlie Company',
      slug: 'charlie-company',
      createdAt: MAR,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_B,
      name: 'Bravo Company',
      slug: 'bravo-company',
      createdAt: FEB,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_ID,
      tenantId: TENANT_A,
      name: 'Alpha Company',
      slug: 'alpha-company',
      createdAt: FEB,
    })

    const { response, body } = await readEligibility()

    expect(response.status).toBe(200)
    expect(body.canCreateCompany).toBe(false)
    expect(body.reason).toBe('upgrade_required')
    expect(body.existingCompanies.map((company: { tenantId: string }) => company.tenantId)).toEqual([
      TENANT_PAID,
      TENANT_A,
      TENANT_B,
      TENANT_C,
    ])
    expect(body.upgradeTargetTenantId).toBe(TENANT_A)
  })
})
