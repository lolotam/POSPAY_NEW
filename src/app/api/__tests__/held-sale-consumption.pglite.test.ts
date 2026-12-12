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

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { POST as createSale } from '@/app/api/sales/route'
import { GET as recallHeldSale, PUT as updateHeldSale } from '@/app/api/held-sales/[id]/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = '55555555-5555-4555-8555-555555555555'
const SECOND_ITEM_ID = '55555555-5555-4555-8555-555555555556'
const ORIG_SALE_ID = '66666666-6666-4666-8666-666666666666'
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
      tenantSlug: 'hold-store',
      tenantName: 'Hold Store',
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

async function seedHeldSale(options: {
  quantity?: number
  expiresAt?: Date
  holdNumber?: string
} = {}) {
  const quantity = options.quantity ?? 2
  const expiresAt = options.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000)
  const [hold] = await db
    .insert(schema.heldSales)
    .values({
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      holdNumber: options.holdNumber ?? 'HOLD-001',
      customerId: CUSTOMER_ID,
      customerName: 'Walk-in Customer',
      warehouseId: WAREHOUSE_ID,
      cartItems: [
        { itemId: ITEM_ID, name: 'Filter', quantity, unitPrice: 5, total: quantity * 5 },
      ],
      subtotal: (quantity * 5).toFixed(3),
      heldBy: USER_ID,
      expiresAt,
    })
    .returning()
  return hold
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

describe('POST /api/sales held-sale consumption (K4, PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Hold Store',
      slug: 'hold-store',
      email: 'hold@example.com',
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
      name: 'Walk-in Customer',
      balance: '0.000',
    })

    await db.insert(schema.items).values([
      {
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Filter',
        sku: 'FLT-1',
        costPrice: '2.000',
        sellingPrice: '5.000',
        trackStock: true,
      },
      {
        id: SECOND_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Gasket',
        sku: 'GSK-1',
        costPrice: '1.000',
        sellingPrice: '3.000',
        trackStock: true,
      },
    ])

    await db.insert(schema.warehouseStock).values([
      {
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: ITEM_ID,
        currentStock: '10.000',
      },
      {
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: SECOND_ITEM_ID,
        currentStock: '10.000',
      },
    ])

    // The cashier opens a shift before the checkout: the cash of the sale
    // belongs to the drawer of that shift.
    await openShiftForCashier()
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.accountingSettings)
    await db.delete(schema.chartOfAccounts)
    await db.delete(schema.fiscalYears)
    await db.delete(schema.heldSales)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.stockMovements)
    await db.delete(schema.activityLogs)
    await db.delete(schema.sales)
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '10.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '10.000' })
      .where(and(eq(schema.warehouseStock.itemId, SECOND_ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    await seedLedger()
  })

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  it('creates the sale and deletes the held sale in the same transaction', async () => {
    const hold = await seedHeldSale({ quantity: 2 })

    const res = await createSale(saleRequest(validSaleBody({ heldSaleId: hold.id, heldSaleRevision: hold.expiresAt.toISOString() }), KEY_1))
    expect(res.status).toBe(200)
    const saleJson = (await res.json()) as { id: string; invoiceNo: string }
    expect(saleJson.invoiceNo).toBe('INV-000001')

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    expect(await db.select().from(schema.heldSales)).toHaveLength(0)
  })

  it('does not block a sale whose stock is reserved only by its own held sale', async () => {
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '5.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const hold = await seedHeldSale({ quantity: 5 })

    const res = await createSale(
      saleRequest(
        validSaleBody({
          heldSaleId: hold.id, heldSaleRevision: hold.expiresAt.toISOString(),
          cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 5, unitPrice: 5 }],
          subtotal: 25,
          total: 25,
          amountPaid: 25,
        }),
        KEY_1,
      ),
    )
    expect(res.status).toBe(200)

    const [stockRow] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))
    expect(stockRow.currentStock).toBe('0.000')
    expect(await db.select().from(schema.heldSales)).toHaveLength(0)
  })

  it('preserves the held sale when checkout fails on insufficient stock for another line', async () => {
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '0.000' })
      .where(and(eq(schema.warehouseStock.itemId, SECOND_ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const hold = await seedHeldSale({ quantity: 2 })

    const failed = await createSale(
      saleRequest(
        validSaleBody({
          heldSaleId: hold.id, heldSaleRevision: hold.expiresAt.toISOString(),
          cartItems: [
            { itemId: ITEM_ID, name: 'Filter', quantity: 2, unitPrice: 5 },
            { itemId: SECOND_ITEM_ID, name: 'Gasket', quantity: 1, unitPrice: 3 },
          ],
          subtotal: 13,
          total: 13,
          amountPaid: 13,
        }),
        KEY_1,
      ),
    )
    expect(failed.status).toBe(400)
    const failedJson = (await failed.json()) as { error: string }
    expect(failedJson.error).toMatch(/Insufficient stock/)

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
    const remainingHolds = await db.select().from(schema.heldSales).where(eq(schema.heldSales.id, hold.id))
    expect(remainingHolds).toHaveLength(1)
  })

  it('replays the stored response with the same key after the held sale was consumed, leaving one sale', async () => {
    const hold = await seedHeldSale({ quantity: 2 })
    const body = validSaleBody({ heldSaleId: hold.id, heldSaleRevision: hold.expiresAt.toISOString() })

    const first = await createSale(saleRequest(body, KEY_1))
    expect(first.status).toBe(200)
    const firstJson = await first.json()

    expect(await db.select().from(schema.heldSales)).toHaveLength(0)

    const replay = await createSale(saleRequest(body, KEY_1))
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(firstJson)

    expect(await db.select().from(schema.sales)).toHaveLength(1)
  })

  it('returns 409 Held sale is no longer available when a second key targets an already-consumed hold', async () => {
    const hold = await seedHeldSale({ quantity: 2 })
    const body = validSaleBody({ heldSaleId: hold.id, heldSaleRevision: hold.expiresAt.toISOString() })

    const first = await createSale(saleRequest(body, KEY_1))
    expect(first.status).toBe(200)

    const second = await createSale(saleRequest(body, KEY_2))
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: 'Held sale is no longer available' })

    expect(await db.select().from(schema.sales)).toHaveLength(1)
    expect(
      await db.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, KEY_2)),
    ).toHaveLength(0)
    const [counter] = await db.select().from(schema.documentCounters)
    expect(counter.lastValue).toBe(BigInt(1))
  })

  it('returns 409 when trying to consume an expired held sale', async () => {
    const expiredHold = await seedHeldSale({
      quantity: 2,
      expiresAt: new Date(Date.now() - 60 * 1000),
    })

    const res = await createSale(saleRequest(validSaleBody({ heldSaleId: expiredHold.id, heldSaleRevision: expiredHold.expiresAt.toISOString() }), KEY_1))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Held sale is no longer available' })

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)
    expect(await db.select().from(schema.heldSales).where(eq(schema.heldSales.id, expiredHold.id))).toHaveLength(1)
  })

  it('rejects heldSaleId combined with returnAgainst as a validation error', async () => {
    const hold = await seedHeldSale({ quantity: 2 })

    const res = await createSale(
      saleRequest(
        validSaleBody({
          heldSaleId: hold.id, heldSaleRevision: hold.expiresAt.toISOString(),
          returnAgainst: ORIG_SALE_ID,
        }),
        KEY_1,
      ),
    )
    expect(res.status).toBe(400)
    const json = (await res.json()) as {
      error: string
      details?: Array<{ field: string; message: string }>
    }
    expect(json.error).toBe('Validation failed')
    expect(json.details).toContainEqual({
      field: 'heldSaleId',
      message: 'A return cannot consume a held sale',
    })

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.heldSales).where(eq(schema.heldSales.id, hold.id))).toHaveLength(1)
  })

  it('consumes two holds on one item sequentially when stock covers both (F5)', async () => {
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '5.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const hold1 = await seedHeldSale({ quantity: 3, holdNumber: 'HOLD-001' })
    const hold2 = await seedHeldSale({ quantity: 2, holdNumber: 'HOLD-002' })

    const res1 = await createSale(
      saleRequest(
        validSaleBody({
          heldSaleId: hold1.id, heldSaleRevision: hold1.expiresAt.toISOString(),
          cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 3, unitPrice: 5 }],
          subtotal: 15,
          total: 15,
          amountPaid: 15,
        }),
        KEY_1,
      ),
    )
    expect(res1.status).toBe(200)

    const res2 = await createSale(
      saleRequest(
        validSaleBody({
          heldSaleId: hold2.id, heldSaleRevision: hold2.expiresAt.toISOString(),
          cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 2, unitPrice: 5 }],
          subtotal: 10,
          total: 10,
          amountPaid: 10,
        }),
        KEY_2,
      ),
    )
    expect(res2.status).toBe(200)

    expect(await db.select().from(schema.sales)).toHaveLength(2)
    expect(await db.select().from(schema.heldSales)).toHaveLength(0)
    const [stockRow] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))
    expect(stockRow.currentStock).toBe('0.000')
  })

  it('updates the recalled hold in place on re-hold and succeeds checkout when stock only covers it (F9)', async () => {
    await db
      .update(schema.warehouseStock)
      .set({ currentStock: '5.000' })
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))

    const hold = await seedHeldSale({ quantity: 3, holdNumber: 'HOLD-001' })

    const recallRes = await recallHeldSale(
      new NextRequest(`http://localhost/api/held-sales/${hold.id}`, { method: 'GET' }),
      { params: Promise.resolve({ id: hold.id }) },
    )
    expect(recallRes.status).toBe(200)
    const recalled = (await recallRes.json()) as { id: string; holdNumber: string }
    expect(recalled.id).toBe(hold.id)

    const reHoldRes = await updateHeldSale(
      new NextRequest(`http://localhost/api/held-sales/${hold.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 5, unitPrice: 5, total: 25 }],
          subtotal: 25,
          customerName: 'Walk-in Customer',
          // R2: the revision of the hold that is updated.
          heldSaleRevision: hold.expiresAt.toISOString(),
        }),
      }),
      { params: Promise.resolve({ id: hold.id }) },
    )
    expect(reHoldRes.status).toBe(200)
    const updatedHold = (await reHoldRes.json()) as {
      id: string
      holdNumber: string
      subtotal: string
      expiresAt: string
      cartItems: Array<{ itemId: string; quantity: number }>
    }
    expect(updatedHold.id).toBe(hold.id)
    expect(updatedHold.holdNumber).toBe('HOLD-001')
    expect(updatedHold.subtotal).toBe('25.000')
    expect(updatedHold.cartItems[0]?.quantity).toBe(5)

    const allHolds = await db.select().from(schema.heldSales)
    expect(allHolds).toHaveLength(1)
    expect(allHolds[0].id).toBe(hold.id)

    const saleRes = await createSale(
      saleRequest(
        validSaleBody({
          // R2: the re-hold renewed the expiry of the hold, so the sale pays the new
          // revision of the hold.
          heldSaleId: hold.id, heldSaleRevision: updatedHold.expiresAt,
          cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 5, unitPrice: 5 }],
          subtotal: 25,
          total: 25,
          amountPaid: 25,
        }),
        KEY_1,
      ),
    )
    expect(saleRes.status).toBe(200)
    expect(await db.select().from(schema.heldSales)).toHaveLength(0)

    const [stockRow] = await db
      .select()
      .from(schema.warehouseStock)
      .where(and(eq(schema.warehouseStock.itemId, ITEM_ID), eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID)))
    expect(stockRow.currentStock).toBe('0.000')
  })

  it('returns 409 Held sale was changed by another cashier when paying with a stale heldSaleRevision after a re-hold (R2)', async () => {
    const hold = await seedHeldSale({ quantity: 2, holdNumber: 'HOLD-001' })
    const staleRevision = hold.expiresAt.toISOString()

    // Another cashier edits and re-holds the same held sale, advancing its expiresAt revision.
    const reHoldRes = await updateHeldSale(
      new NextRequest(`http://localhost/api/held-sales/${hold.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Filter', quantity: 4, unitPrice: 5, total: 20 }],
          subtotal: 20,
          notes: 'Newer re-hold content',
          customerName: 'Walk-in Customer',
          heldSaleRevision: staleRevision,
        }),
      }),
      { params: Promise.resolve({ id: hold.id }) },
    )
    expect(reHoldRes.status).toBe(200)
    const newerHold = (await reHoldRes.json()) as { expiresAt: string }
    expect(newerHold.expiresAt).not.toBe(staleRevision)

    // The first cashier pays the stale copy using the pre-re-hold revision.
    const stalePayRes = await createSale(
      saleRequest(
        validSaleBody({
          heldSaleId: hold.id,
          heldSaleRevision: staleRevision,
        }),
        KEY_1,
      ),
    )
    expect(stalePayRes.status).toBe(409)
    expect(await stalePayRes.json()).toEqual({ error: 'Held sale was changed by another cashier' })

    expect(await db.select().from(schema.sales)).toHaveLength(0)
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(0)

    const [intactHold] = await db
      .select()
      .from(schema.heldSales)
      .where(eq(schema.heldSales.id, hold.id))
    expect(intactHold).toBeDefined()
    expect(intactHold.subtotal).toBe('20.000')
    expect(intactHold.notes).toBe('Newer re-hold content')
    expect((intactHold.cartItems as Array<{ quantity: number }>)[0]?.quantity).toBe(4)
    expect(intactHold.expiresAt.toISOString()).toBe(newerHold.expiresAt)
  })
})
