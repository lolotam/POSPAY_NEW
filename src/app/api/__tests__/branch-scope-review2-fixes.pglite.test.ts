/** @jest-environment node */

/**
 * Station 1.9b, review round 2: the behaviour of the six fixes of the Carbon
 * round 2 review, on the routes (PGlite).
 *
 * - Finding 1 + section 3(b): the six write routes of the accounting and of the
 *   OD-3 families answer 403 COMPANY_SCOPE_REQUIRED to a scoped person before
 *   any read, including a payment entry without references and an allocation
 *   against a journal entry.
 * - Finding 2: a source attachment of another branch (and a private file) can
 *   no longer be linked onto an estimate of the person's own branch, and the
 *   number of the source estimate of another branch is no longer revealed.
 * - Finding 3: a work order without a stock location and the item list no
 *   longer expose the stock of the branches outside the scope.
 * - Finding 4: the cost history is a company-only screen, and the answer of
 *   PUT /api/users/[id]/warehouses carries only the assignments of the scope.
 * - Finding 5: the comments and the activity of the documents of the person's
 *   own branch answer 200/201, and their broadcast carries the branches of the
 *   document under the entity type the listeners subscribe to.
 * - Finding 6: the credit history of a customer is a company-only screen (Codex
 *   final review P0 #5): a scoped person is refused before any read, and the
 *   company reads the page of 50 rows of the whole history.
 */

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
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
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
  invalidateStorageCache: jest.fn(),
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

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
  // The completion of a layaway settles the sale with the advance of the
  // customer, so the route asks for the account before it posts (R06).
  requireCustomerAdvancesAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postPurchaseToGL: jest.fn(async () => null),
  postStockAdjustmentToGL: jest.fn(async () => null),
  postStockTransferToGL: jest.fn(async () => null),
  postVoidToGL: jest.fn(async () => null),
  postCustomerCreditToGL: jest.fn(async () => null),
  postWorkOrderInvoiceWipToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
  auditPurchaseIntegrity: jest.fn(),
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files')
  return {
    ...actual,
    storeFile: jest.fn(async () => ({ fileUrl: 'https://files.test/stored' })),
    deleteStoredFile: jest.fn(async () => {}),
  }
})

// The real implementation by default; one test replaces it to prove that the
// catch of /api/document-activity maps a refusal of the scope (B14).
jest.mock('@/lib/branches/document-scope', () => {
  const actual = jest.requireActual('@/lib/branches/document-scope')
  return { ...actual, documentBranches: jest.fn(actual.documentBranches) }
})

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { computeFileHash } from '@/lib/files'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { documentBranches } from '@/lib/branches/document-scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { POST as cancelPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/cancel/route'
import { POST as reconcilePayments } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcilePayments } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { POST as convertRequisition } from '@/app/api/purchase-requisitions/[id]/convert-to-po/route'
import { POST as convertQuotation } from '@/app/api/supplier-quotations/[id]/convert-to-po/route'
import { POST as linkAttachments } from '@/app/api/insurance-estimates/[id]/attachments/link/route'
import { POST as uploadAttachment } from '@/app/api/insurance-estimates/[id]/attachments/route'
import { GET as getWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as invoiceWorkOrder } from '@/app/api/work-orders/[id]/invoice/route'
import { GET as listItems } from '@/app/api/items/route'
import { GET as getCostHistory } from '@/app/api/items/[id]/cost-history/route'
import { PUT as putUserWarehouses } from '@/app/api/users/[id]/warehouses/route'
import { GET as listComments, POST as createComment } from '@/app/api/comments/route'
import { DELETE as deleteComment } from '@/app/api/comments/[id]/route'
import { GET as getDocumentActivity } from '@/app/api/document-activity/route'
import { GET as getWorkOrderActivity } from '@/app/api/work-orders/[id]/activity/route'
import { GET as getCustomerCredit, POST as postCustomerCredit } from '@/app/api/customers/[id]/credit/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockDocumentBranches = documentBranches as jest.Mock
const actualDocumentBranches = jest.requireActual('@/lib/branches/document-scope').documentBranches as (
  ...args: unknown[]
) => Promise<unknown>

const TENANT_ID = '11111111-1111-4111-8111-1111111111b1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222b1'
const SCOPED_A_ID = '22222222-2222-4222-8222-2222222222b2'
const TARGET_USER_ID = '22222222-2222-4222-8222-2222222222b3'
const ACT_ID = '33333333-3333-4333-8333-3333333333b1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444b1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444b2'
const WH_A = '55555555-5555-4555-8555-5555555555b1'
const WH_B = '55555555-5555-4555-8555-5555555555b2'
const SUPPLIER_ID = '66666666-6666-4666-8666-6666666666b1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666b2'
const VEHICLE_ID = '66666666-6666-4666-8666-6666666666b3'
const ITEM_A = '66666666-6666-4666-8666-6666666666b4'
const ITEM_B = '66666666-6666-4666-8666-6666666666b5'
const ITEM_SERVICE = '66666666-6666-4666-8666-6666666666b6'
const SALE_A = '77777777-7777-4777-8777-7777777777b1'
const SALE_B = '77777777-7777-4777-8777-7777777777b2'
const SO_A = '77777777-7777-4777-8777-7777777777b3'
const WO_A = '77777777-7777-4777-8777-7777777777b4'
const WO_B = '77777777-7777-4777-8777-7777777777b5'
const WO_PART = '77777777-7777-4777-8777-7777777777b6'
const EST_A = '88888888-8888-4888-8888-8888888888b1'
const EST_B = '88888888-8888-4888-8888-8888888888b2'
const EST_A2 = '88888888-8888-4888-8888-8888888888b3'
const PE_ID = '99999999-9999-4999-8999-9999999999b1'
const PE_REF_ID = '99999999-9999-4999-8999-9999999999b2'
const JE_ID = '99999999-9999-4999-8999-9999999999b3'
const JE_ITEM_ID = '99999999-9999-4999-8999-9999999999b4'
const LAYAWAY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa101'
const REQ_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa102'
const QUO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa103'
const FILE_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb201'
const FILE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb202'
const FILE_PRIVATE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb203'
const COMMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb204'
const FY_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccb1'
const ACC_CASH_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccb2'
const ACC_AR_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccb3'

type TestRole = 'owner' | 'manager'

function buildSession(userId: string, role: TestRole) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: userId + '@review2.test',
      name: 'User ' + userId,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'review2-test',
      tenantName: 'Review 2 Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

/** A fresh session object per call: the scope is kept on the session object. */
function actAs(userId: string, role: TestRole = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => buildSession(userId, role))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

interface RouteAnswer {
  status: number
  body: unknown
}

/** The answer of a handler; a handler that rethrows answers the 500 the server would send. */
async function callRoute(handler: () => Promise<Response | undefined>): Promise<RouteAnswer> {
  try {
    const res = await handler()
    if (!res) return { status: 500, body: { error: 'the handler answered nothing' } }
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: res.status, body }
  } catch (error) {
    return { status: 500, body: { error: error instanceof Error ? error.message : String(error) } }
  }
}

async function readCounter(series: string): Promise<number | null> {
  const rows = await withoutTenant((tx) =>
    tx
      .select({ lastValue: schema.documentCounters.lastValue })
      .from(schema.documentCounters)
      .where(and(eq(schema.documentCounters.tenantId, TENANT_ID), eq(schema.documentCounters.series, series)))
      .limit(1)
  )
  return rows.length > 0 ? Number(rows[0].lastValue) : null
}

function pngBuffer(payload: string): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(payload, 'utf8'),
  ])
}

describe('Station 1.9b review round 2: the six fixes on the routes (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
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
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Review 2 Tenant',
        slug: 'review2-test',
        email: 'owner@review2.test',
        businessType: 'auto_service',
        currency: 'KWD',
        timezone: 'UTC',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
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
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@review2.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_A_ID, tenantId: TENANT_ID, email: 'scoped@review2.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: TARGET_USER_ID, tenantId: TENANT_ID, email: 'target@review2.test', passwordHash: 'h', fullName: 'Target', role: 'cashier', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_A_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Supplier' })
      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Customer' })
      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        customerId: CUSTOMER_ID,
        make: 'Toyota',
        model: 'Camry',
        licensePlate: 'R2-001',
      })
      await tx.insert(schema.items).values([
        { id: ITEM_A, tenantId: TENANT_ID, name: 'Part A', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '5.000' },
        { id: ITEM_B, tenantId: TENANT_ID, name: 'Part B', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '5.000' },
        { id: ITEM_SERVICE, tenantId: TENANT_ID, name: 'Diagnostic', kind: 'service', durationMinutes: 30, trackStock: false, sellingPrice: '20.000', costPrice: '0.000' },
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
      ])
      await tx.insert(schema.accountingSettings).values({
        tenantId: TENANT_ID,
        defaultCashAccountId: ACC_CASH_ID,
        defaultReceivableAccountId: ACC_AR_ID,
        currentFiscalYearId: FY_ID,
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    mockDocumentBranches.mockImplementation(actualDocumentBranches)
    actAs(SCOPED_A_ID, 'manager')

    await withoutTenant(async (tx) => {
      await tx.delete(schema.documentComments)
      await tx.delete(schema.activityLogs)
      await tx.delete(schema.customerCreditTransactions)
      await tx.delete(schema.files)
      await tx.delete(schema.paymentLedger)
      await tx.delete(schema.paymentEntryReferences)
      await tx.delete(schema.paymentEntries)
      await tx.delete(schema.journalEntryItems)
      await tx.delete(schema.journalEntries)
      await tx.delete(schema.layawayItems)
      await tx.delete(schema.layaways)
      await tx.delete(schema.supplierQuotationItems)
      await tx.delete(schema.supplierQuotations)
      await tx.delete(schema.purchaseRequisitionItems)
      await tx.delete(schema.purchaseRequisitions)
      await tx.delete(schema.purchaseOrderItems)
      await tx.delete(schema.purchaseOrders)
      await tx.delete(schema.saleItems)
      await tx.delete(schema.sales)
      await tx.delete(schema.salesOrders)
      await tx.delete(schema.workOrderParts)
      await tx.delete(schema.workOrders)
      await tx.delete(schema.insuranceEstimateItems)
      await tx.delete(schema.insuranceEstimates)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.warehouseStock)
      await tx.delete(schema.itemCostHistory)
      await tx.delete(schema.userWarehouses)
      await tx.delete(schema.documentCounters)
    })
  })

  // ==================== FINDING 1 + SECTION 3(b) ====================

  describe('Finding 1: the six write routes are company-only screens', () => {
    it('cancels no payment entry without references for a scoped accountant', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.paymentEntries).values({
          id: PE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'PE-0001',
          paymentType: 'receive',
          postingDate: '2026-12-10',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          unallocatedAmount: '10.000',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
      })

      const res = await callRoute(() =>
        cancelPaymentEntry(
          makeRequest('http://localhost/api/accounting/payment-entries/' + PE_ID + '/cancel', 'POST', {
            cancellationReason: 'Scoped attempt',
          }),
          idParams(PE_ID)
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [entry] = await withoutTenant((tx) =>
        tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, PE_ID))
      )
      expect(entry.status).toBe('submitted')
      expect(entry.cancelledAt).toBeNull()
    })

    it('cancels no payment entry linked to a journal entry for a scoped accountant', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.paymentEntries).values({
          id: PE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'PE-0002',
          paymentType: 'receive',
          postingDate: '2026-12-10',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.journalEntries).values({
          id: JE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'JE-0001',
          postingDate: '2026-12-10',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.journalEntryItems).values({
          id: JE_ITEM_ID,
          tenantId: TENANT_ID,
          journalEntryId: JE_ID,
          accountId: ACC_AR_ID,
          debit: '10.000',
          credit: '0.000',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
        })
        await tx.insert(schema.paymentEntryReferences).values({
          id: PE_REF_ID,
          tenantId: TENANT_ID,
          paymentEntryId: PE_ID,
          referenceType: 'journal_entry',
          referenceId: JE_ITEM_ID,
          totalAmount: '10.000',
          outstandingAmount: '0.000',
          allocatedAmount: '10.000',
        })
      })

      const res = await callRoute(() =>
        cancelPaymentEntry(
          makeRequest('http://localhost/api/accounting/payment-entries/' + PE_ID + '/cancel', 'POST', {
            cancellationReason: 'Scoped attempt',
          }),
          idParams(PE_ID)
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const [entry] = await withoutTenant((tx) =>
        tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, PE_ID))
      )
      expect(entry.status).toBe('submitted')
    })

    it('allocates nothing against a journal entry for a scoped accountant (reconcile)', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.paymentEntries).values({
          id: PE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'PE-0003',
          paymentType: 'receive',
          postingDate: '2026-12-10',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          unallocatedAmount: '10.000',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.journalEntries).values({
          id: JE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'JE-0002',
          postingDate: '2026-12-10',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.journalEntryItems).values({
          id: JE_ITEM_ID,
          tenantId: TENANT_ID,
          journalEntryId: JE_ID,
          accountId: ACC_AR_ID,
          debit: '10.000',
          credit: '0.000',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
        })
      })

      const res = await callRoute(() =>
        reconcilePayments(
          makeRequest('http://localhost/api/accounting/payment-reconciliation/reconcile', 'POST', {
            allocations: [
              {
                paymentEntryId: PE_ID,
                referenceType: 'journal_entry',
                referenceId: JE_ITEM_ID,
                allocatedAmount: '5.000',
              },
            ],
          })
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const { refs, entry } = await withoutTenant(async (tx) => ({
        refs: await tx.select().from(schema.paymentEntryReferences),
        entry: await tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, PE_ID)),
      }))
      expect(refs).toHaveLength(0)
      expect(parseFloat(entry[0].unallocatedAmount)).toBe(10)
    })

    it('reverses no allocation for a scoped accountant (unreconcile)', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.paymentEntries).values({
          id: PE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'PE-0004',
          paymentType: 'receive',
          postingDate: '2026-12-10',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          totalAllocatedAmount: '10.000',
          unallocatedAmount: '0.000',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.paymentEntryReferences).values({
          id: PE_REF_ID,
          tenantId: TENANT_ID,
          paymentEntryId: PE_ID,
          referenceType: 'journal_entry',
          referenceId: JE_ITEM_ID,
          totalAmount: '10.000',
          outstandingAmount: '0.000',
          allocatedAmount: '10.000',
        })
      })

      const res = await callRoute(() =>
        unreconcilePayments(
          makeRequest('http://localhost/api/accounting/payment-reconciliation/unreconcile', 'POST', {
            paymentEntryReferenceIds: [PE_REF_ID],
          })
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const refs = await withoutTenant((tx) => tx.select().from(schema.paymentEntryReferences))
      expect(refs).toHaveLength(1)
    })

    it('completes no layaway of another branch for a scoped person and burns no invoice number', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.layaways).values({
          id: LAYAWAY_ID,
          tenantId: TENANT_ID,
          layawayNo: 'LAY-0001',
          customerId: CUSTOMER_ID,
          subtotal: '10.000',
          total: '10.000',
          depositAmount: '10.000',
          paidAmount: '10.000',
          balanceDue: '0.000',
          status: 'active',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.layawayItems).values({
          tenantId: TENANT_ID,
          layawayId: LAYAWAY_ID,
          itemId: ITEM_A,
          itemName: 'Part A',
          quantity: '1.000',
          unitPrice: '10.000',
          total: '10.000',
        })
      })

      const counterBefore = await readCounter('INV')
      const res = await callRoute(() =>
        completeLayaway(
          makeRequest('http://localhost/api/layaways/' + LAYAWAY_ID + '/complete', 'POST', { warehouseId: WH_A }),
          idParams(LAYAWAY_ID)
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const { layaway, sales } = await withoutTenant(async (tx) => ({
        layaway: await tx.select().from(schema.layaways).where(eq(schema.layaways.id, LAYAWAY_ID)),
        sales: await tx.select().from(schema.sales),
      }))
      expect(layaway[0].status).toBe('active')
      expect(sales).toHaveLength(0)
      expect(await readCounter('INV')).toBe(counterBefore)
    })

    it('converts no purchase requisition for a scoped person and burns no order number', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.purchaseRequisitions).values({
          id: REQ_ID,
          tenantId: TENANT_ID,
          requisitionNo: 'PR-0001',
          status: 'approved',
          requestedBy: OWNER_ID,
        })
        await tx.insert(schema.purchaseRequisitionItems).values({
          tenantId: TENANT_ID,
          requisitionId: REQ_ID,
          itemId: ITEM_A,
          itemName: 'Part A',
          quantity: '2.000',
          orderedQuantity: '0.000',
          estimatedUnitPrice: '5.000',
          estimatedTotal: '10.000',
        })
      })

      const res = await callRoute(() =>
        convertRequisition(
          makeRequest('http://localhost/api/purchase-requisitions/' + REQ_ID + '/convert-to-po', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_A,
          }),
          idParams(REQ_ID)
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const { requisition, orders } = await withoutTenant(async (tx) => ({
        requisition: await tx.select().from(schema.purchaseRequisitions).where(eq(schema.purchaseRequisitions.id, REQ_ID)),
        orders: await tx.select().from(schema.purchaseOrders),
      }))
      expect(requisition[0].status).toBe('approved')
      expect(orders).toHaveLength(0)
    })

    it('converts no supplier quotation for a scoped person', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.supplierQuotations).values({
          id: QUO_ID,
          tenantId: TENANT_ID,
          quotationNo: 'SQ-0001',
          supplierId: SUPPLIER_ID,
          status: 'received',
          subtotal: '10.000',
          taxAmount: '0.000',
          total: '10.000',
          createdBy: OWNER_ID,
        })
        await tx.insert(schema.supplierQuotationItems).values({
          tenantId: TENANT_ID,
          quotationId: QUO_ID,
          itemId: ITEM_A,
          itemName: 'Part A',
          quantity: '2.000',
          unitPrice: '5.000',
          total: '10.000',
        })
      })

      const res = await callRoute(() =>
        convertQuotation(
          makeRequest('http://localhost/api/supplier-quotations/' + QUO_ID + '/convert-to-po', 'POST', {
            warehouseId: WH_A,
          }),
          idParams(QUO_ID)
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      const { quotation, orders } = await withoutTenant(async (tx) => ({
        quotation: await tx.select().from(schema.supplierQuotations).where(eq(schema.supplierQuotations.id, QUO_ID)),
        orders: await tx.select().from(schema.purchaseOrders),
      }))
      expect(quotation[0].status).toBe('received')
      expect(orders).toHaveLength(0)
    })

    it('still lets a company-wide person cancel a payment entry without references', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.paymentEntries).values({
          id: PE_ID,
          tenantId: TENANT_ID,
          entryNumber: 'PE-0005',
          paymentType: 'receive',
          postingDate: '2026-12-10',
          partyType: 'customer',
          partyId: CUSTOMER_ID,
          paidAmount: '10.000',
          receivedAmount: '10.000',
          unallocatedAmount: '10.000',
          status: 'submitted',
          createdBy: OWNER_ID,
        })
      })

      actAs(OWNER_ID, 'owner')
      const res = await callRoute(() =>
        cancelPaymentEntry(
          makeRequest('http://localhost/api/accounting/payment-entries/' + PE_ID + '/cancel', 'POST', {
            cancellationReason: 'Company cancellation',
          }),
          idParams(PE_ID)
        )
      )

      expect(res.status).toBe(200)
      const [entry] = await withoutTenant((tx) =>
        tx.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, PE_ID))
      )
      expect(entry.status).toBe('cancelled')
    })
  })

  // ==================== FINDING 2 ====================

  describe('Finding 2: the attachments of another branch cannot be linked or named', () => {
    beforeEach(async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.insuranceEstimates).values([
          { id: EST_A, tenantId: TENANT_ID, estimateNo: 'EST-A', estimateType: 'direct', customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, warehouseId: WH_A, status: 'draft' },
          { id: EST_A2, tenantId: TENANT_ID, estimateNo: 'EST-A2', estimateType: 'direct', customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, warehouseId: WH_A, status: 'draft' },
          { id: EST_B, tenantId: TENANT_ID, estimateNo: 'EST-B-SECRET', estimateType: 'direct', customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, warehouseId: WH_B, status: 'draft' },
        ])
      })
    })

    it('refuses to link the attachment of an estimate of another branch and writes no file', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_B,
          tenantId: TENANT_ID,
          fileName: 'branch-b.png',
          fileUrl: 'https://files.test/branch-b.png',
          fileSize: 10,
          fileType: 'image/png',
          contentHash: 'hash-branch-b',
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: EST_B,
          uploadedBy: OWNER_ID,
        })
      })

      const res = await callRoute(() =>
        linkAttachments(
          makeRequest('http://localhost/api/insurance-estimates/' + EST_A + '/attachments/link', 'POST', {
            attachmentIds: [FILE_B],
          }),
          idParams(EST_A)
        )
      )

      // Spec 007, T035: a source that is not available to this request is
      // refused with the generic 400 of the contract. The non-widening rule
      // and the no-copy assertion are unchanged.
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'Validation failed' })
      const files = await withoutTenant((tx) => tx.select().from(schema.files))
      expect(files).toHaveLength(1)
    })

    // Station 1.9c.iv, R-A5: a private file of the own branch is linked like
    // any other file of the own branch. The old refusal ("a private file is
    // never linked") belonged to the world before the private attachments:
    // the serving route decides who may read the object, and the copy keeps
    // the private flag of the source.
    it('links a private file of the own branch and keeps it private', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_PRIVATE,
          tenantId: TENANT_ID,
          fileName: 'private.png',
          fileUrl: 'https://files.test/private.png',
          fileSize: 10,
          fileType: 'image/png',
          contentHash: 'hash-private',
          isPrivate: true,
          attachedToType: 'estimate',
          attachedToId: EST_A2,
          uploadedBy: OWNER_ID,
        })
      })

      const res = await callRoute(() =>
        linkAttachments(
          makeRequest('http://localhost/api/insurance-estimates/' + EST_A + '/attachments/link', 'POST', {
            attachmentIds: [FILE_PRIVATE],
          }),
          idParams(EST_A)
        )
      )

      expect(res.status).toBe(200)
      const files = await withoutTenant((tx) => tx.select().from(schema.files))
      expect(files).toHaveLength(2)
      const copy = files.find((f) => f.id !== FILE_PRIVATE)
      expect(copy?.isPrivate).toBe(true)
      expect(copy?.attachedToId).toBe(EST_A)
    })

    it('still links the attachment of an estimate of the own branch', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_A,
          tenantId: TENANT_ID,
          fileName: 'branch-a.png',
          fileUrl: 'https://files.test/branch-a.png',
          fileSize: 10,
          fileType: 'image/png',
          contentHash: 'hash-branch-a',
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: EST_A2,
          uploadedBy: OWNER_ID,
        })
      })

      const res = await callRoute(() =>
        linkAttachments(
          makeRequest('http://localhost/api/insurance-estimates/' + EST_A + '/attachments/link', 'POST', {
            attachmentIds: [FILE_A],
          }),
          idParams(EST_A)
        )
      )

      expect(res.status).toBe(200)
      const files = await withoutTenant((tx) => tx.select().from(schema.files))
      expect(files).toHaveLength(2)
    })

    it('does not name the estimate of another branch when a file is reused', async () => {
      const payload = pngBuffer('branch-b-photo')
      const hash = computeFileHash(payload)

      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_B,
          tenantId: TENANT_ID,
          fileName: 'branch-b.png',
          fileUrl: 'https://files.test/branch-b.png',
          fileSize: payload.length,
          fileType: 'image/png',
          contentHash: hash,
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: EST_B,
          uploadedBy: OWNER_ID,
        })
      })

      const form = new FormData()
      form.append('file', new File([new Uint8Array(payload)], 'photo.png', { type: 'image/png' }))
      const res = await callRoute(() =>
        uploadAttachment(
          new NextRequest('http://localhost/api/insurance-estimates/' + EST_A + '/attachments', {
            method: 'POST',
            body: form,
          }),
          idParams(EST_A)
        )
      )

      // Spec 007, review round 1, finding R1-03: a deduplication source of
      // another branch is not available to this request, and the upload is
      // not a refusal either: the bytes are stored again, so the object of
      // the other branch is never handed to the caller. The answer names
      // nothing of the other branch.
      expect(res.status).toBe(200)
      const body = res.body as Record<string, unknown>
      expect(body.linkedFrom).toBeUndefined()
      expect(JSON.stringify(body)).not.toContain('EST-B-SECRET')
      const files = await withoutTenant((tx) => tx.select().from(schema.files))
      expect(files).toHaveLength(2)
    })

    it('still names the estimate of the own branch when a file is reused', async () => {
      const payload = pngBuffer('branch-a-photo')
      const hash = computeFileHash(payload)

      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_A,
          tenantId: TENANT_ID,
          fileName: 'branch-a.png',
          fileUrl: 'https://files.test/branch-a.png',
          fileSize: payload.length,
          fileType: 'image/png',
          contentHash: hash,
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: EST_A2,
          uploadedBy: OWNER_ID,
        })
      })

      const form = new FormData()
      form.append('file', new File([new Uint8Array(payload)], 'photo.png', { type: 'image/png' }))
      const res = await callRoute(() =>
        uploadAttachment(
          new NextRequest('http://localhost/api/insurance-estimates/' + EST_A + '/attachments', {
            method: 'POST',
            body: form,
          }),
          idParams(EST_A)
        )
      )

      expect(res.status).toBe(200)
      expect((res.body as Record<string, unknown>).linkedFrom).toBe('EST-A2')
    })
  })

  // ==================== FINDING 3 ====================

  describe('Finding 3: no stock of the other branches reaches a scoped person', () => {
    beforeEach(async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.warehouseStock).values([
          { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_A, currentStock: '5.000' },
          { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_A, currentStock: '20.000' },
          { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_B, currentStock: '20.000' },
        ])
        await tx.insert(schema.workOrders).values([
          {
            id: WO_A,
            tenantId: TENANT_ID,
            orderNo: 'WO-A',
            customerId: CUSTOMER_ID,
            vehicleId: VEHICLE_ID,
            warehouseId: null,
            branchId: BRANCH_A,
            status: 'completed',
            subtotal: '100.000',
            total: '100.000',
          },
          {
            id: WO_B,
            tenantId: TENANT_ID,
            orderNo: 'WO-B',
            customerId: CUSTOMER_ID,
            vehicleId: VEHICLE_ID,
            warehouseId: null,
            branchId: BRANCH_B,
            status: 'completed',
            subtotal: '100.000',
            total: '100.000',
          },
        ])
        await tx.insert(schema.workOrderParts).values({
          id: WO_PART,
          tenantId: TENANT_ID,
          workOrderId: WO_A,
          itemId: ITEM_A,
          quantity: '10.000',
          unitPrice: '10.000',
          discount: '0',
          total: '100.000',
        })
      })
    })

    it('reads only the stock of the own branches on a work order without a stock location', async () => {
      const res = await callRoute(() =>
        getWorkOrder(makeRequest('http://localhost/api/work-orders/' + WO_A, 'GET'), idParams(WO_A))
      )

      expect(res.status).toBe(200)
      const parts = (res.body as { parts: Array<{ item: { currentStock: string; availableStock: string } }> }).parts
      expect(parts[0].item.currentStock).toBe('5')
      expect(parts[0].item.availableStock).toBe('5')
    })

    it('refuses to invoice a work order on the stock of another branch', async () => {
      const res = await callRoute(() =>
        invoiceWorkOrder(
          makeRequest('http://localhost/api/work-orders/' + WO_A + '/invoice', 'POST', {}),
          idParams(WO_A)
        )
      )

      expect(res.status).toBe(400)
      const message = String((res.body as { error?: string }).error)
      expect(message).toContain('Insufficient stock')
      expect(message).toContain('available: 5.00')
      expect(message).not.toContain('available: 25.00')

      const sales = await withoutTenant((tx) => tx.select().from(schema.sales))
      expect(sales).toHaveLength(0)
    })

    it('answers no item of the stock location of another branch to ?inStockOnly=true', async () => {
      const scopedOtherWarehouse = await callRoute(() =>
        listItems(
          makeRequest('http://localhost/api/items?inStockOnly=true&warehouseId=' + WH_B, 'GET')
        )
      )
      expect(scopedOtherWarehouse.status).toBe(200)
      const idsOther = (scopedOtherWarehouse.body as { data: Array<{ id: string }> }).data.map((row) => row.id)
      expect(idsOther).not.toContain(ITEM_A)
      expect(idsOther).not.toContain(ITEM_B)

      const scopedOwn = await callRoute(() =>
        listItems(makeRequest('http://localhost/api/items?inStockOnly=true', 'GET'))
      )
      expect(scopedOwn.status).toBe(200)
      const idsOwn = (scopedOwn.body as { data: Array<{ id: string }> }).data.map((row) => row.id)
      expect(idsOwn).toContain(ITEM_A)
      expect(idsOwn).not.toContain(ITEM_B)
    })
  })

  // ==================== FINDING 4 ====================

  describe('Finding 4: the cost history is company-only and the assignments answer stays in scope', () => {
    it('refuses the cost history of an item to a scoped person and serves it to a company person', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.itemCostHistory).values({
          tenantId: TENANT_ID,
          itemId: ITEM_A,
          supplierId: SUPPLIER_ID,
          source: 'purchase',
          previousCostPrice: '4.000',
          newCostPrice: '5.000',
          purchasePrice: '5.000',
          quantity: '2.000',
          stockBefore: '10.000',
          stockAfter: '12.000',
          referenceNo: 'PI-B-0001',
          createdBy: OWNER_ID,
        })
      })

      const denied = await callRoute(() =>
        getCostHistory(makeRequest('http://localhost/api/items/' + ITEM_A + '/cost-history', 'GET'), idParams(ITEM_A))
      )
      expect(denied.status).toBe(403)
      expect(denied.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      expect(JSON.stringify(denied.body)).not.toContain('PI-B-0001')

      actAs(OWNER_ID, 'owner')
      const allowed = await callRoute(() =>
        getCostHistory(makeRequest('http://localhost/api/items/' + ITEM_A + '/cost-history', 'GET'), idParams(ITEM_A))
      )
      expect(allowed.status).toBe(200)
      expect(JSON.stringify(allowed.body)).toContain('PI-B-0001')
    })

    it('answers only the assignments of the own branches after a PUT', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.userWarehouses).values([
          { tenantId: TENANT_ID, userId: TARGET_USER_ID, warehouseId: WH_A, isActive: true },
          { tenantId: TENANT_ID, userId: TARGET_USER_ID, warehouseId: WH_B, isActive: true },
        ])
      })

      const res = await callRoute(() =>
        putUserWarehouses(
          makeRequest('http://localhost/api/users/' + TARGET_USER_ID + '/warehouses', 'PUT', {
            warehouseIds: [WH_A],
          }),
          idParams(TARGET_USER_ID)
        )
      )

      expect(res.status).toBe(200)
      const assignments = (res.body as { assignments: Array<{ warehouseId: string }> }).assignments
      expect(assignments.map((row) => row.warehouseId)).toEqual([WH_A])
      expect(JSON.stringify(res.body)).not.toContain(WH_B)

      // The assignment of the other branch is untouched by the scoped manager.
      const rows = await withoutTenant((tx) => tx.select().from(schema.userWarehouses))
      expect(rows).toHaveLength(2)
    })
  })

  // ==================== FINDING 5 ====================

  describe('Finding 5: the comments and the activity of the own branch answer and broadcast', () => {
    beforeEach(async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values([
          { id: SALE_A, tenantId: TENANT_ID, invoiceNo: 'INV-A', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
          { id: SALE_B, tenantId: TENANT_ID, invoiceNo: 'INV-B', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '10.000', total: '10.000', status: 'completed' },
        ])
        await tx.insert(schema.salesOrders).values({
          id: SO_A,
          tenantId: TENANT_ID,
          orderNo: 'SO-A',
          customerId: CUSTOMER_ID,
          warehouseId: WH_A,
        })
        await tx.insert(schema.insuranceEstimates).values({
          id: EST_A,
          tenantId: TENANT_ID,
          estimateNo: 'EST-A',
          estimateType: 'direct',
          customerId: CUSTOMER_ID,
          vehicleId: VEHICLE_ID,
          warehouseId: WH_A,
          status: 'draft',
        })
        await tx.insert(schema.workOrders).values([
          { id: WO_A, tenantId: TENANT_ID, orderNo: 'WO-A', customerId: CUSTOMER_ID, branchId: BRANCH_A, status: 'draft' },
          { id: WO_B, tenantId: TENANT_ID, orderNo: 'WO-B', customerId: CUSTOMER_ID, branchId: BRANCH_B, status: 'draft' },
        ])
        await tx.insert(schema.activityLogs).values([
          { tenantId: TENANT_ID, userId: OWNER_ID, action: 'update', entityType: 'sales_invoice', entityId: SALE_A, description: 'Invoice updated' },
          { tenantId: TENANT_ID, userId: OWNER_ID, action: 'update', entityType: 'sales_order', entityId: SO_A, description: 'Order updated' },
          { tenantId: TENANT_ID, userId: OWNER_ID, action: 'update', entityType: 'work_order', entityId: WO_A, description: 'Work order updated' },
          { tenantId: TENANT_ID, userId: OWNER_ID, action: 'update', entityType: 'work_order', entityId: WO_B, description: 'Other branch' },
        ])
      })
    })

    it('adds a comment on the invoice of the own branch and broadcasts the branches of the document', async () => {
      const res = await callRoute(() =>
        createComment(
          makeRequest('http://localhost/api/comments', 'POST', {
            documentType: 'sales_invoice',
            documentId: SALE_A,
            content: 'Checked',
          })
        )
      )

      expect(res.status).toBe(201)
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(
        TENANT_ID,
        'sale',
        'updated',
        SALE_A,
        expect.objectContaining({ branchIds: [BRANCH_A] })
      )

      const comments = await withoutTenant((tx) => tx.select().from(schema.documentComments))
      expect(comments).toHaveLength(1)
    })

    it('adds a comment on the sales order of the own branch', async () => {
      const res = await callRoute(() =>
        createComment(
          makeRequest('http://localhost/api/comments', 'POST', {
            documentType: 'sales_order',
            documentId: SO_A,
            content: 'Checked',
          })
        )
      )

      expect(res.status).toBe(201)
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(
        TENANT_ID,
        'sales-order',
        'updated',
        SO_A,
        expect.objectContaining({ branchIds: [BRANCH_A] })
      )
    })

    it('refuses a comment on the invoice of another branch', async () => {
      const res = await callRoute(() =>
        createComment(
          makeRequest('http://localhost/api/comments', 'POST', {
            documentType: 'sales_invoice',
            documentId: SALE_B,
            content: 'Cross branch',
          })
        )
      )

      expect([403, 404]).toContain(res.status)
      const comments = await withoutTenant((tx) => tx.select().from(schema.documentComments))
      expect(comments).toHaveLength(0)
    })

    it('reads the comments of the invoice of the own branch', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.documentComments).values({
          id: COMMENT_ID,
          tenantId: TENANT_ID,
          documentType: 'sales_invoice',
          documentId: SALE_A,
          userId: SCOPED_A_ID,
          content: 'Checked',
        })
      })

      const res = await callRoute(() =>
        listComments(
          makeRequest('http://localhost/api/comments?documentType=sales_invoice&documentId=' + SALE_A, 'GET')
        )
      )
      expect(res.status).toBe(200)
      expect((res.body as unknown[]).length).toBe(1)

      const other = await callRoute(() =>
        listComments(
          makeRequest('http://localhost/api/comments?documentType=sales_invoice&documentId=' + SALE_B, 'GET')
        )
      )
      expect(other.status).toBe(404)
    })

    it('deletes a comment of the own branch and broadcasts under the entity type of the document', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.documentComments).values({
          id: COMMENT_ID,
          tenantId: TENANT_ID,
          documentType: 'insurance_estimate',
          documentId: EST_A,
          userId: SCOPED_A_ID,
          content: 'Checked',
        })
      })

      const res = await callRoute(() =>
        deleteComment(makeRequest('http://localhost/api/comments/' + COMMENT_ID, 'DELETE'), idParams(COMMENT_ID))
      )

      expect(res.status).toBe(200)
      expect(mockLogAndBroadcast).toHaveBeenCalledWith(
        TENANT_ID,
        'estimate',
        'updated',
        EST_A,
        expect.objectContaining({ branchIds: [BRANCH_A] })
      )
      const comments = await withoutTenant((tx) => tx.select().from(schema.documentComments))
      expect(comments).toHaveLength(0)
    })

    it('reads the activity of the documents of the own branch and refuses the other branch', async () => {
      const invoice = await callRoute(() =>
        getDocumentActivity(
          makeRequest('http://localhost/api/document-activity?entityType=sales_invoice&entityId=' + SALE_A, 'GET')
        )
      )
      expect(invoice.status).toBe(200)
      expect((invoice.body as unknown[]).length).toBe(1)

      const order = await callRoute(() =>
        getDocumentActivity(
          makeRequest('http://localhost/api/document-activity?entityType=sales_order&entityId=' + SO_A, 'GET')
        )
      )
      expect(order.status).toBe(200)

      const other = await callRoute(() =>
        getDocumentActivity(
          makeRequest('http://localhost/api/document-activity?entityType=sales_invoice&entityId=' + SALE_B, 'GET')
        )
      )
      expect(other.status).toBe(404)
    })

    it('maps a refusal of the scope to its own status instead of a 500 (B14)', async () => {
      mockDocumentBranches.mockImplementationOnce(async () => {
        throw new BranchScopeError('BRANCH_OUT_OF_SCOPE', 'This document belongs to a branch outside your scope.')
      })

      const res = await callRoute(() =>
        getDocumentActivity(
          makeRequest('http://localhost/api/document-activity?entityType=sales_invoice&entityId=' + SALE_A, 'GET')
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    })

    it('reads the activity of the work order of the own branch and refuses the other branch', async () => {
      const own = await callRoute(() =>
        getWorkOrderActivity(makeRequest('http://localhost/api/work-orders/' + WO_A + '/activity', 'GET'), idParams(WO_A))
      )
      expect(own.status).toBe(200)
      expect((own.body as unknown[]).length).toBe(1)

      const other = await callRoute(() =>
        getWorkOrderActivity(makeRequest('http://localhost/api/work-orders/' + WO_B + '/activity', 'GET'), idParams(WO_B))
      )
      expect(other.status).toBe(404)
    })
  })

  // ==================== FINDING 6 ====================

  describe('Finding 6: the credit history is a company-only screen', () => {
    it('refuses the history to a scoped person and gives the company the newest page of the whole history', async () => {
      const now = Date.now()
      await withoutTenant(async (tx) => {
        await tx.insert(schema.sales).values([
          { id: SALE_A, tenantId: TENANT_ID, invoiceNo: 'INV-A', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
          { id: SALE_B, tenantId: TENANT_ID, invoiceNo: 'INV-B', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '10.000', total: '10.000', status: 'completed' },
        ])

        // 50 recent movements of the other branch: they fill the page of 50.
        const otherBranch = Array.from({ length: 50 }, (_, index) => ({
          tenantId: TENANT_ID,
          customerId: CUSTOMER_ID,
          type: 'add',
          amount: '1.000',
          balanceAfter: '1.000',
          referenceType: 'sale',
          referenceId: SALE_B,
          createdBy: OWNER_ID,
          createdAt: new Date(now - index * 1000),
        }))
        // 3 older movements of the own branch.
        const ownBranch = Array.from({ length: 3 }, (_, index) => ({
          tenantId: TENANT_ID,
          customerId: CUSTOMER_ID,
          type: 'add',
          amount: '2.000',
          balanceAfter: '2.000',
          referenceType: 'sale',
          referenceId: SALE_A,
          createdBy: OWNER_ID,
          createdAt: new Date(now - 3600_000 - index * 1000),
        }))
        // A manual adjustment belongs to no branch.
        const manual = [
          {
            tenantId: TENANT_ID,
            customerId: CUSTOMER_ID,
            type: 'adjustment',
            amount: '3.000',
            balanceAfter: '3.000',
            referenceType: 'manual',
            referenceId: null,
            createdBy: OWNER_ID,
            createdAt: new Date(now - 7200_000),
          },
        ]
        await tx.insert(schema.customerCreditTransactions).values([...otherBranch, ...ownBranch, ...manual])
      })

      const res = await callRoute(() =>
        getCustomerCredit(makeRequest('http://localhost/api/customers/' + CUSTOMER_ID + '/credit', 'GET'), idParams(CUSTOMER_ID))
      )

      // Station 1.9b, Codex final review P0 #5: the snapshots are the balance of
      // the company, so a scoped person is refused before any read.
      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      expect((res.body as { transactions?: unknown }).transactions).toBeUndefined()

      actAs(OWNER_ID, 'owner')
      const company = await callRoute(() =>
        getCustomerCredit(makeRequest('http://localhost/api/customers/' + CUSTOMER_ID + '/credit', 'GET'), idParams(CUSTOMER_ID))
      )
      expect(company.status).toBe(200)
      // The page of 50 is cut on the whole history: the 50 newest rows are the
      // movements of the other branch.
      const transactions = (company.body as { transactions: Array<{ referenceId: string | null }> }).transactions
      expect(transactions).toHaveLength(50)
      expect(transactions.every((row) => row.referenceId === SALE_B)).toBe(true)
    })

    it('refuses a manual credit movement to a scoped person', async () => {
      const res = await callRoute(() =>
        postCustomerCredit(
          makeRequest('http://localhost/api/customers/' + CUSTOMER_ID + '/credit', 'POST', {
            amount: 5,
            type: 'add',
            notes: 'Scoped attempt',
          }),
          idParams(CUSTOMER_ID)
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      const rows = await withoutTenant((tx) => tx.select().from(schema.customerCreditTransactions))
      expect(rows).toHaveLength(0)
    })
  })
})
