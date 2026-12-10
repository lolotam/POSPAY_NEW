/** @jest-environment node */

/**
 * Station 1.9a — 403 BRANCH_OUT_OF_SCOPE responses across routes and full rollback
 * of accounting writes referencing a sale hidden by RLS (PGlite).
 *
 * Covers:
 * - payment-entries/[id]/cancel -> 403 COMPANY_SCOPE_REQUIRED (company-only screen, not 500)
 * - payment-reconciliation/reconcile -> 403 COMPANY_SCOPE_REQUIRED (company-only screen, not 500)
 * - stock-transfers/[id] PUT (update) -> 403 BRANCH_OUT_OF_SCOPE (not 500)
 * - pos-profiles/[id]/users POST -> 403 BRANCH_OUT_OF_SCOPE (not 500)
 * - gift-cards/[id]/redeem -> 403 BRANCH_OUT_OF_SCOPE (not 500)
 * - Accounting writes (submit, cancel, unreconcile) referencing a sale hidden by RLS
 *   roll back completely with zero partial rows.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as cancelPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/cancel/route'
import { POST as submitPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { POST as reconcilePayments } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcilePayments } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { PUT as updateStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { POST as replacePosProfileUsers } from '@/app/api/pos-profiles/[id]/users/route'
import { POST as redeemGiftCard } from '@/app/api/gift-cards/[id]/redeem/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_OWNER = '22222222-2222-4222-8222-222222222221'
const USER_SCOPED_MGR = '22222222-2222-4222-8222-222222222222'
const USER_SCOPED_SYS_MGR = '22222222-2222-4222-8222-222222222223'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const PROFILE_A = '66666666-6666-4666-8666-666666666661'
const PROFILE_B = '66666666-6666-4666-8666-666666666662'

const CUSTOMER_ID = '77777777-7777-4777-8777-777777777771'
const SUPPLIER_ID = '77777777-7777-4777-8777-777777777772'
const ITEM_ID = '77777777-7777-4777-8777-777777777773'

const FY_ID = '88888888-8888-4888-8888-888888888881'
const ACC_CASH_ID = '88888888-8888-4888-8888-888888888882'
const ACC_AR_ID = '88888888-8888-4888-8888-888888888883'
const ACC_AP_ID = '88888888-8888-4888-8888-888888888884'

function buildSession(userId: string, role: 'owner' | 'manager' | 'system_manager' = 'manager') {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@example.com`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'scope-403-test',
      tenantName: 'Scope 403 Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function actAs(userId: string, role: 'owner' | 'manager' | 'system_manager' = 'manager') {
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

describe('Station 1.9a: 403 BRANCH_OUT_OF_SCOPE routes and accounting RLS rollback (PGlite)', () => {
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
        name: 'Scope 403 Tenant',
        slug: 'scope-403-tenant',
        email: 'scope403@example.com',
        businessType: 'retail',
        currency: 'KWD',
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
          id: USER_SCOPED_SYS_MGR,
          tenantId: TENANT_ID,
          email: 'scoped-sys@example.com',
          passwordHash: 'hash',
          fullName: 'Scoped System Manager',
          role: 'system_manager',
          accessMode: 'scoped',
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

      await tx.insert(schema.posProfiles).values([
        { id: PROFILE_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'Reg A', code: 'REG-A', warehouseId: WH_A, status: 'active', isDefault: true },
        { id: PROFILE_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'Reg B', code: 'REG-B', warehouseId: WH_B, status: 'active', isDefault: false },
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

      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Item 1',
        trackStock: true,
        costPrice: '5.000',
        sellingPrice: '10.000',
      })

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
        { id: ACC_AP_ID, tenantId: TENANT_ID, currency: 'KWD', name: 'AP', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
      ])

      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_ID,
        defaultCashAccountId: ACC_CASH_ID,
        defaultReceivableAccountId: ACC_AR_ID,
        defaultPayableAccountId: ACC_AP_ID,
        currentFiscalYearId: FY_ID,
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    actAs(USER_SCOPED_MGR, 'manager')

    await withoutTenant(async (tx) => {
      await tx.delete(schema.idempotencyKeys)
      await tx.delete(schema.giftCardTransactions)
      await tx.delete(schema.giftCards)
      await tx.delete(schema.paymentLedger)
      await tx.delete(schema.glEntries)
      await tx.delete(schema.paymentEntryReferences)
      await tx.delete(schema.paymentEntries)
      await tx.delete(schema.purchases)
      await tx.delete(schema.sales)
      await tx.delete(schema.stockTransferItems)
      await tx.delete(schema.stockTransfers)
      await tx.delete(schema.posProfileUsers)
      await tx.delete(schema.userScopes)

      // Default scope for both scoped actors: BRANCH_A only
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: USER_SCOPED_MGR, activityId: null, branchId: BRANCH_A },
        { tenantId: TENANT_ID, userId: USER_SCOPED_SYS_MGR, activityId: null, branchId: BRANCH_A },
      ])
    })
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  // ==================== 5. 403 BRANCH_OUT_OF_SCOPE ====================

  describe('5. 403 BRANCH_OUT_OF_SCOPE across routes (not 500)', () => {
    it('POST /api/accounting/payment-entries/[id]/cancel refuses a scoped person with 403 COMPANY_SCOPE_REQUIRED and reverses no GL entry', async () => {
      const purchaseId = crypto.randomUUID()
      const peId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.purchases).values({
          id: purchaseId,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-B-001',
          supplierId: SUPPLIER_ID,
          warehouseId: WH_B,
          branchId: BRANCH_B,
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '10.000',
          status: 'paid',
        })

        await tx.insert(schema.paymentEntries).values({
          id: peId,
          tenantId: TENANT_ID,
          entryNumber: 'PE-001',
          paymentType: 'pay',
          postingDate: '2026-12-09',
          partyType: 'supplier',
          partyId: SUPPLIER_ID,
          paidFromAccountId: ACC_CASH_ID,
          paidToAccountId: ACC_AP_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          status: 'submitted',
          createdBy: USER_OWNER,
        })

        await tx.insert(schema.paymentEntryReferences).values({
          tenantId: TENANT_ID,
          paymentEntryId: peId,
          referenceType: 'purchase',
          referenceId: purchaseId,
          referenceNumber: 'PI-B-001',
          totalAmount: '10.000',
          outstandingAmount: '10.000',
          allocatedAmount: '10.000',
        })

        await tx.insert(schema.glEntries).values([
          {
            tenantId: TENANT_ID,
            postingDate: '2026-12-09',
            accountId: ACC_AP_ID,
            debit: '10.000',
            credit: '0.000',
            voucherType: 'payment_entry',
            voucherId: peId,
            voucherNumber: 'PE-001',
            fiscalYearId: FY_ID,
          },
          {
            tenantId: TENANT_ID,
            postingDate: '2026-12-09',
            accountId: ACC_CASH_ID,
            debit: '0.000',
            credit: '10.000',
            voucherType: 'payment_entry',
            voucherId: peId,
            voucherNumber: 'PE-001',
            fiscalYearId: FY_ID,
          },
        ])
      })

      const res = await cancelPaymentEntry(
        makeRequest(`http://localhost/api/accounting/payment-entries/${peId}/cancel`, 'POST', {
          cancellationReason: 'Cross-branch cancel should fail',
        }),
        idParams(peId)
      )

      // Station 1.9b, review round 2 (finding 1 and section 3b): the route is a
      // company-only screen, so a scoped person is refused before any read or
      // write and nothing changes.
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const [peRows, glRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, peId)),
          tx.select().from(schema.glEntries).where(eq(schema.glEntries.voucherId, peId)),
        ])
      )
      expect(peRows[0].status).toBe('submitted')
      expect(glRows).toHaveLength(2)
    })

    it('POST /api/accounting/payment-reconciliation/reconcile refuses a scoped person with 403 COMPANY_SCOPE_REQUIRED and allocates nothing', async () => {
      const purchaseId = crypto.randomUUID()
      const peId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.purchases).values({
          id: purchaseId,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-B-002',
          supplierId: SUPPLIER_ID,
          warehouseId: WH_B,
          branchId: BRANCH_B,
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '0.000',
          status: 'pending',
        })

        await tx.insert(schema.paymentEntries).values({
          id: peId,
          tenantId: TENANT_ID,
          entryNumber: 'PE-002',
          paymentType: 'pay',
          postingDate: '2026-12-09',
          partyType: 'supplier',
          partyId: SUPPLIER_ID,
          paidFromAccountId: ACC_CASH_ID,
          paidToAccountId: ACC_AP_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '0.000',
          unallocatedAmount: '10.000',
          status: 'submitted',
          createdBy: USER_OWNER,
        })
      })

      const res = await reconcilePayments(
        makeRequest('http://localhost/api/accounting/payment-reconciliation/reconcile', 'POST', {
          allocations: [
            {
              paymentEntryId: peId,
              referenceType: 'purchase',
              referenceId: purchaseId,
              referenceNumber: 'PI-B-002',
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

      const [refs, peRows, purchaseRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.paymentEntryId, peId)),
          tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, peId)),
          tx.select().from(schema.purchases).where(eq(schema.purchases.id, purchaseId)),
        ])
      )
      expect(refs).toHaveLength(0)
      expect(parseFloat(peRows[0].unallocatedAmount)).toBe(10)
      expect(parseFloat(purchaseRows[0].paidAmount)).toBe(0)
    })

    it('PUT /api/stock-transfers/[id] (update) returns 403 BRANCH_OUT_OF_SCOPE when fromBranchId is outside actor scope', async () => {
      const transferId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.stockTransfers).values({
          id: transferId,
          tenantId: TENANT_ID,
          transferNo: 'ST-B-A-001',
          fromWarehouseId: WH_B,
          toWarehouseId: WH_A,
          fromBranchId: BRANCH_B,
          toBranchId: BRANCH_A,
          status: 'draft',
          notes: 'Original notes',
          requestedBy: USER_OWNER,
        })
      })

      const res = await updateStockTransfer(
        makeRequest(`http://localhost/api/stock-transfers/${transferId}`, 'PUT', {
          action: 'update',
          notes: 'Tampered notes',
        }),
        idParams(transferId)
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const [transfer] = await withoutTenant((tx) =>
        tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, transferId))
      )
      expect(transfer.notes).toBe('Original notes')
    })

    it('POST /api/pos-profiles/[id]/users returns 403 BRANCH_OUT_OF_SCOPE when register belongs to an out-of-scope branch', async () => {
      actAs(USER_SCOPED_SYS_MGR, 'system_manager')

      const res = await replacePosProfileUsers(
        makeRequest(`http://localhost/api/pos-profiles/${PROFILE_B}/users`, 'POST', {
          userIds: [USER_SCOPED_MGR],
          defaultUserId: USER_SCOPED_MGR,
        }),
        idParams(PROFILE_B)
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const assigned = await withoutTenant((tx) =>
        tx.select().from(schema.posProfileUsers).where(eq(schema.posProfileUsers.posProfileId, PROFILE_B))
      )
      expect(assigned).toHaveLength(0)
    })

    it('POST /api/gift-cards/[id]/redeem returns 403 BRANCH_OUT_OF_SCOPE (not 500) when replaying a key after losing the sale branch', async () => {
      const cardId = crypto.randomUUID()
      const saleBId = crypto.randomUUID()
      const idemKey = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.userScopes).values({
          tenantId: TENANT_ID,
          userId: USER_SCOPED_MGR,
          activityId: null,
          branchId: BRANCH_B,
        })
        await tx.insert(schema.sales).values({
          id: saleBId,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-GC-B',
          branchId: BRANCH_B,
          subtotal: '10.000',
          total: '10.000',
          status: 'completed',
        })
        await tx.insert(schema.giftCards).values({
          id: cardId,
          tenantId: TENANT_ID,
          cardNumber: 'GC-100',
          initialBalance: '50.000',
          currentBalance: '50.000',
          status: 'active',
        })
      })

      // First redemption succeeds while user has BRANCH_B; idempotency key is stamped with BRANCH_B.
      const firstRes = await redeemGiftCard(
        makeRequest(
          `http://localhost/api/gift-cards/${cardId}/redeem`,
          'POST',
          { amount: 10, saleId: saleBId },
          { 'Idempotency-Key': idemKey }
        ),
        idParams(cardId)
      )
      expect(firstRes.status).toBe(200)

      // Revoke BRANCH_B from user scope
      await withoutTenant(async (tx) => {
        await tx.delete(schema.userScopes).where(eq(schema.userScopes.branchId, BRANCH_B))
      })

      // Retry with same Idempotency-Key -> must return 403 BRANCH_OUT_OF_SCOPE, not 500
      const retryRes = await redeemGiftCard(
        makeRequest(
          `http://localhost/api/gift-cards/${cardId}/redeem`,
          'POST',
          { amount: 10, saleId: saleBId },
          { 'Idempotency-Key': idemKey }
        ),
        idParams(cardId)
      )
      expect(retryRes.status).toBe(403)
      expect(await retryRes.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })

      const [card] = await withoutTenant((tx) =>
        tx.select().from(schema.giftCards).where(eq(schema.giftCards.id, cardId))
      )
      expect(parseFloat(card.currentBalance)).toBe(40)
    })
  })

  // ==================== 7. ACCOUNTING RLS ROLLBACK ====================

  describe('7. Accounting writes referencing a sale hidden by RLS roll back completely', () => {
    it('POST /api/accounting/payment-entries/[id]/submit refuses a scoped person before any write (OD-3)', async () => {
      const saleBId = crypto.randomUUID()
      const peId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values({
          id: saleBId,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-HIDDEN-1',
          branchId: BRANCH_B,
          customerId: CUSTOMER_ID,
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '0.000',
          status: 'pending',
        })

        await tx.insert(schema.paymentEntries).values({
          id: peId,
          tenantId: TENANT_ID,
          entryNumber: 'PE-SUB-1',
          paymentType: 'receive',
          postingDate: '2026-12-09',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidFromAccountId: ACC_AR_ID,
          paidToAccountId: ACC_CASH_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          status: 'draft',
          createdBy: USER_OWNER,
        })

        await tx.insert(schema.paymentEntryReferences).values({
          tenantId: TENANT_ID,
          paymentEntryId: peId,
          referenceType: 'sale',
          referenceId: saleBId,
          referenceNumber: 'INV-HIDDEN-1',
          totalAmount: '10.000',
          outstandingAmount: '10.000',
          allocatedAmount: '10.000',
        })
      })

      const res = await submitPaymentEntry(
        makeRequest(`http://localhost/api/accounting/payment-entries/${peId}/submit`, 'POST'),
        idParams(peId)
      )

      // Station 1.9b (OD-3): the accounting screens are company-only, so a
      // scoped person is refused before any read and before any write; the
      // rollback of the ledger stays as the defence behind that refusal.
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const [peRows, glRows, ledgerRows, saleRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, peId)),
          tx.select().from(schema.glEntries).where(eq(schema.glEntries.voucherId, peId)),
          tx.select().from(schema.paymentLedger).where(eq(schema.paymentLedger.voucherId, peId)),
          tx.select().from(schema.sales).where(eq(schema.sales.id, saleBId)),
        ])
      )

      expect(peRows[0].status).toBe('draft')
      expect(glRows).toHaveLength(0)
      expect(ledgerRows).toHaveLength(0)
      expect(parseFloat(saleRows[0].paidAmount)).toBe(0)
    })

    it('POST /api/accounting/payment-entries/[id]/cancel refuses a scoped person with 403 COMPANY_SCOPE_REQUIRED and reverses no GL entry of a sale hidden by RLS', async () => {
      const saleBId = crypto.randomUUID()
      const peId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values({
          id: saleBId,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-HIDDEN-2',
          branchId: BRANCH_B,
          customerId: CUSTOMER_ID,
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '10.000',
          status: 'completed',
        })

        await tx.insert(schema.paymentEntries).values({
          id: peId,
          tenantId: TENANT_ID,
          entryNumber: 'PE-CAN-1',
          paymentType: 'receive',
          postingDate: '2026-12-09',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidFromAccountId: ACC_AR_ID,
          paidToAccountId: ACC_CASH_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          status: 'submitted',
          createdBy: USER_OWNER,
        })

        await tx.insert(schema.paymentEntryReferences).values({
          tenantId: TENANT_ID,
          paymentEntryId: peId,
          referenceType: 'sale',
          referenceId: saleBId,
          referenceNumber: 'INV-HIDDEN-2',
          totalAmount: '10.000',
          outstandingAmount: '10.000',
          allocatedAmount: '10.000',
        })

        await tx.insert(schema.glEntries).values([
          {
            tenantId: TENANT_ID,
            postingDate: '2026-12-09',
            accountId: ACC_CASH_ID,
            debit: '10.000',
            credit: '0.000',
            voucherType: 'payment_entry',
            voucherId: peId,
            voucherNumber: 'PE-CAN-1',
            fiscalYearId: FY_ID,
          },
          {
            tenantId: TENANT_ID,
            postingDate: '2026-12-09',
            accountId: ACC_AR_ID,
            debit: '0.000',
            credit: '10.000',
            voucherType: 'payment_entry',
            voucherId: peId,
            voucherNumber: 'PE-CAN-1',
            fiscalYearId: FY_ID,
          },
        ])

        await tx.insert(schema.paymentLedger).values({
          tenantId: TENANT_ID,
          postingDate: '2026-12-09',
          accountType: 'receivable',
          accountId: ACC_AR_ID,
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          voucherType: 'payment_entry',
          voucherId: peId,
          againstVoucherType: 'sale',
          againstVoucherId: saleBId,
          amount: '-10.000',
        })
      })

      const res = await cancelPaymentEntry(
        makeRequest(`http://localhost/api/accounting/payment-entries/${peId}/cancel`, 'POST', {
          cancellationReason: 'Sale hidden by RLS must roll back',
        }),
        idParams(peId)
      )

      // Station 1.9b, review round 2 (finding 1 and section 3b): the route is a
      // company-only screen, so a scoped person is refused before any read or
      // write and nothing changes.
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const [peRows, glRows, ledgerRows, saleRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, peId)),
          tx.select().from(schema.glEntries).where(eq(schema.glEntries.voucherId, peId)),
          tx.select().from(schema.paymentLedger).where(eq(schema.paymentLedger.voucherId, peId)),
          tx.select().from(schema.sales).where(eq(schema.sales.id, saleBId)),
        ])
      )

      expect(peRows[0].status).toBe('submitted')
      expect(glRows).toHaveLength(2)
      expect(ledgerRows).toHaveLength(1)
      expect(parseFloat(saleRows[0].paidAmount)).toBe(10)
    })

    it('POST /api/accounting/payment-reconciliation/unreconcile refuses a scoped person with 403 COMPANY_SCOPE_REQUIRED and updates no PE of a sale hidden by RLS', async () => {
      const saleBId = crypto.randomUUID()
      const peId = crypto.randomUUID()
      const refId = crypto.randomUUID()

      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values({
          id: saleBId,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-HIDDEN-3',
          branchId: BRANCH_B,
          customerId: CUSTOMER_ID,
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '10.000',
          status: 'completed',
        })

        await tx.insert(schema.paymentEntries).values({
          id: peId,
          tenantId: TENANT_ID,
          entryNumber: 'PE-UNREC-1',
          paymentType: 'receive',
          postingDate: '2026-12-09',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidFromAccountId: ACC_AR_ID,
          paidToAccountId: ACC_CASH_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          status: 'submitted',
          createdBy: USER_OWNER,
        })

        await tx.insert(schema.paymentEntryReferences).values({
          id: refId,
          tenantId: TENANT_ID,
          paymentEntryId: peId,
          referenceType: 'sale',
          referenceId: saleBId,
          referenceNumber: 'INV-HIDDEN-3',
          totalAmount: '10.000',
          outstandingAmount: '10.000',
          allocatedAmount: '10.000',
        })

        await tx.insert(schema.paymentLedger).values({
          tenantId: TENANT_ID,
          postingDate: '2026-12-09',
          accountType: 'receivable',
          accountId: ACC_AR_ID,
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          voucherType: 'payment_entry',
          voucherId: peId,
          againstVoucherType: 'sale',
          againstVoucherId: saleBId,
          amount: '-10.000',
        })
      })

      const res = await unreconcilePayments(
        makeRequest('http://localhost/api/accounting/payment-reconciliation/unreconcile', 'POST', {
          paymentEntryReferenceIds: [refId],
        })
      )

      // Station 1.9b, review round 2 (finding 1 and section 3b): the route is a
      // company-only screen, so a scoped person is refused before any read or
      // write and nothing changes.
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const [peRows, refRows, ledgerRows, saleRows] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, peId)),
          tx.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.id, refId)),
          tx.select().from(schema.paymentLedger).where(eq(schema.paymentLedger.voucherId, peId)),
          tx.select().from(schema.sales).where(eq(schema.sales.id, saleBId)),
        ])
      )

      expect(parseFloat(peRows[0].totalAllocatedAmount)).toBe(10)
      expect(parseFloat(peRows[0].unallocatedAmount)).toBe(0)
      expect(refRows).toHaveLength(1)
      expect(ledgerRows).toHaveLength(1)
      expect(parseFloat(saleRows[0].paidAmount)).toBe(10)
    })
  })
})
