/** @jest-environment node */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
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

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { requireQuota } from '@/lib/db/storage-quota'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ONLY_ID = '22222222-2222-4222-8222-222222222299'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = '55555555-5555-4555-8555-555555555555'
const POS_PROFILE_ID = '66666666-6666-4666-8666-666666666666'
const SHIFT_ID = '77777777-7777-4777-8777-777777777777'
const KEY_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const KEY_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const KEY_3 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3'

function buildSession(overrides: Partial<{ id: string; accountId: string | null }> = {}) {
  return {
    user: {
      id: overrides.id ?? USER_ID,
      accountId: overrides.accountId ?? null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'idem-store',
      tenantName: 'Idem Store',
      businessType: 'auto_service',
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

  await db.insert(schema.accountingSettings).values({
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

function validSaleBody(overrides: Record<string, unknown> = {}) {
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

describe('POST /api/sales idempotency (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Idem Store',
      slug: 'idem-store',
      email: 'store@example.com',
      currency: 'KWD',
      businessType: 'auto_service',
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

    await db.insert(schema.accounts).values({
      id: ACCOUNT_ONLY_ID,
      email: 'account-only@example.com',
      passwordHash: 'hash',
      fullName: 'Account Only User',
      phone: '+96500001111',
    })

    await db.insert(schema.accountTenants).values({
      accountId: ACCOUNT_ONLY_ID,
      tenantId: TENANT_ID,
      role: 'cashier',
      isActive: true,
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
      name: 'Walk-in Customer',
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
      currentStock: '100.000',
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockRequireQuota.mockResolvedValue(null)

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db.delete(schema.refunds)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.stockMovements)
    await db.delete(schema.activityLogs)
    await db.delete(schema.workOrders)
    await db.delete(schema.sales)
    await db.delete(schema.users).where(eq(schema.users.id, ACCOUNT_ONLY_ID))
    await db
      .delete(schema.users)
      .where(eq(schema.users.accountId, ACCOUNT_ONLY_ID))
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '100.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    await seedLedger()
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('preserves a pre-deployment fingerprint before applying restaurant association rules',async()=>{
    const body=validSaleBody()
    const first=await createSale(saleRequest(body,KEY_1))
    expect(first.status).toBe(200)
    const session=buildSession()
    session.user.businessType='restaurant'
    mockAuthWithCompany.mockResolvedValue(session)
    const replay=await createSale(saleRequest(body,KEY_1))
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(await first.json())
    expect((await createSale(saleRequest(body,KEY_2))).status).toBe(400)
  })

  it('creates one sale, one invoice number, and one stock movement set when the same key is sent twice, even if stock drops before replay', async () => {
    const body = validSaleBody()

    const first = await createSale(saleRequest(body, KEY_1))
    expect(first.status).toBe(200)
    expect(first.headers.get('Idempotent-Replay')).toBeNull()
    const firstJson = await first.json()

    // Drain stock to 0 between the initial sale and the replay.
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '0.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const second = await createSale(saleRequest(body, KEY_1))
    expect(second.status).toBe(200)
    expect(second.headers.get('Idempotent-Replay')).toBe('true')
    const secondJson = await second.json()

    expect(secondJson).toEqual(firstJson)

    const allSales = await db.select().from(schema.sales)
    expect(allSales).toHaveLength(1)
    expect(allSales[0].invoiceNo).toBe('INV-000001')

    const movements = await db.select().from(schema.stockMovements)
    expect(movements).toHaveLength(1)
    expect(movements[0].quantity).toBe('2.000')

    const counters = await db.select().from(schema.documentCounters)
    expect(counters).toEqual([{ tenantId: TENANT_ID, series: 'INV', lastValue: BigInt(1) }])
  })

  it('returns 422 and creates no second sale when the same key is reused with a different cart', async () => {
    const first = await createSale(saleRequest(validSaleBody(), KEY_1))
    expect(first.status).toBe(200)

    const changedBody = validSaleBody({
      cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 3, unitPrice: 5 }],
      subtotal: 15,
      total: 15,
      amountPaid: 15,
    })

    const second = await createSale(saleRequest(changedBody, KEY_1))
    expect(second.status).toBe(422)

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    const [counter] = await db.select().from(schema.documentCounters)
    expect(counter.lastValue).toBe(BigInt(1))
  })

  it('processes a return twice with the same key as one RTN sale and one refund row', async () => {
    const origRes = await createSale(saleRequest(validSaleBody(), KEY_1))
    expect(origRes.status).toBe(200)
    const origSale = (await origRes.json()) as { id: string }

    const returnBody = {
      customerId: CUSTOMER_ID,
      warehouseId: WAREHOUSE_ID,
      cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: -1, unitPrice: 5 }],
      paymentMethod: 'cash',
      subtotal: -5,
      discount: 0,
      tax: 0,
      total: -5,
      amountPaid: 0,
      creditAmount: 0,
      isReturn: true,
      returnAgainst: origSale.id,
      refundAmount: 5,
      refundMethod: 'cash',
    }

    const r1 = await createSale(saleRequest(returnBody, KEY_2))
    expect(r1.status).toBe(200)
    const r1Json = await r1.json()

    const r2 = await createSale(saleRequest(returnBody, KEY_2))
    expect(r2.status).toBe(200)
    expect(r2.headers.get('Idempotent-Replay')).toBe('true')
    expect(await r2.json()).toEqual(r1Json)

    const returnSales = await db.select().from(schema.sales).where(eq(schema.sales.isReturn, true))
    expect(returnSales).toHaveLength(1)
    expect(returnSales[0].invoiceNo).toBe('RTN-000001')

    const refundRows = await db.select().from(schema.refunds)
    expect(refundRows).toHaveLength(1)

    const [rtnCounter] = await db
      .select()
      .from(schema.documentCounters)
      .where(eq(schema.documentCounters.series, 'RTN'))
    expect(rtnCounter.lastValue).toBe(BigInt(1))
  })

  it('replays stored sale even after quota is exhausted and accounting settings are removed (K6)', async () => {
    const body = validSaleBody()
    const first = await createSale(saleRequest(body, KEY_1))
    expect(first.status).toBe(200)
    const firstJson = await first.json()

    mockRequireQuota.mockResolvedValue(
      NextResponse.json({ error: 'Storage quota exceeded' }, { status: 403 }),
    )
    await db.delete(schema.accountingSettings)

    const replay = await createSale(saleRequest(body, KEY_1))
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(firstJson)
  })

  it('creates no user and no idempotency key row when an account-id session sends an invalid body with a key (K7)', async () => {
    mockAuthWithCompany.mockResolvedValue(
      buildSession({ id: ACCOUNT_ONLY_ID, accountId: ACCOUNT_ONLY_ID }),
    )

    const res = await createSale(
      saleRequest({ cartItems: [], subtotal: 0, total: 0, paymentMethod: 'cash' }, KEY_3),
    )
    expect(res.status).toBe(400)

    const autoCreatedUsers = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.accountId, ACCOUNT_ONLY_ID))
    expect(autoCreatedUsers).toHaveLength(0)

    const keyRows = await db.select().from(schema.idempotencyKeys)
    expect(keyRows).toHaveLength(0)
  })

  it('creates a sale without Idempotency-Key header (C4)', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const res = await createSale(saleRequest(validSaleBody()))
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.invoiceNo).toBe('INV-000001')
      expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('invoices a work order in the same transaction and rejects a second key with 409 without incrementing the counter (K5)', async () => {
    const [wo] = await db
      .insert(schema.workOrders)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        orderNo: 'WO-0001',
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        status: 'completed',
        subtotal: '10.000',
        taxAmount: '0.000',
        total: '10.000',
      })
      .returning()

    const first = await createSale(saleRequest(validSaleBody({ workOrderId: wo.id }), KEY_1))
    expect(first.status).toBe(200)
    const firstSale = (await first.json()) as { id: string }

    const [updatedWo] = await db
      .select()
      .from(schema.workOrders)
      .where(eq(schema.workOrders.id, wo.id))
    expect(updatedWo.status).toBe('invoiced')
    expect(updatedWo.saleId).toBe(firstSale.id)

    const second = await createSale(saleRequest(validSaleBody({ workOrderId: wo.id }), KEY_2))
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: 'Work order already invoiced' })

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    const [invCounter] = await db
      .select()
      .from(schema.documentCounters)
      .where(eq(schema.documentCounters.series, 'INV'))
    expect(invCounter.lastValue).toBe(BigInt(1))
    expect(
      await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_2)),
    ).toHaveLength(0)
  })
})
