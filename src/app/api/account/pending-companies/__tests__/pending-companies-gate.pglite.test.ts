/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'

/**
 * 036 T022 (US1, FR-002, D-04) — POST /api/account/pending-companies gate.
 * Preserves the cap of 5 active pendings and the 7-day yearly expiry, while
 * refusing an unpaid trial owned company before any insert.
 */

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

type SubscriptionStatus = 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked'
type PendingStatus = NonNullable<typeof schema.pendingCompanies.$inferInsert['status']>

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_HOST = '33333333-3333-4333-8333-333333333333'
const PLAN_ID = '44444444-4444-4444-8444-444444444444'
const DAY_MS = 86_400_000

const UPGRADE_REQUIRED_BODY = {
  error: 'Your first company must be upgraded before you can start another one.',
  code: 'COMPANY_UPGRADE_REQUIRED',
}
const CAP_BODY = {
  error: 'Maximum 5 pending companies allowed. Please complete or cancel existing ones first.',
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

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

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { POST as createPendingCompany } from '@/app/api/account/pending-companies/route'
import { accountAuth } from '@/lib/auth/account-auth'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'

function signInAs(accountId: string) {
  ;(accountAuth as unknown as jest.Mock).mockResolvedValue({
    user: { accountId, email: 'owner@example.com' },
  })
}

function pendingBody(slug: string, extra: Record<string, unknown> = {}) {
  return {
    name: `Company ${slug}`,
    slug,
    businessType: 'retail',
    country: 'KW',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
    ...extra,
  }
}

function submitPending(slug: string, extra: Record<string, unknown> = {}): Promise<Response> {
  return createPendingCompany(
    new NextRequest('http://localhost/api/account/pending-companies', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pendingBody(slug, extra)),
    }),
  ) as unknown as Promise<Response>
}

async function seedAccount(input: {
  id: string
  email: string
  trialUsedAt?: Date | null
  isSuperAdmin?: boolean
}) {
  await testDb.insert(schema.accounts).values({
    id: input.id,
    email: input.email,
    passwordHash: 'hash',
    fullName: 'Owner',
    phone: null,
    trialUsedAt: input.trialUsedAt ?? null,
    isSuperAdmin: input.isSuperAdmin ?? false,
  })
}

async function seedTenant(input: {
  id?: string
  name?: string
  slug: string
  ownerAccountId: string
  plan?: 'trial' | 'standard'
}) {
  const id = input.id ?? randomUUID()
  await testDb.insert(schema.tenants).values({
    id,
    name: input.name ?? `Company ${input.slug}`,
    slug: input.slug,
    email: `${input.slug}@example.com`,
    primaryOwnerId: input.ownerAccountId,
    status: 'active',
    plan: input.plan ?? 'trial',
  })
  return id
}

async function seedMembership(input: {
  accountId: string
  tenantId: string
  isOwner: boolean
  isActive?: boolean
  role?: 'owner' | 'manager' | 'cashier'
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
}) {
  const now = Date.now()
  await testDb.insert(schema.subscriptions).values({
    tenantId: input.tenantId,
    billingAccountId: input.billingAccountId,
    planId: PLAN_ID,
    status: input.status,
    isPaid: input.isPaid,
    subscribedPriceYearly: input.subscribedPriceYearly ?? null,
    billingCycle: 'yearly',
    currentPeriodStart: new Date(now - DAY_MS),
    currentPeriodEnd: new Date(now + 30 * DAY_MS),
    trialEndsAt: input.status === 'trial' ? new Date(now + 30 * DAY_MS) : null,
    priceLockedAt: input.isPaid ? new Date(now) : null,
  })
}

async function seedOwnedCompany(input: {
  ownerAccountId: string
  slug: string
  subscriptionStatus?: SubscriptionStatus
  isPaid?: boolean
  subscribedPriceYearly?: string | null
}) {
  const isPaid = input.isPaid ?? false
  const tenantId = await seedTenant({
    slug: input.slug,
    ownerAccountId: input.ownerAccountId,
    plan: isPaid ? 'standard' : 'trial',
  })
  await seedMembership({
    accountId: input.ownerAccountId,
    tenantId,
    isOwner: true,
    isActive: true,
  })
  await seedSubscription({
    tenantId,
    billingAccountId: input.ownerAccountId,
    status: input.subscriptionStatus ?? (isPaid ? 'active' : 'trial'),
    isPaid,
    subscribedPriceYearly: input.subscribedPriceYearly,
  })
  return tenantId
}

async function seedCredit(input: {
  accountId: string
  type: 'trial' | 'paid'
  remainingDays: number
  originalEnd: Date
  paidPriceYearly?: string | null
}) {
  await testDb.insert(schema.accountSubscriptionCredits).values({
    accountId: input.accountId,
    billingCycle: 'yearly',
    type: input.type,
    remainingDays: input.remainingDays,
    originalEnd: input.originalEnd,
    paidPriceYearly: input.paidPriceYearly ?? null,
  })
}

async function seedPending(input: {
  accountId?: string
  name?: string
  slug: string
  status?: PendingStatus
  expiresAt?: Date
}) {
  const [row] = await testDb
    .insert(schema.pendingCompanies)
    .values({
      accountId: input.accountId ?? ACCOUNT_A,
      name: input.name ?? `Pending ${input.slug}`,
      slug: input.slug,
      email: `${input.slug}@example.com`,
      phone: null,
      address: null,
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '12h',
      billingCycle: 'yearly',
      status: input.status ?? 'pending_payment',
      expiresAt: input.expiresAt ?? new Date(Date.now() + 7 * DAY_MS),
    })
    .returning()
  return row
}

async function snapshotWritableState() {
  if (!pglite) throw new Error('PGlite instance is not initialized yet')
  const readAll = async (table: string, orderBy = 'id') =>
    (await pglite.query(`SELECT * FROM ${table} ORDER BY ${orderBy}`)).rows
  return {
    accounts: await readAll('accounts'),
    subscriptionPlans: await readAll('subscription_plans'),
    tenants: await readAll('tenants'),
    accountTenants: await readAll('account_tenants'),
    subscriptions: await readAll('subscriptions'),
    pendingCompanies: await readAll('pending_companies'),
    accountSubscriptionCredits: await readAll('account_subscription_credits'),
    users: await readAll('users'),
    tenantUsage: await readAll('tenant_usage', 'tenant_id'),
    branches: await readAll('branches'),
    activities: await readAll('activities'),
    gatewayTransactions: await readAll('gateway_transactions'),
    paymentDeposits: await readAll('payment_deposits'),
    accountNotifications: await readAll('account_notifications'),
  }
}

async function countRows(table: string) {
  const result = await pglite.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${table}`,
  )
  return Number(result.rows[0]?.count ?? 0)
}

describe('POST /api/account/pending-companies creation gate (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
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
    signInAs(ACCOUNT_A)

    await pglite.exec('TRUNCATE TABLE accounts, tenants, subscription_plans CASCADE')
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '50.000',
      currency: 'KWD',
      fileStorageCapBytes: 5368709120,
      version: 1,
    })
  })

  it.each([
    {
      label: 'trial subscription',
      subscriptionStatus: 'trial' as SubscriptionStatus,
      subscribedPriceYearly: null,
    },
    {
      label: 'credit-built active subscription with isPaid false',
      subscriptionStatus: 'active' as SubscriptionStatus,
      subscribedPriceYearly: '40.000',
    },
  ])(
    'refuses an unpaid trial owner ($label) with 403 COMPANY_UPGRADE_REQUIRED before any insert',
    async ({ subscriptionStatus, subscribedPriceYearly }) => {
      await seedAccount({
        id: ACCOUNT_A,
        email: 'owner@example.com',
        trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
      })
      await seedAccount({ id: ACCOUNT_B, email: 'other@example.com' })
      await seedPending({
        accountId: ACCOUNT_B,
        slug: 'other-account-pending',
      })
      await seedOwnedCompany({
        ownerAccountId: ACCOUNT_A,
        slug: 'unpaid-owned-company',
        subscriptionStatus,
        isPaid: false,
        subscribedPriceYearly,
      })
      await seedCredit({
        accountId: ACCOUNT_A,
        type: 'paid',
        remainingDays: 120,
        originalEnd: new Date(Date.now() + 120 * DAY_MS),
        paidPriceYearly: '40.000',
      })
      const before = await snapshotWritableState()

      const response = await submitPending('blocked-pending-company')

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual(UPGRADE_REQUIRED_BODY)
      expect(await snapshotWritableState()).toEqual(before)
      expect(broadcastAccountChange).not.toHaveBeenCalled()
    },
  )

  it('fails closed with 403 SUBSCRIPTION_UNRESOLVED when an owned company has no subscription row', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'owner@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    const tenantId = await seedTenant({
      slug: 'company-without-subscription',
      ownerAccountId: ACCOUNT_A,
    })
    await seedMembership({
      accountId: ACCOUNT_A,
      tenantId,
      isOwner: true,
      isActive: true,
    })
    const before = await snapshotWritableState()

    const response = await submitPending('unresolved-pending')

    expect(response.status).toBe(403)
    const body = (await response.json()) as { error?: string; code?: string }
    expect(body.code).toBe('SUBSCRIPTION_UNRESOLVED')
    expect(typeof body.error).toBe('string')
    expect(body.error?.length ?? 0).toBeGreaterThan(0)
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('fails closed with 403 SUBSCRIPTION_UNRESOLVED when the plan is unreadable', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'owner@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_A,
      slug: 'paid-owned-company',
      isPaid: true,
      subscribedPriceYearly: '50.000',
    })
    await testDb
      .update(schema.subscriptionPlans)
      .set({ currency: 'USD' })
      .where(eq(schema.subscriptionPlans.code, 'standard'))
    const before = await snapshotWritableState()

    const response = await submitPending('unreadable-plan-pending')

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SUBSCRIPTION_UNRESOLVED' })
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('ignores invitations and inactive owner links when evaluating the pending gate', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'invitee@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedAccount({ id: ACCOUNT_HOST, email: 'host@example.com' })
    const hostTrialA = await seedOwnedCompany({
      ownerAccountId: ACCOUNT_HOST,
      slug: 'host-unpaid-company-a',
      isPaid: false,
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_HOST,
      slug: 'host-unpaid-company-b',
      isPaid: false,
    })
    const hostTrialB = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.slug, 'host-unpaid-company-b'),
    })
    await seedMembership({
      accountId: ACCOUNT_A,
      tenantId: hostTrialA,
      isOwner: false,
      isActive: true,
      role: 'owner',
      invitedBy: ACCOUNT_HOST,
    })
    await seedMembership({
      accountId: ACCOUNT_A,
      tenantId: hostTrialB!.id,
      isOwner: true,
      isActive: false,
      role: 'owner',
      invitedBy: ACCOUNT_HOST,
    })
    const beforeCount = await countRows('pending_companies')

    const response = await submitPending('invited-allowed-pending')

    expect(response.status).toBe(201)
    const body = (await response.json()) as {
      id: string
      slug: string
      status: string
      expiresAt: string
    }
    expect(body).toMatchObject({
      slug: 'invited-allowed-pending',
      status: 'pending_payment',
    })
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: and(
        eq(schema.pendingCompanies.accountId, ACCOUNT_A),
        eq(schema.pendingCompanies.slug, 'invited-allowed-pending'),
      ),
    })
    expect(pending).toMatchObject({
      accountId: ACCOUNT_A,
      status: 'pending_payment',
      billingCycle: 'yearly',
    })
    expect(await countRows('pending_companies')).toBe(beforeCount + 1)
    expect(broadcastAccountChange).toHaveBeenCalledWith(
      ACCOUNT_A,
      'account-site',
      'created',
      body.id,
    )
  })

  it('preserves the 7-day expiry and yearly billing cycle for an allowed paid account', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'paid@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_A,
      slug: 'paid-first-company',
      isPaid: true,
      subscribedPriceYearly: '50.000',
    })
    const tenantCountBefore = await countRows('tenants')
    const subscriptionCountBefore = await countRows('subscriptions')

    const response = await submitPending('yearly-pending-company', {
      billingCycle: 'monthly',
    })
    const body = (await response.json()) as {
      id: string
      name: string
      slug: string
      status: string
      expiresAt: string
    }

    expect(response.status).toBe(201)
    expect(body).toMatchObject({
      slug: 'yearly-pending-company',
      status: 'pending_payment',
    })
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: and(
        eq(schema.pendingCompanies.accountId, ACCOUNT_A),
        eq(schema.pendingCompanies.slug, 'yearly-pending-company'),
      ),
    })
    expect(pending).toMatchObject({
      accountId: ACCOUNT_A,
      status: 'pending_payment',
      billingCycle: 'yearly',
    })
    const expiryDelta = (pending?.expiresAt?.getTime() ?? 0) - Date.now()
    expect(expiryDelta).toBeGreaterThan(7 * DAY_MS - 2 * 60 * 60 * 1000)
    expect(expiryDelta).toBeLessThan(7 * DAY_MS + 2 * 60 * 60 * 1000)
    expect(await countRows('tenants')).toBe(tenantCountBefore)
    expect(await countRows('subscriptions')).toBe(subscriptionCountBefore)
    expect(await countRows('gateway_transactions')).toBe(0)
    expect(await countRows('payment_deposits')).toBe(0)
    expect(broadcastAccountChange).toHaveBeenCalledWith(
      ACCOUNT_A,
      'account-site',
      'created',
      body.id,
    )
  })

  it('refuses a sixth active pending request at the cap of 5 and leaves every row untouched', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'paid@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedAccount({ id: ACCOUNT_B, email: 'other@example.com' })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_A,
      slug: 'paid-cap-company',
      isPaid: true,
      subscribedPriceYearly: '50.000',
    })
    for (let index = 0; index < 5; index += 1) {
      await seedPending({
        accountId: ACCOUNT_A,
        slug: `existing-pending-${index}`,
        status: index === 4 ? 'pending_approval' : 'pending_payment',
        expiresAt: new Date(Date.now() + DAY_MS * (index + 1)),
      })
    }
    await seedPending({
      accountId: ACCOUNT_A,
      slug: 'expired-pending-seed',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
    })
    await seedPending({
      accountId: ACCOUNT_B,
      slug: 'other-account-pending',
    })
    const before = await snapshotWritableState()

    const response = await submitPending('over-cap-pending')

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual(CAP_BODY)
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('counts only active non-expired pending requests toward the cap of 5', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'paid@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_A,
      slug: 'paid-count-company',
      isPaid: true,
      subscribedPriceYearly: '50.000',
    })
    for (let index = 0; index < 4; index += 1) {
      await seedPending({
        accountId: ACCOUNT_A,
        slug: `active-seed-${index}`,
        expiresAt: new Date(Date.now() + DAY_MS),
      })
    }
    await seedPending({
      accountId: ACCOUNT_A,
      slug: 'expired-seed',
      status: 'pending_payment',
      expiresAt: new Date(Date.now() - DAY_MS),
    })
    await seedPending({
      accountId: ACCOUNT_A,
      slug: 'terminal-seed',
      status: 'rejected',
      expiresAt: new Date(Date.now() + DAY_MS),
    })

    const response = await submitPending('fifth-active-pending')

    expect(response.status).toBe(201)
    const body = (await response.json()) as { id: string; slug: string }
    expect(body.slug).toBe('fifth-active-pending')
    const activePendings = await testDb
      .select()
      .from(schema.pendingCompanies)
      .where(eq(schema.pendingCompanies.accountId, ACCOUNT_A))
    const activeCount = activePendings.filter(
      (row) =>
        row.expiresAt.getTime() > Date.now() &&
        !['approved', 'rejected', 'expired'].includes(row.status),
    ).length
    expect(activeCount).toBe(5)
    expect(await countRows('pending_companies')).toBe(7)
  })

  it('keeps reserved and slug-taken refusals ahead of the unpaid-trial gate (A7)', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'owner@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedAccount({ id: ACCOUNT_B, email: 'other@example.com' })
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_A,
      slug: 'gated-owned-company',
      isPaid: false,
    })
    await seedPending({
      accountId: ACCOUNT_B,
      slug: 'pending-reserved-slug',
    })
    const before = await snapshotWritableState()

    const reserved = await submitPending('private')
    expect(reserved.status).toBe(400)
    expect(((await reserved.json()) as { error: string }).error).toMatch(/reserved/i)

    const taken = await submitPending('gated-owned-company')
    expect(taken.status).toBe(400)
    expect(await taken.json()).toEqual({ error: 'Business code is already taken' })

    const pendingReserved = await submitPending('pending-reserved-slug')
    expect(pendingReserved.status).toBe(400)
    expect(await pendingReserved.json()).toEqual({
      error: 'Business code is reserved by a pending company',
    })

    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('preserves the superadmin refusal before the pending gate', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'admin@example.com',
      isSuperAdmin: true,
    })
    const before = await snapshotWritableState()

    const response = await submitPending('superadmin-pending')

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'Super admins cannot create companies. Use a regular account.',
    })
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })
})
