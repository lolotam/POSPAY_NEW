/** @jest-environment node */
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

import {
  getCurrentPlan,
  getCurrentPlanPrice,
  getFileStorageCapBytes,
  isAcceptableYearlyAmount,
  PlanChangedError,
  STANDARD_PLAN_CODE,
  updatePlan,
} from '@/lib/billing/plan'

const DEFAULT_CAP_BYTES = 5368709120
const ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_DEFAULT_ID = '33333333-3333-4333-8333-333333333331'
const TENANT_OVERRIDE_ID = '33333333-3333-4333-8333-333333333332'
const TENANT_ZERO_OVERRIDE_ID = '33333333-3333-4333-8333-333333333333'

describe('src/lib/billing/plan.ts (PGlite)', () => {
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

    await pglite.exec('BEGIN')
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
    await pglite.exec('COMMIT')

    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: 'hash',
      fullName: 'Plan Owner',
      phone: '+96550000001',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_DEFAULT_ID,
        name: 'Default Cap Co',
        slug: 'default-cap-co',
        email: 'default@example.com',
        primaryOwnerId: ACCOUNT_ID,
        fileStorageCapOverrideBytes: null,
      },
      {
        id: TENANT_OVERRIDE_ID,
        name: 'Custom Cap Co',
        slug: 'custom-cap-co',
        email: 'custom@example.com',
        primaryOwnerId: ACCOUNT_ID,
        fileStorageCapOverrideBytes: 1024 * 1024 * 1024,
      },
      {
        id: TENANT_ZERO_OVERRIDE_ID,
        name: 'Zero Cap Co',
        slug: 'zero-cap-co',
        email: 'zero@example.com',
        primaryOwnerId: ACCOUNT_ID,
        fileStorageCapOverrideBytes: 0,
      },
    ])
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
      .set({
        priceYearly: '50.000',
        currency: 'KWD',
        fileStorageCapBytes: DEFAULT_CAP_BYTES,
        version: 1,
        updatedBy: null,
      })
      .where(eq(schema.subscriptionPlans.code, STANDARD_PLAN_CODE))
  })

  it('getCurrentPlanPrice returns seeded 50.000 KWD and reflects direct DB updates immediately without caching', async () => {
    await expect(getCurrentPlanPrice()).resolves.toEqual({
      amount: '50.000',
      currency: 'KWD',
    })

    await testDb
      .update(schema.subscriptionPlans)
      .set({ priceYearly: '72.125' })
      .where(eq(schema.subscriptionPlans.code, STANDARD_PLAN_CODE))

    await expect(getCurrentPlanPrice()).resolves.toEqual({
      amount: '72.125',
      currency: 'KWD',
    })
  })

  it('updatePlan changes priceYearly, increments version, and records one plan_price_history row', async () => {
    const updated = await updatePlan({
      priceYearly: '55.500',
      changedBy: ADMIN_ID,
      expectedVersion: 1,
    })
    expect(updated.priceYearly).toBe('55.500')
    expect(updated.version).toBe(2)

    const history = await testDb.select().from(schema.planPriceHistory)
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({
      planId: updated.id,
      field: 'price_yearly',
      oldValue: '50.000',
      newValue: '55.500',
      changedBy: ADMIN_ID,
    })
  })

  it('updatePlan writes two history rows when changing both price and cap, and none when values are unchanged', async () => {
    const newCap = 10 * 1024 * 1024 * 1024
    const updated = await updatePlan({
      priceYearly: '65.000',
      fileStorageCapBytes: newCap,
      changedBy: ADMIN_ID,
      expectedVersion: 1,
    })

    expect(updated.priceYearly).toBe('65.000')
    expect(updated.fileStorageCapBytes).toBe(newCap)
    expect(updated.version).toBe(2)

    const historyAfterChange = await testDb.select().from(schema.planPriceHistory)
    expect(historyAfterChange).toHaveLength(2)
    expect(historyAfterChange.map((h) => h.field).sort()).toEqual([
      'file_storage_cap_bytes',
      'price_yearly',
    ])

    const noop = await updatePlan({
      priceYearly: '65.000',
      fileStorageCapBytes: newCap,
      changedBy: ADMIN_ID,
      expectedVersion: 2,
    })
    expect(noop.version).toBe(2)

    const historyAfterNoOp = await testDb.select().from(schema.planPriceHistory)
    expect(historyAfterNoOp).toHaveLength(2)
  })

  it.each([
    { label: 'price 0', input: { priceYearly: 0 } },
    { label: 'price "0.000"', input: { priceYearly: '0.000' } },
    { label: 'negative price', input: { priceYearly: -10 } },
    { label: 'more than 3 decimals', input: { priceYearly: '12.3456' } },
    { label: 'non-numeric price', input: { priceYearly: 'fifty' } },
    { label: 'empty price string', input: { priceYearly: '' } },
    { label: 'NaN price', input: { priceYearly: Number.NaN } },
    { label: 'negative cap', input: { fileStorageCapBytes: -1 } },
    { label: 'non-integer cap', input: { fileStorageCapBytes: 1024.5 } },
  ])('refuses invalid input ($label) and leaves plan and history unchanged', async ({ input }) => {
    await expect(
      updatePlan({ ...input, changedBy: ADMIN_ID, expectedVersion: 1 })
    ).rejects.toThrow()

    await expect(getCurrentPlanPrice()).resolves.toEqual({
      amount: '50.000',
      currency: 'KWD',
    })
    const [plan] = await testDb
      .select()
      .from(schema.subscriptionPlans)
      .where(eq(schema.subscriptionPlans.code, STANDARD_PLAN_CODE))
    expect(plan.fileStorageCapBytes).toBe(DEFAULT_CAP_BYTES)

    const history = await testDb.select().from(schema.planPriceHistory)
    expect(history).toHaveLength(0)
  })

  it('getFileStorageCapBytes returns the plan cap when override is null and the override when set (including 0)', async () => {
    await expect(getFileStorageCapBytes(TENANT_DEFAULT_ID)).resolves.toBe(DEFAULT_CAP_BYTES)
    await expect(getFileStorageCapBytes(TENANT_OVERRIDE_ID)).resolves.toBe(1024 * 1024 * 1024)
    await expect(getFileStorageCapBytes(TENANT_ZERO_OVERRIDE_ID)).resolves.toBe(0)

    const newDefaultCap = 8 * 1024 * 1024 * 1024
    await updatePlan({
      fileStorageCapBytes: newDefaultCap,
      changedBy: ADMIN_ID,
      expectedVersion: 1,
    })

    await expect(getFileStorageCapBytes(TENANT_DEFAULT_ID)).resolves.toBe(newDefaultCap)
    await expect(getFileStorageCapBytes(TENANT_ZERO_OVERRIDE_ID)).resolves.toBe(0)
  })

  it('updatePlan throws PlanChangedError when expectedVersion is stale and leaves plan and history unchanged', async () => {
    await updatePlan({
      priceYearly: '60.000',
      changedBy: ADMIN_ID,
      expectedVersion: 1,
    })

    await expect(
      updatePlan({
        priceYearly: '88.000',
        changedBy: ADMIN_ID,
        expectedVersion: 1,
      })
    ).rejects.toThrow(PlanChangedError)

    await expect(getCurrentPlanPrice()).resolves.toEqual({
      amount: '60.000',
      currency: 'KWD',
    })
    expect(await testDb.select().from(schema.planPriceHistory)).toHaveLength(1)
  })

  describe('isAcceptableYearlyAmount (14-day grace window)', () => {
    it('accepts current price and old price changed 3 days ago, refuses old price changed 20 days ago and random amounts', async () => {
      const plan = await getCurrentPlan()
      const now = new Date('2026-12-05T12:00:00.000Z')
      const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
      const twentyDaysAgo = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)

      await testDb
        .update(schema.subscriptionPlans)
        .set({ priceYearly: '65.125' })
        .where(eq(schema.subscriptionPlans.id, plan.id))

      await testDb.insert(schema.planPriceHistory).values([
        {
          planId: plan.id,
          field: 'price_yearly',
          oldValue: '40.000',
          newValue: '50.125',
          changedBy: ADMIN_ID,
          changedAt: twentyDaysAgo,
        },
        {
          planId: plan.id,
          field: 'price_yearly',
          oldValue: '50.125',
          newValue: '65.125',
          changedBy: ADMIN_ID,
          changedAt: threeDaysAgo,
        },
      ])

      await expect(isAcceptableYearlyAmount('65.125', now)).resolves.toBe(true)
      await expect(isAcceptableYearlyAmount(50.125, now)).resolves.toBe(true)
      await expect(isAcceptableYearlyAmount('40.000', now)).resolves.toBe(false)
      await expect(isAcceptableYearlyAmount('55.000', now)).resolves.toBe(false)
    })
  })
})
