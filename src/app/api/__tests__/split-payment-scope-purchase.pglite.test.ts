/** @jest-environment node */

/**
 * Station 1.9c.ii, Part B (R-B6): the payments of a purchase for a scoped
 * person.
 *
 * The payments of an invoice are children of that invoice, so a scoped person
 * reads them unchanged. The total of a voucher is a company accounting row
 * that may cover invoices of other branches, so it is not answered.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { PurchaseInvoiceTemplate } from '@/components/print/templates/PurchaseInvoiceTemplate'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { IntlTestProvider } from '@/test-utils/intl'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[],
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
  auth: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getPurchasePayments, POST as recordPurchasePayment } from '@/app/api/purchases/[id]/payments/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222c1'
const USER_A = '22222222-2222-4222-8222-2222222222c2'
const ACT_ID = '33333333-3333-4333-8333-3333333333c1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444c1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444c2'
const WH_A = '55555555-5555-4555-8555-5555555555c1'
const WH_B = '55555555-5555-4555-8555-5555555555c2'
const SUPPLIER_ID = '66666666-6666-4666-8666-6666666666c1'
const PURCHASE_A = '77777777-7777-4777-8777-7777777777c1'
const PURCHASE_B = '77777777-7777-4777-8777-7777777777c2'
const PAYMENT_ENTRY = '88888888-8888-4888-8888-8888888888c1'

function actAs(userId: string, role: 'owner' | 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@purchase-scope.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'purchase-scope',
      tenantName: 'Purchase Scope',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function getReq(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/purchases/${id}/payments`, { method: 'GET' })
}

describe('Station 1.9c.ii: the payments of a purchase for a scoped person (PGlite)', () => {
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
        name: 'Purchase Scope',
        slug: 'purchase-scope',
        email: 'owner@purchase-scope.test',
        currency: 'SAR',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@purchase-scope.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@purchase-scope.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Supplier' })

      await tx.insert(schema.purchases).values([
        {
          id: PURCHASE_A,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-A-1',
          branchId: BRANCH_A,
          supplierId: SUPPLIER_ID,
          warehouseId: WH_A,
          status: 'partial',
        },
        {
          id: PURCHASE_B,
          tenantId: TENANT_ID,
          purchaseNo: 'PI-B-1',
          branchId: BRANCH_B,
          supplierId: SUPPLIER_ID,
          warehouseId: WH_B,
          status: 'pending',
          total: '1234.565',
          paidAmount: '0.002',
        },
      ])

      // The payments of the invoice of branch A: children of the invoice.
      await tx.insert(schema.purchasePayments).values([
        {
          tenantId: TENANT_ID,
          purchaseId: PURCHASE_A,
          amount: '25.000',
          paymentMethod: 'cash',
          createdBy: USER_A,
          paidAt: new Date('2026-12-01T00:00:00Z'),
        },
        {
          tenantId: TENANT_ID,
          purchaseId: PURCHASE_A,
          amount: '15.000',
          paymentMethod: 'bank_transfer',
          paymentReference: 'TR-1',
          createdBy: OWNER_ID,
          paidAt: new Date('2026-12-02T00:00:00Z'),
        },
      ])

      // A voucher of 40.000: 10.000 allocated to the invoice of branch A and
      // 30.000 to the invoice of branch B.
      await tx.insert(schema.paymentEntries).values({
        id: PAYMENT_ENTRY,
        tenantId: TENANT_ID,
        entryNumber: 'PE-P-1',
        paymentType: 'pay',
        postingDate: '2026-12-10',
        partyType: 'supplier',
        partyId: SUPPLIER_ID,
        paidAmount: '40.000',
        receivedAmount: '0.000',
        totalAllocatedAmount: '40.000',
        unallocatedAmount: '0.000',
        writeOffAmount: '0.000',
        status: 'submitted',
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.paymentEntryReferences).values([
        {
          tenantId: TENANT_ID,
          paymentEntryId: PAYMENT_ENTRY,
          referenceType: 'purchase',
          referenceId: PURCHASE_A,
          totalAmount: '10.000',
          outstandingAmount: '0.000',
          allocatedAmount: '10.000',
        },
        {
          tenantId: TENANT_ID,
          paymentEntryId: PAYMENT_ENTRY,
          referenceType: 'purchase',
          referenceId: PURCHASE_B,
          totalAmount: '30.000',
          outstandingAmount: '0.000',
          allocatedAmount: '30.000',
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  it('keeps the payments and the allocation, and drops the total of the voucher for a scoped person', async () => {
    actAs(USER_A, 'manager')

    const res = (await getPurchasePayments(getReq(PURCHASE_A), { params: Promise.resolve({ id: PURCHASE_A }) }))!
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      payments: Array<{ amount: string }>
      paymentEntries: Array<Record<string, unknown>>
      journalEntryAllocations: unknown[]
      scope?: { mode: string; partial: boolean }
    }

    // The payments of the invoice are unchanged.
    expect(body.payments).toHaveLength(2)

    expect(body.paymentEntries).toHaveLength(1)
    expect(Number(body.paymentEntries[0].allocatedAmount)).toBe(10)
    expect(body.paymentEntries[0].paidAmount).toBeUndefined()

    expect(body.scope).toEqual({ mode: 'scoped', partial: true })
  })

  it('answers a company person the body of today, unchanged', async () => {
    actAs(OWNER_ID, 'owner')

    const res = (await getPurchasePayments(getReq(PURCHASE_A), { params: Promise.resolve({ id: PURCHASE_A }) }))!
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      payments: Array<{ amount: string }>
      paymentEntries: Array<Record<string, unknown>>
      scope?: unknown
    }

    expect(body.payments).toHaveLength(2)
    expect(body.paymentEntries[0].paidAmount).toBe('40.000')
    expect(body.scope).toBeUndefined()
  })

  it('prints the same balance as the payments route maximum', async () => {
    actAs(OWNER_ID, 'owner')
    const res = await recordPurchasePayment(new NextRequest(`http://localhost/api/purchases/${PURCHASE_B}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 2000, paymentMethod: 'cash' }),
    }), { params: Promise.resolve({ id: PURCHASE_B }) })
    expect(res?.status).toBe(400)
    const { error } = await res!.json()
    const maximum = /^Payment amount exceeds remaining balance\. Maximum payment: (\d+\.\d+)$/.exec(error)?.[1]
    expect(maximum).toBe('1234.57')

    const markup = renderToStaticMarkup(createElement(IntlTestProvider, null,
      createElement(PurchaseInvoiceTemplate, {
        purchase: {
          purchaseNo: 'PI-B-1', purchaseOrderNo: null, status: 'pending', supplierName: null,
          warehouseName: null, supplierInvoiceNo: null, supplierBillDate: null, paymentTerm: 'cash',
          subtotal: '1234.565', taxAmount: '0', total: '1234.565', paidAmount: '0.002',
          notes: null, isReturn: false, createdByName: null, cancellationReason: null,
          createdAt: '2026-12-12T00:00:00Z', items: [], payments: [],
        },
        settings: DEFAULT_PRINT_SETTINGS.purchase_invoice,
        businessName: 'Purchase Scope',
        currencyCode: 'SAR',
      }),
    ))
    const displayedBalance = /Balance Due:<\/span><span>SAR ([\d,.]+)<\/span>/.exec(markup)?.[1]
    expect(displayedBalance?.replaceAll(',', '')).toBe(maximum)
  })
})
