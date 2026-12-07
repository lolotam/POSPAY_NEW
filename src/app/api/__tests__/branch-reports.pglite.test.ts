/** @jest-environment node */

/**
 * Station 1.8 dispatch 4 (commit 481a666):
 * Branch filtering on sales, stock, shift, cash, and tax reports,
 * immutability of historical report rows after moving resources,
 * current-warehouse filtering on stock-balance, foreign branch -> 404,
 * and GET /api/branches/options permissions & active-branch scoping.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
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
import { GET as getBranchOptions } from '@/app/api/branches/options/route'
import { PATCH as patchBranchAssignments } from '@/app/api/branches/[id]/assignments/route'
import { GET as getSalesSummary } from '@/app/api/reports/sales-summary/route'
import { GET as getDailySales } from '@/app/api/reports/daily-sales/route'
import { GET as getSalesByItem } from '@/app/api/reports/sales-by-item/route'
import { GET as getSalesByCustomer } from '@/app/api/reports/sales-by-customer/route'
import { GET as getCategorySales } from '@/app/api/reports/category-sales/route'
import { GET as getPaymentCollection } from '@/app/api/reports/payment-collection/route'
import { GET as getTaxReport } from '@/app/api/reports/tax-report/route'
import { GET as getStockMovement } from '@/app/api/reports/stock-movement/route'
import { GET as getStockBalance } from '@/app/api/reports/stock-balance/route'
import { GET as getPosClosingEntries } from '@/app/api/pos-closing-entries/route'
import { GET as getPosDailySummary } from '@/app/api/pos-daily-summary/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333331'
const USER_B = '33333333-3333-4333-8333-333333333332'

const ACT_A = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_B = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_A = 'aaaa2222-2222-4222-8222-222222222221'
const BRANCH_B = 'aaaa2222-2222-4222-8222-222222222222'
const BRANCH_A_INACTIVE = 'aaaa2222-2222-4222-8222-222222222223'
const BRANCH_FOREIGN = 'bbbb2222-2222-4222-8222-222222222221'

const WH_A = 'cccc1111-1111-4111-8111-111111111111'
const WH_B = 'cccc1111-1111-4111-8111-111111111112'
const PROF_A = 'dddd1111-1111-4111-8111-111111111111'
const PROF_B = 'dddd1111-1111-4111-8111-111111111112'

const CAT_A = 'e0000000-0000-4000-8000-000000000001'
const CAT_B = 'e0000000-0000-4000-8000-000000000002'
const ITEM_A = 'e1000000-0000-4000-8000-000000000001'
const ITEM_B = 'e1000000-0000-4000-8000-000000000002'
const CUST_A = 'e2000000-0000-4000-8000-000000000001'
const CUST_B = 'e2000000-0000-4000-8000-000000000002'
const SUP_A = 'e3000000-0000-4000-8000-000000000001'

const CASH_ACCT = 'e4000000-0000-4000-8000-000000000001'
const BANK_ACCT = 'e4000000-0000-4000-8000-000000000002'
const FISCAL_YEAR_ID = 'e5000000-0000-4000-8000-000000000001'

const OPEN_A = 'f0000000-0000-4000-8000-000000000001'
const OPEN_B = 'f0000000-0000-4000-8000-000000000002'
const CLOSE_A = 'f1000000-0000-4000-8000-000000000001'
const CLOSE_B = 'f1000000-0000-4000-8000-000000000002'
const SALE_A = 'f2000000-0000-4000-8000-000000000001'
const SALE_B = 'f2000000-0000-4000-8000-000000000002'
const PURCH_A = 'f3000000-0000-4000-8000-000000000001'
const PURCH_B = 'f3000000-0000-4000-8000-000000000002'
const MOV_A = 'f4000000-0000-4000-8000-000000000001'
const MOV_B = 'f4000000-0000-4000-8000-000000000002'

const REPORT_DATE = '2026-06-15'
const FROM_DATE = '2026-06-01'
const TO_DATE = '2026-06-30'
const LOCAL_TS_A = new Date('2026-06-15T10:00:00')
const LOCAL_TS_B = new Date('2026-06-15T12:00:00')

function buildSession(
  tenantId: string,
  role: 'owner' | 'manager' | 'cashier' | 'report_user' | 'waiter' = 'owner'
) {
  return {
    user: {
      id: tenantId === TENANT_A ? USER_A : USER_B,
      accountId: null,
      email: `${role}@example.com`,
      name: `${role} user`,
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A ? 'reports-a' : 'reports-b',
      tenantName: tenantId === TENANT_A ? 'Reports A' : 'Reports B',
      businessType: 'supermarket' as const,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function seedReportsFixture() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.glEntries)
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.payments)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.sales)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.purchases)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.items)
    await tx.delete(schema.categories)
    await tx.delete(schema.customers)
    await tx.delete(schema.suppliers)
    await tx.delete(schema.chartOfAccounts)
    await tx.delete(schema.fiscalYears)

    await tx.insert(schema.activities).values([
      {
        id: ACT_A,
        tenantId: TENANT_A,
        name: 'Supermarket',
        businessType: 'supermarket',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_B,
        tenantId: TENANT_B,
        name: 'Foreign Co',
        businessType: 'supermarket',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Main Store',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Mall Store',
        code: 'MALL',
        isDefault: false,
        isActive: true,
      },
      {
        id: BRANCH_A_INACTIVE,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Closed Kiosk',
        code: 'OLD',
        isDefault: false,
        isActive: false,
      },
      {
        id: BRANCH_FOREIGN,
        tenantId: TENANT_B,
        activityId: ACT_B,
        name: 'Foreign Main',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      { id: WH_A, tenantId: TENANT_A, branchId: BRANCH_A, name: 'WH A', code: 'WHA', isDefault: true, isActive: true },
      { id: WH_B, tenantId: TENANT_A, branchId: BRANCH_B, name: 'WH B', code: 'WHB', isDefault: false, isActive: true },
    ])

    await tx.insert(schema.posProfiles).values([
      { id: PROF_A, tenantId: TENANT_A, branchId: BRANCH_A, warehouseId: WH_A, name: 'Reg A', code: 'REGA', status: 'active', isDefault: true },
      { id: PROF_B, tenantId: TENANT_A, branchId: BRANCH_B, warehouseId: WH_B, name: 'Reg B', code: 'REGB', status: 'active', isDefault: false },
    ])

    await tx.insert(schema.categories).values([
      { id: CAT_A, tenantId: TENANT_A, name: 'Dairy' },
      { id: CAT_B, tenantId: TENANT_A, name: 'Bakery' },
    ])

    await tx.insert(schema.items).values([
      { id: ITEM_A, tenantId: TENANT_A, name: 'Milk Carton', sku: 'MILK-1', categoryId: CAT_A, trackStock: true, costPrice: '2.000', sellingPrice: '50.000' },
      { id: ITEM_B, tenantId: TENANT_A, name: 'Sourdough Loaf', sku: 'BREAD-1', categoryId: CAT_B, trackStock: true, costPrice: '3.000', sellingPrice: '50.000' },
    ])

    await tx.insert(schema.warehouseStock).values([
      { tenantId: TENANT_A, warehouseId: WH_A, itemId: ITEM_A, currentStock: '10.000', minStock: '2.000' },
      { tenantId: TENANT_A, warehouseId: WH_B, itemId: ITEM_B, currentStock: '25.000', minStock: '5.000' },
    ])

    await tx.insert(schema.customers).values([
      { id: CUST_A, tenantId: TENANT_A, name: 'Alice Branch A' },
      { id: CUST_B, tenantId: TENANT_A, name: 'Bob Branch B' },
    ])

    await tx.insert(schema.suppliers).values({
      id: SUP_A,
      tenantId: TENANT_A,
      name: 'Supplier Co',
    })

    await tx.insert(schema.fiscalYears).values({
      id: FISCAL_YEAR_ID,
      tenantId: TENANT_A,
      name: 'FY 2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isClosed: false,
    })

    await tx.insert(schema.chartOfAccounts).values([
      { id: CASH_ACCT, tenantId: TENANT_A, accountNumber: '1110', name: 'Cash', rootType: 'asset', accountType: 'cash' },
      { id: BANK_ACCT, tenantId: TENANT_A, accountNumber: '1120', name: 'Bank', rootType: 'asset', accountType: 'bank' },
    ])

    await tx.insert(schema.posOpeningEntries).values([
      { id: OPEN_A, tenantId: TENANT_A, entryNumber: 'OP-A', posProfileId: PROF_A, userId: USER_A, warehouseId: WH_A, branchId: BRANCH_A, status: 'closed', openingTime: LOCAL_TS_A },
      { id: OPEN_B, tenantId: TENANT_A, entryNumber: 'OP-B', posProfileId: PROF_B, userId: USER_A, warehouseId: WH_B, branchId: BRANCH_B, status: 'closed', openingTime: LOCAL_TS_B },
    ])

    await tx.insert(schema.posClosingEntries).values([
      {
        id: CLOSE_A,
        tenantId: TENANT_A,
        entryNumber: 'CL-A',
        openingEntryId: OPEN_A,
        posProfileId: PROF_A,
        userId: USER_A,
        branchId: BRANCH_A,
        openingTime: LOCAL_TS_A,
        closingTime: LOCAL_TS_A,
        totalSales: '105.000',
        totalReturns: '0.000',
        netSales: '105.000',
        totalTransactions: 1,
        status: 'submitted',
      },
      {
        id: CLOSE_B,
        tenantId: TENANT_A,
        entryNumber: 'CL-B',
        openingEntryId: OPEN_B,
        posProfileId: PROF_B,
        userId: USER_A,
        branchId: BRANCH_B,
        openingTime: LOCAL_TS_B,
        closingTime: LOCAL_TS_B,
        totalSales: '220.000',
        totalReturns: '0.000',
        netSales: '220.000',
        totalTransactions: 1,
        status: 'submitted',
      },
    ])

    await tx.insert(schema.posClosingReconciliation).values([
      { tenantId: TENANT_A, closingEntryId: CLOSE_A, paymentMethod: 'cash', openingAmount: '0.000', expectedAmount: '105.000', actualAmount: '105.000' },
      { tenantId: TENANT_A, closingEntryId: CLOSE_B, paymentMethod: 'card', openingAmount: '0.000', expectedAmount: '220.000', actualAmount: '220.000' },
    ])

    await tx.insert(schema.sales).values([
      {
        id: SALE_A,
        tenantId: TENANT_A,
        invoiceNo: 'INV-A1',
        customerId: CUST_A,
        customerName: 'Alice Branch A',
        warehouseId: WH_A,
        posOpeningEntryId: OPEN_A,
        branchId: BRANCH_A,
        subtotal: '100.000',
        taxAmount: '5.000',
        total: '105.000',
        paidAmount: '105.000',
        paymentMethod: 'cash',
        status: 'completed',
        createdAt: LOCAL_TS_A,
      },
      {
        id: SALE_B,
        tenantId: TENANT_A,
        invoiceNo: 'INV-B1',
        customerId: CUST_B,
        customerName: 'Bob Branch B',
        warehouseId: WH_B,
        posOpeningEntryId: OPEN_B,
        branchId: BRANCH_B,
        subtotal: '200.000',
        taxAmount: '20.000',
        total: '220.000',
        paidAmount: '220.000',
        paymentMethod: 'bank_transfer',
        status: 'completed',
        createdAt: LOCAL_TS_B,
      },
    ])

    await tx.insert(schema.saleItems).values([
      { tenantId: TENANT_A, saleId: SALE_A, itemId: ITEM_A, itemName: 'Milk Carton', quantity: '2.000', unitPrice: '50.000', total: '100.000' },
      { tenantId: TENANT_A, saleId: SALE_B, itemId: ITEM_B, itemName: 'Sourdough Loaf', quantity: '4.000', unitPrice: '50.000', total: '200.000' },
    ])

    await tx.insert(schema.payments).values([
      { tenantId: TENANT_A, saleId: SALE_A, branchId: BRANCH_A, amount: '105.000', method: 'cash', createdAt: LOCAL_TS_A },
      { tenantId: TENANT_A, saleId: SALE_B, branchId: BRANCH_B, amount: '220.000', method: 'bank_transfer', createdAt: LOCAL_TS_B },
    ])

    await tx.insert(schema.glEntries).values([
      {
        tenantId: TENANT_A,
        postingDate: REPORT_DATE,
        accountId: CASH_ACCT,
        debit: '105.000',
        credit: '0.000',
        voucherType: 'sale',
        voucherId: SALE_A,
        fiscalYearId: FISCAL_YEAR_ID,
      },
      {
        tenantId: TENANT_A,
        postingDate: REPORT_DATE,
        accountId: BANK_ACCT,
        debit: '220.000',
        credit: '0.000',
        voucherType: 'sale',
        voucherId: SALE_B,
        fiscalYearId: FISCAL_YEAR_ID,
      },
    ])

    await tx.insert(schema.purchases).values([
      {
        id: PURCH_A,
        tenantId: TENANT_A,
        purchaseNo: 'PUR-A1',
        supplierId: SUP_A,
        warehouseId: WH_A,
        branchId: BRANCH_A,
        subtotal: '40.000',
        taxAmount: '2.000',
        total: '42.000',
        paidAmount: '42.000',
        status: 'paid',
        createdAt: LOCAL_TS_A,
      },
      {
        id: PURCH_B,
        tenantId: TENANT_A,
        purchaseNo: 'PUR-B1',
        supplierId: SUP_A,
        warehouseId: WH_B,
        branchId: BRANCH_B,
        subtotal: '80.000',
        taxAmount: '8.000',
        total: '88.000',
        paidAmount: '88.000',
        status: 'paid',
        createdAt: LOCAL_TS_B,
      },
    ])

    await tx.insert(schema.stockMovements).values([
      {
        id: MOV_A,
        tenantId: TENANT_A,
        warehouseId: WH_A,
        branchId: BRANCH_A,
        itemId: ITEM_A,
        type: 'out',
        quantity: '2.000',
        referenceType: 'sale',
        referenceId: SALE_A,
        createdAt: LOCAL_TS_A,
      },
      {
        id: MOV_B,
        tenantId: TENANT_A,
        warehouseId: WH_B,
        branchId: BRANCH_B,
        itemId: ITEM_B,
        type: 'out',
        quantity: '4.000',
        referenceType: 'sale',
        referenceId: SALE_B,
        createdAt: LOCAL_TS_B,
      },
    ])
  })
}

type ReportCase = {
  name: string
  buildUrl: (branchId?: string) => string
  handler: (req: NextRequest) => Promise<Response>
  assertBranchA: (body: unknown) => void
  assertBranchB: (body: unknown) => void
  assertAll: (body: unknown) => void
}

const DATE_QS = `fromDate=${FROM_DATE}&toDate=${TO_DATE}`

const HISTORICAL_REPORT_CASES: ReportCase[] = [
  {
    name: 'sales-summary',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/sales-summary?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getSalesSummary,
    assertBranchA: (body) => {
      const b = body as { summary: { totalSales: number; orderCount: number } }
      expect(b.summary.totalSales).toBe(105)
      expect(b.summary.orderCount).toBe(1)
    },
    assertBranchB: (body) => {
      const b = body as { summary: { totalSales: number; orderCount: number } }
      expect(b.summary.totalSales).toBe(220)
      expect(b.summary.orderCount).toBe(1)
    },
    assertAll: (body) => {
      const b = body as { summary: { totalSales: number; orderCount: number } }
      expect(b.summary.totalSales).toBe(325)
      expect(b.summary.orderCount).toBe(2)
    },
  },
  {
    name: 'daily-sales',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/daily-sales?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getDailySales,
    assertBranchA: (body) => {
      const rows = body as Array<{ totalSales: number; orderCount: number; payments: Record<string, number> }>
      expect(rows).toHaveLength(1)
      expect(rows[0].totalSales).toBe(105)
      expect(rows[0].payments).toEqual({ cash: 105 })
    },
    assertBranchB: (body) => {
      const rows = body as Array<{ totalSales: number; orderCount: number; payments: Record<string, number> }>
      expect(rows).toHaveLength(1)
      expect(rows[0].totalSales).toBe(220)
      expect(rows[0].payments).toEqual({ bank_transfer: 220 })
    },
    assertAll: (body) => {
      const rows = body as Array<{ totalSales: number; orderCount: number; payments: Record<string, number> }>
      expect(rows).toHaveLength(1)
      expect(rows[0].totalSales).toBe(325)
      expect(rows[0].orderCount).toBe(2)
      expect(rows[0].payments).toEqual({ cash: 105, bank_transfer: 220 })
    },
  },
  {
    name: 'sales-by-item',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/sales-by-item?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getSalesByItem,
    assertBranchA: (body) => {
      const rows = body as Array<{ itemId: string; revenue: number }>
      expect(rows.map((r) => r.itemId)).toEqual([ITEM_A])
      expect(rows[0].revenue).toBe(100)
    },
    assertBranchB: (body) => {
      const rows = body as Array<{ itemId: string; revenue: number }>
      expect(rows.map((r) => r.itemId)).toEqual([ITEM_B])
      expect(rows[0].revenue).toBe(200)
    },
    assertAll: (body) => {
      const rows = body as Array<{ itemId: string }>
      expect(rows.map((r) => r.itemId).sort()).toEqual([ITEM_A, ITEM_B].sort())
    },
  },
  {
    name: 'sales-by-customer',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/sales-by-customer?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getSalesByCustomer,
    assertBranchA: (body) => {
      const rows = body as Array<{ customerId: string; totalSpent: number }>
      expect(rows.map((r) => r.customerId)).toEqual([CUST_A])
      expect(rows[0].totalSpent).toBe(105)
    },
    assertBranchB: (body) => {
      const rows = body as Array<{ customerId: string; totalSpent: number }>
      expect(rows.map((r) => r.customerId)).toEqual([CUST_B])
      expect(rows[0].totalSpent).toBe(220)
    },
    assertAll: (body) => {
      const rows = body as Array<{ customerId: string }>
      expect(rows.map((r) => r.customerId).sort()).toEqual([CUST_A, CUST_B].sort())
    },
  },
  {
    name: 'category-sales',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/category-sales?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getCategorySales,
    assertBranchA: (body) => {
      const rows = body as Array<{ categoryId: string; totalRevenue: number }>
      expect(rows.map((r) => r.categoryId)).toEqual([CAT_A])
      expect(rows[0].totalRevenue).toBe(100)
    },
    assertBranchB: (body) => {
      const rows = body as Array<{ categoryId: string; totalRevenue: number }>
      expect(rows.map((r) => r.categoryId)).toEqual([CAT_B])
      expect(rows[0].totalRevenue).toBe(200)
    },
    assertAll: (body) => {
      const rows = body as Array<{ categoryId: string }>
      expect(rows.map((r) => r.categoryId).sort()).toEqual([CAT_A, CAT_B].sort())
    },
  },
  {
    name: 'payment-collection',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/payment-collection?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getPaymentCollection,
    assertBranchA: (body) => {
      const b = body as { data: Array<{ method: string; totalAmount: number }>; grandTotal: number }
      expect(b.grandTotal).toBe(105)
      expect(b.data).toEqual([expect.objectContaining({ method: 'cash', totalAmount: 105 })])
    },
    assertBranchB: (body) => {
      const b = body as { data: Array<{ method: string; totalAmount: number }>; grandTotal: number }
      expect(b.grandTotal).toBe(220)
      expect(b.data).toEqual([expect.objectContaining({ method: 'bank_transfer', totalAmount: 220 })])
    },
    assertAll: (body) => {
      const b = body as { grandTotal: number; data: Array<{ method: string }> }
      expect(b.grandTotal).toBe(325)
      expect(b.data).toHaveLength(2)
    },
  },
  {
    name: 'tax-report',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/tax-report?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getTaxReport,
    assertBranchA: (body) => {
      const b = body as { totals: { totalTaxCollected: number; totalTaxPaid: number; netTaxLiability: number } }
      expect(b.totals).toEqual({ totalTaxCollected: 5, totalTaxPaid: 2, netTaxLiability: 3 })
    },
    assertBranchB: (body) => {
      const b = body as { totals: { totalTaxCollected: number; totalTaxPaid: number; netTaxLiability: number } }
      expect(b.totals).toEqual({ totalTaxCollected: 20, totalTaxPaid: 8, netTaxLiability: 12 })
    },
    assertAll: (body) => {
      const b = body as { totals: { totalTaxCollected: number; totalTaxPaid: number; netTaxLiability: number } }
      expect(b.totals).toEqual({ totalTaxCollected: 25, totalTaxPaid: 10, netTaxLiability: 15 })
    },
  },
  {
    name: 'stock-movement',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/stock-movement?${DATE_QS}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getStockMovement,
    assertBranchA: (body) => {
      const rows = body as Array<{ id: string }>
      expect(rows.map((r) => r.id)).toEqual([MOV_A])
    },
    assertBranchB: (body) => {
      const rows = body as Array<{ id: string }>
      expect(rows.map((r) => r.id)).toEqual([MOV_B])
    },
    assertAll: (body) => {
      const rows = body as Array<{ id: string }>
      expect(rows.map((r) => r.id).sort()).toEqual([MOV_A, MOV_B].sort())
    },
  },
  {
    name: 'pos-closing-entries',
    buildUrl: (branchId) =>
      `http://localhost/api/pos-closing-entries${branchId ? `?branchId=${branchId}` : ''}`,
    handler: getPosClosingEntries,
    assertBranchA: (body) => {
      const b = body as { data: Array<{ id: string }>; pagination: { total: number } }
      expect(b.data.map((r) => r.id)).toEqual([CLOSE_A])
      expect(b.pagination.total).toBe(1)
    },
    assertBranchB: (body) => {
      const b = body as { data: Array<{ id: string }>; pagination: { total: number } }
      expect(b.data.map((r) => r.id)).toEqual([CLOSE_B])
      expect(b.pagination.total).toBe(1)
    },
    assertAll: (body) => {
      const b = body as { data: Array<{ id: string }>; pagination: { total: number } }
      expect(b.data.map((r) => r.id).sort()).toEqual([CLOSE_A, CLOSE_B].sort())
      expect(b.pagination.total).toBe(2)
    },
  },
  {
    name: 'pos-daily-summary',
    buildUrl: (branchId) =>
      `http://localhost/api/pos-daily-summary?date=${REPORT_DATE}${branchId ? `&branchId=${branchId}` : ''}`,
    handler: getPosDailySummary,
    assertBranchA: (body) => {
      const b = body as { totalShifts: number; summary: { totalSales: string }; shifts: Array<{ id: string }> }
      expect(b.totalShifts).toBe(1)
      expect(b.summary.totalSales).toBe('105.000')
      expect(b.shifts.map((s) => s.id)).toEqual([CLOSE_A])
    },
    assertBranchB: (body) => {
      const b = body as { totalShifts: number; summary: { totalSales: string }; shifts: Array<{ id: string }> }
      expect(b.totalShifts).toBe(1)
      expect(b.summary.totalSales).toBe('220.000')
      expect(b.shifts.map((s) => s.id)).toEqual([CLOSE_B])
    },
    assertAll: (body) => {
      const b = body as { totalShifts: number; summary: { totalSales: string }; shifts: Array<{ id: string }> }
      expect(b.totalShifts).toBe(2)
      expect(b.summary.totalSales).toBe('325.000')
      expect(b.shifts.map((s) => s.id).sort()).toEqual([CLOSE_A, CLOSE_B].sort())
    },
  },
]

const ALL_REPORT_CASES: ReportCase[] = [
  ...HISTORICAL_REPORT_CASES,
  {
    name: 'stock-balance',
    buildUrl: (branchId) =>
      `http://localhost/api/reports/stock-balance${branchId ? `?branchId=${branchId}` : ''}`,
    handler: getStockBalance,
    assertBranchA: (body) => {
      const rows = body as Array<{ itemId: string; currentStock: number }>
      expect(rows.map((r) => r.itemId)).toEqual([ITEM_A])
      expect(rows[0].currentStock).toBe(10)
    },
    assertBranchB: (body) => {
      const rows = body as Array<{ itemId: string; currentStock: number }>
      expect(rows.map((r) => r.itemId)).toEqual([ITEM_B])
      expect(rows[0].currentStock).toBe(25)
    },
    assertAll: (body) => {
      const rows = body as Array<{ itemId: string }>
      expect(rows.map((r) => r.itemId).sort()).toEqual([ITEM_A, ITEM_B].sort())
    },
  },
]

describe('Station 1.8 dispatch 4: branch reports filtering & /api/branches/options (PGlite)', () => {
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
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Reports A',
          slug: 'reports-a',
          email: 'a@example.com',
          businessType: 'supermarket',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
        },
        {
          id: TENANT_B,
          name: 'Reports B',
          slug: 'reports-b',
          email: 'b@example.com',
          businessType: 'supermarket',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
        },
      ])
      await tx.insert(schema.users).values([
        { id: USER_A, tenantId: TENANT_A, email: 'a@example.com', passwordHash: 'hash', fullName: 'User A', role: 'owner' },
        { id: USER_B, tenantId: TENANT_B, email: 'b@example.com', passwordHash: 'hash', fullName: 'User B', role: 'owner' },
      ])
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A, 'owner'))
    mockResolveUserIdRequired.mockResolvedValue(USER_A)
    await seedReportsFixture()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  describe('Report branch filtering and foreign branch 404', () => {
    test.each(ALL_REPORT_CASES)(
      '$name filters by branchId, returns all without branchId or with all, and returns 404 on foreign branchId',
      async ({ buildUrl, handler, assertBranchA, assertBranchB, assertAll }) => {
        const resA = await handler(makeRequest(buildUrl(BRANCH_A)))
        expect(resA.status).toBe(200)
        assertBranchA(await resA.json())

        const resB = await handler(makeRequest(buildUrl(BRANCH_B)))
        expect(resB.status).toBe(200)
        assertBranchB(await resB.json())

        const resNoParam = await handler(makeRequest(buildUrl()))
        expect(resNoParam.status).toBe(200)
        assertAll(await resNoParam.json())

        const resAllParam = await handler(makeRequest(buildUrl('all')))
        expect(resAllParam.status).toBe(200)
        assertAll(await resAllParam.json())

        const resForeign = await handler(makeRequest(buildUrl(BRANCH_FOREIGN)))
        expect(resForeign.status).toBe(404)
      }
    )
  })

  describe('Moving a resource does not move historical report rows', () => {
    it('keeps historical operation report rows on Branch A after WH_A + PROF_A move to Branch B, while stock-balance follows the warehouse', async () => {
      const moveRes = await patchBranchAssignments(
        makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
          warehouseIds: [WH_A],
          posProfileIds: [PROF_A],
        }),
        { params: Promise.resolve({ id: BRANCH_B }) }
      )
      expect(moveRes.status).toBe(200)

      for (const report of HISTORICAL_REPORT_CASES) {
        const resA = await report.handler(makeRequest(report.buildUrl(BRANCH_A)))
        expect(resA.status).toBe(200)
        report.assertBranchA(await resA.json())

        const resB = await report.handler(makeRequest(report.buildUrl(BRANCH_B)))
        expect(resB.status).toBe(200)
        report.assertBranchB(await resB.json())
      }

      // Stock balance reflects current warehouse placement: WH_A moved to BRANCH_B
      const balA = await getStockBalance(
        makeRequest(`http://localhost/api/reports/stock-balance?branchId=${BRANCH_A}`)
      )
      expect(balA.status).toBe(200)
      expect(await balA.json()).toEqual([])

      const balB = await getStockBalance(
        makeRequest(`http://localhost/api/reports/stock-balance?branchId=${BRANCH_B}`)
      )
      expect(balB.status).toBe(200)
      const balBRows = (await balB.json()) as Array<{ itemId: string }>
      expect(balBRows.map((r) => r.itemId).sort()).toEqual([ITEM_A, ITEM_B].sort())
    })
  })

  describe('GET /api/branches/options', () => {
    it('lists only active branches of the caller tenant and enforces authentication + viewReports or managePOS', async () => {
      // Unauthenticated -> 401
      mockAuthWithCompany.mockResolvedValueOnce(null)
      expect((await getBranchOptions()).status).toBe(401)

      // Role without viewReports but with managePOS (cashier) -> 200: the
      // switcher is shown to the users who work on the register too.
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'cashier'))
      expect((await getBranchOptions()).status).toBe(200)

      // Role without viewReports and without managePOS (waiter) -> 403
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'waiter'))
      expect((await getBranchOptions()).status).toBe(403)

      // Role with viewReports (report_user, not owner) -> 200 and active own-tenant branches only
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'report_user'))
      const res = await getBranchOptions()
      expect(res.status).toBe(200)
      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows.map((r) => r.id)).toEqual([BRANCH_A, BRANCH_B])
      expect(rows.some((r) => r.id === BRANCH_A_INACTIVE || r.id === BRANCH_FOREIGN)).toBe(false)
    })
  })
})
