/** @jest-environment node */

/**
 * R2: the points of the loyalty program are computed in exact integers.
 *
 * A point is a count, and a count is never a float:
 *
 * - the earning floored a float product, so a sale whose true product was
 *   exactly 30 points earned 29 (`1 × 0.29 × 100` is `28.999999999999996` in
 *   binary floating point and `29` in decimal);
 * - the reversal floored every return on its own, so three returns of a third
 *   each reversed 3 + 3 + 3 = 9 of the 10 points the sale earned and the
 *   customer kept a point that was never his.
 *
 * The earning is now one exact rational that is floored once, and the
 * reversal is cumulative: the target is the points the WHOLE of what was
 * returned so far takes back, and only the part that the earlier returns did
 * not take is taken now.
 *
 * The redemption was already exact (the rate of a tier carries two decimals,
 * so the first product loses nothing): the test at the end proves it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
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
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = '55555555-5555-4555-8555-555555555555'
const POS_PROFILE_ID = '44444444-4444-4444-8444-444444444401'
const SHIFT_ID = '55555555-5555-4555-8555-555555555501'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'loyalty-points-store',
      tenantName: 'Loyalty Points Store',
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

/**
 * The program of the company and its tiers.
 *
 * The rate of a tier carries two decimals and the collection factor four, the
 * way the columns of the database hold them.
 */
async function seedLoyalty(options: {
  collectionFactor: string
  earnRate: string
  redeemRate?: string
  conversionFactor?: string
  tier?: 'bronze' | 'silver'
}) {
  await db.insert(schema.loyaltyPrograms).values({
    tenantId: TENANT_ID,
    name: 'Rewards',
    conversionFactor: options.conversionFactor ?? '0.0100',
    collectionFactor: options.collectionFactor,
    status: 'active',
  })
  await db.insert(schema.loyaltyTiers).values([
    {
      tenantId: TENANT_ID,
      name: 'Bronze',
      tier: 'bronze',
      minPoints: 0,
      earnRate: options.earnRate,
      redeemRate: options.redeemRate ?? '1.00',
      isActive: true,
    },
    {
      tenantId: TENANT_ID,
      name: 'Silver',
      tier: 'silver',
      minPoints: 100,
      earnRate: options.earnRate,
      redeemRate: options.redeemRate ?? '1.00',
      isActive: true,
    },
  ])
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

/** A sale of one line, paid in cash. */
function saleBody(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [{ itemId: ITEM_ID, name: 'Loyalty Item', quantity: 1, unitPrice: 1 }],
    subtotal: 1,
    discount: 0,
    tax: 0,
    total: 1,
    amountPaid: 1,
    creditAmount: 0,
    paymentMethod: 'cash',
    ...overrides,
  }
}

/** A return of a part of a line of a sale. */
function returnBody(options: {
  returnAgainst: string
  quantity: number
  unitPrice: number
}) {
  const total = -(options.unitPrice * options.quantity)
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Loyalty Item',
        quantity: -Math.abs(options.quantity),
        unitPrice: options.unitPrice,
        total,
      },
    ],
    paymentMethod: 'cash',
    subtotal: total,
    discount: 0,
    tax: 0,
    total,
    amountPaid: 0,
    creditAmount: 0,
    addOverpaymentToCredit: false,
    isReturn: true,
    returnAgainst: options.returnAgainst,
    refundAmount: Math.abs(total),
    refundMethod: 'cash',
  }
}

async function postSale(body: Record<string, unknown>, idempotencyKey: string) {
  return createSale(saleRequest(body, idempotencyKey))
}

/** The rows of the loyalty of the customer, in the order they were written. */
async function loyaltyRows() {
  return db
    .select()
    .from(schema.loyaltyTransactions)
    .where(and(
      eq(schema.loyaltyTransactions.tenantId, TENANT_ID),
      eq(schema.loyaltyTransactions.customerId, CUSTOMER_ID),
    ))
    .orderBy(schema.loyaltyTransactions.createdAt)
}

async function customerPoints() {
  const [customer] = await db
    .select()
    .from(schema.customers)
    .where(eq(schema.customers.id, CUSTOMER_ID))
  return customer.loyaltyPoints
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11).
 *
 * A cash sale needs an open shift of the cashier, and the cash of the sale
 * belongs to the drawer of that shift.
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
    openingAmount: '1000.000',
  })
}

describe('R2: the points of the loyalty program are exact (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Loyalty Points Store',
      slug: 'loyalty-points-store',
      email: 'loyalty-points@example.com',
      currency: 'KWD',
      businessType: 'retail',
    })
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
      loyaltyPoints: 0,
      loyaltyTier: 'bronze',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Loyalty Item',
      sku: 'LOT-1',
      costPrice: '0.500',
      sellingPrice: '1.000',
      trackStock: false,
    })

    await openShiftForCashier()
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = buildSession()

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.payments)
    await db.delete(schema.refunds)
    await db.delete(schema.loyaltyTransactions)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.loyaltyTiers)
    await db.delete(schema.loyaltyPrograms)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db
      .update(schema.customers)
      .set({ balance: '0.000', loyaltyPoints: 0, loyaltyTier: 'bronze' })
      .where(eq(schema.customers.id, CUSTOMER_ID))

    await seedLedger()
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('earns the points the program gives when the float product falls just below an integer', async () => {
    // 1.000 × 0.2900 × 100.00 is exactly 29 points. The float arithmetic read
    // it as 28.999999999999996 and floored it to 28.
    await seedLoyalty({ collectionFactor: '0.2900', earnRate: '100.00' })

    const res = await postSale(saleBody(), 'a1111111-1111-4111-8111-111111111111')
    expect(res.status).toBe(200)

    const rows = await loyaltyRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].type).toBe('earn')
    expect(rows[0].points).toBe(29)
    expect(rows[0].balanceAfter).toBe(29)
    expect(await customerPoints()).toBe(29)
  })

  it('earns the points of a fractional rate, and nothing at all without a factor', async () => {
    await seedLoyalty({ collectionFactor: '1.0000', earnRate: '33.33' })

    const res = await postSale(saleBody(), 'a1111111-1111-4111-8111-111111111112')
    expect(res.status).toBe(200)

    const rows = await loyaltyRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].type).toBe('earn')
    // 1.000 × 1.0000 × 33.33 is 33.33 points: the floor of it is 33.
    expect(rows[0].points).toBe(33)
    const pointsAfterTheFirstSale = await customerPoints()
    expect(pointsAfterTheFirstSale).toBe(33)

    await db.delete(schema.loyaltyTransactions)
    await db.delete(schema.loyaltyPrograms)
    await db.delete(schema.loyaltyTiers)
    await seedLoyalty({ collectionFactor: '0.0000', earnRate: '1.00' })

    const withoutFactor = await postSale(saleBody(), 'a1111111-1111-4111-8111-111111111113')
    expect(withoutFactor.status).toBe(200)

    // A factor of zero earns nothing, and nothing is written for it: the
    // balance of the customer is the one of the sale before it.
    expect(await loyaltyRows()).toHaveLength(0)
    expect(await customerPoints()).toBe(pointsAfterTheFirstSale)
  })

  it('reverses exactly the points the sale earned when three returns of a third come in', async () => {
    // 30.000 × 0.3334 × 1.00 is 10.002 points: the sale earned 10 points.
    await seedLoyalty({ collectionFactor: '0.3334', earnRate: '1.00' })

    const sale = await postSale(
      saleBody({
        cartItems: [{ itemId: ITEM_ID, name: 'Loyalty Item', quantity: 3, unitPrice: 10 }],
        subtotal: 30,
        total: 30,
        amountPaid: 30,
      }),
      'a1111111-1111-4111-8111-111111111114',
    )
    expect(sale.status).toBe(200)
    const saleId = ((await sale.json()) as { id: string }).id
    expect(await customerPoints()).toBe(10)

    // Three returns of a third each: 10.000, 10.000 and 10.000.
    for (const [index, quantity] of [1, 1, 1].entries()) {
      const res = await postSale(
        returnBody({ returnAgainst: saleId, quantity, unitPrice: 10 }),
        `a1111111-1111-4111-8111-11111111111${index}`,
      )
      expect(res.status).toBe(200)
    }

    const rows = await loyaltyRows()
    const reversals = rows.filter((row) => row.type === 'reversal')
    expect(reversals.map((row) => row.points)).toEqual([-3, -3, -4])
    // The sum of the reversals is the whole of the points the sale earned.
    expect(reversals.reduce((sum, row) => sum + Math.abs(row.points), 0)).toBe(10)
    expect(await customerPoints()).toBe(0)
  })

  it('reverses the remainder when a full return follows a partial one', async () => {
    await seedLoyalty({ collectionFactor: '0.3334', earnRate: '1.00' })

    const sale = await postSale(
      saleBody({
        cartItems: [{ itemId: ITEM_ID, name: 'Loyalty Item', quantity: 3, unitPrice: 10 }],
        subtotal: 30,
        total: 30,
        amountPaid: 30,
      }),
      'a1111111-1111-4111-8111-111111111121',
    )
    expect(sale.status).toBe(200)
    const saleId = ((await sale.json()) as { id: string }).id
    expect(await customerPoints()).toBe(10)

    const partial = await postSale(
      returnBody({ returnAgainst: saleId, quantity: 1, unitPrice: 10 }),
      'a1111111-1111-4111-8111-111111111122',
    )
    expect(partial.status).toBe(200)
    expect(await customerPoints()).toBe(7)

    const full = await postSale(
      returnBody({ returnAgainst: saleId, quantity: 2, unitPrice: 10 }),
      'a1111111-1111-4111-8111-111111111123',
    )
    expect(full.status).toBe(200)

    const reversals = (await loyaltyRows()).filter((row) => row.type === 'reversal')
    expect(reversals.map((row) => row.points)).toEqual([-3, -7])
    expect(await customerPoints()).toBe(0)
  })

  it('never reverses more points than the sale earned', async () => {
    await seedLoyalty({ collectionFactor: '0.3334', earnRate: '1.00' })

    const sale = await postSale(
      saleBody({
        cartItems: [{ itemId: ITEM_ID, name: 'Loyalty Item', quantity: 3, unitPrice: 10 }],
        subtotal: 30,
        total: 30,
        amountPaid: 30,
      }),
      'a1111111-1111-4111-8111-111111111131',
    )
    expect(sale.status).toBe(200)
    const saleId = ((await sale.json()) as { id: string }).id

    const full = await postSale(
      returnBody({ returnAgainst: saleId, quantity: 3, unitPrice: 10 }),
      'a1111111-1111-4111-8111-111111111132',
    )
    expect(full.status).toBe(200)

    const reversals = (await loyaltyRows()).filter((row) => row.type === 'reversal')
    expect(reversals).toHaveLength(1)
    expect(reversals[0].points).toBe(-10)
    // The customer is never left with less than zero points.
    expect(await customerPoints()).toBe(0)
  })

  it('floors the exact redemption value at the currency minor unit', async () => {
    // 1 point × 0.35 × 0.0100 is 0.0035 KWD, floored to 0.003 KWD.
    await seedLoyalty({
      collectionFactor: '0.0000',
      earnRate: '1.00',
      redeemRate: '0.35',
      conversionFactor: '0.0100',
    })
    await db
      .update(schema.customers)
      .set({ loyaltyPoints: 1, loyaltyTier: 'silver' })
      .where(eq(schema.customers.id, CUSTOMER_ID))

    const res = await postSale(
      saleBody({
        cartItems: [{ itemId: ITEM_ID, name: 'Loyalty Item', quantity: 1, unitPrice: 1 }],
        subtotal: 1,
        total: 0.997,
        amountPaid: 0.997,
        loyaltyPointsRedeemed: 1,
      }),
      'a1111111-1111-4111-8111-111111111141',
    )
    expect(res.status).toBe(200)

    const [sale] = await db.select().from(schema.sales).where(eq(schema.sales.customerId, CUSTOMER_ID))
    // The discount of the redemption is exactly 0.003 KWD.
    expect(sale.total).toBe('0.997')

    const rows = await loyaltyRows()
    const redemptions = rows.filter((row) => row.type === 'redeem')
    expect(redemptions).toHaveLength(1)
    expect(redemptions[0].points).toBe(-1)
    expect(redemptions[0].balanceAfter).toBe(0)
  })
})
