/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'

/**
 * 036 T020 (US1/US6, FR-001, P0-6, D-03/D-04) — POST /api/account/companies
 * creation gate, Flow A preservation and fail-closed behavior.
 */

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

type SubscriptionStatus = 'trial' | 'active' | 'past_due' | 'cancelled' | 'locked'
type TenantStatus = 'active' | 'suspended' | 'cancelled' | 'locked'

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_HOST = '33333333-3333-4333-8333-333333333333'
const PLAN_ID = '44444444-4444-4444-8444-444444444444'
const DAY_MS = 86_400_000

const UPGRADE_REQUIRED_BODY = {
  error: 'Your first company must be upgraded before you can start another one.',
  code: 'COMPANY_UPGRADE_REQUIRED',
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

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: jest.fn(async () => []),
  deleteTenantFileKeys: jest.fn(async () => 0),
}))

import { POST as createCompany } from '@/app/api/account/companies/route'
import { accountAuth } from '@/lib/auth/account-auth'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'

function signInAs(accountId: string) {
  ;(accountAuth as unknown as jest.Mock).mockResolvedValue({
    user: { accountId, email: 'owner@example.com' },
  })
}

function companyBody(slug: string) {
  return {
    name: `Company ${slug}`,
    slug,
    businessType: 'retail',
    country: 'KW',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: '12h',
  }
}

function submitCompany(slug: string): Promise<Response> {
  return createCompany(
    new NextRequest('http://localhost/api/account/companies', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(companyBody(slug)),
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
  status?: TenantStatus
  plan?: 'trial' | 'standard'
  lockedAt?: Date | null
  lockedReason?: string | null
}) {
  const id = input.id ?? randomUUID()
  await testDb.insert(schema.tenants).values({
    id,
    name: input.name ?? `Company ${input.slug}`,
    slug: input.slug,
    email: `${input.slug}@example.com`,
    primaryOwnerId: input.ownerAccountId,
    status: input.status ?? 'active',
    plan: input.plan ?? 'trial',
    lockedAt: input.lockedAt ?? null,
    lockedReason: input.lockedReason ?? null,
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
  currentPeriodEnd?: Date | null
  trialEndsAt?: Date | null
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
    currentPeriodEnd:
      input.currentPeriodEnd === undefined
        ? new Date(now + 30 * DAY_MS)
        : input.currentPeriodEnd,
    trialEndsAt:
      input.trialEndsAt === undefined
        ? input.status === 'trial'
          ? new Date(now + 30 * DAY_MS)
          : null
        : input.trialEndsAt,
    priceLockedAt: input.isPaid ? new Date(now) : null,
  })
}

async function seedOwnedCompany(input: {
  ownerAccountId: string
  tenantId?: string
  name?: string
  slug: string
  status?: TenantStatus
  plan?: 'trial' | 'standard'
  lockedAt?: Date | null
  lockedReason?: string | null
  subscriptionStatus?: SubscriptionStatus
  isPaid?: boolean
  subscribedPriceYearly?: string | null
  currentPeriodEnd?: Date | null
}) {
  const tenantId = await seedTenant({
    id: input.tenantId,
    name: input.name,
    slug: input.slug,
    ownerAccountId: input.ownerAccountId,
    status: input.status,
    plan: input.plan ?? (input.isPaid ? 'standard' : 'trial'),
    lockedAt: input.lockedAt,
    lockedReason: input.lockedReason,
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
    status: input.subscriptionStatus ?? (input.isPaid ? 'active' : 'trial'),
    isPaid: input.isPaid ?? false,
    subscribedPriceYearly: input.subscribedPriceYearly,
    currentPeriodEnd: input.currentPeriodEnd,
  })
  return tenantId
}

async function seedPending(input: {
  accountId: string
  slug: string
  status?: 'pending_payment' | 'pending_approval' | 'approved' | 'rejected' | 'expired'
  expiresAt?: Date
}) {
  await testDb.insert(schema.pendingCompanies).values({
    accountId: input.accountId,
    name: `Pending ${input.slug}`,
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
}

async function seedCredit(input: {
  accountId: string
  type: 'trial' | 'paid'
  remainingDays: number
  originalEnd: Date | null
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

async function snapshotTenantBilling(tenantId: string) {
  const tenant = (await pglite.query('SELECT * FROM tenants WHERE id = $1', [tenantId])).rows
  const subscriptions = (
    await pglite.query('SELECT * FROM subscriptions WHERE tenant_id = $1 ORDER BY id', [tenantId])
  ).rows
  const branches = (
    await pglite.query('SELECT * FROM branches WHERE tenant_id = $1 ORDER BY id', [tenantId])
  ).rows
  return { tenant, subscriptions, branches }
}

async function countRows(table: string) {
  const result = await pglite.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${table}`,
  )
  return Number(result.rows[0]?.count ?? 0)
}

describe('POST /api/account/companies creation gate and safeguards (PGlite)', () => {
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
      label: 'trial status',
      subscriptionStatus: 'trial' as SubscriptionStatus,
      subscribedPriceYearly: null,
    },
    {
      label: 'credit-built active status with isPaid false',
      subscriptionStatus: 'active' as SubscriptionStatus,
      subscribedPriceYearly: '40.000',
    },
  ])(
    'refuses a second company for an unpaid owned company ($label) with 403 COMPANY_UPGRADE_REQUIRED and zero writes',
    async ({ subscriptionStatus, subscribedPriceYearly }) => {
      await seedAccount({
        id: ACCOUNT_A,
        email: 'owner@example.com',
        trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
      })
      await seedAccount({ id: ACCOUNT_B, email: 'other@example.com' })
      await seedPending({ accountId: ACCOUNT_B, slug: 'other-account-pending' })
      await seedOwnedCompany({
        ownerAccountId: ACCOUNT_A,
        slug: 'owned-unpaid-company',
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

      const response = await submitCompany('blocked-second-company')

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual(UPGRADE_REQUIRED_BODY)
      expect(await snapshotWritableState()).toEqual(before)
      expect(broadcastAccountChange).not.toHaveBeenCalled()
    },
  )

  it('ignores invitations and inactive owner links and lets the account use its own unused trial (D-04)', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'invitee@example.com' })
    await seedAccount({ id: ACCOUNT_HOST, email: 'host@example.com' })

    const hostPaid = await seedTenant({
      name: 'Host Paid Company',
      slug: 'host-paid-company',
      ownerAccountId: ACCOUNT_HOST,
      plan: 'standard',
    })
    await seedMembership({
      accountId: ACCOUNT_HOST,
      tenantId: hostPaid,
      isOwner: true,
      isActive: true,
    })
    await seedSubscription({
      tenantId: hostPaid,
      billingAccountId: ACCOUNT_HOST,
      status: 'active',
      isPaid: true,
      subscribedPriceYearly: '40.000',
    })
    await seedMembership({
      accountId: ACCOUNT_A,
      tenantId: hostPaid,
      isOwner: false,
      isActive: true,
      role: 'owner',
      invitedBy: ACCOUNT_HOST,
    })

    const hostTrial = await seedTenant({
      name: 'Host Trial Company',
      slug: 'host-trial-company',
      ownerAccountId: ACCOUNT_HOST,
    })
    await seedMembership({
      accountId: ACCOUNT_HOST,
      tenantId: hostTrial,
      isOwner: true,
      isActive: true,
    })
    await seedSubscription({
      tenantId: hostTrial,
      billingAccountId: ACCOUNT_HOST,
      status: 'trial',
      isPaid: false,
    })
    await seedMembership({
      accountId: ACCOUNT_A,
      tenantId: hostTrial,
      isOwner: true,
      isActive: false,
      role: 'owner',
      invitedBy: ACCOUNT_HOST,
    })

    const hostPaidBefore = await snapshotTenantBilling(hostPaid)
    const hostTrialBefore = await snapshotTenantBilling(hostTrial)

    const response = await submitCompany('own-trial-company')
    const body = (await response.json()) as {
      id: string
      slug: string
      isPending: boolean
      creditApplied: unknown
    }

    expect(response.status).toBe(201)
    expect(body).toMatchObject({
      slug: 'own-trial-company',
      isPending: false,
      creditApplied: null,
    })
    expect(await countRows('pending_companies')).toBe(0)

    const tenant = await testDb.query.tenants.findFirst({
      where: eq(schema.tenants.id, body.id),
    })
    expect(tenant).toMatchObject({
      id: body.id,
      slug: 'own-trial-company',
      primaryOwnerId: ACCOUNT_A,
      plan: 'trial',
      status: 'active',
    })
    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, body.id),
    })
    expect(subscription).toMatchObject({
      tenantId: body.id,
      status: 'trial',
      isPaid: false,
      subscribedPriceYearly: null,
    })
    expect(subscription?.trialEndsAt?.getTime()).toBeGreaterThan(
      Date.now() + 27 * DAY_MS,
    )
    const membership = await testDb.query.accountTenants.findFirst({
      where: and(
        eq(schema.accountTenants.accountId, ACCOUNT_A),
        eq(schema.accountTenants.tenantId, body.id),
      ),
    })
    expect(membership).toMatchObject({ isOwner: true, isActive: true })
    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_A),
    })
    expect(account?.trialUsedAt).not.toBeNull()
    expect(await countRows('branches')).toBe(1)
    expect(await countRows('activities')).toBe(1)
    expect(await snapshotTenantBilling(hostPaid)).toEqual(hostPaidBefore)
    expect(await snapshotTenantBilling(hostTrial)).toEqual(hostTrialBefore)
  })

  it('lets an invited-only account with a used trial enter the paid pending flow without borrowing the host state', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'invitee@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedAccount({ id: ACCOUNT_HOST, email: 'host@example.com' })
    const hostTrial = await seedOwnedCompany({
      ownerAccountId: ACCOUNT_HOST,
      slug: 'host-unpaid-company',
      isPaid: false,
    })
    await seedMembership({
      accountId: ACCOUNT_A,
      tenantId: hostTrial,
      isOwner: false,
      isActive: true,
      role: 'owner',
      invitedBy: ACCOUNT_HOST,
    })
    const hostBefore = await snapshotTenantBilling(hostTrial)

    const response = await submitCompany('invited-paid-flow')

    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      slug: 'invited-paid-flow',
      isPending: true,
    })
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: and(
        eq(schema.pendingCompanies.accountId, ACCOUNT_A),
        eq(schema.pendingCompanies.slug, 'invited-paid-flow'),
      ),
    })
    expect(pending).toMatchObject({
      status: 'pending_payment',
      billingCycle: 'yearly',
    })
    expect(await countRows('tenants')).toBe(1)
    expect(await countRows('subscriptions')).toBe(1)
    expect(await snapshotTenantBilling(hostTrial)).toEqual(hostBefore)
  })

  it('keeps a historical paid-expired company untouched and starts a new independent paid flow (D-03)', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'owner@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    const expiredPaidTenant = '10000000-0000-4000-8000-000000000001'
    const oldPeriodEnd = new Date('2026-01-31T00:00:00.000Z')
    await seedOwnedCompany({
      ownerAccountId: ACCOUNT_A,
      tenantId: expiredPaidTenant,
      name: 'Expired Paid Company',
      slug: 'expired-paid-company',
      status: 'locked',
      plan: 'standard',
      lockedAt: oldPeriodEnd,
      lockedReason: 'subscription_expired',
      subscriptionStatus: 'locked',
      isPaid: true,
      subscribedPriceYearly: '40.000',
      currentPeriodEnd: oldPeriodEnd,
    })
    const oldBefore = await snapshotTenantBilling(expiredPaidTenant)

    const response = await submitCompany('new-after-expired')

    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      slug: 'new-after-expired',
      isPending: true,
    })
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: and(
        eq(schema.pendingCompanies.accountId, ACCOUNT_A),
        eq(schema.pendingCompanies.slug, 'new-after-expired'),
      ),
    })
    expect(pending).toMatchObject({
      accountId: ACCOUNT_A,
      slug: 'new-after-expired',
      status: 'pending_payment',
      billingCycle: 'yearly',
    })
    const expiryDelta = (pending?.expiresAt?.getTime() ?? 0) - Date.now()
    expect(expiryDelta).toBeGreaterThan(7 * DAY_MS - 2 * 60 * 60 * 1000)
    expect(expiryDelta).toBeLessThan(7 * DAY_MS + 2 * 60 * 60 * 1000)
    expect(await snapshotTenantBilling(expiredPaidTenant)).toEqual(oldBefore)
    expect(await countRows('tenants')).toBe(1)
    expect(await countRows('subscriptions')).toBe(1)
    expect(await countRows('gateway_transactions')).toBe(0)
    expect(await countRows('payment_deposits')).toBe(0)
  })

  it('preserves the free first-company trial for a fresh account', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'fresh@example.com' })
    const accountBefore = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_A),
    })

    const response = await submitCompany('fresh-trial-company')
    const body = (await response.json()) as { id: string; isPending: boolean }

    expect(response.status).toBe(201)
    expect(body.isPending).toBe(false)
    expect(await countRows('pending_companies')).toBe(0)
    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, body.id),
    })
    expect(subscription).toMatchObject({
      status: 'trial',
      isPaid: false,
      subscribedPriceYearly: null,
      billingCycle: 'yearly',
    })
    expect(subscription?.trialEndsAt?.getTime()).toBeGreaterThan(
      Date.now() + 27 * DAY_MS,
    )
    expect(subscription?.trialEndsAt?.getTime()).toBeLessThan(
      Date.now() + 32 * DAY_MS,
    )
    const accountAfter = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_A),
    })
    expect(accountBefore?.trialUsedAt).toBeNull()
    expect(accountAfter?.trialUsedAt).not.toBeNull()
    expect(await countRows('branches')).toBe(1)
    expect(await countRows('activities')).toBe(1)
    expect(await countRows('gateway_transactions')).toBe(0)
    expect(await countRows('payment_deposits')).toBe(0)
    expect(broadcastAccountChange).toHaveBeenCalledWith(
      ACCOUNT_A,
      'account-site',
      'created',
      body.id,
    )
  })

  it('retains the usable deletion-credit flow and consumes the credit only for the created company', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'credit@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    const accountBefore = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_A),
    })
    await seedCredit({
      accountId: ACCOUNT_A,
      type: 'paid',
      remainingDays: 100,
      originalEnd: new Date(Date.now() + 100 * DAY_MS),
      paidPriceYearly: '40.000',
    })

    const response = await submitCompany('credit-paid-company')
    const body = (await response.json()) as {
      id: string
      isPending: boolean
      creditApplied: { type: string; remainingDays: number } | null
    }

    expect(response.status).toBe(201)
    expect(body.isPending).toBe(false)
    expect(body.creditApplied).toEqual({ type: 'paid', remainingDays: 100 })
    expect(await countRows('pending_companies')).toBe(0)
    const credit = await testDb.query.accountSubscriptionCredits.findFirst({
      where: eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_A),
    })
    expect(credit?.usedAt).not.toBeNull()
    expect(credit?.usedTenantId).toBe(body.id)
    const subscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, body.id),
    })
    expect(subscription).toMatchObject({
      status: 'active',
      isPaid: true,
      subscribedPriceYearly: '40.000',
      billingCycle: 'yearly',
    })
    const account = await testDb.query.accounts.findFirst({
      where: eq(schema.accounts.id, ACCOUNT_A),
    })
    expect(accountBefore?.trialUsedAt).not.toBeNull()
    expect(account?.trialUsedAt?.getTime()).toBe(accountBefore?.trialUsedAt?.getTime())
  })

  it('treats a trial-credit-built company as an unpaid trial and blocks a second company without spending another credit', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'trial-credit@example.com',
      trialUsedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
    await seedCredit({
      accountId: ACCOUNT_A,
      type: 'trial',
      remainingDays: 10,
      originalEnd: new Date(Date.now() + 10 * DAY_MS),
      paidPriceYearly: null,
    })

    const firstResponse = await submitCompany('trial-credit-rebuilt')
    const firstBody = (await firstResponse.json()) as { id: string; isPending: boolean }
    expect(firstResponse.status).toBe(201)
    expect(firstBody.isPending).toBe(false)
    const rebuiltSubscription = await testDb.query.subscriptions.findFirst({
      where: eq(schema.subscriptions.tenantId, firstBody.id),
    })
    expect(rebuiltSubscription).toMatchObject({
      status: 'trial',
      isPaid: false,
      subscribedPriceYearly: null,
    })
    const creditAfterFirst = await testDb.query.accountSubscriptionCredits.findFirst({
      where: eq(schema.accountSubscriptionCredits.accountId, ACCOUNT_A),
    })
    expect(creditAfterFirst?.usedTenantId).toBe(firstBody.id)

    const before = await snapshotWritableState()
    jest.clearAllMocks()
    const secondResponse = await submitCompany('blocked-after-trial-credit')

    expect(secondResponse.status).toBe(403)
    expect(await secondResponse.json()).toEqual(UPGRADE_REQUIRED_BODY)
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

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

    const response = await submitCompany('second-unresolved')

    expect(response.status).toBe(403)
    const body = (await response.json()) as { error?: string; code?: string }
    expect(body.code).toBe('SUBSCRIPTION_UNRESOLVED')
    expect(typeof body.error).toBe('string')
    expect(body.error?.length ?? 0).toBeGreaterThan(0)
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('fails closed with 403 SUBSCRIPTION_UNRESOLVED when the current plan row is missing', async () => {
    await seedAccount({ id: ACCOUNT_A, email: 'fresh@example.com' })
    await pglite.query('DELETE FROM subscription_plans')
    const before = await snapshotWritableState()

    const response = await submitCompany('missing-plan-company')

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SUBSCRIPTION_UNRESOLVED' })
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('fails closed with 403 SUBSCRIPTION_UNRESOLVED when the current plan currency is not KWD', async () => {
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

    const response = await submitCompany('second-unreadable-plan')

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SUBSCRIPTION_UNRESOLVED' })
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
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

    const reserved = await submitCompany('private')
    expect(reserved.status).toBe(400)
    expect(((await reserved.json()) as { error: string }).error).toMatch(/reserved/i)

    const taken = await submitCompany('gated-owned-company')
    expect(taken.status).toBe(400)
    expect(await taken.json()).toEqual({ error: 'Business code is already taken' })

    const pendingReserved = await submitCompany('pending-reserved-slug')
    expect(pendingReserved.status).toBe(400)
    expect(await pendingReserved.json()).toEqual({
      error: 'Business code is reserved by a pending company',
    })

    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })

  it('preserves the superadmin refusal before the upgrade gate', async () => {
    await seedAccount({
      id: ACCOUNT_A,
      email: 'admin@example.com',
      isSuperAdmin: true,
    })
    const before = await snapshotWritableState()

    const response = await submitCompany('superadmin-company')

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'Super admins cannot create companies. Use a regular account.',
    })
    expect(await snapshotWritableState()).toEqual(before)
    expect(broadcastAccountChange).not.toHaveBeenCalled()
  })
})
