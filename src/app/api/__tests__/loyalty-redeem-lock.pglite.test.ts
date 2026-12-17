/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let poolLocked = false
const poolWaiters: Array<() => void> = []
let beforeCustomerLockHook: (() => Promise<void>) | null = null

function acquirePoolSlot(): Promise<void> {
  if (!poolLocked) {
    poolLocked = true
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    poolWaiters.push(resolve)
  })
}

function releasePoolSlot() {
  const next = poolWaiters.shift()
  if (next) {
    next()
  } else {
    poolLocked = false
  }
}

function isCustomerForUpdateQuery(queryOrText: string | { text: string }) {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  return /from\s+"customers"[\s\S]*\bfor\s+update\b/i.test(text)
}

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const basePool = pgliteAsPool(pglite)
    return {
      connect: async () => {
        // PGlite is single-session, so serialize pooled checkouts across concurrent withTenant calls.
        await acquirePoolSlot()
        const client = await basePool.connect()
        let released = false
        return {
          query: async (
            queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            values?: unknown[],
          ) => {
            if (beforeCustomerLockHook && isCustomerForUpdateQuery(queryOrText)) {
              const hook = beforeCustomerLockHook
              beforeCustomerLockHook = null
              await hook()
            }
            return client.query(queryOrText, values)
          },
          release: () => {
            client.release()
            if (!released) {
              released = true
              releasePoolSlot()
            }
          },
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => {
        await acquirePoolSlot()
        try {
          const client = await basePool.connect()
          try {
            return await client.query(queryOrText, values)
          } finally {
            client.release()
          }
        } finally {
          releasePoolSlot()
        }
      },
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = '55555555-5555-4555-8555-555555555555'
const KEY_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444401'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'loyalty-lock-store',
      tenantName: 'Loyalty Lock Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

async function seedLedger() {
  const [fy] = await db
    .insert(schema.fiscalYears)
    .values({
      tenantId: TENANT_ID,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    .returning()

  const [receivable, income, cash, payable, advance] = await db
    .insert(schema.chartOfAccounts)
    .values([
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    ])
    .returning()

  await db.insert(schema.accountingSettings).values({
    tenantId: TENANT_ID,
    defaultReceivableAccountId: receivable.id,
    defaultIncomeAccountId: income.id,
    defaultCashAccountId: cash.id,
    defaultPayableAccountId: payable.id,
    defaultAdvanceReceivedAccountId: advance.id,
    currentFiscalYearId: fy.id,
    autoPostSales: true,
  })
}

async function seedLoyalty({
  points = 100,
  tier = 'silver' as 'bronze' | 'silver' | 'gold' | 'platinum',
  conversionFactor = '0.0100',
  collectionFactor = '0',
  silverRedeemRate = '1.00',
  bronzeRedeemRate = '1.00',
} = {}) {
  await db.insert(schema.loyaltyPrograms).values({
    tenantId: TENANT_ID,
    name: 'Rewards',
    minRedemptionPoints: 0,
    conversionFactor,
    collectionFactor,
    status: 'active',
  })
  await db.insert(schema.loyaltyTiers).values([
    {
      tenantId: TENANT_ID,
      name: 'Silver',
      tier: 'silver',
      minPoints: 100,
      earnRate: '1.00',
      redeemRate: silverRedeemRate,
      isActive: true,
    },
    {
      tenantId: TENANT_ID,
      name: 'Bronze',
      tier: 'bronze',
      minPoints: 0,
      earnRate: '1.00',
      redeemRate: bronzeRedeemRate,
      isActive: true,
    },
  ])
  await db
    .update(schema.customers)
    .set({ loyaltyPoints: points, loyaltyTier: tier })
    .where(eq(schema.customers.id, CUSTOMER_ID))
}

function saleRequest(body: Record<string, unknown>, idempotencyKey: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
}

function loyaltySaleBody(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 1, unitPrice: 10 }],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 9,
    amountPaid: 9,
    creditAmount: 0,
    paymentMethod: 'cash',
    loyaltyPointsRedeemed: 100,
    ...overrides,
  }
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11).
 *
 * A cash sale needs an open shift of the cashier, and the cash of the sale
 * belongs to the drawer of that shift. The fixture opens one shift for the
 * cashier, with the register of the branch and a cash opening balance.
 */
async function openShiftForCashier() {
  await db.insert(schema.posProfiles).values({
    id: POS_PROFILE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    warehouseId: WAREHOUSE_ID,
    name: 'Main POS',
    status: 'active',
    allowRateChange: true,
    allowDiscountChange: true,
    maxDiscountPercent: '100',
  })

  await db.insert(schema.posProfileUsers).values({
    tenantId: TENANT_ID,
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    isDefault: true,
  })

  await db.insert(schema.posOpeningEntries).values({
    id: SHIFT_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    entryNumber: 'OPEN-000001',
    posProfileId: POS_PROFILE_ID,
    userId: USER_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingTime: new Date('2026-12-01T08:00:00Z'),
  })

  await db.insert(schema.posOpeningBalances).values({
    tenantId: TENANT_ID,
    openingEntryId: SHIFT_ID,
    paymentMethod: 'cash',
    openingAmount: '100.000',
  })
}

describe('POST /api/sales loyalty redemption under customer lock (F3, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Loyalty Lock Store',
      slug: 'loyalty-lock-store',
      email: 'loyalty-lock@example.com',
      currency: 'KWD',
      businessType: 'retail',
    })
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await db.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })


    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
    })

    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })

    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Loyalty Customer',
      balance: '0.000',
    })

    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Filter',
      sku: 'FLT-1',
      costPrice: '2.000',
      sellingPrice: '10.000',
      trackStock: false,
    })

    // The cashier opens a shift before the sale: the cash of the sale belongs
    // to the drawer of that shift.
    await openShiftForCashier()
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    beforeCustomerLockHook = null
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db.delete(schema.activityLogs)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.loyaltyTransactions)
    await db.delete(schema.sales)
    await db.delete(schema.loyaltyTiers)
    await db.delete(schema.loyaltyPrograms)
    await db
      .update(schema.customers)
      .set({ balance: '0.000', loyaltyPoints: 0, loyaltyTier: 'bronze' })
      .where(eq(schema.customers.id, CUSTOMER_ID))

    await seedLedger()
  })

  afterEach(() => {
    beforeCustomerLockHook = null
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('allows only one of two concurrent 100-point redemptions and rejects the other with Insufficient loyalty points', async () => {
    await seedLoyalty({ points: 100, tier: 'silver', conversionFactor: '0.0100', collectionFactor: '0' })

    const body = loyaltySaleBody({ loyaltyPointsRedeemed: 100, total: 9, amountPaid: 9 })
    const [res1, res2] = await Promise.all([
      createSale(saleRequest(body, KEY_1)),
      createSale(saleRequest(body, KEY_2)),
    ])

    const responses = [res1, res2]
    const successes = responses.filter((r) => r.status >= 200 && r.status < 300)
    const failures = responses.filter((r) => r.status < 200 || r.status >= 300)

    expect(successes).toHaveLength(1)
    expect(failures).toHaveLength(1)
    expect([400, 409]).toContain(failures[0].status)
    expect(await failures[0].json()).toEqual({ error: 'Insufficient loyalty points' })

    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.loyaltyPoints).toBe(0)

    const loyaltyTxns = await db
      .select()
      .from(schema.loyaltyTransactions)
      .where(and(eq(schema.loyaltyTransactions.customerId, CUSTOMER_ID), eq(schema.loyaltyTransactions.type, 'redeem')))
    expect(loyaltyTxns).toHaveLength(1)
    expect(loyaltyTxns[0].points).toBe(-100)
    expect(loyaltyTxns[0].balanceAfter).toBe(0)

    const allSales = await db.select().from(schema.sales)
    expect(allSales).toHaveLength(1)
    expect(allSales[0].subtotal).toBe('10.000')
    expect(allSales[0].total).toBe('9.000')
    expect(loyaltyTxns[0].saleId).toBe(allSales[0].id)

    const [counter] = await db.select().from(schema.documentCounters)
    expect(counter.lastValue).toBe(BigInt(1))
  })

  it('returns 409 Insufficient loyalty points when points drop between pricing and the customer lock', async () => {
    await seedLoyalty({ points: 100, tier: 'silver', conversionFactor: '0.0100' })

    beforeCustomerLockHook = async () => {
      await pglite.query('UPDATE customers SET loyalty_points = $1 WHERE id = $2', [40, CUSTOMER_ID])
    }

    const res = await createSale(saleRequest(loyaltySaleBody({ loyaltyPointsRedeemed: 100, total: 9, amountPaid: 9 }), KEY_1))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Insufficient loyalty points' })

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.loyaltyTransactions)).toHaveLength(0)
    expect(await db.select().from(schema.documentCounters)).toHaveLength(0)
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
  })

  it('returns 409 Loyalty tier changed when tier changes between pricing and the customer lock', async () => {
    await seedLoyalty({
      points: 100,
      tier: 'silver',
      conversionFactor: '0.0100',
      silverRedeemRate: '2.00',
      bronzeRedeemRate: '1.00',
    })

    beforeCustomerLockHook = async () => {
      await pglite.query('UPDATE customers SET loyalty_tier = $1 WHERE id = $2', ['bronze', CUSTOMER_ID])
    }

    // Silver rate 2.00 * 50 pts * 0.0100 = 1.000 KWD discount -> total 9.000
    const res = await createSale(saleRequest(loyaltySaleBody({ loyaltyPointsRedeemed: 50, total: 9, amountPaid: 9 }), KEY_1))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Loyalty tier changed. Please refresh and try again.' })

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.loyaltyTransactions)).toHaveLength(0)
    expect(await db.select().from(schema.documentCounters)).toHaveLength(0)
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
  })

  it('succeeds and deducts exactly the requested points when balance and tier hold under the lock', async () => {
    await seedLoyalty({ points: 100, tier: 'silver', conversionFactor: '0.0100', collectionFactor: '0' })

    // 40 pts * rate 1.00 * 0.0100 = 0.400 KWD discount -> total 9.600
    const res = await createSale(saleRequest(loyaltySaleBody({ loyaltyPointsRedeemed: 40, total: 9.6, amountPaid: 9.6 }), KEY_1))
    expect(res.status).toBe(200)

    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.loyaltyPoints).toBe(60)

    const loyaltyTxns = await db
      .select()
      .from(schema.loyaltyTransactions)
      .where(eq(schema.loyaltyTransactions.customerId, CUSTOMER_ID))
    expect(loyaltyTxns).toHaveLength(1)
    expect(loyaltyTxns[0].type).toBe('redeem')
    expect(loyaltyTxns[0].points).toBe(-40)
    expect(loyaltyTxns[0].balanceAfter).toBe(60)

    const allSales = await db.select().from(schema.sales)
    expect(allSales).toHaveLength(1)
    expect(allSales[0].subtotal).toBe('10.000')
    expect(allSales[0].total).toBe('9.600')
  })
})
