/** @jest-environment node */
import { randomUUID } from 'node:crypto'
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

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

import { POST as upgradePost } from '@/app/api/account/subscriptions/[tenantId]/upgrade/route'
import { accountAuth } from '@/lib/auth/account-auth'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TIER_FREE_ID = '33333333-3333-4333-8333-333333333330'
const TIER_BASIC_ID = '33333333-3333-4333-8333-333333333331'
const TIER_PRO_ID = '33333333-3333-4333-8333-333333333332'
const DAY_MS = 24 * 60 * 60 * 1000
const FAR_FUTURE_END = new Date('2099-12-31T00:00:00.000Z')

type UpgradeBody = {
  amountDue?: number
  noProration?: boolean
  proration?: { daysRemaining: number }
  requiresPayment?: boolean
  amount?: number
  paidFromWallet?: boolean
}

function buildUpgradeRequest(tenantId: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/account/subscriptions/${tenantId}/upgrade`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function callUpgrade(tenantId: string, body: Record<string, unknown>) {
  const res = await upgradePost(buildUpgradeRequest(tenantId, body), {
    params: Promise.resolve({ tenantId }),
  })
  return { status: res.status, body: (await res.json()) as UpgradeBody }
}

async function seedSubscription(input: {
  tierId: string
  periodEnd: Date
}): Promise<{ tenantId: string; subscriptionId: string }> {
  const tenantId = randomUUID()
  const subscriptionId = randomUUID()
  await testDb.insert(schema.tenants).values({
    id: tenantId,
    name: `Upgrade Store ${tenantId}`,
    slug: `upgrade-store-${tenantId}`,
    email: `upgrade-${tenantId}@example.com`,
    primaryOwnerId: ACCOUNT_ID,
  })
  await testDb.insert(schema.subscriptions).values({
    id: subscriptionId,
    tenantId,
    billingAccountId: ACCOUNT_ID,
    tierId: input.tierId,
    status: 'active',
    billingCycle: 'monthly',
    currentPeriodStart: new Date(Date.now() - 5 * DAY_MS),
    currentPeriodEnd: input.periodEnd,
  })
  return { tenantId, subscriptionId }
}

async function readWalletBalance(): Promise<number> {
  const account = await testDb.query.accounts.findFirst({
    where: eq(schema.accounts.id, ACCOUNT_ID),
  })
  return Number(account?.walletBalance)
}

describe('POST /api/account/subscriptions/[tenantId]/upgrade free-plan pricing (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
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
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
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

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'billing@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Billing Owner',
      phone: '+94770000001',
      walletBalance: '100.00',
    })

    await testDb.insert(schema.pricingTiers).values([
      { id: TIER_FREE_ID, name: 'free-test', displayName: 'Free', priceMonthly: '0.00', priceYearly: '0.00' },
      { id: TIER_BASIC_ID, name: 'basic', displayName: 'Basic', priceMonthly: '20.00', priceYearly: '200.00' },
      { id: TIER_PRO_ID, name: 'pro', displayName: 'Pro', priceMonthly: '40.00', priceYearly: '400.00' },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    ;(accountAuth as jest.Mock).mockResolvedValue({ user: { accountId: ACCOUNT_ID } })
    await testDb.delete(schema.creditTransactions)
    await testDb.delete(schema.payhereTransactions)
    await testDb
      .update(schema.accounts)
      .set({ walletBalance: '100.00' })
      .where(eq(schema.accounts.id, ACCOUNT_ID))
  })

  describe.each([
    { scenario: 'free first company running to 2099', periodEnd: FAR_FUTURE_END },
    { scenario: 'free subscription from unused credit with a finite period', periodEnd: new Date(Date.now() + 25 * DAY_MS) },
  ])('$scenario', ({ periodEnd }) => {
    it('preview quotes the full new-tier price with no proration', async () => {
      const { tenantId } = await seedSubscription({ tierId: TIER_FREE_ID, periodEnd })

      const { status, body } = await callUpgrade(tenantId, { newTierId: TIER_PRO_ID, billingCycle: 'monthly', action: 'preview' })

      expect(status).toBe(200)
      expect(body.amountDue).toBe(40)
      expect(body.noProration).toBe(true)
      expect(body.proration).toBeUndefined()
    })

    it('execute requires a card payment of the full price and leaves the wallet and the plan untouched', async () => {
      const { tenantId, subscriptionId } = await seedSubscription({ tierId: TIER_FREE_ID, periodEnd })

      const { status, body } = await callUpgrade(tenantId, { newTierId: TIER_PRO_ID, billingCycle: 'monthly', action: 'execute' })

      expect(status).toBe(200)
      expect(body.requiresPayment).toBe(true)
      expect(body.amount).toBe(40)
      expect(body.paidFromWallet).toBeUndefined()

      expect(await readWalletBalance()).toBe(100)
      const sub = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })
      expect(sub?.tierId).toBe(TIER_FREE_ID)
      const credits = await testDb.select().from(schema.creditTransactions)
      expect(credits).toHaveLength(0)
    })
  })

  describe('paid to paid change', () => {
    it('preview is still prorated over the remaining period', async () => {
      const { tenantId } = await seedSubscription({ tierId: TIER_BASIC_ID, periodEnd: new Date(Date.now() + 25 * DAY_MS) })

      const { status, body } = await callUpgrade(tenantId, { newTierId: TIER_PRO_ID, billingCycle: 'monthly', action: 'preview' })

      expect(status).toBe(200)
      expect(body.noProration).toBeUndefined()
      expect(body.proration?.daysRemaining).toBeGreaterThan(0)
      // Basic -> Pro is a 20.00 difference per cycle, so the prorated amount sits well below the full 40.00
      expect(body.amountDue).toBeGreaterThan(0)
      expect(body.amountDue).toBeLessThan(20)
    })

    it('execute is paid from the wallet, applies the plan and keeps the billing period dates', async () => {
      const { tenantId, subscriptionId } = await seedSubscription({ tierId: TIER_BASIC_ID, periodEnd: new Date(Date.now() + 25 * DAY_MS) })
      const subBefore = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })

      const { status, body } = await callUpgrade(tenantId, { newTierId: TIER_PRO_ID, billingCycle: 'monthly', action: 'execute' })

      expect(status).toBe(200)
      expect(body.paidFromWallet).toBe(true)

      const sub = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })
      expect(sub?.tierId).toBe(TIER_PRO_ID)
      expect(sub?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
      expect(sub?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())
      expect(await readWalletBalance()).toBeLessThan(100)
    })
  })

  // AC2 (owner decision 2026-12-02): switch at renewal
  describe('AC2: yearly to monthly on the same tier is scheduled for renewal', () => {
    type ScheduledUpgradeBody = UpgradeBody & {
      success?: boolean
      scheduledChange?: { billingCycle: string; effectiveAt: string }
      scheduledChangeCancelled?: boolean
    }

    async function seedPaidYearlySubscription(pendingBillingCycle: 'monthly' | 'yearly' | null = null) {
      const periodEnd = new Date(Date.now() + 25 * DAY_MS)
      const { tenantId, subscriptionId } = await seedSubscription({ tierId: TIER_BASIC_ID, periodEnd })
      await testDb
        .update(schema.subscriptions)
        .set({ billingCycle: 'yearly', pendingBillingCycle })
        .where(eq(schema.subscriptions.id, subscriptionId))
      const subBefore = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })
      return { tenantId, subscriptionId, subBefore }
    }

    it('preview returns scheduledChange with currentPeriodEnd and amountDue 0', async () => {
      const { tenantId, subBefore } = await seedPaidYearlySubscription()

      const { status, body } = await callUpgrade(tenantId, {
        newTierId: TIER_BASIC_ID,
        billingCycle: 'monthly',
        action: 'preview',
      })
      const typed = body as ScheduledUpgradeBody

      expect(status).toBe(200)
      expect(typed.amountDue).toBe(0)
      expect(typed.scheduledChange).toEqual({
        billingCycle: 'monthly',
        effectiveAt: subBefore?.currentPeriodEnd?.toISOString(),
      })
    })

    it('execute stores pendingBillingCycle, keeps cycle/tier/period/wallet unchanged, and inserts no credit_transactions row', async () => {
      const { tenantId, subscriptionId, subBefore } = await seedPaidYearlySubscription()
      const creditsBefore = await testDb.select().from(schema.creditTransactions)
      const walletBefore = await readWalletBalance()
      expect(walletBefore).toBeGreaterThan(0)

      const { status, body } = await callUpgrade(tenantId, {
        newTierId: TIER_BASIC_ID,
        billingCycle: 'monthly',
        action: 'execute',
      })
      const typed = body as ScheduledUpgradeBody

      expect(status).toBe(200)
      expect(typed.success).toBe(true)
      expect(typed.scheduledChange).toEqual({
        billingCycle: 'monthly',
        effectiveAt: subBefore?.currentPeriodEnd?.toISOString(),
      })

      const subAfter = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })
      expect(subAfter?.pendingBillingCycle).toBe('monthly')
      expect(subAfter?.billingCycle).toBe('yearly')
      expect(subAfter?.tierId).toBe(TIER_BASIC_ID)
      expect(subAfter?.currentPeriodStart?.toISOString()).toBe(subBefore?.currentPeriodStart?.toISOString())
      expect(subAfter?.currentPeriodEnd?.toISOString()).toBe(subBefore?.currentPeriodEnd?.toISOString())
      expect(await readWalletBalance()).toBe(walletBefore)

      const creditsAfter = await testDb.select().from(schema.creditTransactions)
      expect(creditsAfter).toHaveLength(creditsBefore.length)
    })

    it.each([
      {
        scenario: 'cancels scheduled switch when pendingBillingCycle is set',
        initialPending: 'monthly' as const,
        expectedStatus: 200,
        expectedCancelled: true,
      },
      {
        scenario: 'returns 400 when requesting the current cycle with nothing pending',
        initialPending: null,
        expectedStatus: 400,
        expectedCancelled: undefined,
      },
    ])('$scenario', async ({ initialPending, expectedStatus, expectedCancelled }) => {
      const { tenantId, subscriptionId } = await seedPaidYearlySubscription(initialPending)

      const { status, body } = await callUpgrade(tenantId, {
        newTierId: TIER_BASIC_ID,
        billingCycle: 'yearly',
        action: 'execute',
      })
      const typed = body as ScheduledUpgradeBody

      expect(status).toBe(expectedStatus)
      if (expectedStatus === 200) {
        expect(typed.success).toBe(true)
        expect(typed.scheduledChangeCancelled).toBe(expectedCancelled)
      }

      const subAfter = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })
      expect(subAfter?.pendingBillingCycle).toBeNull()
    })

    it('tier change clears an existing pendingBillingCycle', async () => {
      const { tenantId, subscriptionId } = await seedPaidYearlySubscription('monthly')
      await testDb
        .update(schema.accounts)
        .set({ walletBalance: '500.00' })
        .where(eq(schema.accounts.id, ACCOUNT_ID))

      const { status, body } = await callUpgrade(tenantId, {
        newTierId: TIER_PRO_ID,
        billingCycle: 'yearly',
        action: 'execute',
      })

      expect(status).toBe(200)
      expect(body.paidFromWallet).toBe(true)

      const subAfter = await testDb.query.subscriptions.findFirst({
        where: eq(schema.subscriptions.id, subscriptionId),
      })
      expect(subAfter?.tierId).toBe(TIER_PRO_ID)
      expect(subAfter?.pendingBillingCycle).toBeNull()
    })
  })
})
