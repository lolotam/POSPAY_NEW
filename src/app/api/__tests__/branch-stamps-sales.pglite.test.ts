/** @jest-environment node */

/**
 * Station 1.8 dispatch 2 (commit 283483b):
 * Branch stamps and guards across shifts, sales, returns, payments, idempotency,
 * shift close, and held sales against an in-process PGlite database with RLS.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as openPosShift } from '@/app/api/pos-opening-entries/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { POST as createHeldSale } from '@/app/api/held-sales/route'
import { PUT as updateHeldSale } from '@/app/api/held-sales/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_1 = '22222222-2222-4222-8222-222222222221'
const USER_2 = '22222222-2222-4222-8222-222222222222'
const USER_3 = '22222222-2222-4222-8222-222222222223'
const COST_CENTER_ID = '33333333-3333-4333-8333-333333333331'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444441'
const ITEM_ID = '55555555-5555-4555-8555-555555555551'

const ACT_DEFAULT = 'aaaa1111-1111-4111-8111-111111111111'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'

const WH_A = 'cccc1111-1111-4111-8111-111111111111'
const WH_B1 = 'cccc2222-2222-4222-8222-222222222221'
const WH_B2 = 'cccc2222-2222-4222-8222-222222222222'

const PROFILE_A = 'dddd1111-1111-4111-8111-111111111111'
const PROFILE_B1 = 'dddd2222-2222-4222-8222-222222222221'
const PROFILE_B2 = 'dddd2222-2222-4222-8222-222222222222'

function buildSession(userId: string, role: 'owner' | 'manager' | 'cashier' = 'owner') {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@example.com`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'sales-branch-test',
      tenantName: 'Sales Branch Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function makeRequest(
  url: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function useActor(userId: string, role: 'owner' | 'manager' | 'cashier' = 'owner') {
  mockAuthWithCompany.mockResolvedValue(buildSession(userId, role))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

async function seedBaseline() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.refunds)
    await tx.delete(schema.payments)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.sales)
    await tx.delete(schema.heldSales)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfilePaymentMethods)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.activityLogs)

    await tx.insert(schema.activities).values({
      id: ACT_DEFAULT,
      tenantId: TENANT_ID,
      name: 'Main Retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A,
        tenantId: TENANT_ID,
        activityId: ACT_DEFAULT,
        name: 'Branch A (Default)',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B,
        tenantId: TENANT_ID,
        activityId: ACT_DEFAULT,
        name: 'Branch B',
        code: 'BR-B',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      {
        id: WH_A,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        name: 'Warehouse A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_B1,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'Warehouse B1',
        code: 'WH-B1',
        isDefault: false,
        isActive: true,
      },
      {
        id: WH_B2,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'Warehouse B2',
        code: 'WH-B2',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.posProfiles).values([
      {
        id: PROFILE_A,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        name: 'Register A',
        code: 'REG-A',
        warehouseId: WH_A,
        costCenterId: COST_CENTER_ID,
        status: 'active',
        isDefault: true,
      },
      {
        id: PROFILE_B1,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'Register B1',
        code: 'REG-B1',
        warehouseId: WH_B1,
        costCenterId: COST_CENTER_ID,
        status: 'active',
        isDefault: false,
      },
      {
        id: PROFILE_B2,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'Register B2',
        code: 'REG-B2',
        warehouseId: WH_B2,
        costCenterId: COST_CENTER_ID,
        status: 'active',
        isDefault: false,
      },
    ])

    await tx.insert(schema.posProfileUsers).values([
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_1, isDefault: true },
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_2, isDefault: false },
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_3, isDefault: false },
      { tenantId: TENANT_ID, posProfileId: PROFILE_B1, userId: USER_1, isDefault: false },
      { tenantId: TENANT_ID, posProfileId: PROFILE_B1, userId: USER_2, isDefault: true },
      { tenantId: TENANT_ID, posProfileId: PROFILE_B2, userId: USER_1, isDefault: false },
    ])

    await tx.insert(schema.warehouseStock).values([
      { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_ID, currentStock: '20', minStock: '0' },
      { tenantId: TENANT_ID, warehouseId: WH_B1, itemId: ITEM_ID, currentStock: '20', minStock: '0' },
      { tenantId: TENANT_ID, warehouseId: WH_B2, itemId: ITEM_ID, currentStock: '20', minStock: '0' },
    ])
  })
}

async function openShiftViaApi(posProfileId: string, openingCash = 100) {
  const res = await openPosShift(
    makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
      posProfileId,
      openingBalances: [{ paymentMethod: 'cash', amount: openingCash }],
    })
  )
  expect(res.status).toBe(200)
  return (await res.json()) as { id: string; branchId: string | null; warehouseId: string }
}

function buildSalePayload(overrides: Record<string, unknown> = {}) {
  return {
    customerId: CUSTOMER_ID,
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Brake Pad',
        quantity: 2,
        unitPrice: 10,
        discount: 0,
      },
    ],
    paymentMethod: 'cash',
    subtotal: 20,
    discount: 0,
    tax: 0,
    total: 20,
    amountPaid: 20,
    ...overrides,
  }
}

describe('Station 1.8 dispatch 2: branch stamps on shifts, sales, returns, payments, holds (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Sales Branch Test',
        slug: 'sales-branch-test',
        email: 'owner@example.com',
        businessType: 'retail',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values([
        {
          id: USER_1,
          tenantId: TENANT_ID,
          email: 'owner@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Owner One',
          role: 'owner',
        },
        {
          id: USER_2,
          tenantId: TENANT_ID,
          email: 'cashier@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Cashier Two',
          role: 'cashier',
        },
        {
          id: USER_3,
          tenantId: TENANT_ID,
          email: 'cashier3@example.com',
          passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
          fullName: 'Cashier Three',
          role: 'cashier',
        },
      ])

      await tx.insert(schema.costCenters).values({
        id: COST_CENTER_ID,
        tenantId: TENANT_ID,
        name: 'Main Cost Center',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Walk-in Customer',
      })

      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Brake Pad',
        trackStock: true,
        costPrice: '5.000',
        sellingPrice: '10.000',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    useActor(USER_1, 'owner')
    await seedBaseline()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 1. SHIFTS (OPEN & CLOSE) ====================

  describe('1. Shift open and close branch stamping', () => {
    it('shift open stamps pos_opening_entries with the register branch', async () => {
      const opening = await openShiftViaApi(PROFILE_B1)
      expect(opening.branchId).toBe(BRANCH_B)

      const [row] = await withoutTenant((tx) =>
        tx.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, opening.id))
      )
      expect(row.branchId).toBe(BRANCH_B)
      expect(row.warehouseId).toBe(WH_B1)
    })

    it('refuses a shift on a register whose stock location sits on another branch (BRANCH_MISMATCH)', async () => {
      // Station 1.8: the branch of a register and the branch of its stock
      // location are NOT NULL, so the double-NULL case of the expansion
      // release is unreachable. What is left is the disagreement: a register
      // on one branch with its stock location on another one cannot open a
      // shift, and no shift is written.
      const mismatchedWhId = 'cccc9999-9999-4999-8999-999999999991'
      const mismatchedProfileId = 'dddd9999-9999-4999-8999-999999999991'

      await withoutTenant(async (tx) => {
        await tx.insert(schema.warehouses).values({
          id: mismatchedWhId,
          tenantId: TENANT_ID,
          branchId: BRANCH_B,
          name: 'Mismatched WH',
          code: 'WH-MIS',
          isDefault: false,
          isActive: true,
        })
        await tx.insert(schema.posProfiles).values({
          id: mismatchedProfileId,
          tenantId: TENANT_ID,
          branchId: BRANCH_A,
          name: 'Mismatched Register',
          code: 'REG-MIS',
          warehouseId: mismatchedWhId,
          costCenterId: COST_CENTER_ID,
          status: 'active',
          isDefault: false,
        })
        await tx.insert(schema.posProfileUsers).values({
          tenantId: TENANT_ID,
          posProfileId: mismatchedProfileId,
          userId: USER_1,
          isDefault: false,
        })
      })

      const res = await openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
          posProfileId: mismatchedProfileId,
          openingBalances: [{ paymentMethod: 'cash', amount: 100 }],
        })
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })

      const openings = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.posOpeningEntries)
          .where(eq(schema.posOpeningEntries.posProfileId, mismatchedProfileId))
      )
      expect(openings).toHaveLength(0)
    })


    it('shift close stamps pos_closing_entries from opening and refuses closing with another profile (409)', async () => {
      const opening = await openShiftViaApi(PROFILE_B1, 50)

      const wrongProfileClose = await closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
          posProfileId: PROFILE_A,
          actualAmounts: [{ paymentMethod: 'cash', amount: 50 }],
        }),
        idParams(opening.id)
      )
      expect(wrongProfileClose.status).toBe(409)
      const wrongBody = (await wrongProfileClose.json()) as { reason?: string }
      expect(wrongBody.reason).toBe('PROFILE_MISMATCH')

      const closingBefore = await withoutTenant((tx) =>
        tx.select().from(schema.posClosingEntries).where(eq(schema.posClosingEntries.openingEntryId, opening.id))
      )
      expect(closingBefore).toHaveLength(0)

      const okClose = await closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
          posProfileId: PROFILE_B1,
          actualAmounts: [{ paymentMethod: 'cash', amount: 50 }],
        }),
        idParams(opening.id)
      )
      expect(okClose.status).toBe(200)

      const [closingRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posClosingEntries).where(eq(schema.posClosingEntries.openingEntryId, opening.id))
      )
      expect(closingRow.branchId).toBe(BRANCH_B)

      const [openingRow] = await withoutTenant((tx) =>
        tx.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, opening.id))
      )
      expect(openingRow.status).toBe('closed')
    })
  })

  // ==================== 2. SALES & SHIFT GUARDS ====================

  describe('2. POST /api/sales stamping, shift guards, and idempotency', () => {
    it('stamps sale, payment, stock movement, and idempotency key with shift branch and ignores client branchId', async () => {
      const opening = await openShiftViaApi(PROFILE_B1)
      const idemKey = crypto.randomUUID()

      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({
            posOpeningEntryId: opening.id,
            warehouseId: WH_B1,
            branchId: BRANCH_A, // spoofed client branchId must be ignored
          }),
          { 'Idempotency-Key': idemKey }
        )
      )
      expect(res.status).toBe(200)
      const sale = (await res.json()) as { id: string; branchId: string | null }
      expect(sale.branchId).toBe(BRANCH_B)

      const [saleRow] = await withoutTenant((tx) =>
        tx.select().from(schema.sales).where(eq(schema.sales.id, sale.id))
      )
      const paymentRows = await withoutTenant((tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, sale.id))
      )
      const movementRows = await withoutTenant((tx) =>
        tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.referenceId, sale.id))
      )
      const [idemRow] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.idempotencyKeys)
          .where(and(eq(schema.idempotencyKeys.tenantId, TENANT_ID), eq(schema.idempotencyKeys.key, idemKey)))
      )

      expect(saleRow.branchId).toBe(BRANCH_B)
      expect(paymentRows).toHaveLength(1)
      expect(paymentRows[0].branchId).toBe(BRANCH_B)
      expect(movementRows).toHaveLength(1)
      expect(movementRows[0].branchId).toBe(BRANCH_B)
      expect(idemRow.branchId).toBe(BRANCH_B)
    })

    it.each([
      {
        name: 'different warehouseId on same branch returns 409 WAREHOUSE_MISMATCH',
        setup: async () => {
          const opening = await openShiftViaApi(PROFILE_B1)
          return {
            actor: USER_1,
            role: 'owner' as const,
            payload: buildSalePayload({ posOpeningEntryId: opening.id, warehouseId: WH_B2 }),
          }
        },
        expectedStatus: 409,
        expectedReason: 'WAREHOUSE_MISMATCH',
      },
      {
        name: 'closed shift returns 409 SHIFT_NOT_OPEN',
        setup: async () => {
          const opening = await openShiftViaApi(PROFILE_B1, 50)
          const closeRes = await closePosShift(
            makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
              posProfileId: PROFILE_B1,
              actualAmounts: [{ paymentMethod: 'cash', amount: 50 }],
            }),
            idParams(opening.id)
          )
          expect(closeRes.status).toBe(200)
          return {
            actor: USER_1,
            role: 'owner' as const,
            payload: buildSalePayload({ posOpeningEntryId: opening.id, warehouseId: WH_B1 }),
          }
        },
        expectedStatus: 409,
        expectedReason: 'SHIFT_NOT_OPEN',
      },
      {
        name: 'another cashier shift returns 403 CASHIER_NOT_OWNER',
        setup: async () => {
          const opening = await openShiftViaApi(PROFILE_B1)
          return {
            actor: USER_2,
            role: 'cashier' as const,
            payload: buildSalePayload({ posOpeningEntryId: opening.id, warehouseId: WH_B1 }),
          }
        },
        expectedStatus: 403,
        expectedReason: 'CASHIER_NOT_OWNER',
      },
    ])('$name and writes nothing', async ({ setup, expectedStatus, expectedReason }) => {
      const { actor, role, payload } = await setup()
      useActor(actor, role)

      const idemKey = crypto.randomUUID()
      const res = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', payload, { 'Idempotency-Key': idemKey })
      )
      expect(res.status).toBe(expectedStatus)
      const body = (await res.json()) as { reason?: string }
      expect(body.reason).toBe(expectedReason)

      const [salesRows, paymentRows, movementRows, idemRows, stockRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID)),
          tx.select().from(schema.payments).where(eq(schema.payments.tenantId, TENANT_ID)),
          tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID)),
          tx.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.tenantId, TENANT_ID)),
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_B1)),
        ])
      )
      expect(salesRows).toHaveLength(0)
      expect(paymentRows).toHaveLength(0)
      expect(movementRows).toHaveLength(0)
      expect(idemRows).toHaveLength(0)
      expect(parseFloat(stockRows[0].currentStock)).toBe(20)
    })

    it('a sale that names no shift while the cashier has one open is taken in that shift (fix round 2, R2-02)', async () => {
      // The cashier opens a shift and sells without naming it: the sale is
      // taken in the open shift of the cashier, so the cash of the sale lands
      // in the drawer of that shift and the reconciliation of that shift
      // sees it. Before the fix the sale was written outside the drawer of
      // every shift.
      useActor(USER_1, 'owner')
      const opening = await openShiftViaApi(PROFILE_B1)

      const res = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({ warehouseId: WH_B1 }),
          { 'Idempotency-Key': crypto.randomUUID() }
        )
      )
      expect(res.status).toBe(200)
      const sale = (await res.json()) as { id: string }

      const [saleRow] = await withoutTenant((tx) =>
        tx.select().from(schema.sales).where(eq(schema.sales.id, sale.id))
      )
      expect(saleRow.posOpeningEntryId).toBe(opening.id)
      expect(saleRow.branchId).toBe(BRANCH_B)

      const paymentRows = await withoutTenant((tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, sale.id))
      )
      expect(paymentRows).toHaveLength(1)
      expect(paymentRows[0].branchId).toBe(BRANCH_B)
    })
  })

  // ==================== 3. RETURNS & OLD-INVOICE PAYMENTS ====================

  describe('3. Returns and payments on an existing invoice', () => {
    it('return in original branch stores branch_id, original_branch_id, refund, payment, and stock movement', async () => {
      const openingB = await openShiftViaApi(PROFILE_B1)
      const saleRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({ posOpeningEntryId: openingB.id, warehouseId: WH_B1 })
        )
      )
      expect(saleRes.status).toBe(200)
      const originalSale = (await saleRes.json()) as { id: string }

      const returnKey = crypto.randomUUID()
      const returnRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          {
            customerId: CUSTOMER_ID,
            isReturn: true,
            returnAgainst: originalSale.id,
            posOpeningEntryId: openingB.id,
            warehouseId: WH_B1,
            cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 1, unitPrice: 10, discount: 0 }],
            subtotal: 10,
            total: 10,
            refundAmount: 10,
            refundMethod: 'cash',
          },
          { 'Idempotency-Key': returnKey }
        )
      )
      expect(returnRes.status).toBe(200)
      const returnSale = (await returnRes.json()) as { id: string }

      const [retRow] = await withoutTenant((tx) =>
        tx.select().from(schema.sales).where(eq(schema.sales.id, returnSale.id))
      )
      const [refundRow] = await withoutTenant((tx) =>
        tx.select().from(schema.refunds).where(eq(schema.refunds.saleId, returnSale.id))
      )
      const [retPayment] = await withoutTenant((tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, returnSale.id))
      )
      const [retMovement] = await withoutTenant((tx) =>
        tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.referenceId, returnSale.id))
      )
      const [idemRow] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.idempotencyKeys)
          .where(and(eq(schema.idempotencyKeys.tenantId, TENANT_ID), eq(schema.idempotencyKeys.key, returnKey)))
      )

      expect(retRow.branchId).toBe(BRANCH_B)
      expect(retRow.originalBranchId).toBe(BRANCH_B)
      expect(refundRow.branchId).toBe(BRANCH_B)
      expect(refundRow.originalSaleId).toBe(originalSale.id)
      expect(retPayment.branchId).toBe(BRANCH_B)
      expect(retMovement.branchId).toBe(BRANCH_B)
      expect(retMovement.type).toBe('in')
      expect(idemRow.branchId).toBe(BRANCH_B)
    })

    it('return from another branch posts the return in the returning branch when the actor is assigned to an active register of the origin branch', async () => {
      const openingB = await openShiftViaApi(PROFILE_B1)
      const saleRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({ posOpeningEntryId: openingB.id, warehouseId: WH_B1 })
        )
      )
      expect(saleRes.status).toBe(200)
      const originalSale = (await saleRes.json()) as { id: string }

      // Manager 2 opens a shift in Branch A and returns the invoice of Branch B.
      // Station 1.9, K7: the return may cross the branches when the actor is
      // assigned to an active register of the branch the invoice was sold in.
      useActor(USER_2, 'manager')
      const openingA = await openShiftViaApi(PROFILE_A)
      const returnRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          isReturn: true,
          returnAgainst: originalSale.id,
          posOpeningEntryId: openingA.id,
          warehouseId: WH_A,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 1, unitPrice: 10, discount: 0 }],
          subtotal: 10,
          total: 10,
          refundAmount: 10,
          refundMethod: 'cash',
        }, { 'Idempotency-Key': crypto.randomUUID() })
      )
      expect(returnRes.status).toBe(200)
      const returnSale = (await returnRes.json()) as { id: string }

      const [retRow] = await withoutTenant((tx) =>
        tx.select().from(schema.sales).where(eq(schema.sales.id, returnSale.id))
      )
      const [refundRow] = await withoutTenant((tx) =>
        tx.select().from(schema.refunds).where(eq(schema.refunds.saleId, returnSale.id))
      )
      const [retPayment] = await withoutTenant((tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, returnSale.id))
      )
      const [retMovement] = await withoutTenant((tx) =>
        tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.referenceId, returnSale.id))
      )

      // The money and the stock go to the returning branch, the origin is kept.
      expect(retRow.branchId).toBe(BRANCH_A)
      expect(retRow.originalBranchId).toBe(BRANCH_B)
      expect(retRow.returnAgainst).toBe(originalSale.id)
      expect(refundRow.branchId).toBe(BRANCH_A)
      expect(refundRow.originalSaleId).toBe(originalSale.id)
      expect(retPayment.branchId).toBe(BRANCH_A)
      expect(retMovement.branchId).toBe(BRANCH_A)
      expect(retMovement.type).toBe('in')

      const [stockA, stockB1] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_A)),
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_B1)),
        ])
      )
      expect(parseFloat(stockA[0].currentStock)).toBe(21)
      expect(parseFloat(stockB1[0].currentStock)).toBe(18)
    })

    it('return from another branch without an assignment to the origin branch returns 403 RETURN_ORIGIN_NOT_ASSIGNED', async () => {
      const openingB = await openShiftViaApi(PROFILE_B1)
      const saleRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({ posOpeningEntryId: openingB.id, warehouseId: WH_B1 })
        )
      )
      expect(saleRes.status).toBe(200)
      const originalSale = (await saleRes.json()) as { id: string }

      // The third user only holds a register of Branch A, so the register proof
      // of the origin branch does not hold and the return is refused before any
      // refund and before any stock change.
      useActor(USER_3, 'manager')
      const openingA = await openShiftViaApi(PROFILE_A)
      const returnRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          isReturn: true,
          returnAgainst: originalSale.id,
          posOpeningEntryId: openingA.id,
          warehouseId: WH_A,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 1, unitPrice: 10, discount: 0 }],
          subtotal: 10,
          total: 10,
          refundAmount: 10,
          refundMethod: 'cash',
        }, { 'Idempotency-Key': crypto.randomUUID() })
      )
      expect(returnRes.status).toBe(403)
      const body = (await returnRes.json()) as { reason?: string }
      expect(body.reason).toBe('RETURN_ORIGIN_NOT_ASSIGNED')

      const [refundRows, allSales, stockA, stockB1] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.refunds).where(eq(schema.refunds.tenantId, TENANT_ID)),
          tx.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID)),
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_A)),
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_B1)),
        ])
      )
      expect(refundRows).toHaveLength(0)
      expect(allSales).toHaveLength(1)
      expect(parseFloat(stockA[0].currentStock)).toBe(20)
      expect(parseFloat(stockB1[0].currentStock)).toBe(18)
    })

    it('payment on an old invoice stamps payments.branch_id and idempotency_keys.branch_id from the invoice branch', async () => {
      const openingB = await openShiftViaApi(PROFILE_B1)
      const saleRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({
            posOpeningEntryId: openingB.id,
            warehouseId: WH_B1,
            paymentMethod: 'credit',
            amountPaid: 0,
          })
        )
      )
      expect(saleRes.status).toBe(200)
      const oldInvoice = (await saleRes.json()) as { id: string }

      const payKey = crypto.randomUUID()
      const payRes = await addSalePayment(
        makeRequest(
          `http://localhost/api/sales/${oldInvoice.id}/payments`,
          'POST',
          { amount: 20, method: 'cash' },
          { 'Idempotency-Key': payKey }
        ),
        idParams(oldInvoice.id)
      )
      expect(payRes.status).toBe(200)

      const paymentRows = await withoutTenant((tx) =>
        tx.select().from(schema.payments).where(eq(schema.payments.saleId, oldInvoice.id))
      )
      const [idemRow] = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.idempotencyKeys)
          .where(and(eq(schema.idempotencyKeys.tenantId, TENANT_ID), eq(schema.idempotencyKeys.key, payKey)))
      )
      expect(paymentRows).toHaveLength(1)
      expect(paymentRows[0].branchId).toBe(BRANCH_B)
      expect(idemRow.branchId).toBe(BRANCH_B)
    })
  })

  // ==================== 4. HELD SALES ====================

  describe('4. Held sales branch, shift binding, and warehouse guard', () => {
    it('stamps branch+opening on create, keeps warehouse/opening on re-hold when omitted, and refuses shift rebinding with 409 HELD_SHIFT_MISMATCH', async () => {
      const openingB1 = await openShiftViaApi(PROFILE_B1)

      const holdRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          posOpeningEntryId: openingB1.id,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 1, unitPrice: 10, total: 10 }],
          subtotal: 10,
        })
      )
      expect(holdRes.status).toBe(200)
      const hold = (await holdRes.json()) as {
        id: string
        branchId: string | null
        warehouseId: string | null
        posOpeningEntryId: string | null
        expiresAt: string
      }
      expect(hold.branchId).toBe(BRANCH_B)
      expect(hold.warehouseId).toBe(WH_B1)
      expect(hold.posOpeningEntryId).toBe(openingB1.id)

      // Re-hold omitting warehouseId and posOpeningEntryId preserves both
      const reholdRes = await updateHeldSale(
        makeRequest(`http://localhost/api/held-sales/${hold.id}`, 'PUT', {
          customerId: CUSTOMER_ID,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 2, unitPrice: 10, total: 20 }],
          subtotal: 20,
          heldSaleRevision: new Date(hold.expiresAt).toISOString(),
        }),
        idParams(hold.id)
      )
      expect(reholdRes.status).toBe(200)
      const reheld = (await reholdRes.json()) as {
        branchId: string | null
        warehouseId: string | null
        posOpeningEntryId: string | null
        expiresAt: string
      }
      expect(reheld.branchId).toBe(BRANCH_B)
      expect(reheld.warehouseId).toBe(WH_B1)
      expect(reheld.posOpeningEntryId).toBe(openingB1.id)

      // Rebinding to another shift -> 409 HELD_SHIFT_MISMATCH
      useActor(USER_2, 'cashier')
      const openingA = await openShiftViaApi(PROFILE_A)
      useActor(USER_1, 'owner')

      const rebindRes = await updateHeldSale(
        makeRequest(`http://localhost/api/held-sales/${hold.id}`, 'PUT', {
          customerId: CUSTOMER_ID,
          posOpeningEntryId: openingA.id,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 2, unitPrice: 10, total: 20 }],
          subtotal: 20,
          heldSaleRevision: new Date(reheld.expiresAt).toISOString(),
        }),
        idParams(hold.id)
      )
      expect(rebindRes.status).toBe(409)
      const rebindBody = (await rebindRes.json()) as { reason?: string }
      expect(rebindBody.reason).toBe('HELD_SHIFT_MISMATCH')

      const [persistedHold] = await withoutTenant((tx) =>
        tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, hold.id))
      )
      expect(persistedHold.posOpeningEntryId).toBe(openingB1.id)
      expect(persistedHold.branchId).toBe(BRANCH_B)
    })

    it('checkout of a hold bound to another warehouse returns 409 and keeps the hold', async () => {
      const holdRes = await createHeldSale(
        makeRequest('http://localhost/api/held-sales', 'POST', {
          customerId: CUSTOMER_ID,
          warehouseId: WH_B1,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 2, unitPrice: 10, total: 20 }],
          subtotal: 20,
        })
      )
      expect(holdRes.status).toBe(200)
      const hold = (await holdRes.json()) as { id: string; expiresAt: string }

      // Same-branch different warehouse (WH_B2 vs hold's WH_B1) -> 409 and hold kept
      const checkoutRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({
            warehouseId: WH_B2,
            heldSaleId: hold.id,
            heldSaleRevision: new Date(hold.expiresAt).toISOString(),
          })
        )
      )
      expect(checkoutRes.status).toBe(409)

      const [stillHeld] = await withoutTenant((tx) =>
        tx.select().from(schema.heldSales).where(eq(schema.heldSales.id, hold.id))
      )
      expect(stillHeld).toBeDefined()
      expect(stillHeld.warehouseId).toBe(WH_B1)
    })
  })
})
