/** @jest-environment node */
/**
 * D6 PR 2b - the expected amount of a bank deposit (admin payments screen).
 *
 * A deposit is compared with the prices that were accepted when it was submitted: the
 * price in effect at that moment and any price that was in effect during the 14 days
 * before it. A deposit in another currency never matches, and the price of today is
 * reported next to the expected amount.
 */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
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

import { describeDepositExpectation } from '@/lib/billing/deposit-expectation'
import { getCurrentPlan, getCurrentPlanPrice } from '@/lib/billing/plan'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

const ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const DAY_MS = 24 * 60 * 60 * 1000

describe('src/lib/billing/deposit-expectation.ts (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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
    await testDb.delete(schema.planPriceHistory)
    await testDb
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '60.375', version: 1 })
      .where(eq(schema.subscriptionPlans.code, 'standard'))
  })

  it('matches a deposit written at the price of the day and reports the price of today', async () => {
    const planPrice = await getCurrentPlanPrice()
    const expectation = await describeDepositExpectation({
      amount: '60.375',
      currency: PLATFORM_BILLING_CURRENCY,
      isWalletDeposit: false,
      createdAt: new Date(),
      planPrice,
    })

    expect(expectation.expectedAmount).toBe('60.375')
    expect(expectation.amountMatches).toBe(true)
    expect(expectation.currentPrice).toBe('60.375')
  })

  it('matches a deposit written at the old price within 14 days of a price change', async () => {
    const plan = await getCurrentPlan()
    const now = new Date()

    // The price moved from 50.125 to 60.375 three days ago.
    await testDb.insert(schema.planPriceHistory).values({
      planId: plan.id,
      field: 'price_yearly',
      oldValue: '50.125',
      newValue: '60.375',
      changedBy: ADMIN_ID,
      changedAt: new Date(now.getTime() - 3 * DAY_MS),
    })

    const planPrice = await getCurrentPlanPrice()
    const expectation = await describeDepositExpectation({
      amount: '50.125',
      currency: PLATFORM_BILLING_CURRENCY,
      isWalletDeposit: false,
      // The deposit was written two days ago, after the price change.
      createdAt: new Date(now.getTime() - 2 * DAY_MS),
      planPrice,
    })

    expect(expectation.amountMatches).toBe(true)
    // The expected amount is the price that was in effect when the deposit was written.
    expect(expectation.expectedAmount).toBe('60.375')
    expect(expectation.currentPrice).toBe('60.375')
  })

  it('matches a deposit written before the price change, when the old price was still in effect', async () => {
    const plan = await getCurrentPlan()
    const now = new Date()

    await testDb.insert(schema.planPriceHistory).values({
      planId: plan.id,
      field: 'price_yearly',
      oldValue: '50.125',
      newValue: '60.375',
      changedBy: ADMIN_ID,
      changedAt: new Date(now.getTime() - 3 * DAY_MS),
    })

    const planPrice = await getCurrentPlanPrice()
    const expectation = await describeDepositExpectation({
      amount: '50.125',
      currency: PLATFORM_BILLING_CURRENCY,
      isWalletDeposit: false,
      // The deposit was written four days ago, before the price change.
      createdAt: new Date(now.getTime() - 4 * DAY_MS),
      planPrice,
    })

    expect(expectation.amountMatches).toBe(true)
    expect(expectation.expectedAmount).toBe('50.125')
  })

  it('does not match a deposit written at a price that was out of effect long ago', async () => {
    const plan = await getCurrentPlan()
    const now = new Date()

    await testDb.insert(schema.planPriceHistory).values({
      planId: plan.id,
      field: 'price_yearly',
      oldValue: '40.000',
      newValue: '50.125',
      changedBy: ADMIN_ID,
      changedAt: new Date(now.getTime() - 25 * DAY_MS),
    })

    const planPrice = await getCurrentPlanPrice()
    const expectation = await describeDepositExpectation({
      amount: '40.000',
      currency: PLATFORM_BILLING_CURRENCY,
      isWalletDeposit: false,
      // The deposit was written ten days ago: the old price was out of effect then.
      createdAt: new Date(now.getTime() - 10 * DAY_MS),
      planPrice,
    })

    expect(expectation.amountMatches).toBe(false)
  })

  it('never matches a deposit in another currency', async () => {
    const planPrice = await getCurrentPlanPrice()
    const expectation = await describeDepositExpectation({
      amount: '60.375',
      currency: 'LKR',
      isWalletDeposit: false,
      createdAt: new Date(),
      planPrice,
    })

    expect(expectation.amountMatches).toBe(false)
    // The expected amount is still shown in the platform currency.
    expect(expectation.expectedAmount).toBe('60.375')
  })

  it('has no expected amount for a wallet deposit', async () => {
    const planPrice = await getCurrentPlanPrice()
    const expectation = await describeDepositExpectation({
      amount: '25.000',
      currency: PLATFORM_BILLING_CURRENCY,
      isWalletDeposit: true,
      createdAt: new Date(),
      planPrice,
    })

    expect(expectation.expectedAmount).toBeNull()
    expect(expectation.amountMatches).toBeNull()
    expect(expectation.currentPrice).toBeNull()
  })
})
