/** @jest-environment node */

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
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
        (await pool.connect()).query(q, v),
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

import { authWithCompany } from '@/lib/auth'
import * as autoPost from '@/lib/accounting/auto-post'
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
const POS_PROFILE_ID = '66666666-6666-4666-8666-666666666666'
const SHIFT_ID = '77777777-7777-4777-8777-777777777777'
const KEY_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'

let advanceAccountId: string
let settingsId: string

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'rollback-store',
      tenantName: 'Rollback Store',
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

  const [receivable, income, cash, payable, advance, stock, cogs] = await db
    .insert(schema.chartOfAccounts)
    .values([
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Inventory', accountNumber: '1400', rootType: 'asset', accountType: 'stock' },
      { tenantId: TENANT_ID, currency: 'KWD', name: 'Cost of Goods Sold', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
    ])
    .returning()

  advanceAccountId = advance.id

  const [settings] = await db
    .insert(schema.accountingSettings)
    .values({
      tenantId: TENANT_ID,
      defaultReceivableAccountId: receivable.id,
      defaultIncomeAccountId: income.id,
      defaultCashAccountId: cash.id,
      defaultPayableAccountId: payable.id,
      defaultAdvanceReceivedAccountId: advance.id,
      defaultStockAccountId: stock.id,
      defaultCOGSAccountId: cogs.id,
      currentFiscalYearId: fy.id,
      autoPostSales: true,
    })
    .returning()

  settingsId = settings.id
}

function saleRequest(body: Record<string, unknown>, idempotencyKey?: string): NextRequest {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = idempotencyKey
  }
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function saleBody(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WAREHOUSE_ID,
    cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 2, unitPrice: 5 }],
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    amountPaid: 10,
    creditAmount: 0,
    paymentMethod: 'cash',
    ...overrides,
  }
}

async function expectNoResidualState(fetchMock: jest.Mock) {
  await Promise.resolve()
  await Promise.resolve()
  expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
  expect(await db.select().from(schema.sales)).toHaveLength(0)
  expect(await db.select().from(schema.saleItems)).toHaveLength(0)
  expect(await db.select().from(schema.payments)).toHaveLength(0)
  expect(await db.select().from(schema.stockMovements)).toHaveLength(0)
  expect(await db.select().from(schema.glEntries)).toHaveLength(0)
  expect(await db.select().from(schema.documentCounters)).toHaveLength(0)
  expect(await db.select().from(schema.activityLogs)).toHaveLength(0)
  expect(fetchMock).not.toHaveBeenCalled()
}

describe('POST /api/sales rollback and deferred effects (PGlite)', () => {
  const originalFetch = globalThis.fetch
  let fetchMock: jest.Mock

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Rollback Store',
      slug: 'rollback-store',
      email: 'rollback@example.com',
      currency: 'KWD',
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

    // Owner decision A (2026-12-11): a sale that takes cash needs an open
    // shift of the cashier. The fixture opens one for the cashier of these
    // tests, with the register and the stock location of the branch, and
    // the assignment of the cashier on that register.
    await db.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main POS',
      warehouseId: WAREHOUSE_ID,
    })
    await db.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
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
    })

    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Customer',
      balance: '0.000',
    })

    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Filter',
      sku: 'FLT-1',
      costPrice: '2.000',
      sellingPrice: '5.000',
      trackStock: true,
    })

    await db.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WAREHOUSE_ID,
      itemId: ITEM_ID,
      currentStock: '10.000',
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    globalThis.__broadcastProcessor = undefined
    fetchMock = jest.fn(async () => ({ ok: true }))
    globalThis.fetch = fetchMock as unknown as typeof fetch
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.stockMovements)
    await db.delete(schema.activityLogs)
    await db.delete(schema.sales)
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '10.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    await seedLedger()
  })

  afterEach(() => {
    globalThis.__broadcastProcessor = undefined
    globalThis.fetch = originalFetch
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('rolls back key, sale, counter, activity log, and broadcasts on insufficient stock, then succeeds on retry with the same key', async () => {
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '1.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const body = saleBody()
    const failed = await createSale(saleRequest(body, KEY_1))
    expect(failed.status).toBe(400)
    const failedJson = (await failed.json()) as { error: string }
    expect(failedJson.error).toMatch(/Insufficient stock/)

    await expectNoResidualState(fetchMock)

    // Replenish stock and retry with the same key.
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '10.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const retried = await createSale(saleRequest(body, KEY_1))
    expect(retried.status).toBe(200)
    expect(retried.headers.get('Idempotent-Replay')).toBeNull()
    expect((await retried.json()).invoiceNo).toBe('INV-000001')

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    expect(
      await db.select().from(schema.activityLogs).where(eq(schema.activityLogs.entityType, 'sale')),
    ).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalled()
  })

  it('rolls back everything on missing advance account for overpayment, then succeeds on retry with the same key', async () => {
    await db
      .update(schema.accountingSettings)
      .set({ defaultAdvanceReceivedAccountId: null })
      .where(eq(schema.accountingSettings.id, settingsId))

    const overpaymentBody = saleBody({
      amountPaid: 15,
      addOverpaymentToCredit: true,
    })

    const failed = await createSale(saleRequest(overpaymentBody, KEY_2))
    expect(failed.status).toBe(400)
    const failedJson = (await failed.json()) as { error: string; code?: string }
    expect(failedJson.code).toBe('GL_ACCOUNTS_MISSING')
    expect(failedJson.error).toMatch(/Customer Advances/)

    await expectNoResidualState(fetchMock)

    await db
      .update(schema.accountingSettings)
      .set({ defaultAdvanceReceivedAccountId: advanceAccountId })
      .where(eq(schema.accountingSettings.id, settingsId))

    const retried = await createSale(saleRequest(overpaymentBody, KEY_2))
    expect(retried.status).toBe(200)
    expect(await db.select().from(schema.sales)).toHaveLength(1)
    expect(
      await db.select().from(schema.activityLogs).where(eq(schema.activityLogs.entityType, 'sale')),
    ).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalled()
  })

  it('leaves no residual writes, counter increment, activity rows, or broadcasts on error without an Idempotency-Key', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await db
        .update(schema.warehouseStock)
        .set({ currentStock: '0.000' })
        .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

      const res = await createSale(saleRequest(saleBody()))
      expect(res.status).toBe(400)

      await expectNoResidualState(fetchMock)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('discards all broadcasts and rolls back all activity and GL rows when a failure is forced after GL posting (K3)', async () => {
    const realPostSaleToGL = autoPost.postSaleToGL
    const glSpy = jest.spyOn(autoPost, 'postSaleToGL').mockImplementationOnce(async (...args) => {
      await realPostSaleToGL(...args)
      throw new Error('Forced failure after GL posting')
    })

    try {
      const res = await createSale(saleRequest(saleBody(), KEY_1))
      expect(res.status).toBe(500)

      await expectNoResidualState(fetchMock)
    } finally {
      glSpy.mockRestore()
    }
  })
})
