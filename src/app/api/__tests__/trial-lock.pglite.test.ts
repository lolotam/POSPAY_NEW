/** @jest-environment node */

/**
 * One free trial per account, and a locked company is never deleted (owner decision
 * of 2026-12-05). A new account's first company runs a one-month trial and locks when
 * it ends; the account cannot start a second trial; the cron keeps locked companies
 * and their data; a super admin reactivates them.
 */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>
let sessionAccountId = ''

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
    rowMode === 'array' ? { rowMode: 'array' } : undefined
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
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({
    user: {
      accountId: sessionAccountId,
      email: 'owner@example.com',
    },
  })),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/files/storage', () => ({
  deleteTenantFiles: jest.fn(),
}))

jest.mock('@/lib/auth/rate-limit', () => ({
  ...jest.requireActual('@/lib/auth/rate-limit'),
  checkRateLimit: jest.fn(async () => ({ limited: false, remaining: 5 })),
  recordRateLimitAttempt: jest.fn(async () => undefined),
}))

// jose ships as ESM only, which Jest cannot require; the register route only uses it
// when an email verification token is supplied.
jest.mock('jose', () => ({
  jwtVerify: jest.fn(async () => ({ payload: {} })),
}))

jest.mock('@/lib/security/internal-secret', () => ({
  ...jest.requireActual('@/lib/security/internal-secret'),
  isValidCronAuthorization: jest.fn(() => true),
}))

jest.mock('@/lib/admin', () => ({
  validateAdminSession: jest.fn(async () => ({ superAdminId: 'bbbbbbbb-0000-4000-8000-000000000001' })),
  withRateLimit: jest.fn(async () => null),
  adminRateLimitKey: jest.fn(() => 'test'),
  STRICT_LIMIT: {},
  adminAudit: { update: jest.fn(), extend: jest.fn() },
}))

import { POST as createCompany } from '@/app/api/account/companies/route'
import { POST as enforceSubscriptions } from '@/app/api/cron/enforce-subscriptions/route'
import { PUT as updateSubscription } from '@/app/api/sys-control/subscriptions/[id]/route'
import { GET as getPreferences } from '@/app/api/account/preferences/route'

const DAY_MS = 24 * 60 * 60 * 1000

let accountCounter = 0

async function createAccount(trialUsedAt: Date | null = null): Promise<string> {
  accountCounter += 1
  const id = `cccccccc-0000-4000-8000-${String(accountCounter).padStart(12, '0')}`
  await testDb.insert(schema.accounts).values({
    id,
    email: `trial${accountCounter}@example.com`,
    passwordHash: '$2b$10$placeholderhashfortestonly0000000000000000000000',
    fullName: `Trial Owner ${accountCounter}`,
    phone: `+9657000${String(accountCounter).padStart(4, '0')}`,
    trialUsedAt,
  })
  return id
}

function buildJsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
    body: JSON.stringify(body),
  })
}

async function createFirstCompany(slug: string) {
  return createCompany(
    buildJsonRequest('http://localhost/api/account/companies', 'POST', {
      name: `Store ${slug}`,
      slug,
      businessType: 'retail',
      country: 'KW',
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '12h',
    })
  )
}

async function loadCompany(slug: string) {
  const tenant = await testDb.query.tenants.findFirst({ where: eq(schema.tenants.slug, slug) })
  const subscription = tenant
    ? await testDb.query.subscriptions.findFirst({ where: eq(schema.subscriptions.tenantId, tenant.id) })
    : undefined
  return { tenant, subscription }
}

async function runCron() {
  const res = await enforceSubscriptions(
    new NextRequest('http://localhost/api/cron/enforce-subscriptions', {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
    })
  )
  expect(res.status).toBe(200)
}

describe('one-month free trial that locks and is never deleted (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('gives a new account a one-month trial and records that the trial is used', async () => {
    sessionAccountId = await createAccount()
    const before = Date.now()

    const res = await createFirstCompany('trial-first')
    expect(res.status).toBe(201)

    const { tenant, subscription } = await loadCompany('trial-first')
    expect(subscription?.status).toBe('trial')
    const trialEnd = subscription?.trialEndsAt?.getTime() ?? 0
    // One calendar month is 28 to 31 days.
    expect(trialEnd - before).toBeGreaterThanOrEqual(28 * DAY_MS - 60_000)
    expect(trialEnd - before).toBeLessThanOrEqual(31 * DAY_MS + 60_000)
    expect(subscription?.currentPeriodEnd?.getTime()).toBe(trialEnd)
    expect(tenant?.plan).toBe('trial')
    expect(tenant?.planExpiresAt).toBeNull()

    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, sessionAccountId) })
    expect(account?.trialUsedAt).not.toBeNull()
  })

  it('refuses a second free trial and creates nothing', async () => {
    sessionAccountId = await createAccount(new Date('2026-11-01T00:00:00Z'))

    const res = await createFirstCompany('trial-second')
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('TRIAL_ALREADY_USED')

    const { tenant } = await loadCompany('trial-second')
    expect(tenant).toBeUndefined()
  })

  it('carries a deleted trial into the new company with its original end, and marks the trial used', async () => {
    sessionAccountId = await createAccount()
    const trialTier = await testDb.query.pricingTiers.findFirst({ where: eq(schema.pricingTiers.name, 'trial') })
    const originalEnd = new Date(Date.now() + 3 * DAY_MS)
    await testDb.insert(schema.accountSubscriptionCredits).values({
      accountId: sessionAccountId,
      tierId: trialTier!.id,
      billingCycle: 'monthly',
      type: 'trial',
      // Rounded up on delete; the original end, not this count, decides the new trial's end.
      remainingDays: 10,
      originalEnd,
    })

    const res = await createFirstCompany('trial-credit')
    expect(res.status).toBe(201)

    const { tenant, subscription } = await loadCompany('trial-credit')
    expect(subscription?.status).toBe('trial')
    // Ends near the original end (3 days), not 10 days from now; the bound allows for the
    // timestamp-without-time-zone round trip through the test driver.
    const left = (subscription?.trialEndsAt?.getTime() ?? 0) - Date.now()
    expect(left).toBeGreaterThan(2 * DAY_MS)
    expect(left).toBeLessThan(4 * DAY_MS)
    expect(tenant?.planExpiresAt).toBeNull()

    const account = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, sessionAccountId) })
    expect(account?.trialUsedAt).not.toBeNull()
  })

  it('refuses a new trial from a trial credit whose original end has passed', async () => {
    sessionAccountId = await createAccount(new Date('2026-11-01T00:00:00Z'))
    const trialTier = await testDb.query.pricingTiers.findFirst({ where: eq(schema.pricingTiers.name, 'trial') })
    await testDb.insert(schema.accountSubscriptionCredits).values({
      accountId: sessionAccountId,
      tierId: trialTier!.id,
      billingCycle: 'monthly',
      type: 'trial',
      remainingDays: 26,
      originalEnd: new Date(Date.now() - 30 * DAY_MS),
    })

    const res = await createFirstCompany('trial-stale-credit')
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('TRIAL_ALREADY_USED')
    expect((await loadCompany('trial-stale-credit')).tenant).toBeUndefined()
  })

  it('sends an account that used its trial and chose a paid plan to the paid path', async () => {
    sessionAccountId = await createAccount(new Date('2026-11-01T00:00:00Z'))
    const paidTier = await testDb.query.pricingTiers.findFirst({ where: eq(schema.pricingTiers.name, 'starter') })

    const res = await createCompany(
      buildJsonRequest('http://localhost/api/account/companies', 'POST', {
        name: 'Paid Replacement',
        slug: 'trial-paid-replacement',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '12h',
        tierId: paidTier!.id,
        billingCycle: 'monthly',
      })
    )
    expect(res.status).toBeLessThan(300)

    expect((await loadCompany('trial-paid-replacement')).tenant).toBeUndefined()
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: eq(schema.pendingCompanies.slug, 'trial-paid-replacement'),
    })
    expect(pending?.accountId).toBe(sessionAccountId)
  })

  it('locks a subscription left past_due after its grace period', async () => {
    sessionAccountId = await createAccount()
    expect((await createFirstCompany('trial-past-due')).status).toBe(201)
    const { subscription } = await loadCompany('trial-past-due')
    await testDb.update(schema.subscriptions)
      .set({ status: 'past_due', trialEndsAt: null, currentPeriodEnd: new Date(Date.now() - 5 * DAY_MS) })
      .where(eq(schema.subscriptions.id, subscription!.id))

    await runCron()

    const state = await loadCompany('trial-past-due')
    expect(state.tenant?.status).toBe('locked')
    expect(state.tenant?.lockedReason).toBe('subscription_expired')
    expect(state.tenant?.deletionScheduledAt).toBeNull()
    expect(state.subscription?.status).toBe('locked')
  })

  it('locks an ended trial without scheduling deletion, and keeps it on later runs', async () => {
    sessionAccountId = await createAccount()
    expect((await createFirstCompany('trial-ended')).status).toBe(201)
    const { tenant, subscription } = await loadCompany('trial-ended')
    await testDb.update(schema.subscriptions)
      .set({ trialEndsAt: new Date(Date.now() - DAY_MS) })
      .where(eq(schema.subscriptions.id, subscription!.id))

    await runCron()

    const locked = await loadCompany('trial-ended')
    expect(locked.tenant?.status).toBe('locked')
    expect(locked.tenant?.lockedReason).toBe('trial_expired')
    expect(locked.tenant?.deletionScheduledAt).toBeNull()
    expect(locked.subscription?.status).toBe('locked')

    // A stale deletion date from before this change must not delete anything either.
    await testDb.update(schema.tenants)
      .set({ deletionScheduledAt: new Date(Date.now() - 30 * DAY_MS), lockedAt: new Date(Date.now() - 30 * DAY_MS) })
      .where(eq(schema.tenants.id, tenant!.id))

    await runCron()

    const kept = await loadCompany('trial-ended')
    expect(kept.tenant?.id).toBe(tenant!.id)
    expect(kept.tenant?.status).toBe('locked')
    expect(kept.subscription?.id).toBe(subscription!.id)
  })

  it('lets a super admin reactivate a locked trial company, and an admin lock schedules no deletion', async () => {
    sessionAccountId = await createAccount()
    expect((await createFirstCompany('trial-admin')).status).toBe(201)
    const { tenant, subscription } = await loadCompany('trial-admin')
    const url = `http://localhost/api/sys-control/subscriptions/${subscription!.id}`
    const params = { params: Promise.resolve({ id: subscription!.id }) }

    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { lock: true }), params)).status).toBe(200)
    let state = await loadCompany('trial-admin')
    expect(state.tenant?.status).toBe('locked')
    expect(state.tenant?.deletionScheduledAt).toBeNull()

    const before = Date.now()
    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { unlock: true }), params)).status).toBe(200)
    state = await loadCompany('trial-admin')
    expect(state.tenant?.id).toBe(tenant!.id)
    expect(state.tenant?.status).toBe('active')
    expect(state.tenant?.lockedReason).toBeNull()
    expect(state.subscription?.status).toBe('active')
    expect(state.subscription?.currentPeriodEnd?.getTime() ?? 0).toBeGreaterThan(before + 27 * DAY_MS)
  })

  it('backfills trial_used_at for accounts that already own a company, and only those', async () => {
    const owner = await createAccount()
    const bystander = await createAccount()
    sessionAccountId = owner
    expect((await createFirstCompany('trial-backfill')).status).toBe(201)
    await testDb.update(schema.accounts).set({ trialUsedAt: null }).where(eq(schema.accounts.id, owner))

    const migration = fs.readFileSync(
      path.join(process.cwd(), 'drizzle', '0132_account_trial_used_at.sql'),
      'utf8'
    )
    const backfill = migration.split('--> statement-breakpoint')[1].trim()
    await pglite.exec(backfill)

    const ownerRow = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, owner) })
    const bystanderRow = await testDb.query.accounts.findFirst({ where: eq(schema.accounts.id, bystander) })
    expect(ownerRow?.trialUsedAt).not.toBeNull()
    expect(bystanderRow?.trialUsedAt).toBeNull()
  })

  it('moves the plan expiry to the new period end when a super admin unlocks or extends', async () => {
    sessionAccountId = await createAccount()
    expect((await createFirstCompany('expiry-admin')).status).toBe(201)
    const { tenant, subscription } = await loadCompany('expiry-admin')
    // A stale expiry in the past is what blocked logins on a reactivated company
    await testDb.update(schema.tenants)
      .set({ planExpiresAt: new Date(Date.now() - 40 * DAY_MS) })
      .where(eq(schema.tenants.id, tenant!.id))
    const url = `http://localhost/api/sys-control/subscriptions/${subscription!.id}`
    const params = { params: Promise.resolve({ id: subscription!.id }) }

    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { lock: true }), params)).status).toBe(200)
    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { unlock: true }), params)).status).toBe(200)
    let state = await loadCompany('expiry-admin')
    expect(state.tenant?.planExpiresAt?.getTime()).toBe(state.subscription?.currentPeriodEnd?.getTime())

    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { adjustMonths: 2 }), params)).status).toBe(200)
    state = await loadCompany('expiry-admin')
    expect(state.tenant?.planExpiresAt?.getTime()).toBe(state.subscription?.currentPeriodEnd?.getTime())
    expect(state.tenant?.planExpiresAt?.getTime() ?? 0).toBeGreaterThan(Date.now() + 50 * DAY_MS)
  })

  it.each([
    { status: 'locked', reason: 'admin_action' },
    { status: 'cancelled', reason: 'subscription_cancelled' },
  ])('setting the status to $status without the lock action locks the company', async ({ status, reason }) => {
    sessionAccountId = await createAccount()
    const slug = `status-${status}`
    expect((await createFirstCompany(slug)).status).toBe(201)
    const { subscription } = await loadCompany(slug)
    const url = `http://localhost/api/sys-control/subscriptions/${subscription!.id}`

    const res = await updateSubscription(
      buildJsonRequest(url, 'PUT', { status }),
      { params: Promise.resolve({ id: subscription!.id }) },
    )
    expect(res.status).toBe(200)

    const state = await loadCompany(slug)
    expect(state.subscription?.status).toBe(status)
    expect(state.tenant?.status).toBe('locked')
    expect(state.tenant?.lockedReason).toBe(reason)
    expect(state.tenant?.deletionScheduledAt).toBeNull()
  })

  it('tells the account screen whether the free trial is used', async () => {
    sessionAccountId = await createAccount()
    expect((await (await getPreferences()).json()).trialUsed).toBe(false)

    expect((await createFirstCompany('prefs-trial')).status).toBe(201)
    expect((await (await getPreferences()).json()).trialUsed).toBe(true)
  })

  it('reactivating a cancelled subscription by extending it unlocks the company', async () => {
    sessionAccountId = await createAccount()
    expect((await createFirstCompany('cancel-extend')).status).toBe(201)
    const { subscription } = await loadCompany('cancel-extend')
    const url = `http://localhost/api/sys-control/subscriptions/${subscription!.id}`
    const params = { params: Promise.resolve({ id: subscription!.id }) }

    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { status: 'cancelled' }), params)).status).toBe(200)
    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { adjustMonths: 1 }), params)).status).toBe(200)

    const state = await loadCompany('cancel-extend')
    expect(state.subscription?.status).toBe('active')
    expect(state.tenant?.status).toBe('active')
    expect(state.tenant?.lockedReason).toBeNull()
    expect(state.tenant?.planExpiresAt?.getTime()).toBe(state.subscription?.currentPeriodEnd?.getTime())
  })

  it('spends a usable credit before asking a trial-used account to pay, whatever tier the form sent', async () => {
    sessionAccountId = await createAccount(new Date('2026-11-01T00:00:00Z'))
    const paidTier = await testDb.query.pricingTiers.findFirst({ where: eq(schema.pricingTiers.name, 'starter') })
    await testDb.insert(schema.accountSubscriptionCredits).values({
      accountId: sessionAccountId,
      tierId: paidTier!.id,
      billingCycle: 'monthly',
      type: 'paid',
      remainingDays: 12,
      originalEnd: new Date(Date.now() + 12 * DAY_MS),
    })
    const prefs = await (await getPreferences()).json()
    expect(prefs.trialUsed).toBe(true)
    expect(prefs.hasUsableCredit).toBe(true)

    const res = await createCompany(
      buildJsonRequest('http://localhost/api/account/companies', 'POST', {
        name: 'Credit Store',
        slug: 'credit-before-pay',
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '12h',
        tierId: paidTier!.id,
        billingCycle: 'monthly',
      })
    )
    expect(res.status).toBe(201)

    const { subscription } = await loadCompany('credit-before-pay')
    expect(subscription?.status).toBe('active')
    const left = (subscription?.currentPeriodEnd?.getTime() ?? 0) - Date.now()
    expect(left).toBeGreaterThan(11 * DAY_MS)
    expect(left).toBeLessThan(13 * DAY_MS)
    const pending = await testDb.query.pendingCompanies.findFirst({
      where: eq(schema.pendingCompanies.slug, 'credit-before-pay'),
    })
    expect(pending).toBeUndefined()
  })

  it('uses an older credit that still carries time when the newest one has expired', async () => {
    sessionAccountId = await createAccount(new Date('2026-11-01T00:00:00Z'))
    const paidTier = await testDb.query.pricingTiers.findFirst({ where: eq(schema.pricingTiers.name, 'starter') })
    await testDb.insert(schema.accountSubscriptionCredits).values({
      accountId: sessionAccountId, tierId: paidTier!.id, billingCycle: 'yearly', type: 'paid',
      remainingDays: 200, originalEnd: new Date(Date.now() + 200 * DAY_MS),
      createdAt: new Date(Date.now() - 10 * DAY_MS),
    })
    await testDb.insert(schema.accountSubscriptionCredits).values({
      accountId: sessionAccountId, tierId: paidTier!.id, billingCycle: 'monthly', type: 'paid',
      remainingDays: 3, originalEnd: new Date(Date.now() - DAY_MS),
    })

    expect((await createFirstCompany('older-credit')).status).toBe(201)
    const { subscription } = await loadCompany('older-credit')
    const left = (subscription?.currentPeriodEnd?.getTime() ?? 0) - Date.now()
    expect(left).toBeGreaterThan(199 * DAY_MS)
    // The period keeps a full yearly length, so prorating counts the days left against a year
    const length = (subscription?.currentPeriodEnd?.getTime() ?? 0) - (subscription?.currentPeriodStart?.getTime() ?? 0)
    expect(length).toBeGreaterThan(360 * DAY_MS)
  })

  it('setting the status back to active reopens a locked company', async () => {
    sessionAccountId = await createAccount()
    expect((await createFirstCompany('status-reopen')).status).toBe(201)
    const { subscription } = await loadCompany('status-reopen')
    const url = `http://localhost/api/sys-control/subscriptions/${subscription!.id}`
    const params = { params: Promise.resolve({ id: subscription!.id }) }

    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { status: 'locked' }), params)).status).toBe(200)
    expect((await updateSubscription(buildJsonRequest(url, 'PUT', { status: 'active' }), params)).status).toBe(200)

    const state = await loadCompany('status-reopen')
    expect(state.subscription?.status).toBe('active')
    expect(state.tenant?.status).toBe('active')
    // Read back and written again through the test driver's timestamp-without-time-zone
    // round trip, so compare within a day rather than to the millisecond
    const drift = Math.abs((state.tenant?.planExpiresAt?.getTime() ?? 0) - (state.subscription?.currentPeriodEnd?.getTime() ?? 0))
    expect(drift).toBeLessThan(DAY_MS)
  })
})
