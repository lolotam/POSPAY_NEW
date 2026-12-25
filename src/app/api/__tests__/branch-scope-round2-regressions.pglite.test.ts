/** @jest-environment node */

/**
 * Station 1.9a — Fix round 2 regression tests (PGlite):
 * 1. POST /api/invites/[token]/accept:
 *    (a) unlinked scoped users row -> linked, scope & grants preserved;
 *    (b) already-active, already-linked users row -> 200, no error.
 * 2. resolveUserIdRequired with an unlinked scoped users row and active membership
 *    -> links existing row, no second row, scope stays scoped.
 * 3. POST /api/accounting/payment-reconciliation/reconcile with [saleBranchA, saleBranchB]
 *    as a scoped person -> 403 COMPANY_SCOPE_REQUIRED, zero writes, zero broadcasts.
 * 4. POST /api/stock-adjustments/bulk and PUT /api/restaurant-orders/[id] as a branch-A
 *    scoped user against a branch-B warehouse -> 403 BRANCH_OUT_OF_SCOPE and
 *    warehouse_stock.current_stock unchanged.
 * 5. 403-mapping sample across handler classes (withAuthTenantTransaction write,
 *    withTenant write, DELETE) -> 403 BRANCH_OUT_OF_SCOPE, never 500.
 * 6. POST /api/gift-cards/[id]/redeem:
 *    (a) without saleId as scoped user -> 403 BRANCH_OUT_OF_SCOPE;
 *    (b) scoped replay of branch_id = NULL key -> 409 IDEMPOTENCY_SCOPE_UNKNOWN;
 *    (c) in_progress key as scoped user -> 503.
 * 7. PUT /api/users/[id]/scope:
 *    (a) accessMode 'company' on scoped non-owner manageTenant holder -> 200;
 *    (b) response grants is [] and audit metadata is empty in company mode even when ids sent;
 *    (c) actor demoted in DB after JWT issued -> hierarchy check uses DB role (403).
 */

import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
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

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { resolveUserIdRequired as realResolveUserIdRequired } from '@/lib/auth/resolve-user'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { withoutTenant, withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { hashRequest } from '@/lib/idempotency/server'
import { getRequestScope } from '@/lib/branches/scope'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { POST as acceptInvite } from '@/app/api/invites/[token]/accept/route'
import { POST as reconcilePayments } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as bulkAdjustStock } from '@/app/api/stock-adjustments/bulk/route'
import {
  PUT as updateRestaurantOrder,
  DELETE as deleteRestaurantOrder,
} from '@/app/api/restaurant-orders/[id]/route'
import { POST as createPurchaseOrder } from '@/app/api/purchase-orders/route'
import { PUT as updateWarehouse } from '@/app/api/warehouses/[id]/route'
import { POST as redeemGiftCard } from '@/app/api/gift-cards/[id]/redeem/route'
import { PUT as putUserScope } from '@/app/api/users/[id]/scope/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_OWNER = '22222222-2222-4222-8222-222222222221'
const USER_SCOPED_MGR = '22222222-2222-4222-8222-222222222222'
const USER_SCOPED_SYS_MGR = '22222222-2222-4222-8222-222222222223'
const USER_CASHIER = '22222222-2222-4222-8222-222222222224'
const USER_DEMOTED_ACTOR = '22222222-2222-4222-8222-222222222225'

const OWNER_ACC_ID = '22222222-2222-4222-8222-000000000001'
const CUSTOM_ROLE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'

const CUSTOMER_ID = '77777777-7777-4777-8777-777777777771'
const SUPPLIER_ID = '77777777-7777-4777-8777-777777777772'
const ITEM_ID = '77777777-7777-4777-8777-777777777773'
const MENU_ITEM_ID = '77777777-7777-4777-8777-777777777774'

const FY_ID = '88888888-8888-4888-8888-888888888881'
const ACC_CASH_ID = '88888888-8888-4888-8888-888888888882'
const ACC_AR_ID = '88888888-8888-4888-8888-888888888883'
const ACC_AP_ID = '88888888-8888-4888-8888-888888888884'
const ACC_COGS_ID = '88888888-8888-4888-8888-888888888885'
const ACC_INV_ID = '88888888-8888-4888-8888-888888888886'
const ACC_GC_LIABILITY_ID = '88888888-8888-4888-8888-888888888887'

type TestRole = 'owner' | 'manager' | 'system_manager' | 'cashier'

function buildSession(userId: string, role: TestRole = 'manager', accountId: string | null = null) {
  return {
    user: {
      id: userId,
      accountId,
      email: `${userId}@example.com`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'scope-r2-test',
      tenantName: 'Scope R2 Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function actAs(userId: string, role: TestRole = 'manager', accountId: string | null = null) {
  mockAuthWithCompany.mockImplementation(async () => buildSession(userId, role, accountId))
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

describe('Station 1.9a: fix round 2 regressions (PGlite)', () => {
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

    const ownerHash = await bcrypt.hash('OwnerPass1!', 4)

    await withoutTenant(async (tx) => {
      await tx.insert(schema.accounts).values({
        id: OWNER_ACC_ID,
        email: 'owner@example.com',
        passwordHash: ownerHash,
        fullName: 'Owner',
        phone: '+96550000000',
        isActive: true,
      })

      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Scope R2 Tenant',
        slug: 'scope-r2-tenant',
        email: 'scoper2@example.com',
        businessType: 'retail',
        currency: 'KWD',
        primaryOwnerId: OWNER_ACC_ID,
      })

      await tx.insert(schema.users).values([
        {
          id: USER_OWNER,
          tenantId: TENANT_ID,
          accountId: OWNER_ACC_ID,
          email: 'owner@example.com',
          passwordHash: ownerHash,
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
          id: USER_SCOPED_SYS_MGR,
          tenantId: TENANT_ID,
          email: 'scoped-sys@example.com',
          passwordHash: 'hash',
          fullName: 'Scoped System Manager',
          role: 'system_manager',
          accessMode: 'scoped',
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
        {
          id: USER_DEMOTED_ACTOR,
          tenantId: TENANT_ID,
          email: 'demoted@example.com',
          passwordHash: 'hash',
          fullName: 'Demoted Actor',
          role: 'system_manager',
          accessMode: 'company',
        },
      ])

      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Customer A',
      })

      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Supplier A',
      })

      await tx.insert(schema.items).values([
        {
          id: ITEM_ID,
          tenantId: TENANT_ID,
          name: 'Ingredient Item',
          trackStock: true,
          costPrice: '5.000',
          sellingPrice: '10.000',
        },
        {
          id: MENU_ITEM_ID,
          tenantId: TENANT_ID,
          name: 'Burger Dish',
          trackStock: false,
          costPrice: '0.000',
          sellingPrice: '12.000',
        },
      ])

      await tx.insert(schema.fiscalYears).values({
        id: FY_ID,
        tenantId: TENANT_ID,
        name: '2020-2035',
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        isClosed: false,
      })

      await tx.insert(schema.chartOfAccounts).values([
        { id: ACC_CASH_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'Cash', accountNumber: '1100', rootType: 'asset', accountType: 'cash' },
        { id: ACC_AR_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'AR', accountNumber: '1200', rootType: 'asset', accountType: 'receivable' },
        { id: ACC_INV_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'Inventory', accountNumber: '1300', rootType: 'asset', accountType: 'stock' },
        { id: ACC_AP_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'AP', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
        { id: ACC_GC_LIABILITY_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'Gift Card Liability', accountNumber: '2200', rootType: 'liability', accountType: 'current_liability' },
        { id: ACC_COGS_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'COGS', accountNumber: '5100', rootType: 'expense', accountType: 'cost_of_goods_sold' },
      ])

      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_ID,
        defaultCashAccountId: ACC_CASH_ID,
        defaultReceivableAccountId: ACC_AR_ID,
        defaultPayableAccountId: ACC_AP_ID,
        defaultStockAccountId: ACC_INV_ID,
        defaultCOGSAccountId: ACC_COGS_ID,
        defaultGiftCardLiabilityAccountId: ACC_GC_LIABILITY_ID,
        currentFiscalYearId: FY_ID,
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    resetPermissionOverrides()
    process.env.DATABASE_APP_ROLE = 'app_user'
    actAs(USER_SCOPED_MGR, 'manager')

    await withoutTenant(async (tx) => {
      await tx.delete(schema.activityLogs)
      await tx.delete(schema.idempotencyKeys)
      await tx.delete(schema.giftCardTransactions)
      await tx.delete(schema.giftCards)
      await tx.delete(schema.paymentLedger)
      await tx.delete(schema.glEntries)
      await tx.delete(schema.paymentEntryReferences)
      await tx.delete(schema.paymentEntries)
      await tx.delete(schema.purchaseOrderItems)
      await tx.delete(schema.purchaseOrders)
      await tx.delete(schema.restaurantCustomerCollectionItems)
      await tx.delete(schema.restaurantCustomerCollections)
      await tx.delete(schema.restaurantCustomerDisplayReadiness)
      await tx.delete(schema.kitchenOrderItems)
      await tx.delete(schema.kitchenOrders)
      await tx.delete(schema.restaurantOrderItems)
      await tx.delete(schema.restaurantOrders)
      await tx.delete(schema.restaurantTables)
      await tx.delete(schema.recipeIngredients)
      await tx.delete(schema.recipes)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.warehouseStock)
      await tx.delete(schema.sales)
      await tx.delete(schema.staffInvites)
      await tx.delete(schema.userScopes)

      // Clean up any extra accounts/memberships/users created by invite or resolve-user tests
      const baselineUsers = [
        USER_OWNER,
        USER_SCOPED_MGR,
        USER_SCOPED_SYS_MGR,
        USER_CASHIER,
        USER_DEMOTED_ACTOR,
      ]
      const allUsers = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.tenantId, TENANT_ID))
      for (const u of allUsers) {
        if (!baselineUsers.includes(u.id)) {
          await tx.delete(schema.users).where(eq(schema.users.id, u.id))
        }
      }
      const allAccounts = await tx.select({ id: schema.accounts.id }).from(schema.accounts)
      for (const a of allAccounts) {
        if (a.id !== OWNER_ACC_ID) {
          await tx.delete(schema.accountTenants).where(eq(schema.accountTenants.accountId, a.id))
          await tx.delete(schema.accounts).where(eq(schema.accounts.id, a.id))
        }
      }

      // Restore baseline roles/modes and scopes
      await tx
        .update(schema.users)
        .set({ accessMode: 'scoped', role: 'manager', customRoleId: null })
        .where(eq(schema.users.id, USER_SCOPED_MGR))
      await tx
        .update(schema.users)
        .set({ accessMode: 'scoped', role: 'cashier', customRoleId: null })
        .where(eq(schema.users.id, USER_CASHIER))
      await tx
        .update(schema.users)
        .set({ accessMode: 'company', role: 'system_manager', customRoleId: null })
        .where(eq(schema.users.id, USER_DEMOTED_ACTOR))
      await tx.delete(schema.customRoles).where(eq(schema.customRoles.tenantId, TENANT_ID))

      await tx
        .update(schema.warehouses)
        .set({ name: 'WH B', code: 'WH-B' })
        .where(eq(schema.warehouses.id, WH_B))

      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: USER_SCOPED_MGR, activityId: null, branchId: BRANCH_A },
        { tenantId: TENANT_ID, userId: USER_SCOPED_SYS_MGR, activityId: null, branchId: BRANCH_A },
      ])
    })
  })

  afterAll(async () => {
    resetPermissionOverrides()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 1. INVITE ACCEPT ====================

  describe('1. POST /api/invites/[token]/accept', () => {
    it('(a) links an existing unlinked scoped users row and preserves its accessMode and grants', async () => {
      const accountId = crypto.randomUUID()
      const userId = crypto.randomUUID()
      const email = 'scoped-unlinked-invite@example.com'
      const password = 'ExistingUser1!'
      const passwordHash = await bcrypt.hash(password, 4)
      const token = 'r2inv001-link-scoped-user'

      await withoutTenant(async (tx) => {
        await tx.insert(schema.accounts).values({
          id: accountId,
          email,
          passwordHash,
          fullName: 'Scoped Invitee',
          phone: '+96550000010',
          isActive: true,
        })

        await tx.insert(schema.users).values({
          id: userId,
          tenantId: TENANT_ID,
          accountId: null,
          email,
          passwordHash: 'old-staff-hash',
          fullName: 'Scoped Staff',
          role: 'cashier',
          isActive: true,
          accessMode: 'scoped',
        })

        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId,
          activityId: null,
          branchId: BRANCH_A,
        })

        await tx.insert(schema.staffInvites).values({
          email,
          token,
          tenantAssignments: [{ tenantId: TENANT_ID, role: 'manager' }],
          invitedBy: OWNER_ACC_ID,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          acceptedAt: null,
        })
      })

      const res = await acceptInvite(
        new Request(`http://localhost/api/invites/${token}/accept`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password }),
        }),
        { params: Promise.resolve({ token }) }
      )
      expect(res.status).toBe(200)

      const [userRows, grants, inviteRow] = await withoutTenant((tx) =>
        Promise.all([
          tx
            .select()
            .from(schema.users)
            .where(and(eq(schema.users.tenantId, TENANT_ID), eq(schema.users.email, email))),
          tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, userId)),
          tx.query.staffInvites.findFirst({ where: eq(schema.staffInvites.token, token) }),
        ])
      )

      expect(userRows).toHaveLength(1)
      expect(userRows[0].id).toBe(userId)
      expect(userRows[0].accountId).toBe(accountId)
      expect(userRows[0].accessMode).toBe('scoped')
      expect(grants).toHaveLength(1)
      expect(grants[0].branchId).toBe(BRANCH_A)
      expect(inviteRow?.acceptedAt).not.toBeNull()

      const accSession = { user: { id: accountId, accountId, tenantId: TENANT_ID } }
      await withTenant(accSession, async () => {
        expect(getRequestScope(accSession)).toEqual({ mode: 'scoped', branchIds: [BRANCH_A] })
      })
    })

    it('(b) returns 200 with no error when existing users row is already active and already linked', async () => {
      const accountId = crypto.randomUUID()
      const userId = crypto.randomUUID()
      const email = 'already-linked-active@example.com'
      const password = 'ExistingUser2!'
      const passwordHash = await bcrypt.hash(password, 4)
      const token = 'r2inv002-already-active-linked'

      await withoutTenant(async (tx) => {
        await tx.insert(schema.accounts).values({
          id: accountId,
          email,
          passwordHash,
          fullName: 'Active Linked User',
          phone: '+96550000011',
          isActive: true,
        })

        await tx.insert(schema.users).values({
          id: userId,
          tenantId: TENANT_ID,
          accountId,
          email,
          passwordHash,
          fullName: 'Active Linked User',
          role: 'manager',
          isActive: true,
          accessMode: 'scoped',
        })

        await tx.insert(schema.accountTenants).values({
          accountId,
          tenantId: TENANT_ID,
          role: 'manager',
          isOwner: false,
          isActive: true,
        })

        await tx.insert(schema.staffInvites).values({
          email,
          token,
          tenantAssignments: [{ tenantId: TENANT_ID, role: 'manager' }],
          invitedBy: OWNER_ACC_ID,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          acceptedAt: null,
        })
      })

      const res = await acceptInvite(
        new Request(`http://localhost/api/invites/${token}/accept`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password }),
        }),
        { params: Promise.resolve({ token }) }
      )
      expect(res.status).toBe(200)

      const [userRows, inviteRow] = await withoutTenant((tx) =>
        Promise.all([
          tx
            .select()
            .from(schema.users)
            .where(and(eq(schema.users.tenantId, TENANT_ID), eq(schema.users.email, email))),
          tx.query.staffInvites.findFirst({ where: eq(schema.staffInvites.token, token) }),
        ])
      )
      expect(userRows).toHaveLength(1)
      expect(userRows[0].accountId).toBe(accountId)
      expect(userRows[0].isActive).toBe(true)
      expect(userRows[0].accessMode).toBe('scoped')
      expect(inviteRow?.acceptedAt).not.toBeNull()
    })
  })

  // ==================== 2. RESOLVE USER ID ====================

  describe('2. resolveUserIdRequired links unlinked scoped users row without widening scope', () => {
    it('links an existing unlinked scoped users row instead of inserting a second company row', async () => {
      const accountId = crypto.randomUUID()
      const userId = crypto.randomUUID()
      const email = 'resolve-unlinked-scoped@example.com'

      await withoutTenant(async (tx) => {
        await tx.insert(schema.accounts).values({
          id: accountId,
          email,
          passwordHash: 'hash',
          fullName: 'Resolve Scoped',
          phone: '+96550000012',
          isActive: true,
        })

        await tx.insert(schema.accountTenants).values({
          accountId,
          tenantId: TENANT_ID,
          role: 'manager',
          isOwner: false,
          isActive: true,
        })

        await tx.insert(schema.users).values({
          id: userId,
          tenantId: TENANT_ID,
          accountId: null,
          email,
          passwordHash: 'staff-hash',
          fullName: 'Existing Scoped Staff',
          role: 'cashier',
          isActive: true,
          accessMode: 'scoped',
        })

        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId,
          activityId: null,
          branchId: BRANCH_A,
        })
      })

      const resolvedId = await realResolveUserIdRequired({
        user: {
          id: accountId,
          accountId,
          email,
          name: 'Resolve Scoped',
          role: 'manager',
          tenantId: TENANT_ID,
        },
      })

      expect(resolvedId).toBe(userId)

      const userRows = await withoutTenant((tx) =>
        tx
          .select()
          .from(schema.users)
          .where(and(eq(schema.users.tenantId, TENANT_ID), eq(schema.users.email, email)))
      )
      expect(userRows).toHaveLength(1)
      expect(userRows[0].id).toBe(userId)
      expect(userRows[0].accountId).toBe(accountId)
      expect(userRows[0].accessMode).toBe('scoped')
      expect(userRows[0].role).toBe('cashier')

      const accSession = { user: { id: accountId, accountId, tenantId: TENANT_ID } }
      await withTenant(accSession, async () => {
        expect(getRequestScope(accSession)).toEqual({ mode: 'scoped', branchIds: [BRANCH_A] })
      })
    })
  })

  // ==================== 3. RECONCILE BATCH ROLLBACK ====================

  describe('3. POST /api/accounting/payment-reconciliation/reconcile batch rollback', () => {
    it('returns 403 COMPANY_SCOPE_REQUIRED for [saleBranchA, saleBranchB] as a scoped person with zero changes and zero broadcasts', async () => {
      const saleAId = crypto.randomUUID()
      const saleBId = crypto.randomUUID()
      const peId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values([
          {
            id: saleAId,
            tenantId: TENANT_ID,
            invoiceNo: 'INV-REC-A',
            branchId: BRANCH_A,
            customerId: CUSTOMER_ID,
            subtotal: '10.000',
            total: '10.000',
            paidAmount: '0.000',
            status: 'pending',
          },
          {
            id: saleBId,
            tenantId: TENANT_ID,
            invoiceNo: 'INV-REC-B',
            branchId: BRANCH_B,
            customerId: CUSTOMER_ID,
            subtotal: '10.000',
            total: '10.000',
            paidAmount: '0.000',
            status: 'pending',
          },
        ])

        await tx.insert(schema.paymentEntries).values({
          id: peId,
          tenantId: TENANT_ID,
          entryNumber: 'PE-BATCH-1',
          paymentType: 'receive',
          postingDate: '2026-12-09',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidFromAccountId: ACC_AR_ID,
          paidToAccountId: ACC_CASH_ID,
          paidAmount: '20.000',
          receivedAmount: '20.000',
          totalAllocatedAmount: '0.000',
          unallocatedAmount: '20.000',
          status: 'submitted',
          createdBy: USER_OWNER,
        })
      })

      const res = await reconcilePayments(
        makeRequest('http://localhost/api/accounting/payment-reconciliation/reconcile', 'POST', {
          allocations: [
            {
              paymentEntryId: peId,
              referenceType: 'sale',
              referenceId: saleAId,
              referenceNumber: 'INV-REC-A',
              allocatedAmount: 10,
            },
            {
              paymentEntryId: peId,
              referenceType: 'sale',
              referenceId: saleBId,
              referenceNumber: 'INV-REC-B',
              allocatedAmount: 10,
            },
          ],
        })
      )

      // Station 1.9b, review round 2 (finding 1 and section 3b): the route is a
      // company-only screen, so a scoped person is refused before any read or
      // write and nothing changes.
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [saleARows, saleBRows, peRows, refs, ledgerRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.sales).where(eq(schema.sales.id, saleAId)),
          tx.select().from(schema.sales).where(eq(schema.sales.id, saleBId)),
          tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, peId)),
          tx.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.paymentEntryId, peId)),
          tx.select().from(schema.paymentLedger).where(eq(schema.paymentLedger.voucherId, peId)),
        ])
      )

      expect(parseFloat(saleARows[0].paidAmount)).toBe(0)
      expect(saleARows[0].status).toBe('pending')
      expect(parseFloat(saleBRows[0].paidAmount)).toBe(0)
      expect(saleBRows[0].status).toBe('pending')
      expect(parseFloat(peRows[0].totalAllocatedAmount)).toBe(0)
      expect(parseFloat(peRows[0].unallocatedAmount)).toBe(20)
      expect(refs).toHaveLength(0)
      expect(ledgerRows).toHaveLength(0)
    })
  })

  // ==================== 4. SWALLOWED REFUSALS AFTER STOCK WRITE ====================

  describe('4. Stock write routes refuse branch-B warehouse for branch-A scoped actor with 403', () => {
    it('POST /api/stock-adjustments/bulk returns 403 BRANCH_OUT_OF_SCOPE and leaves warehouse_stock.current_stock unchanged', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.warehouseStock).values({
          tenantId: TENANT_ID,
          warehouseId: WH_B,
          itemId: ITEM_ID,
          currentStock: '25.000',
        })
      })

      const res = await bulkAdjustStock(
        makeRequest('http://localhost/api/stock-adjustments/bulk', 'POST', {
          warehouseId: WH_B,
          adjustments: [{ itemId: ITEM_ID, newQuantity: 99, reason: 'Cross-branch adjust' }],
        })
      )

      expect(res).toBeDefined()
      expect(res!.status).toBe(403)
      expect(await res!.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const [stockRows, movements] = await withoutTenant((tx) =>
        Promise.all([
          tx
            .select()
            .from(schema.warehouseStock)
            .where(and(eq(schema.warehouseStock.warehouseId, WH_B), eq(schema.warehouseStock.itemId, ITEM_ID))),
          tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID)),
        ])
      )
      expect(parseFloat(stockRows[0].currentStock)).toBe(25)
      expect(movements).toHaveLength(0)
    })

    it('PUT /api/restaurant-orders/[id] returns 404 ROW_NOT_FOUND when RLS hides a branch-B order and leaves branch-B warehouse_stock.current_stock unchanged', async () => {
      const orderId = crypto.randomUUID()
      const recipeId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.warehouseStock).values({
          tenantId: TENANT_ID,
          warehouseId: WH_B,
          itemId: ITEM_ID,
          currentStock: '25.000',
        })

        await tx.insert(schema.recipes).values({
          id: recipeId,
          tenantId: TENANT_ID,
          name: 'Burger Recipe',
          itemId: MENU_ITEM_ID,
          isActive: true,
        })

        await tx.insert(schema.recipeIngredients).values({
          tenantId: TENANT_ID,
          recipeId,
          ingredientItemId: ITEM_ID,
          quantity: '2.000',
          unit: 'pcs',
        })

        await tx.insert(schema.restaurantOrders).values({
          id: orderId,
          tenantId: TENANT_ID,
          orderNo: 'RO-B-001',
          branchId: BRANCH_B,
          orderType: 'takeaway',
          status: 'closed',
          subtotal: '12.000',
          taxAmount: '0.000',
          total: '12.000',
          createdBy: USER_OWNER,
        })

        await tx.insert(schema.restaurantOrderItems).values({
          tenantId: TENANT_ID,
          orderId,
          itemId: MENU_ITEM_ID,
          itemName: 'Burger Dish',
          quantity: 1,
          unitPrice: '12.000',
        })
      })

      const res = await updateRestaurantOrder(
        makeRequest(`http://localhost/api/restaurant-orders/${orderId}`, 'PUT', {
          status: 'completed', expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
        }, { 'Idempotency-Key': crypto.randomUUID() }),
        idParams(orderId)
      )

      expect(res).toBeDefined()
      expect(res!.status).toBe(404)
      expect(await res!.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })

      const [stockRows, orderRows, movements, salesRows] = await withoutTenant((tx) =>
        Promise.all([
          tx
            .select()
            .from(schema.warehouseStock)
            .where(and(eq(schema.warehouseStock.warehouseId, WH_B), eq(schema.warehouseStock.itemId, ITEM_ID))),
          tx.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, orderId)),
          tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, TENANT_ID)),
          tx.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID)),
        ])
      )
      expect(parseFloat(stockRows[0].currentStock)).toBe(25)
      expect(orderRows[0].status).toBe('closed')
      expect(movements).toHaveLength(0)
      expect(salesRows).toHaveLength(0)
    })
  })

  // ==================== 5. 403 MAPPING SAMPLE ====================

  describe('5. 403-mapping sample across handler classes (never 500)', () => {
    it('withAuthTenantTransaction write: POST /api/purchase-orders returns 403 BRANCH_OUT_OF_SCOPE', async () => {
      const res = await createPurchaseOrder(
        makeRequest('http://localhost/api/purchase-orders', 'POST', {
          supplierId: SUPPLIER_ID,
          warehouseId: WH_B,
          items: [{ itemId: ITEM_ID, itemName: 'Ingredient Item', quantity: 2, unitPrice: 5 }],
        })
      )

      expect(res).toBeDefined()
      expect(res!.status).toBe(403)
      expect(await res!.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const poRows = await withoutTenant((tx) =>
        tx.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.tenantId, TENANT_ID))
      )
      expect(poRows).toHaveLength(0)
    })

    it('withTenant write: PUT /api/warehouses/[id] returns 403 BRANCH_OUT_OF_SCOPE', async () => {
      actAs(USER_SCOPED_SYS_MGR, 'system_manager')

      const res = await updateWarehouse(
        makeRequest(`http://localhost/api/warehouses/${WH_B}`, 'PUT', {
          name: 'Hijacked WH B',
          code: 'WH-B',
        }),
        idParams(WH_B)
      )

      expect(res).toBeDefined()
      expect(res!.status).toBe(403)
      expect(await res!.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const [whRow] = await withoutTenant((tx) =>
        tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, WH_B))
      )
      expect(whRow.name).toBe('WH B')
    })

    it('DELETE handler: DELETE /api/restaurant-orders/[id] returns 404 ROW_NOT_FOUND when RLS hides a branch-B order without touching kitchen order, table, or broadcasting', async () => {
      const orderId = crypto.randomUUID()
      const tableId = crypto.randomUUID()
      const kitchenOrderId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.restaurantTables).values({
          id: tableId,
          tenantId: TENANT_ID,
          name: 'Table B1',
          capacity: 4,
          status: 'occupied',
        })

        await tx.insert(schema.restaurantOrders).values({
          id: orderId,
          tenantId: TENANT_ID,
          orderNo: 'RO-B-DEL',
          branchId: BRANCH_B,
          tableId,
          orderType: 'dine_in',
          status: 'open',
          subtotal: '0.000',
          taxAmount: '0.000',
          total: '0.000',
          createdBy: USER_OWNER,
        })

        await tx.insert(schema.kitchenOrders).values({
          id: kitchenOrderId,
          tenantId: TENANT_ID,
          restaurantOrderId: orderId,
          status: 'pending',
        })
      })

      const res = await deleteRestaurantOrder(
        makeRequest(`http://localhost/api/restaurant-orders/${orderId}`, 'DELETE'),
        idParams(orderId)
      )

      expect(res).toBeDefined()
      expect(res!.status).toBe(404)
      expect(await res!.json()).toMatchObject({ reason: 'ROW_NOT_FOUND' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [orders, kitchens, tables] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.restaurantOrders).where(eq(schema.restaurantOrders.id, orderId)),
          tx.select().from(schema.kitchenOrders).where(eq(schema.kitchenOrders.id, kitchenOrderId)),
          tx.select().from(schema.restaurantTables).where(eq(schema.restaurantTables.id, tableId)),
        ])
      )
      expect(orders).toHaveLength(1)
      expect(kitchens).toHaveLength(1)
      expect(tables[0].status).toBe('occupied')
    })
  })

  // ==================== 6. GIFT CARD REDEEM & IDEMPOTENCY ====================

  describe('6. POST /api/gift-cards/[id]/redeem scoped & idempotency guards', () => {
    it('refuses standalone redemption without saleId for a scoped user with 403 BRANCH_OUT_OF_SCOPE', async () => {
      const cardId = crypto.randomUUID()
      const idemKey = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.giftCards).values({
          id: cardId,
          tenantId: TENANT_ID,
          cardNumber: 'GC-NO-SALE',
          initialBalance: '50.000',
          currentBalance: '50.000',
          status: 'active',
        })
      })

      const res = await redeemGiftCard(
        makeRequest(
          `http://localhost/api/gift-cards/${cardId}/redeem`,
          'POST',
          { amount: 10 },
          { 'Idempotency-Key': idemKey }
        ),
        idParams(cardId)
      )

      expect(res).toBeDefined()
      expect(res!.status).toBe(403)
      expect(await res!.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const [cardRows, keyRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.giftCards).where(eq(schema.giftCards.id, cardId)),
          tx.select().from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, idemKey)),
        ])
      )
      expect(parseFloat(cardRows[0].currentBalance)).toBe(50)
      expect(keyRows).toHaveLength(0)
    })

    it('returns 409 IDEMPOTENCY_SCOPE_UNKNOWN when a scoped user replays a stored key with branch_id = NULL', async () => {
      const cardId = crypto.randomUUID()
      const idemKey = crypto.randomUUID()
      const payload = { amount: '10' }

      // Seed active gift card and start USER_SCOPED_MGR in company mode so the
      // initial standalone redemption succeeds and persists branch_id = NULL.
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.users)
          .set({ accessMode: 'company' })
          .where(eq(schema.users.id, USER_SCOPED_MGR))

        await tx.insert(schema.giftCards).values({
          id: cardId,
          tenantId: TENANT_ID,
          cardNumber: 'GC-REPLAY-NULL',
          initialBalance: '50.000',
          currentBalance: '50.000',
          status: 'active',
        })
      })

      const firstRes = await redeemGiftCard(
        makeRequest(
          `http://localhost/api/gift-cards/${cardId}/redeem`,
          'POST',
          payload,
          { 'Idempotency-Key': idemKey }
        ),
        idParams(cardId)
      )
      expect(firstRes.status).toBe(200)

      // Scope USER_SCOPED_MGR to BRANCH_A and replay the exact same key
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.users)
          .set({ accessMode: 'scoped' })
          .where(eq(schema.users.id, USER_SCOPED_MGR))
      })

      const replayRes = await redeemGiftCard(
        makeRequest(
          `http://localhost/api/gift-cards/${cardId}/redeem`,
          'POST',
          payload,
          { 'Idempotency-Key': idemKey }
        ),
        idParams(cardId)
      )

      expect(replayRes.status).toBe(409)
      expect(await replayRes.json()).toMatchObject({ reason: 'IDEMPOTENCY_SCOPE_UNKNOWN' })
    })

    it('still returns 503 when an in_progress key is retried by a scoped user', async () => {
      const cardId = crypto.randomUUID()
      const saleAId = crypto.randomUUID()
      const idemKey = crypto.randomUUID()
      const payload = { amount: '10', saleId: saleAId }

      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values({
          id: saleAId,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-GC-A',
          branchId: BRANCH_A,
          subtotal: '10.000',
          total: '10.000',
          status: 'completed',
        })

        await tx.insert(schema.giftCards).values({
          id: cardId,
          tenantId: TENANT_ID,
          cardNumber: 'GC-IN-PROG',
          initialBalance: '50.000',
          currentBalance: '50.000',
          status: 'active',
        })

        await tx.insert(schema.idempotencyKeys).values({
          tenantId: TENANT_ID,
          scope: 'gift-card.redeem',
          key: idemKey,
          userId: USER_SCOPED_MGR,
          membershipId: null,
          routeResources: { giftCardId: cardId },
          requestHash: hashRequest('POST /api/gift-cards/[id]/redeem', { giftCardId: cardId }, payload),
          status: 'in_progress',
          branchId: null,
        })
      })

      const res = await redeemGiftCard(
        makeRequest(
          `http://localhost/api/gift-cards/${cardId}/redeem`,
          'POST',
          payload,
          { 'Idempotency-Key': idemKey }
        ),
        idParams(cardId)
      )

      expect(res.status).toBe(503)
    })
  })

  // ==================== 7. PUT /api/users/[id]/scope ====================

  describe('7. PUT /api/users/[id]/scope round 2 rules', () => {
    it('(a) allows setting accessMode to company on a scoped non-owner manageTenant holder', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.customRoles).values({
          id: CUSTOM_ROLE_ID,
          tenantId: TENANT_ID,
          name: 'Tenant Admin Role',
          slug: 'tenant-admin-role',
          baseRole: 'manager',
        })
        await tx
          .update(schema.users)
          .set({ customRoleId: CUSTOM_ROLE_ID, accessMode: 'scoped' })
          .where(eq(schema.users.id, USER_CASHIER))
        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId: USER_CASHIER,
          activityId: null,
          branchId: BRANCH_A,
        })
      })

      registerPermissionOverrides({
        getPermissionOverride: () => undefined,
        getCustomRolePermission: (_tenantId, customRoleId, permission) =>
          customRoleId === CUSTOM_ROLE_ID && permission === 'manageTenant' ? true : undefined,
        getCustomRoleBaseRole: () => 'manager',
      })

      actAs(USER_OWNER, 'owner')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_CASHIER}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_CASHIER)
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ accessMode: 'company', grants: [], updatedAt: expect.any(String) })

      const [targetRows, remainingGrants] = await withoutTenant((tx) =>
        Promise.all([
          tx.select({ accessMode: schema.users.accessMode }).from(schema.users).where(eq(schema.users.id, USER_CASHIER)),
          tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, USER_CASHIER)),
        ])
      )
      expect(targetRows[0].accessMode).toBe('company')
      expect(remainingGrants).toHaveLength(0)
    })

    it('(b) returns grants: [] and logs empty grant ids in company mode even when activityIds/branchIds are sent', async () => {
      actAs(USER_OWNER, 'owner')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [ACT_ID],
          branchIds: [BRANCH_A],
        }),
        idParams(USER_SCOPED_MGR)
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ accessMode: 'company', grants: [], updatedAt: expect.any(String) })

      const [grants, auditRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, USER_SCOPED_MGR)),
          tx
            .select()
            .from(schema.activityLogs)
            .where(and(eq(schema.activityLogs.tenantId, TENANT_ID), eq(schema.activityLogs.entityType, 'user_scope')))
            .orderBy(desc(schema.activityLogs.createdAt)),
        ])
      )
      expect(grants).toHaveLength(0)
      expect(auditRows[0].metadata).toEqual({
        accessMode: 'company',
        activityIds: [],
        branchIds: [],
      })
    })

    it('(c) uses the DB role of the actor when the actor was demoted after the JWT was issued', async () => {
      // USER_DEMOTED_ACTOR has DB role 'system_manager' (rank 70), while target
      // USER_SCOPED_MGR has DB role 'manager' (rank 80). The stale JWT claims 'manager'.
      actAs(USER_DEMOTED_ACTOR, 'manager')

      const res = await putUserScope(
        makeRequest(`http://localhost/api/users/${USER_SCOPED_MGR}/scope`, 'PUT', {
          accessMode: 'company',
          activityIds: [],
          branchIds: [],
        }),
        idParams(USER_SCOPED_MGR)
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'SCOPE_TARGET_NOT_MODIFIABLE' })

      const [targetRows, grants] = await withoutTenant((tx) =>
        Promise.all([
          tx.select({ accessMode: schema.users.accessMode }).from(schema.users).where(eq(schema.users.id, USER_SCOPED_MGR)),
          tx.select().from(schema.userScopes).where(eq(schema.userScopes.userId, USER_SCOPED_MGR)),
        ])
      )
      expect(targetRows[0].accessMode).toBe('scoped')
      expect(grants).toHaveLength(1)
    })
  })
})
