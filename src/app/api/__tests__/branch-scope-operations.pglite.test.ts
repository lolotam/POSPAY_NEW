/** @jest-environment node */

/**
 * Station 1.9a — Cross-branch returns (K7), idempotent replay scope checks (K8),
 * Scope API (GET/PUT /api/users/[id]/scope), and scope change audit logging (PGlite).
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, desc, eq } from 'drizzle-orm'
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
  notifyUserScopeChanged: jest.fn(),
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
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { withoutTenant, withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { hashRequest, reserveOrReplay } from '@/lib/idempotency/server'
import { POST as openPosShift } from '@/app/api/pos-opening-entries/route'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { GET as getUserScope, PUT as putUserScope } from '@/app/api/users/[id]/scope/route'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockNotifyUserScopeChanged = notifyUserScopeChanged as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_OWNER = '22222222-2222-4222-8222-222222222221'
const USER_SCOPED_MGR = '22222222-2222-4222-8222-222222222222'
const USER_SCOPED_NO_ORIGIN_REG = '22222222-2222-4222-8222-222222222223'
const USER_COMPANY_MGR = '22222222-2222-4222-8222-222222222224'
const USER_SYS_MGR = '22222222-2222-4222-8222-222222222225'
const USER_CASHIER = '22222222-2222-4222-8222-222222222226'
const CUSTOM_ROLE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'

const COST_CENTER_ID = '33333333-3333-4333-8333-333333333331'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444441'
const ITEM_ID = '55555555-5555-4555-8555-555555555551'

const ACT_1 = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_2 = 'aaaa2222-2222-4222-8222-222222222222'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'

const WH_A = 'cccc1111-1111-4111-8111-111111111111'
const WH_B = 'cccc2222-2222-4222-8222-222222222221'

const PROFILE_A = 'dddd1111-1111-4111-8111-111111111111'
const PROFILE_B = 'dddd2222-2222-4222-8222-222222222221'
/** The shift the collector opens for a later cash collection. */
const COLLECTOR_SHIFT_ID = 'eeee2222-2222-4222-8222-222222222222'

type TestRole = 'owner' | 'manager' | 'system_manager' | 'cashier'

function buildSession(userId: string, role: TestRole = 'owner') {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@example.com`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'scope-ops-test',
      tenantName: 'Scope Ops Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function actAs(userId: string, role: TestRole = 'owner') {
  // Fresh session object per HTTP request, matching authWithCompany() in production
  // (requestScopes WeakMap in scope.ts caches per session object).
  mockAuthWithCompany.mockImplementation(async () => buildSession(userId, role))
  mockResolveUserIdRequired.mockResolvedValue(userId)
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

/**
 * An open shift of the collector: the cash of a later collection counts in
 * the drawer of the collector and not in the drawer of the shift of the
 * invoice (owner decision B of 2026-12-11).
 */
async function openCollectorShift(
  userId: string,
  posProfileId: string,
  warehouseId: string,
  branchId: string
) {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId,
      userId,
      isDefault: true,
    })
    await tx.insert(schema.posOpeningEntries).values({
      id: COLLECTOR_SHIFT_ID,
      tenantId: TENANT_ID,
      branchId,
      entryNumber: 'OPEN-COLLECTOR-000001',
      posProfileId,
      userId,
      warehouseId,
      status: 'open',
    })
  })
}

async function seedBaseline() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.refunds)
    await tx.delete(schema.payments)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.sales)
    await tx.delete(schema.heldSales)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfilePaymentMethods)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.userScopes)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.activityLogs)

    await tx
      .update(schema.users)
      .set({ accessMode: 'company', customRoleId: null })
      .where(eq(schema.users.tenantId, TENANT_ID))
    await tx.delete(schema.customRoles).where(eq(schema.customRoles.tenantId, TENANT_ID))
    await tx
      .update(schema.users)
      .set({ accessMode: 'scoped' })
      .where(eq(schema.users.id, USER_SCOPED_MGR))
    await tx
      .update(schema.users)
      .set({ accessMode: 'scoped' })
      .where(eq(schema.users.id, USER_SCOPED_NO_ORIGIN_REG))
    await tx
      .update(schema.users)
      .set({ accessMode: 'scoped' })
      .where(eq(schema.users.id, USER_CASHIER))

    await tx.insert(schema.activities).values([
      { id: ACT_1, tenantId: TENANT_ID, name: 'Main Retail', businessType: 'retail', isDefault: true, isActive: true },
      { id: ACT_2, tenantId: TENANT_ID, name: 'Garage', businessType: 'auto_service', isDefault: false, isActive: true },
    ])

    await tx.insert(schema.branches).values([
      { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_1, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
      { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_2, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
    ])

    await tx.insert(schema.warehouses).values([
      { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
      { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
    ])

    await tx.insert(schema.posProfiles).values([
      { id: PROFILE_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'Reg A', code: 'REG-A', warehouseId: WH_A, costCenterId: COST_CENTER_ID, status: 'active', isDefault: true },
      { id: PROFILE_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'Reg B', code: 'REG-B', warehouseId: WH_B, costCenterId: COST_CENTER_ID, status: 'active', isDefault: false },
    ])

    await tx.insert(schema.posProfileUsers).values([
      // Owner and Company Manager are assigned to both registers
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_OWNER, isDefault: true },
      { tenantId: TENANT_ID, posProfileId: PROFILE_B, userId: USER_OWNER, isDefault: false },
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_COMPANY_MGR, isDefault: true },
      { tenantId: TENANT_ID, posProfileId: PROFILE_B, userId: USER_COMPANY_MGR, isDefault: false },
      // Scoped Mgr has register assignment on BOTH A and B
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_SCOPED_MGR, isDefault: true },
      { tenantId: TENANT_ID, posProfileId: PROFILE_B, userId: USER_SCOPED_MGR, isDefault: false },
      // Scoped No-Origin-Reg only has register assignment on A (NOT B)
      { tenantId: TENANT_ID, posProfileId: PROFILE_A, userId: USER_SCOPED_NO_ORIGIN_REG, isDefault: true },
    ])

    // Default scope grants:
    // - USER_SCOPED_MGR has BRANCH_A only initially (tests expand to BRANCH_B where needed)
    // - USER_SCOPED_NO_ORIGIN_REG has BOTH BRANCH_A and BRANCH_B
    await tx.insert(schema.userScopes).values([
      { tenantId: TENANT_ID, userId: USER_SCOPED_MGR, activityId: null, branchId: BRANCH_A },
      { tenantId: TENANT_ID, userId: USER_SCOPED_NO_ORIGIN_REG, activityId: null, branchId: BRANCH_A },
      { tenantId: TENANT_ID, userId: USER_SCOPED_NO_ORIGIN_REG, activityId: null, branchId: BRANCH_B },
    ])

    await tx.insert(schema.warehouseStock).values([
      { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_ID, currentStock: '20', minStock: '0' },
      { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_ID, currentStock: '20', minStock: '0' },
    ])
  })
}

describe('Station 1.9a: cross-branch returns (K7), idempotency replay (K8), scope API & audit (PGlite)', () => {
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
        name: 'Scope Ops Test',
        slug: 'scope-ops-test',
        email: 'owner@example.com',
        businessType: 'retail',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values([
        {
          id: USER_OWNER,
          tenantId: TENANT_ID,
          email: 'owner@example.com',
          passwordHash: 'hash',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
        },
        {
          id: USER_SCOPED_MGR,
          tenantId: TENANT_ID,
          email: 'scoped-mgr@example.com',
          passwordHash: 'hash',
          fullName: 'Scoped Manager',
          role: 'manager',
          accessMode: 'scoped',
        },
        {
          id: USER_SCOPED_NO_ORIGIN_REG,
          tenantId: TENANT_ID,
          email: 'scoped-noreg@example.com',
          passwordHash: 'hash',
          fullName: 'Scoped No Origin Reg',
          role: 'manager',
          accessMode: 'scoped',
        },
        {
          id: USER_COMPANY_MGR,
          tenantId: TENANT_ID,
          email: 'company-mgr@example.com',
          passwordHash: 'hash',
          fullName: 'Company Manager',
          role: 'manager',
          accessMode: 'company',
        },
        {
          id: USER_SYS_MGR,
          tenantId: TENANT_ID,
          email: 'sys-mgr@example.com',
          passwordHash: 'hash',
          fullName: 'System Manager',
          role: 'system_manager',
          accessMode: 'company',
        },
        {
          id: USER_CASHIER,
          tenantId: TENANT_ID,
          email: 'cashier@example.com',
          passwordHash: 'hash',
          fullName: 'Cashier',
          role: 'cashier',
          accessMode: 'scoped',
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
    resetPermissionOverrides()
    process.env.DATABASE_APP_ROLE = 'app_user'
    actAs(USER_OWNER, 'owner')
    await seedBaseline()
  })

  afterAll(async () => {
    resetPermissionOverrides()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 5. CROSS-BRANCH RETURN (K7) ====================

  describe('5. Cross-branch returns (K7)', () => {
    async function seedSaleInBranchB() {
      actAs(USER_OWNER, 'owner')
      const openingB = await openShiftViaApi(PROFILE_B)
      const saleRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({ posOpeningEntryId: openingB.id, warehouseId: WH_B })
        )
      )
      expect(saleRes.status).toBe(200)
      const sale = (await saleRes.json()) as { id: string }
      return { id: sale.id, openingId: openingB.id }
    }

    it('rejects a scoped user whose scope lacks the origin branch with 403 BRANCH_OUT_OF_SCOPE before any write', async () => {
      const originalSale = await seedSaleInBranchB()

      // USER_SCOPED_MGR has BRANCH_A only in user_scopes (even though assigned to PROFILE_B)
      actAs(USER_SCOPED_MGR, 'manager')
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
      expect(await returnRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const refunds = await withoutTenant((tx) => tx.select().from(schema.refunds))
      expect(refunds).toHaveLength(0)
    })

    it('rejects a scoped user with both branches in scope but no register assignment in the origin branch with 403 RETURN_ORIGIN_NOT_ASSIGNED', async () => {
      const originalSale = await seedSaleInBranchB()

      // USER_SCOPED_NO_ORIGIN_REG has BRANCH_A + BRANCH_B in user_scopes, but no pos_profile_users in BRANCH_B
      actAs(USER_SCOPED_NO_ORIGIN_REG, 'manager')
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
      expect(await returnRes.json()).toMatchObject({ reason: 'RETURN_ORIGIN_NOT_ASSIGNED' })

      const [refunds, stockA] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.refunds),
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_A)),
        ])
      )
      expect(refunds).toHaveLength(0)
      expect(parseFloat(stockA[0].currentStock)).toBe(20)
    })

    it('allows a scoped user assigned to both branches and an origin register to return across branches and enforces cross-branch refund cap', async () => {
      const originalSale = await seedSaleInBranchB()

      // Grant BRANCH_B to USER_SCOPED_MGR (already assigned to PROFILE_B)
      await withoutTenant(async (tx) => {
        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId: USER_SCOPED_MGR,
          activityId: null,
          branchId: BRANCH_B,
        })
      })

      actAs(USER_SCOPED_MGR, 'manager')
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
      expect(retRow.branchId).toBe(BRANCH_A)
      expect(retRow.originalBranchId).toBe(BRANCH_B)

      // Now post a second return in Branch B as owner (consuming the remaining 1 qty on the same open shift),
      // then verify withScopeElevated still sees the Branch B returns so over-refunding is blocked.
      actAs(USER_OWNER, 'owner')
      const secondReturnRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          isReturn: true,
          returnAgainst: originalSale.id,
          posOpeningEntryId: originalSale.openingId,
          warehouseId: WH_B,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 1, unitPrice: 10, discount: 0 }],
          subtotal: 10,
          total: 10,
          refundAmount: 10,
          refundMethod: 'cash',
        }, { 'Idempotency-Key': crypto.randomUUID() })
      )
      expect(secondReturnRes.status).toBe(200)

      actAs(USER_SCOPED_MGR, 'manager')
      const overReturnRes = await createSale(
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
      expect(overReturnRes.status).toBe(400)
    })

    it('reauthorizes both branches and the origin register before replaying a completed return', async () => {
      const original = await seedSaleInBranchB()
      const scope = schema.userScopes
      const assignments = schema.posProfileUsers
      const actorBranch = (branchId: string) => and(
        eq(scope.tenantId, TENANT_ID), eq(scope.userId, USER_SCOPED_MGR), eq(scope.branchId, branchId),
      )
      const originAssignment = and(
        eq(assignments.tenantId, TENANT_ID), eq(assignments.userId, USER_SCOPED_MGR), eq(assignments.posProfileId, PROFILE_B),
      )
      const grantBranch = (branchId: string) => withoutTenant((tx) => tx.insert(scope).values({
        tenantId: TENANT_ID, userId: USER_SCOPED_MGR, branchId, activityId: null,
      }))

      await grantBranch(BRANCH_B)
      actAs(USER_SCOPED_MGR, 'manager')
      const opening = await openShiftViaApi(PROFILE_A)
      const key = crypto.randomUUID()
      const submit = () => createSale(makeRequest('http://localhost/api/sales', 'POST', {
        customerId: CUSTOMER_ID,
        isReturn: true,
        returnAgainst: original.id,
        posOpeningEntryId: opening.id,
        warehouseId: WH_A,
        cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 1, unitPrice: 10, discount: 0 }],
        subtotal: 10, total: 10, refundAmount: 10, refundMethod: 'cash',
      }, { 'Idempotency-Key': key }))

      const first = await submit()
      expect(first.status).toBe(200)
      const cached = await first.json()
      const replay = await submit()
      expect(replay.headers.get('Idempotent-Replay')).toBe('true')
      expect(await replay.json()).toEqual(cached)

      const expectDenied = async () => {
        const denied = await submit()
        expect(denied.status).toBe(403)
        expect(denied.headers.get('Idempotent-Replay')).toBeNull()
        expect(await denied.json()).not.toHaveProperty('id')
      }
      for (const branchId of [BRANCH_B, BRANCH_A]) {
        await withoutTenant((tx) => tx.delete(scope).where(actorBranch(branchId)))
        await expectDenied()
        await grantBranch(branchId)
      }
      await withoutTenant((tx) => tx.delete(assignments).where(originAssignment))
      await expectDenied()

      const refunds = await withoutTenant((tx) => tx.select().from(schema.refunds)
        .where(eq(schema.refunds.originalSaleId, original.id)))
      expect(refunds).toHaveLength(1)
    })

    it('allows a company user assigned to an origin register to return across branches without user_scopes grants', async () => {
      const originalSale = await seedSaleInBranchB()

      actAs(USER_COMPANY_MGR, 'manager')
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
      expect(retRow.branchId).toBe(BRANCH_A)
      expect(retRow.originalBranchId).toBe(BRANCH_B)
    })

    it('void of a Branch A sale by a user scoped to A after a cross-branch return in B does not restore the returned quantity twice', async () => {
      // 1. Sale of qty 3 in Branch A (stock in WH_A: 20 -> 17)
      actAs(USER_OWNER, 'owner')
      const openingA = await openShiftViaApi(PROFILE_A)
      const saleRes = await createSale(
        makeRequest(
          'http://localhost/api/sales',
          'POST',
          buildSalePayload({
            posOpeningEntryId: openingA.id,
            warehouseId: WH_A,
            cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 3, unitPrice: 10, discount: 0 }],
            subtotal: 30,
            total: 30,
            amountPaid: 30,
          })
        )
      )
      expect(saleRes.status).toBe(200)
      const saleA = (await saleRes.json()) as { id: string }

      // 2. Partial cross-branch return of qty 2 in Branch B (stock in WH_B: 20 -> 22)
      // Open shift on PROFILE_B as USER_COMPANY_MGR since USER_OWNER already has an open shift on PROFILE_A.
      actAs(USER_COMPANY_MGR, 'manager')
      const openingB = await openShiftViaApi(PROFILE_B)
      const returnRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          isReturn: true,
          returnAgainst: saleA.id,
          posOpeningEntryId: openingB.id,
          warehouseId: WH_B,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 2, unitPrice: 10, discount: 0 }],
          subtotal: 20,
          total: 20,
          refundAmount: 20,
          refundMethod: 'cash',
        }, { 'Idempotency-Key': crypto.randomUUID() })
      )
      expect(returnRes.status).toBe(200)

      // 3. USER_SCOPED_MGR is scoped ONLY to BRANCH_A (Branch B return is hidden by RLS)
      // Station 3.4 (decision D4, final review): an invoice that has an active
      // return is not voided at all. The return already paid the money back
      // and already gave the store credit of the customer back, so the void
      // would count the money of the returned part a second time (the credit,
      // the receivable, the cash of the drawer and the revenue). The return
      // has to be voided first.
      actAs(USER_SCOPED_MGR, 'manager')
      const voidRes = await voidSale(
        makeRequest(`http://localhost/api/sales/${saleA.id}`, 'PUT', {
          voidReason: 'Void after partial cross-branch return',
        }),
        idParams(saleA.id)
      )
      expect(voidRes.status).toBe(409)
      const voidBody = (await voidRes.json()) as { code?: string }
      expect(voidBody.code).toBe('SALE_HAS_ACTIVE_RETURN')

      const [stockA, stockB, voidMovements] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_A)),
          tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_B)),
          tx
            .select()
            .from(schema.stockMovements)
            .where(and(eq(schema.stockMovements.referenceType, 'sale_void'), eq(schema.stockMovements.referenceId, saleA.id))),
        ])
      )

      // Nothing was restored: neither the returned quantity nor the rest of
      // it. The stock of the invoice is 17 in WH_A and 22 in WH_B.
      expect(parseFloat(stockA[0].currentStock)).toBe(17)
      expect(parseFloat(stockB[0].currentStock)).toBe(22)
      expect(parseFloat(stockA[0].currentStock) + parseFloat(stockB[0].currentStock)).toBe(39)
      expect(voidMovements).toHaveLength(0)
    })
  })

  // ============ 5b. THE COLLECTION READS THE RETURNS OF ANOTHER BRANCH ============

  describe('5b. The manual collection reads the returns of another branch (station 3.4, D4)', () => {
    it('counts a return that was posted in another branch in the balance of the sale', async () => {
      // The sale is in branch A: 4.000 in cash and 16.000 on the account of
      // the customer.
      actAs(USER_OWNER, 'owner')
      const openingA = await openShiftViaApi(PROFILE_A)
      const saleRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          posOpeningEntryId: openingA.id,
          warehouseId: WH_A,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: 2, unitPrice: 10, discount: 0 }],
          subtotal: 20,
          discount: 0,
          tax: 0,
          total: 20,
          payments: [
            { method: 'cash', amount: '4.000' },
            { method: 'credit', amount: '16.000' },
          ],
        })
      )
      expect(saleRes.status).toBe(200)
      const sale = (await saleRes.json()) as { id: string }

      // The manager of branch B may act in branch B as well, and the
      // cashier of branch A may only act in branch A: the refund of branch B
      // is hidden from him by the money tables.
      await withoutTenant(async (tx) => {
        await tx.insert(schema.userScopes).values([
          {
            tenantId: TENANT_ID,
            userId: USER_SCOPED_MGR,
            activityId: null,
            branchId: BRANCH_B,
          },
          {
            tenantId: TENANT_ID,
            userId: USER_CASHIER,
            activityId: null,
            branchId: BRANCH_A,
          },
        ])
      })

      // The shift of branch B and the return: the manager of branch B is
      // assigned to the register of branch A as well, so the return may
      // leave the branch of the original sale.
      actAs(USER_SCOPED_MGR, 'manager')
      const openingB = await openShiftViaApi(PROFILE_B)

      // The return is posted in branch B: 4.000 go back in cash and 6.000
      // take the receivable of the sale down.
      const returnRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', {
          customerId: CUSTOMER_ID,
          isReturn: true,
          returnAgainst: sale.id,
          posOpeningEntryId: openingB.id,
          warehouseId: WH_B,
          cartItems: [{ itemId: ITEM_ID, name: 'Brake Pad', quantity: -1, unitPrice: 10, discount: 0 }],
          subtotal: 10,
          total: 10,
          refundAmount: 10,
          refundMethod: 'cash',
        }, { 'Idempotency-Key': crypto.randomUUID() })
      )
      expect(returnRes.status).toBe(200)

      // The collector opens a shift of his own: the cash of the collection
      // belongs to the drawer of the collector (owner decision B of
      // 2026-12-11).
      await openCollectorShift(USER_CASHIER, PROFILE_A, WH_A, BRANCH_A)

      // The collection of 12.000: the sale still owes 10.000 (20.000 of the
      // sale, 4.000 that were paid and 6.000 that the return took down), so
      // 2.000 go to the store credit of the customer. The manager is scoped
      // to branch A only: the refund of the other branch is hidden from the
      // money tables, and the read of the balances lifts the scope for the
      // time of the read.
      actAs(USER_CASHIER, 'cashier')
      const payRes = await addSalePayment(
        makeRequest('http://localhost/api/sales/' + sale.id + '/payments', 'POST', {
          amount: 12,
          method: 'cash',
          addOverpaymentToCredit: true,
        }),
        idParams(sale.id)
      )
      expect(payRes.status).toBe(200)
      const payBody = (await payRes.json()) as { balanceDue: number; status: string }
      expect(payBody.balanceDue).toBe(0)
      expect(payBody.status).toBe('completed')

      // The store credit of the customer is the excess over the balance of
      // the sale: 2.000, not the 6.000 that a balance without the return of
      // the other branch would give.
      const credits = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.customerCreditTransactions)
          .where(eq(schema.customerCreditTransactions.customerId, CUSTOMER_ID))
      )
      const overpayments = credits.filter((row) => row.type === 'overpayment')
      expect(overpayments).toHaveLength(1)
      expect(parseFloat(overpayments[0].amount)).toBe(2)
    })
  })

  // ==================== 6. IDEMPOTENCY REPLAY (K8) ====================

  describe('6. Idempotent replay scope checks (K8)', () => {
    it('returns 409 IDEMPOTENCY_SCOPE_UNKNOWN when a scoped user replays a stored key without a branch_id', async () => {
      const key = crypto.randomUUID()
      const requestHash = hashRequest('POST /api/sales', {}, { total: 20 })

      await withoutTenant(async (tx) => {
        await tx.insert(schema.idempotencyKeys).values({
          tenantId: TENANT_ID,
          scope: 'sale.create',
          key,
          userId: USER_SCOPED_MGR,
          membershipId: null,
          routeResources: {},
          requestHash,
          status: 'done',
          responseStatus: 200,
          responseBody: { id: crypto.randomUUID(), total: '20.000' },
          branchId: null,
        })
      })

      const session = buildSession(USER_SCOPED_MGR, 'manager')
      await withTenant(session, async (tx) => {
        const outcome = await reserveOrReplay(
          tx,
          {
            tenantId: TENANT_ID,
            scope: 'sale.create',
            key,
            userId: USER_SCOPED_MGR,
            membershipId: null,
            membershipActive: true,
            routeResources: {},
            requestHash,
          },
          { mode: 'scoped', branchIds: [BRANCH_A] }
        )

        expect(outcome.kind).toBe('reject')
        if (outcome.kind === 'reject') {
          expect(outcome.response.status).toBe(409)
          expect(await outcome.response.json()).toMatchObject({
            reason: 'IDEMPOTENCY_SCOPE_UNKNOWN',
          })
        }
      })
    })

    it('rejects replay of an out-of-scope branch key and allows replay of an in-scope branch key', async () => {
      const keyOut = crypto.randomUUID()
      const keyIn = crypto.randomUUID()
      const requestHash = hashRequest('POST /api/sales', {}, { total: 20 })

      await withoutTenant(async (tx) => {
        await tx.insert(schema.idempotencyKeys).values([
          {
            tenantId: TENANT_ID,
            scope: 'sale.create',
            key: keyOut,
            userId: USER_SCOPED_MGR,
            membershipId: null,
            routeResources: {},
            requestHash,
            status: 'done',
            responseStatus: 200,
            responseBody: { branch: 'B' },
            branchId: BRANCH_B,
          },
          {
            tenantId: TENANT_ID,
            scope: 'sale.create',
            key: keyIn,
            userId: USER_SCOPED_MGR,
            membershipId: null,
            routeResources: {},
            requestHash,
            status: 'done',
            responseStatus: 200,
            responseBody: { branch: 'A' },
            branchId: BRANCH_A,
          },
        ])
      })

      const session = buildSession(USER_SCOPED_MGR, 'manager')
      await withTenant(session, async (tx) => {
        await expect(
          reserveOrReplay(
            tx,
            {
              tenantId: TENANT_ID,
              scope: 'sale.create',
              key: keyOut,
              userId: USER_SCOPED_MGR,
              membershipId: null,
              membershipActive: true,
              routeResources: {},
              requestHash,
            },
            { mode: 'scoped', branchIds: [BRANCH_A] }
          )
        ).rejects.toThrow(BranchScopeError)

        const inScopeOutcome = await reserveOrReplay(
          tx,
          {
            tenantId: TENANT_ID,
            scope: 'sale.create',
            key: keyIn,
            userId: USER_SCOPED_MGR,
            membershipId: null,
            membershipActive: true,
            routeResources: {},
            requestHash,
          },
          { mode: 'scoped', branchIds: [BRANCH_A] }
        )
        expect(inScopeOutcome.kind).toBe('replay')
        if (inScopeOutcome.kind === 'replay') {
          expect(inScopeOutcome.response.status).toBe(200)
          expect(inScopeOutcome.response.headers.get('Idempotent-Replay')).toBe('true')
          expect(await inScopeOutcome.response.json()).toEqual({ branch: 'A' })
        }
      })
    })

    it('POST /api/sales refuses replay with 403 BRANCH_OUT_OF_SCOPE after the actor loses scope on the key branch', async () => {
      // Grant BRANCH_B temporarily so USER_SCOPED_MGR can create a sale in Branch B
      await withoutTenant(async (tx) => {
        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId: USER_SCOPED_MGR,
          activityId: null,
          branchId: BRANCH_B,
        })
      })

      actAs(USER_SCOPED_MGR, 'manager')
      const openingB = await openShiftViaApi(PROFILE_B)
      const idemKey = crypto.randomUUID()
      const payload = buildSalePayload({ posOpeningEntryId: openingB.id, warehouseId: WH_B })

      const firstRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', payload, { 'Idempotency-Key': idemKey })
      )
      expect(firstRes.status).toBe(200)

      // Revoke BRANCH_B from USER_SCOPED_MGR's scope
      await withoutTenant(async (tx) => {
        await tx
          .delete(schema.userScopes)
          .where(and(eq(schema.userScopes.userId, USER_SCOPED_MGR), eq(schema.userScopes.branchId, BRANCH_B)))
      })

      // Retry with the exact same Idempotency-Key -> refused with 403 BRANCH_OUT_OF_SCOPE
      const retryRes = await createSale(
        makeRequest('http://localhost/api/sales', 'POST', payload, { 'Idempotency-Key': idemKey })
      )
      expect(retryRes.status).toBe(403)
      expect(await retryRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    })
  })

  // ==================== 7. SCOPE API & 10. AUDIT ====================

  describe('7. GET/PUT /api/users/[id]/scope and 10. Audit log', () => {
    it('GET returns current accessMode and grants (and treats owner as company even if DB row is scoped)', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId: USER_SCOPED_MGR,
          activityId: ACT_1,
          branchId: null,
        })
        await tx
          .update(schema.users)
          .set({ accessMode: 'scoped' })
          .where(eq(schema.users.id, USER_OWNER))
      })

      actAs(USER_OWNER, 'owner')

      const resScoped = await getUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'GET'),
        idParams(USER_SCOPED_MGR)
      )
      expect(resScoped.status).toBe(200)
      const scopedBody = (await resScoped.json()) as {
        accessMode: string
        grants: Array<{ activityId?: string; branchId?: string }>
      }
      expect(scopedBody.accessMode).toBe('scoped')
      expect(scopedBody.grants).toEqual(
        expect.arrayContaining([{ branchId: BRANCH_A }, { activityId: ACT_1 }])
      )

      const resOwner = await getUserScope(
        makeRequest(`http://localhost/api/users/${USER_OWNER}/scope`, 'GET'),
        idParams(USER_OWNER)
      )
      expect(resOwner.status).toBe(200)
      const ownerBody = (await resOwner.json()) as { accessMode: string; grants: unknown[] }
      expect(ownerBody.accessMode).toBe('company')
    })

    it('PUT by a non-company user returns 403 COMPANY_SCOPE_REQUIRED (OD-3)', async () => {
      actAs(USER_SCOPED_MGR, 'manager')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_NO_ORIGIN_REG}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_SCOPED_NO_ORIGIN_REG)
      )
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    })

    it('PUT on owner returns 409 OWNER_ALWAYS_COMPANY', async () => {
      actAs(USER_COMPANY_MGR, 'manager')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_OWNER}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_OWNER)
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ reason: 'OWNER_ALWAYS_COMPANY' })
    })

    it('PUT with accessMode scoped saves the grants, writes the audit row and notifies the live connections (B30)', async () => {
      // Station 1.9b part iii opened the gate: the scoped mode is no longer
      // refused, so the write of the grants, the audit row and the notice to
      // the live connections of the person all have to happen.
      actAs(USER_OWNER, 'owner')
      mockNotifyUserScopeChanged.mockClear()

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'PUT', {
          accessMode: 'scoped',
          activityIds: [ACT_1],
          branchIds: [BRANCH_B],
        }),
        idParams(USER_SCOPED_MGR)
      )
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        accessMode: 'scoped',
        grants: [{ activityId: ACT_1 }, { branchId: BRANCH_B }],
        updatedAt: expect.any(String),
      })

      const [updatedUser, grants, auditRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select({ accessMode: schema.users.accessMode }).from(schema.users).where(eq(schema.users.id, USER_SCOPED_MGR)),
          tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, USER_SCOPED_MGR)),
          tx
            .select()
            .from(schema.activityLogs)
            .where(and(eq(schema.activityLogs.tenantId, TENANT_ID), eq(schema.activityLogs.entityType, 'user_scope')))
            .orderBy(desc(schema.activityLogs.createdAt)),
        ])
      )

      expect(updatedUser[0].accessMode).toBe('scoped')
      // The grants of the seed are replaced by the grants of the request.
      expect(
        grants.map((grant) => ({ activityId: grant.activityId, branchId: grant.branchId }))
      ).toEqual(
        expect.arrayContaining([
          { activityId: ACT_1, branchId: null },
          { activityId: null, branchId: BRANCH_B },
        ])
      )
      expect(grants).toHaveLength(2)

      expect(auditRows.length).toBeGreaterThanOrEqual(1)
      expect(auditRows[0]).toMatchObject({
        tenantId: TENANT_ID,
        userId: USER_OWNER,
        action: 'update',
        entityType: 'user_scope',
        entityId: USER_SCOPED_MGR,
      })
      expect(auditRows[0].metadata).toEqual({
        accessMode: 'scoped',
        activityIds: [ACT_1],
        branchIds: [BRANCH_B],
      })

      expect(mockNotifyUserScopeChanged).toHaveBeenCalledWith(TENANT_ID, USER_SCOPED_MGR, 'refresh')
    })

    it('PUT scope change to company succeeds, clears grants, and writes a non-empty activity_logs audit record', async () => {
      actAs(USER_OWNER, 'owner')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_SCOPED_MGR)
      )
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ accessMode: 'company', grants: [], updatedAt: expect.any(String) })

      const [updatedUser, remainingGrants, auditRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select({ accessMode: schema.users.accessMode }).from(schema.users).where(eq(schema.users.id, USER_SCOPED_MGR)),
          tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, USER_SCOPED_MGR)),
          tx
            .select()
            .from(schema.activityLogs)
            .where(and(eq(schema.activityLogs.tenantId, TENANT_ID), eq(schema.activityLogs.entityType, 'user_scope')))
            .orderBy(desc(schema.activityLogs.createdAt)),
        ])
      )

      expect(updatedUser[0].accessMode).toBe('company')
      expect(remainingGrants).toHaveLength(0)
      expect(auditRows.length).toBeGreaterThanOrEqual(1)
      expect(auditRows[0]).toMatchObject({
        tenantId: TENANT_ID,
        userId: USER_OWNER,
        action: 'update',
        entityType: 'user_scope',
        entityId: USER_SCOPED_MGR,
      })
      expect(auditRows[0].description).toBeTruthy()
      expect(auditRows[0].metadata).toEqual({
        accessMode: 'company',
        activityIds: [],
        branchIds: [],
      })
    })

    it('GET by a scoped actor returns 403 COMPANY_SCOPE_REQUIRED (OD-3)', async () => {
      actAs(USER_SCOPED_MGR, 'manager')

      const res = await getUserScope(
        makeRequest(`http://localhost/api/users/${USER_CASHIER}/scope`, 'GET'),
        idParams(USER_CASHIER)
      )
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
    })

    it('PUT gives the company scope back to a non-owner manageTenant holder and refuses to limit it', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.customRoles).values({
          id: CUSTOM_ROLE_ID,
          tenantId: TENANT_ID,
          name: 'Tenant Admin Custom Role',
          slug: 'tenant-admin-custom',
          baseRole: 'manager',
        })
        await tx
          .update(schema.users)
          .set({ customRoleId: CUSTOM_ROLE_ID, accessMode: 'scoped' })
          .where(eq(schema.users.id, USER_CASHIER))
      })

      registerPermissionOverrides({
        getPermissionOverride: () => undefined,
        getCustomRolePermission: (_tenantId, customRoleId, permission) =>
          customRoleId === CUSTOM_ROLE_ID && permission === 'manageTenant' ? true : undefined,
        getCustomRoleBaseRole: () => 'manager',
      })

      actAs(USER_OWNER, 'owner')

      // The company scope is always allowed: a holder of manageTenant that
      // was limited by mistake gets the whole company back (station 1.9,
      // fix round 2, item 7).
      const backToCompany = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_CASHIER}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_CASHIER)
      )
      expect(backToCompany.status).toBe(200)

      // Limiting such a holder is still refused.
      const limited = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_CASHIER}/scope`, 'PUT', {
          accessMode: 'scoped',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_CASHIER)
      )
      expect(limited.status).toBe(409)
      expect(await limited.json()).toMatchObject({ reason: 'MANAGE_TENANT_ALWAYS_COMPANY' })
    })

    it('PUT refuses to limit anyone with 503 while the overrides of the company are unknown (SEC-PERM-2)', async () => {
      // A failed load of the overrides answers false for manageTenant, which
      // here would ADMIT limiting a manager of the company. The change is
      // refused instead, even for the owner.
      registerPermissionOverrides({
        getPermissionOverride: () => undefined,
        getCustomRolePermission: () => undefined,
        getCustomRoleBaseRole: () => undefined,
        arePermissionOverridesUnknown: (tenantId) => tenantId === TENANT_ID,
      })
      actAs(USER_OWNER, 'owner')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_COMPANY_MGR}/scope`, 'PUT', {
          accessMode: 'scoped',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_COMPANY_MGR)
      )

      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({ reason: 'PERMISSIONS_UNAVAILABLE' })
      const [target] = await withoutTenant((tx) =>
        tx.select({ accessMode: schema.users.accessMode }).from(schema.users).where(eq(schema.users.id, USER_COMPANY_MGR))
      )
      expect(target.accessMode).toBe('company')
    })

    it('PUT obeys the role hierarchy (canModifyUser): lower rank cannot edit higher rank, higher rank can edit lower rank', async () => {
      // system_manager (70) cannot edit manager (80)
      actAs(USER_SYS_MGR, 'system_manager')
      const deniedRes = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_SCOPED_MGR)
      )
      expect(deniedRes.status).toBe(403)
      expect(await deniedRes.json()).toMatchObject({ reason: 'SCOPE_TARGET_NOT_MODIFIABLE' })

      // manager (80) can edit system_manager (70)
      actAs(USER_COMPANY_MGR, 'manager')
      const allowedRes = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SYS_MGR}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_SYS_MGR)
      )
      expect(allowedRes.status).toBe(200)
    })

    it('PUT in company mode writes no grant rows even when activityIds or branchIds are provided', async () => {
      actAs(USER_OWNER, 'owner')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [ACT_1],
          branchIds: [BRANCH_A],
        }),
        idParams(USER_SCOPED_MGR)
      )
      expect(res.status).toBe(200)
      // The answer of the write carries no grant either (station 1.9, fix
      // round 2, item 7): the request granted nothing that is written.
      expect(await res.json()).toEqual({ accessMode: 'company', grants: [], updatedAt: expect.any(String) })

      const remainingGrants = await withoutTenant((tx) =>
        tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, USER_SCOPED_MGR))
      )
      expect(remainingGrants).toHaveLength(0)

      const getRes = await getUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'GET'),
        idParams(USER_SCOPED_MGR)
      )
      expect(getRes.status).toBe(200)
      expect(await getRes.json()).toEqual({ accessMode: 'company', grants: [] })
    })
  })
})
