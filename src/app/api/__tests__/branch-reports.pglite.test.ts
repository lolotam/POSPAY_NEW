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
import { createFormatting, resolveTimeZone } from '@/i18n/formatting'
import { eq } from 'drizzle-orm'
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

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteEstimateAttachmentFiles: jest.fn(async () => undefined),
  deleteFilesByDocument: jest.fn(async () => undefined),
  deleteWorkOrderInspectionFiles: jest.fn(async () => undefined),
  releaseDocumentFiles: jest.fn(async () => []),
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
import { GET as getLedgerEntries } from '@/app/api/accounting/gl-entries/route'
import { DELETE as deletePurchase, GET as getPurchase, PUT as putPurchase } from '@/app/api/purchases/[id]/route'
import { DELETE as deletePurchaseOrder, GET as getPurchaseOrder, PUT as putPurchaseOrder } from '@/app/api/purchase-orders/[id]/route'
import { DELETE as deleteSalesOrder, GET as getSalesOrder, PUT as putSalesOrder } from '@/app/api/sales-orders/[id]/route'
import { DELETE as deleteWorkOrder, GET as getWorkOrder, PUT as putWorkOrder } from '@/app/api/work-orders/[id]/route'
import { DELETE as deleteEstimate, GET as getEstimate, PUT as putEstimate } from '@/app/api/insurance-estimates/[id]/route'
import { DELETE as deletePart, POST as addPart, PUT as putPart } from '@/app/api/work-orders/[id]/parts/route'
import { DELETE as deleteService, POST as addService, PUT as putService } from '@/app/api/work-orders/[id]/services/route'
import { fetchMetrics, fetchQuickListData } from '@/lib/workspace/metrics'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { getAgedPayables, getItemProfitability, getPurchaseBySupplier, getPurchaseSummary, getReorderSuggestions, getStockBalance as readStockBalance } from '@/lib/reports/inventory'
import { getTenderAmountsByMethod } from '@/lib/reports/tender-amounts'
import { getDefaultPurchaseTaxTemplate, resolveTaxTemplatesForItems, resolveTransactionTaxTemplate } from '@/lib/utils/tax-template-resolver'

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
const PURCHASE_ORDER_A = 'f5000000-0000-4000-8000-000000000001'
const SALES_ORDER_A = 'f6000000-0000-4000-8000-000000000001'
const WORK_ORDER_A = 'f7000000-0000-4000-8000-000000000001'
const ESTIMATE_A = 'f8000000-0000-4000-8000-000000000001'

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
    await tx.delete(schema.purchasePayments)
    await tx.delete(schema.purchaseItems)
    await tx.delete(schema.purchases)
    await tx.delete(schema.purchaseOrderItems)
    await tx.delete(schema.purchaseOrders)
    await tx.delete(schema.salesOrderItems)
    await tx.delete(schema.salesOrders)
    await tx.delete(schema.insuranceEstimateItems)
    await tx.delete(schema.insuranceEstimates)
    await tx.delete(schema.workOrderServices)
    await tx.delete(schema.workOrderParts)
    await tx.delete(schema.workOrders)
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

  it('scopes both ledger queries and joined accounts to the requested tenant', async () => {
    const foreignAccountId = 'e4000000-0000-4000-8000-000000000003'
    await withoutTenant(async (tx) => {
      await tx.insert(schema.chartOfAccounts).values({
        id: foreignAccountId,
        tenantId: TENANT_B,
        accountNumber: '1110',
        name: 'Cash foreign',
        rootType: 'asset',
        accountType: 'cash',
      })
      await tx.insert(schema.glEntries).values({
        tenantId: TENANT_B,
        postingDate: REPORT_DATE,
        accountId: foreignAccountId,
        debit: '-1234.567',
        voucherType: 'journal_entry',
        voucherId: SALE_A,
      })
    })
    const query = jest.spyOn(pglite, 'query')
    const url = 'http://localhost/api/accounting/gl-entries'
    try {
      const local = await getLedgerEntries(makeRequest(`${url}?search=Cash`))
      expect(local.status).toBe(200)
      expect(await local.json()).toMatchObject({
        data: [{ tenantId: TENANT_A, accountId: CASH_ACCT, postingDate: REPORT_DATE, debit: '105.000' }],
        pagination: { total: 1 },
      })
      const ledgerQueries = query.mock.calls.map(([statement]) => statement)
        .filter((statement) => statement.includes('from "gl_entries"'))
      expect(ledgerQueries).toHaveLength(2)
      for (const statement of ledgerQueries) {
        expect(statement).toMatch(/where \("gl_entries"\."tenant_id" =/)
        expect(statement).toMatch(/"chart_of_accounts"\."tenant_id" = "gl_entries"\."tenant_id"/)
      }
      expect(await (await getLedgerEntries(makeRequest(`${url}?accountId=${foreignAccountId}`))).json())
        .toMatchObject({ data: [], pagination: { total: 0 } })
      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
      expect(await (await getLedgerEntries(makeRequest(`${url}?search=Cash`))).json())
        .toMatchObject({ data: [{ tenantId: TENANT_B, debit: '-1234.567' }], pagination: { total: 1 } })
    } finally {
      query.mockRestore()
    }
  })

  it('qualifies the item join in the stock movement report by tenant', async () => {
    const query = jest.spyOn(pglite, 'query')
    try {
      const url = `http://localhost/api/reports/stock-movement?${DATE_QS}`
      const response = await getStockMovement(makeRequest(url))
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject(expect.arrayContaining([
        expect.objectContaining({ id: MOV_A, qtyIn: expect.any(Number) }),
      ]))
      const statement = query.mock.calls.map(([sql]) => sql).find(sql => sql.includes('from "stock_movements"'))
      expect(statement).toMatch(/"stock_movements"\."tenant_id" =/)
      expect(statement).toMatch(/left join "items" on \("stock_movements"\."item_id" = "items"\."id" and "items"\."tenant_id" =/)

      mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
      expect(await (await getStockMovement(makeRequest(url))).json()).toEqual([])
    } finally {
      query.mockRestore()
    }
  })

  it('supplies only the authorized single-branch timezone without changing report timestamps', async () => {
    const instant = '2026-01-01T21:05:00.000Z'
    const stored = new Date(instant)
    await withoutTenant(async (tx) => {
      await tx.update(schema.branches).set({ timezone: 'Asia/Kuwait' }).where(eq(schema.branches.id, BRANCH_A))
      await tx.update(schema.branches).set({ timezone: 'America/New_York' }).where(eq(schema.branches.id, BRANCH_B))
      await tx.update(schema.branches).set({ timezone: 'Europe/Paris' }).where(eq(schema.branches.id, BRANCH_FOREIGN))
      await tx.update(schema.stockMovements).set({ createdAt: stored }).where(eq(schema.stockMovements.id, MOV_A))
      await tx.update(schema.stockMovements).set({ createdAt: stored }).where(eq(schema.stockMovements.id, MOV_B))
    })
    const request = (branch: string) => getStockMovement(makeRequest(
      `http://localhost/api/reports/stock-movement?fromDate=2026-01-01&toDate=2026-01-03&branchId=${branch}`,
    ))
    const header = 'X-PosPay-Branch-Timezone'
    const aggregate = await request('all')
    expect(aggregate.headers.get(header)).toBeNull()
    const rows = await aggregate.json() as Array<{ id: string; date: string }>
    expect(rows.map(row => row.id).sort()).toEqual([MOV_A, MOV_B].sort())
    expect(rows.map(row => row.date)).toEqual([instant, instant])

    const single = await request(BRANCH_A)
    expect(single.headers.get(header)).toBe('Asia/Kuwait')
    expect(await single.json()).toEqual([rows.find(row => row.id === MOV_A)])
    for (const locale of ['ar', 'en'] as const) {
      const format = (branchTimeZone: string | null, tenantTimeZone: string) => createFormatting({
        locale,
        channel: 'screen',
        currency: 'KWD',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '24h',
        timeZone: resolveTimeZone({ branchTimeZone, tenantTimeZone }),
        referenceTime: new Date(instant),
      })
      expect(rows.map(row => format(aggregate.headers.get(header), 'UTC').formatInstant(row.date)))
        .toEqual(['01/01/2026 21:05', '01/01/2026 21:05'])
      expect([...rows].reverse().map(row => format(aggregate.headers.get(header), 'UTC').formatInstant(row.date)))
        .toEqual(['01/01/2026 21:05', '01/01/2026 21:05'])
      expect(format(single.headers.get(header), 'UTC').formatInstant(instant)).toBe('02/01/2026 00:05')
      expect(format(aggregate.headers.get(header), 'Invalid/Zone').formatInstant(instant)).toBe('02/01/2026 00:05')
    }

    const foreign = await request(BRANCH_FOREIGN)
    expect(foreign.status).toBe(404)
    expect(foreign.headers.get(header)).toBeNull()
    await withoutTenant(async (tx) => {
      await tx.update(schema.branches).set({ timezone: 'Invalid/Zone' }).where(eq(schema.branches.id, BRANCH_A))
    })
    expect((await request(BRANCH_A)).headers.get(header)).toBeNull()
  })

  it('keeps explicit tenant filters on detail reads and their line queries', async () => {
    await withoutTenant(async (tx) => {
      const own = { tenantId: TENANT_A, warehouseId: WH_A }
      const line = { tenantId: TENANT_A, itemId: ITEM_A, quantity: '1.235', unitPrice: '1.000', total: '1.235' }
      await tx.insert(schema.purchaseOrders).values({ ...own, id: PURCHASE_ORDER_A, branchId: BRANCH_A, orderNo: 'PO-A', supplierId: SUP_A })
      await tx.insert(schema.salesOrders).values({ ...own, id: SALES_ORDER_A, orderNo: 'SO-A' })
      await tx.insert(schema.workOrders).values({ ...own, id: WORK_ORDER_A, branchId: BRANCH_A, orderNo: 'WO-A', customerId: CUST_A })
      await tx.insert(schema.insuranceEstimates).values({ ...own, id: ESTIMATE_A, estimateNo: 'EST-A', customerId: CUST_A })
      await tx.update(schema.purchases).set({ purchaseOrderId: PURCHASE_ORDER_A }).where(eq(schema.purchases.id, PURCH_A))
      await tx.update(schema.sales).set({ salesOrderId: SALES_ORDER_A }).where(eq(schema.sales.id, SALE_A))
      await tx.insert(schema.purchaseItems).values({ ...line, itemName: 'Coffee', purchaseId: PURCH_A })
      await tx.insert(schema.purchasePayments).values({ tenantId: TENANT_A, amount: '1.235', purchaseId: PURCH_A })
      await tx.insert(schema.purchaseOrderItems).values({ ...line, itemName: 'Coffee', purchaseOrderId: PURCHASE_ORDER_A })
      await tx.insert(schema.salesOrderItems).values({ ...line, itemName: 'Coffee', salesOrderId: SALES_ORDER_A })
      await tx.insert(schema.workOrderParts).values({ ...line, workOrderId: WORK_ORDER_A })
      await tx.insert(schema.workOrderServices).values({ tenantId: TENANT_A, workOrderId: WORK_ORDER_A, hours: '1', rate: '2', amount: '2.000' })
      await tx.insert(schema.insuranceEstimateItems).values({
        tenantId: TENANT_A, estimateId: ESTIMATE_A, itemType: 'part',
        itemId: ITEM_A, quantity: '1.235', unitPrice: '1.000', originalAmount: '1.235',
      })
    })

    const cases = [
      { path: 'purchases', id: PURCH_A, get: getPurchase, field: 'items', queries: ['purchase_items', 'purchase_payments'] },
      { path: 'purchase-orders', id: PURCHASE_ORDER_A, get: getPurchaseOrder, field: 'items', queries: ['purchase_order_items', 'purchases'] },
      { path: 'sales-orders', id: SALES_ORDER_A, get: getSalesOrder, field: 'items', queries: ['sales_order_items', 'sales'] },
      { path: 'work-orders', id: WORK_ORDER_A, get: getWorkOrder, field: 'parts', queries: ['warehouse_stock', 'work_order_parts', 'work_order_services'] },
      { path: 'insurance-estimates', id: ESTIMATE_A, get: getEstimate, field: 'items', queries: ['warehouse_stock', 'insurance_estimate_items', 'insurance_estimate_revisions'] },
    ]
    const query = jest.spyOn(pglite, 'query')
    try {
      for (const entry of cases) {
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
        const read = () => entry.get(makeRequest(`http://localhost/api/${entry.path}/${entry.id}`), {
          params: Promise.resolve({ id: entry.id }),
        })
        query.mockClear()
        const own = await read()
        if (!own) throw new Error(`No response from ${entry.path}`)
        expect(own.status).toBe(200)
        expect(await own.json()).toMatchObject({
          id: entry.id,
          [entry.field]: [expect.objectContaining({ quantity: '1.235' })],
        })
        for (const table of entry.queries) {
          const statement = query.mock.calls.map(([sql]) => sql).find(sql => sql.includes(`from "${table}"`))
          const alias = statement?.match(new RegExp(`from "${table}" (?:as )?"([^"]+)"`))?.[1]
          expect(statement).toContain(`"${alias ?? table}"."tenant_id" =`)
        }
        if (entry.id === WORK_ORDER_A || entry.id === ESTIMATE_A) {
          const statement = query.mock.calls.map(([sql]) => sql).find(sql => sql.includes('from "customers"'))
          expect(statement).toMatch(/"\w+_customer"\."tenant_id" = "\w+"\."tenant_id"/)
        }
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
        expect((await read())?.status).toBe(404)
      }
    } finally {
      query.mockRestore()
    }
  })

  it('binds the tenant when locking documents for writes', async () => {
    await withoutTenant(async (tx) => {
      const own = { tenantId: TENANT_A, warehouseId: WH_A }
      await tx.insert(schema.purchaseOrders).values({ ...own, id: PURCHASE_ORDER_A, branchId: BRANCH_A, orderNo: 'PO-A', supplierId: SUP_A })
      await tx.insert(schema.salesOrders).values({ ...own, id: SALES_ORDER_A, orderNo: 'SO-A' })
      await tx.insert(schema.workOrders).values({ ...own, id: WORK_ORDER_A, branchId: BRANCH_A, orderNo: 'WO-A' })
      await tx.insert(schema.insuranceEstimates).values({ ...own, id: ESTIMATE_A, estimateNo: 'EST-A' })
      await tx.insert(schema.insuranceEstimateItems).values({
        tenantId: TENANT_A, estimateId: ESTIMATE_A, itemType: 'part',
        itemId: ITEM_A, quantity: '1.235', unitPrice: '1.000', originalAmount: '1.235',
      })
      await tx.update(schema.purchases).set({ status: 'draft', paidAmount: '0.000' }).where(eq(schema.purchases.id, PURCH_A))
    })
    const cases = [
      { path: 'purchases', id: PURCH_A, handler: putPurchase, table: 'purchases', body: { notes: 'Updated purchase' } },
      { path: 'purchase-orders', id: PURCHASE_ORDER_A, handler: putPurchaseOrder, table: 'purchase_orders', body: { notes: 'Updated order' } },
      { path: 'sales-orders', id: SALES_ORDER_A, handler: putSalesOrder, table: 'sales_orders', body: { notes: 'Updated sales order' } },
      { path: 'insurance-estimates', id: ESTIMATE_A, handler: putEstimate, table: 'insurance_estimates', body: { insuranceRemarks: 'Updated estimate', holdStock: true } },
      { path: 'work-orders', id: WORK_ORDER_A, handler: putWorkOrder, table: 'work_orders', body: { notes: 'Updated work order' } },
      { path: 'work-orders', id: WORK_ORDER_A, handler: addService, table: 'work_orders', suffix: '/services', body: { hours: 1, rate: 2, description: 'Inspection' } },
      { path: 'work-orders', id: WORK_ORDER_A, handler: addPart, table: 'work_orders', suffix: '/parts', body: { itemId: ITEM_A, quantity: 1, unitPrice: 2 } },
    ]
    const query = jest.spyOn(pglite, 'query')
    try {
      for (const entry of cases) {
        const write = () => entry.handler(
          makeRequest(`http://localhost/api/${entry.path}/${entry.id}${entry.suffix ?? ''}`, entry.suffix ? 'POST' : 'PUT', entry.body),
          { params: Promise.resolve({ id: entry.id }) },
        )
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
        expect((await write())?.status).toBe(404)
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
        query.mockClear()
        const own = await write()
        if (!own?.ok) throw new Error(`${entry.path}${entry.suffix ?? ''} update failed: ${await own?.text()}`)
        const lock = query.mock.calls.map(([sql]) => sql)
          .find(sql => sql.includes(`from "${entry.table}"`) && sql.includes('for update'))
        expect(lock).toContain(`"${entry.table}"."tenant_id" =`)
      }
      const { partId, serviceId } = await withoutTenant(async (tx) => {
        const [part] = await tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts)
          .where(eq(schema.workOrderParts.workOrderId, WORK_ORDER_A))
        const [service] = await tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices)
          .where(eq(schema.workOrderServices.workOrderId, WORK_ORDER_A))
        return { partId: part.id, serviceId: service.id }
      })
      const workOrderParams = { params: Promise.resolve({ id: WORK_ORDER_A }) }
      const workOrderUrl = `http://localhost/api/work-orders/${WORK_ORDER_A}`
      for (const [table, method, mutate] of [
        ['work_order_parts', 'update', () => putPart(makeRequest(`${workOrderUrl}/parts`, 'PUT', { partId, quantity: 2, unitPrice: 3 }), workOrderParams)],
        ['work_order_parts', 'delete from', () => deletePart(makeRequest(`${workOrderUrl}/parts?partId=${partId}`, 'DELETE'), workOrderParams)],
        ['work_order_services', 'update', () => putService(makeRequest(`${workOrderUrl}/services`, 'PUT', { serviceId, hours: 2, rate: 3 }), workOrderParams)],
        ['work_order_services', 'delete from', () => deleteService(makeRequest(`${workOrderUrl}/services?serviceId=${serviceId}`, 'DELETE'), workOrderParams)],
      ] as const) {
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
        expect((await mutate())?.status).toBe(404)
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
        query.mockClear()
        const own = await mutate()
        if (!own?.ok) throw new Error(`${method} ${table} failed: ${await own?.text()}`)
        const statement = query.mock.calls.map(([sql]) => sql).find(sql => sql.startsWith(`${method} "${table}"`))
        expect(statement).toContain(`"${table}"."tenant_id" =`)
      }
      for (const [path, id, handler, table] of [
        ['purchases', PURCH_A, deletePurchase, 'purchases'],
        ['purchase-orders', PURCHASE_ORDER_A, deletePurchaseOrder, 'purchase_orders'],
        ['sales-orders', SALES_ORDER_A, deleteSalesOrder, 'sales_orders'],
        ['insurance-estimates', ESTIMATE_A, deleteEstimate, 'insurance_estimates'],
        ['work-orders', WORK_ORDER_A, deleteWorkOrder, 'work_orders'],
      ] as const) {
        const remove = () => handler(makeRequest(`http://localhost/api/${path}/${id}`, 'DELETE'), {
          params: Promise.resolve({ id }),
        })
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B))
        expect((await remove())?.status).toBe(404)
        mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A))
        query.mockClear()
        const own = await remove()
        if (!own?.ok) throw new Error(`${path} delete failed: ${await own?.text()}`)
        const statement = query.mock.calls.map(([sql]) => sql).find(sql => sql.startsWith(`delete from "${table}"`))
        expect(statement).toContain(`"${table}"."tenant_id" =`)
      }
    } finally {
      query.mockRestore()
    }
  })

  it('returns each tenant’s workspace counts and rows even on an unscoped database handle', async () => {
    await withoutTenant(async (tx) => {
      const scope = COMPANY_SCOPE
      expect(await fetchMetrics(scope, tx, ['total_items'], TENANT_A)).toEqual({ total_items: { value: 2 } })
      expect(await fetchMetrics(scope, tx, ['total_items'], TENANT_B)).toEqual({ total_items: { value: 0 } })
      expect(await fetchQuickListData(scope, tx, 'recent_sales', 5, TENANT_A)).toMatchObject({
        totalCount: 2, rows: expect.arrayContaining([expect.objectContaining({ id: SALE_A }), expect.objectContaining({ id: SALE_B })]),
      })
      expect(await fetchQuickListData(scope, tx, 'recent_sales', 5, TENANT_B)).toMatchObject({ totalCount: 0, rows: [] })
    })
  })

  it('resolves purchase defaults, transaction overrides and item taxes for their own tenant', async () => {
    await withoutTenant(async (tx) => {
      for (const [tenantId, rate] of [[TENANT_A, '5'], [TENANT_B, '15']]) {
        const otherTenant = tenantId === TENANT_A ? TENANT_B : TENANT_A
        const [template] = await tx.insert(schema.taxTemplates).values({ tenantId, name: 'Purchase tax' }).returning()
        await tx.insert(schema.taxTemplateItems).values({ tenantId, taxTemplateId: template.id, taxName: 'Tax', rate })
        await tx.insert(schema.accountingSettings).values({ tenantId, defaultPurchaseTaxTemplateId: template.id })
        const [item] = await tx.insert(schema.items).values({ tenantId, name: 'Taxable item', taxTemplateId: template.id }).returning()

        expect(await getDefaultPurchaseTaxTemplate(tx, tenantId)).toMatchObject({ id: template.id, items: [{ rate: Number(rate) }] })
        expect(await resolveTransactionTaxTemplate(tx, template.id, tenantId)).toMatchObject({ id: template.id })
        expect(await resolveTransactionTaxTemplate(tx, template.id, otherTenant)).toBeNull()
        expect((await resolveTaxTemplatesForItems(tx, [item.id], tenantId)).get(item.id))
          .toMatchObject({ id: template.id })
        expect(await resolveTaxTemplatesForItems(tx, [item.id], otherTenant)).toEqual(new Map())
      }
      await tx.delete(schema.accountingSettings)
      await tx.delete(schema.items).where(eq(schema.items.name, 'Taxable item'))
      await tx.delete(schema.taxTemplates)
    })
  })

  it('keeps inventory, purchasing and tender aggregates local to each tenant', async () => {
    await withoutTenant(async (tx) => {
      const own = { tenantId: TENANT_B }
      const [category] = await tx.insert(schema.categories).values({ ...own, name: 'Foreign category' }).returning()
      const [supplier] = await tx.insert(schema.suppliers).values({ ...own, name: 'Foreign supplier' }).returning()
      const [warehouse] = await tx.insert(schema.warehouses).values({ ...own, branchId: BRANCH_FOREIGN, name: 'Foreign WH', code: 'WHF' }).returning()
      const [item] = await tx.insert(schema.items).values({
        ...own, name: 'Foreign item', sku: 'MILK-1', categoryId: category.id, supplierId: supplier.id,
        trackStock: true, costPrice: '1.000', sellingPrice: '5.000',
      }).returning()
      await tx.insert(schema.warehouseStock).values({
        ...own, itemId: item.id, warehouseId: warehouse.id, currentStock: '1.250', minStock: '3.000',
      })
      const [sale] = await tx.insert(schema.sales).values({
        ...own, warehouseId: warehouse.id, branchId: BRANCH_FOREIGN, invoiceNo: 'INV-A1',
        total: '5.000', subtotal: '5.000', status: 'completed', createdAt: LOCAL_TS_A,
      }).returning()
      await tx.insert(schema.saleItems).values({
        ...own, saleId: sale.id, itemId: item.id, itemName: item.name, quantity: '1.000', unitPrice: '5.000', total: '5.000',
      })
      await tx.insert(schema.payments).values({
        ...own, saleId: sale.id, branchId: BRANCH_FOREIGN, method: 'cash', amount: '5.000', createdAt: LOCAL_TS_A,
      })
      await tx.insert(schema.purchases).values({
        ...own, warehouseId: warehouse.id, branchId: BRANCH_FOREIGN, supplierId: supplier.id, purchaseNo: 'PURCH-FOREIGN',
        subtotal: '7.000', total: '7.000', status: 'pending', createdAt: LOCAL_TS_A,
      })
      const dates = { fromDate: FROM_DATE, toDate: TO_DATE }
      const reports = [
        ['stock', (id: string) => readStockBalance(tx, id, {}, 'KWD', COMPANY_SCOPE), 'Foreign item'],
        ['profitability', (id: string) => getItemProfitability(tx, id, dates, 'KWD', COMPANY_SCOPE), 'Foreign item'],
        ['purchase summary', (id: string) => getPurchaseSummary(tx, id, { ...dates, groupBy: 'supplier' }, 'KWD', COMPANY_SCOPE), 'Foreign supplier'],
        ['purchase by supplier', (id: string) => getPurchaseBySupplier(tx, id, dates, 'KWD', COMPANY_SCOPE), 'Foreign supplier'],
        ['aged payables', (id: string) => getAgedPayables(tx, id, { asOfDate: TO_DATE }, 'KWD', COMPANY_SCOPE), 'Foreign supplier'],
        ['reorder suggestions', (id: string) => getReorderSuggestions(tx, id, {}, 'KWD', COMPANY_SCOPE), 'Foreign item'],
      ] as const
      for (const [name, read, foreignLabel] of reports) {
        const owned = await read(TENANT_A)
        const foreign = await read(TENANT_B)
        expect({ name, containsForeignLabel: JSON.stringify(owned).includes(foreignLabel) })
          .toEqual({ name, containsForeignLabel: false })
        expect({ name, containsForeignLabel: JSON.stringify(foreign).includes(foreignLabel) })
          .toEqual({ name, containsForeignLabel: true })
      }
      const tenderA = await getTenderAmountsByMethod(tx, TENANT_A, dates, 'KWD')
      const tenderB = await getTenderAmountsByMethod(tx, TENANT_B, dates, 'KWD')
      expect(tenderA.find(row => row.method === 'cash')?.amount).toBe('105.000')
      expect(tenderB).toMatchObject([{ method: 'cash', amount: '5.000', orderCount: 1 }])
    })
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
      expect((await getBranchOptions(makeRequest('http://localhost/api/branches/options'))).status).toBe(401)

      // Role without viewReports but with managePOS (cashier) -> 200: the
      // switcher is shown to the users who work on the register too.
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'cashier'))
      expect((await getBranchOptions(makeRequest('http://localhost/api/branches/options'))).status).toBe(200)

      // Role without viewReports and without managePOS (waiter) -> 403
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'waiter'))
      expect((await getBranchOptions(makeRequest('http://localhost/api/branches/options'))).status).toBe(403)

      // Role with viewReports (report_user, not owner) -> 200 and active own-tenant branches only
      mockAuthWithCompany.mockResolvedValueOnce(buildSession(TENANT_A, 'report_user'))
      const res = await getBranchOptions(makeRequest('http://localhost/api/branches/options'))
      expect(res.status).toBe(200)
      const rows = (await res.json()) as Array<{ id: string; name: string }>
      expect(rows.map((r) => r.id)).toEqual([BRANCH_A, BRANCH_B])
      expect(rows.some((r) => r.id === BRANCH_A_INACTIVE || r.id === BRANCH_FOREIGN)).toBe(false)
    })
  })
})
