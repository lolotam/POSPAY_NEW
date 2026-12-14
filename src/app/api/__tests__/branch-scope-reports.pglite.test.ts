/** @jest-environment node */

/**
 * Station 1.9b.i (section 4.8, B4, B5, B7):
 * - Branch-filtered reports (sales-summary, daily-sales, sales-by-item,
 *   sales-by-customer, category-sales, payment-collection, tax-report,
 *   stock-movement, stock-balance, margin-analysis, purchase-summary,
 *   service-revenue, pos-daily-summary) return totals matching the Branch A-only
 *   subset when called by an A-scoped user, while company-wide twin sees A + B.
 * - Requesting an out-of-scope branchId on a resolveBranchFilter report answers 403 BRANCH_OUT_OF_SCOPE.
 * - Company-only reports (day-book, expense-report, general-ledger,
 *   accounting/reports/accounts-payable, accounting/reports/accounts-receivable)
 *   and the 3 workspace routes (chart-data, number-card, quick-list) answer 403 COMPANY_SCOPE_REQUIRED.
 * - The payment-collection report reads the ledger (gl_entries): the rows of
 *   the fixture prove that a collection of another branch and a collection
 *   outside the period stay out of the answer of a scoped person.
 * - The supplier-performance report answers with a date range, and the aging
 *   reports count the journal entries up to their as-of date only.
 * - The insights screen counts the sales of the last day of the last month.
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

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// ai/insights reads the language of the screen from the request cookies.
jest.mock('next/headers', () => ({
  cookies: jest.fn(async () => ({ get: () => undefined })),
  headers: jest.fn(async () => new Headers()),
}))

// The AI of the insights screen is a fake: the test needs the metrics the
// route computes, not the answers of the model.
jest.mock('@/lib/ai/gemini', () => ({
  isAIEnabledForTenant: jest.fn(() => true),
  generateJSON: jest.fn(async () => ({ insights: [] })),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { generateJSON } from '@/lib/ai/gemini'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getAccountsPayable } from '@/app/api/accounting/reports/accounts-payable/route'
import { GET as getAccountsReceivable } from '@/app/api/accounting/reports/accounts-receivable/route'
import { GET as getInsights } from '@/app/api/ai/insights/route'
import { GET as getPosDailySummary } from '@/app/api/pos-daily-summary/route'
import { GET as getCategorySales } from '@/app/api/reports/category-sales/route'
import { GET as getDailySales } from '@/app/api/reports/daily-sales/route'
import { GET as getDayBook } from '@/app/api/reports/day-book/route'
import { GET as getExpenseReport } from '@/app/api/reports/expense-report/route'
import { GET as getGeneralLedger } from '@/app/api/reports/general-ledger/route'
import { GET as getMarginAnalysis } from '@/app/api/reports/margin-analysis/route'
import { GET as getPaymentCollection } from '@/app/api/reports/payment-collection/route'
import { GET as getPurchaseSummary } from '@/app/api/reports/purchase-summary/route'
import { GET as getSalesByCustomer } from '@/app/api/reports/sales-by-customer/route'
import { GET as getSalesByItem } from '@/app/api/reports/sales-by-item/route'
import { GET as getSalesSummary } from '@/app/api/reports/sales-summary/route'
import { GET as getServiceRevenue } from '@/app/api/reports/service-revenue/route'
import { GET as getStockBalance } from '@/app/api/reports/stock-balance/route'
import { GET as getStockMovement } from '@/app/api/reports/stock-movement/route'
import { GET as getSupplierPerformance } from '@/app/api/reports/supplier-performance/route'
import { GET as getTaxReport } from '@/app/api/reports/tax-report/route'
import { GET as getWorkspaceChartData } from '@/app/api/workspace/chart-data/route'
import { GET as getWorkspaceNumberCard } from '@/app/api/workspace/number-card/route'
import { GET as getWorkspaceQuickList } from '@/app/api/workspace/quick-list/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const USER_A = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const CAT_A = '66666666-6666-4666-8666-666666666661'
const CAT_B = '66666666-6666-4666-8666-666666666662'
const ITEM_A = '77777777-7777-4777-8777-777777777771'
const ITEM_B = '77777777-7777-4777-8777-777777777772'
const CUST_A = '88888888-8888-4888-8888-888888888881'
const CUST_B = '88888888-8888-4888-8888-888888888882'
const SUP_A = '99999999-9999-4999-8999-999999999991'
const SUP_B = '99999999-9999-4999-8999-999999999992'
const SALE_A = 'a1000000-0000-4000-8000-000000000001'
const SALE_B = 'a1000000-0000-4000-8000-000000000002'
const PURCH_A = 'a2000000-0000-4000-8000-000000000001'
const PURCH_B = 'a2000000-0000-4000-8000-000000000002'
const WO_A = 'a3000000-0000-4000-8000-000000000001'
const WO_B = 'a3000000-0000-4000-8000-000000000002'
const SVC_TYPE_ID = 'a4000000-0000-4000-8000-000000000001'
const COA_ID = 'a5000000-0000-4000-8000-000000000001'

// The ledger rows of the payment-collection report (gl_entries) and the
// payment entries behind them.
const GL_SALE_A = 'b1000000-0000-4000-8000-000000000001'
const GL_SALE_B = 'b1000000-0000-4000-8000-000000000002'
const GL_PE_A = 'b1000000-0000-4000-8000-000000000003'
const GL_PE_B = 'b1000000-0000-4000-8000-000000000004'
const GL_PE_OLD = 'b1000000-0000-4000-8000-000000000005'
const GL_ZERO = 'b1000000-0000-4000-8000-000000000006'
const PE_A = 'b2000000-0000-4000-8000-000000000001'
const PE_B = 'b2000000-0000-4000-8000-000000000002'
const PE_OLD = 'b2000000-0000-4000-8000-000000000003'
const REF_A = 'b6000000-0000-4000-8000-000000000001'
const REF_B = 'b6000000-0000-4000-8000-000000000002'
const REF_OLD = 'b6000000-0000-4000-8000-000000000003'

// The journal entries of the aging reports (accounts payable and receivable).
const JE_AP_ON = 'b3000000-0000-4000-8000-000000000001'
const JE_AP_AFTER = 'b3000000-0000-4000-8000-000000000002'
const JE_AR_ON = 'b3000000-0000-4000-8000-000000000003'
const JE_AR_AFTER = 'b3000000-0000-4000-8000-000000000004'
const JE_ITEM_AP_ON = 'b4000000-0000-4000-8000-000000000001'
const JE_ITEM_AP_AFTER = 'b4000000-0000-4000-8000-000000000002'
const JE_ITEM_AR_ON = 'b4000000-0000-4000-8000-000000000003'
const JE_ITEM_AR_AFTER = 'b4000000-0000-4000-8000-000000000004'

// A sale of the last day of the previous month (the insights screen).
const SALE_LAST_MONTH = 'b5000000-0000-4000-8000-000000000001'

function actAs(userId: string, role: 'owner' | 'manager' = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@reports.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'reports-test',
      tenantName: 'Reports Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

describe('Station 1.9b.i (F, B4, B5, B7): scoped reports and workspace routes (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const reportDate = new Date().toISOString().slice(0, 10)
  const fromDate = reportDate
  const toDate = reportDate
  // The day before the period of the reports and the day after it.
  const beforePeriod = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  const afterPeriod = new Date(Date.now() + 86400000).toISOString().slice(0, 10)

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
        name: 'Reports Co',
        slug: 'reports-test',
        email: 'owner@reports.test',
        businessType: 'auto_service',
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
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@reports.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_A, tenantId: TENANT_ID, email: 'a@reports.test', passwordHash: 'h', fullName: 'Mgr A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: USER_A,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })

      await tx.insert(schema.categories).values([
        { id: CAT_A, tenantId: TENANT_ID, name: 'Cat A' },
        { id: CAT_B, tenantId: TENANT_ID, name: 'Cat B' },
      ])
      await tx.insert(schema.items).values([
        { id: ITEM_A, tenantId: TENANT_ID, name: 'Item A', categoryId: CAT_A, sellingPrice: '100.000', costPrice: '40.000', trackStock: true },
        { id: ITEM_B, tenantId: TENANT_ID, name: 'Item B', categoryId: CAT_B, sellingPrice: '200.000', costPrice: '50.000', trackStock: true },
      ])
      await tx.insert(schema.warehouseStock).values([
        { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_A, currentStock: '10.000', minStock: '0' },
        { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_B, currentStock: '25.000', minStock: '0' },
      ])
      await tx.insert(schema.customers).values([
        { id: CUST_A, tenantId: TENANT_ID, name: 'Cust A' },
        { id: CUST_B, tenantId: TENANT_ID, name: 'Cust B' },
      ])
      await tx.insert(schema.suppliers).values([
        { id: SUP_A, tenantId: TENANT_ID, name: 'Sup A' },
        { id: SUP_B, tenantId: TENANT_ID, name: 'Sup B' },
      ])
      await tx.insert(schema.serviceTypes).values({
        id: SVC_TYPE_ID,
        tenantId: TENANT_ID,
        name: 'Alignment',
        defaultHours: '1.00',
        defaultRate: '50.000',
      })
      await tx.insert(schema.chartOfAccounts).values({
        id: COA_ID,
        tenantId: TENANT_ID,
        accountNumber: '1000',
        name: 'Cash',
        rootType: 'asset',
        accountType: 'cash',
      })

      // Branch A sale: 100 + 10 tax = 110; Branch B sale: 200 + 20 tax = 220
      //
      // The rows of the fixture sit at the start of the day of the report in
      // UTC, not at the moment the test runs. The reports read a day as
      // `createdAt >= new Date(fromDate)` and
      // `createdAt <= new Date(toDate + 'T23:59:59')`, so a row written at
      // the moment of the test falls outside the period whenever the clock of
      // the machine is past the end of that day in its own timezone (the
      // second bound is local time, the first one is UTC).
      const nowTs = new Date(reportDate)
      await tx.insert(schema.sales).values([
        {
          id: SALE_A, tenantId: TENANT_ID, invoiceNo: 'INV-R-A1', branchId: BRANCH_A, warehouseId: WH_A,
          customerId: CUST_A, customerName: 'Cust A', subtotal: '100.000', taxAmount: '10.000', total: '110.000',
          paidAmount: '110.000', paymentMethod: 'cash', status: 'completed', createdAt: nowTs,
        },
        {
          id: SALE_B, tenantId: TENANT_ID, invoiceNo: 'INV-R-B1', branchId: BRANCH_B, warehouseId: WH_B,
          customerId: CUST_B, customerName: 'Cust B', subtotal: '200.000', taxAmount: '20.000', total: '220.000',
          paidAmount: '220.000', paymentMethod: 'card', status: 'completed', createdAt: nowTs,
        },
      ])
      await tx.insert(schema.saleItems).values([
        { tenantId: TENANT_ID, saleId: SALE_A, itemId: ITEM_A, itemName: 'Item A', quantity: '1.000', unitPrice: '100.000', taxAmount: '10.000', total: '100.000' },
        { tenantId: TENANT_ID, saleId: SALE_B, itemId: ITEM_B, itemName: 'Item B', quantity: '1.000', unitPrice: '200.000', taxAmount: '20.000', total: '200.000' },
      ])
      await tx.insert(schema.payments).values([
        { tenantId: TENANT_ID, saleId: SALE_A, branchId: BRANCH_A, amount: '110.000', method: 'cash', createdAt: nowTs },
        { tenantId: TENANT_ID, saleId: SALE_B, branchId: BRANCH_B, amount: '220.000', method: 'card', createdAt: nowTs },
      ])

      // The collections of the payment-collection report live in the ledger
      // (gl_entries): the report reads those rows and nothing else, so they
      // are what the report answers. The cases of the fixture are the sale of
      // Branch A (50), the sale of Branch B (70), the payment entry of the
      // sale of Branch A (30), the payment entry of the sale of Branch B (40),
      // the payment entry of the sale of Branch A before the period (60) and
      // a debit of zero inside the period (0).
      await tx.insert(schema.paymentEntries).values([
        { id: PE_A, tenantId: TENANT_ID, entryNumber: 'PE-2026-001', paymentType: 'receive', postingDate: reportDate, partyType: 'customer', partyId: CUST_A, partyName: 'Cust A', receivedAmount: '50.000', totalAllocatedAmount: '50.000', status: 'draft', createdBy: OWNER_ID },
        { id: PE_B, tenantId: TENANT_ID, entryNumber: 'PE-2026-002', paymentType: 'receive', postingDate: reportDate, partyType: 'customer', partyId: CUST_B, partyName: 'Cust B', receivedAmount: '70.000', totalAllocatedAmount: '70.000', status: 'draft', createdBy: OWNER_ID },
        { id: PE_OLD, tenantId: TENANT_ID, entryNumber: 'PE-2026-003', paymentType: 'receive', postingDate: beforePeriod, partyType: 'customer', partyId: CUST_A, partyName: 'Cust A', receivedAmount: '60.000', totalAllocatedAmount: '60.000', status: 'draft', createdBy: OWNER_ID },
      ])
      await tx.insert(schema.paymentEntryReferences).values([
        { id: REF_A, tenantId: TENANT_ID, paymentEntryId: PE_A, referenceType: 'sale', referenceId: SALE_A, referenceNumber: 'INV-R-A1', totalAmount: '50.000', outstandingAmount: '0.000', allocatedAmount: '50.000' },
        { id: REF_B, tenantId: TENANT_ID, paymentEntryId: PE_B, referenceType: 'sale', referenceId: SALE_B, referenceNumber: 'INV-R-B1', totalAmount: '70.000', outstandingAmount: '0.000', allocatedAmount: '70.000' },
        { id: REF_OLD, tenantId: TENANT_ID, paymentEntryId: PE_OLD, referenceType: 'sale', referenceId: SALE_A, referenceNumber: 'INV-R-A1', totalAmount: '60.000', outstandingAmount: '0.000', allocatedAmount: '60.000' },
      ])
      await tx.insert(schema.glEntries).values([
        { id: GL_SALE_A, tenantId: TENANT_ID, postingDate: reportDate, accountId: COA_ID, debit: '50.000', credit: '0', voucherType: 'sale', voucherId: SALE_A, voucherNumber: 'INV-R-A1' },
        { id: GL_SALE_B, tenantId: TENANT_ID, postingDate: reportDate, accountId: COA_ID, debit: '70.000', credit: '0', voucherType: 'sale', voucherId: SALE_B, voucherNumber: 'INV-R-B1' },
        { id: GL_PE_A, tenantId: TENANT_ID, postingDate: reportDate, accountId: COA_ID, debit: '30.000', credit: '0', voucherType: 'payment_entry', voucherId: PE_A, voucherNumber: 'PE-2026-001' },
        { id: GL_PE_B, tenantId: TENANT_ID, postingDate: reportDate, accountId: COA_ID, debit: '40.000', credit: '0', voucherType: 'payment_entry', voucherId: PE_B, voucherNumber: 'PE-2026-002' },
        { id: GL_PE_OLD, tenantId: TENANT_ID, postingDate: beforePeriod, accountId: COA_ID, debit: '60.000', credit: '0', voucherType: 'payment_entry', voucherId: PE_OLD, voucherNumber: 'PE-2026-003' },
        { id: GL_ZERO, tenantId: TENANT_ID, postingDate: reportDate, accountId: COA_ID, debit: '0.000', credit: '0', voucherType: 'sale', voucherId: SALE_A, voucherNumber: 'INV-R-A1' },
      ])

      // The journal entries of the aging reports: one of them is on the as-of
      // date of the reports and one is after it, for the supplier and for the
      // customer.
      await tx.insert(schema.journalEntries).values([
        { id: JE_AP_ON, tenantId: TENANT_ID, entryNumber: 'JE-AP-001', postingDate: reportDate, status: 'submitted', totalDebit: '0.000', totalCredit: '75.000', createdBy: OWNER_ID },
        { id: JE_AP_AFTER, tenantId: TENANT_ID, entryNumber: 'JE-AP-002', postingDate: afterPeriod, status: 'submitted', totalDebit: '0.000', totalCredit: '33.000', createdBy: OWNER_ID },
        { id: JE_AR_ON, tenantId: TENANT_ID, entryNumber: 'JE-AR-001', postingDate: reportDate, status: 'submitted', totalDebit: '44.000', totalCredit: '0.000', createdBy: OWNER_ID },
        { id: JE_AR_AFTER, tenantId: TENANT_ID, entryNumber: 'JE-AR-002', postingDate: afterPeriod, status: 'submitted', totalDebit: '22.000', totalCredit: '0.000', createdBy: OWNER_ID },
      ])
      await tx.insert(schema.journalEntryItems).values([
        { id: JE_ITEM_AP_ON, tenantId: TENANT_ID, journalEntryId: JE_AP_ON, accountId: COA_ID, debit: '0.000', credit: '75.000', partyType: 'supplier', partyId: SUP_A },
        { id: JE_ITEM_AP_AFTER, tenantId: TENANT_ID, journalEntryId: JE_AP_AFTER, accountId: COA_ID, debit: '0.000', credit: '33.000', partyType: 'supplier', partyId: SUP_A },
        { id: JE_ITEM_AR_ON, tenantId: TENANT_ID, journalEntryId: JE_AR_ON, accountId: COA_ID, debit: '44.000', credit: '0.000', partyType: 'customer', partyId: CUST_A },
        { id: JE_ITEM_AR_AFTER, tenantId: TENANT_ID, journalEntryId: JE_AR_AFTER, accountId: COA_ID, debit: '22.000', credit: '0.000', partyType: 'customer', partyId: CUST_A },
      ])
      await tx.insert(schema.stockMovements).values([
        { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_A, branchId: BRANCH_A, type: 'in', quantity: '10.000', createdAt: nowTs },
        { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_B, branchId: BRANCH_B, type: 'in', quantity: '25.000', createdAt: nowTs },
      ])
      await tx.insert(schema.purchases).values([
        { id: PURCH_A, tenantId: TENANT_ID, purchaseNo: 'PI-20261210-001', branchId: BRANCH_A, warehouseId: WH_A, supplierId: SUP_A, subtotal: '50.000', total: '50.000', status: 'paid', createdAt: nowTs },
        { id: PURCH_B, tenantId: TENANT_ID, purchaseNo: 'PI-20261210-002', branchId: BRANCH_B, warehouseId: WH_B, supplierId: SUP_B, subtotal: '300.000', total: '300.000', status: 'paid', createdAt: nowTs },
      ])
      await tx.insert(schema.workOrders).values([
        { id: WO_A, tenantId: TENANT_ID, orderNo: 'WO-000001', branchId: BRANCH_A, status: 'invoiced', subtotal: '50.000', total: '50.000', createdAt: nowTs },
        { id: WO_B, tenantId: TENANT_ID, orderNo: 'WO-000002', branchId: BRANCH_B, status: 'invoiced', subtotal: '150.000', total: '150.000', createdAt: nowTs },
      ])
      await tx.insert(schema.workOrderServices).values([
        { tenantId: TENANT_ID, workOrderId: WO_A, serviceTypeId: SVC_TYPE_ID, description: 'Svc A', hours: '1.00', rate: '50.000', amount: '50.000' },
        { tenantId: TENANT_ID, workOrderId: WO_B, serviceTypeId: SVC_TYPE_ID, description: 'Svc B', hours: '3.00', rate: '50.000', amount: '150.000' },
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

  it('scoped report totals equal the Branch A-only company query and differ from company all-branch totals', async () => {
    const qs = `fromDate=${fromDate}&toDate=${toDate}`

    // Company filtered explicitly to Branch A = ground truth for A-only fixture
    actAs(OWNER_ID, 'owner')
    const truthSummary = await (await getSalesSummary(getReq(`http://localhost/api/reports/sales-summary?${qs}&branchId=${BRANCH_A}`))).json()
    const truthDaily = await (await getDailySales(getReq(`http://localhost/api/reports/daily-sales?${qs}&branchId=${BRANCH_A}`))).json()
    const truthByItem = await (await getSalesByItem(getReq(`http://localhost/api/reports/sales-by-item?${qs}&branchId=${BRANCH_A}`))).json()
    const truthByCust = await (await getSalesByCustomer(getReq(`http://localhost/api/reports/sales-by-customer?${qs}&branchId=${BRANCH_A}`))).json()
    const truthByCat = await (await getCategorySales(getReq(`http://localhost/api/reports/category-sales?${qs}&branchId=${BRANCH_A}`))).json()
    const truthPay = await (await getPaymentCollection(getReq(`http://localhost/api/reports/payment-collection?${qs}&branchId=${BRANCH_A}`))).json()
    const truthTax = await (await getTaxReport(getReq(`http://localhost/api/reports/tax-report?${qs}&branchId=${BRANCH_A}`))).json()
    const truthMove = await (await getStockMovement(getReq(`http://localhost/api/reports/stock-movement?${qs}&branchId=${BRANCH_A}`))).json()
    const truthBal = await (await getStockBalance(getReq(`http://localhost/api/reports/stock-balance?branchId=${BRANCH_A}`))).json()
    const truthPosDaily = await (await getPosDailySummary(getReq(`http://localhost/api/pos-daily-summary?date=${reportDate}&branchId=${BRANCH_A}`))).json()

    // Company all branches (verifies B fixture actually contributes extra totals)
    const allSummary = await (await getSalesSummary(getReq(`http://localhost/api/reports/sales-summary?${qs}`))).json()
    expect(allSummary.summary.totalSales).toBeGreaterThan(truthSummary.summary.totalSales)

    // A-scoped user with no branchId (or branchId=all) must match truth A-only
    actAs(USER_A, 'manager')
    expect(await (await getSalesSummary(getReq(`http://localhost/api/reports/sales-summary?${qs}`))).json()).toEqual(truthSummary)
    expect(await (await getDailySales(getReq(`http://localhost/api/reports/daily-sales?${qs}`))).json()).toEqual(truthDaily)
    expect(await (await getSalesByItem(getReq(`http://localhost/api/reports/sales-by-item?${qs}`))).json()).toEqual(truthByItem)
    expect(await (await getSalesByCustomer(getReq(`http://localhost/api/reports/sales-by-customer?${qs}`))).json()).toEqual(truthByCust)
    expect(await (await getCategorySales(getReq(`http://localhost/api/reports/category-sales?${qs}`))).json()).toEqual(truthByCat)
    expect(await (await getPaymentCollection(getReq(`http://localhost/api/reports/payment-collection?${qs}`))).json()).toEqual(truthPay)
    expect(await (await getTaxReport(getReq(`http://localhost/api/reports/tax-report?${qs}`))).json()).toEqual(truthTax)
    expect(await (await getStockMovement(getReq(`http://localhost/api/reports/stock-movement?${qs}`))).json()).toEqual(truthMove)
    expect(await (await getStockBalance(getReq(`http://localhost/api/reports/stock-balance`))).json()).toEqual(truthBal)
    expect(await (await getPosDailySummary(getReq(`http://localhost/api/pos-daily-summary?date=${reportDate}`))).json()).toEqual(truthPosDaily)

    // Library-backed / raw-SQL reports without branchId query param
    const marginScoped = await (await getMarginAnalysis(getReq(`http://localhost/api/reports/margin-analysis?${qs}`))).json()
    expect(marginScoped.data.map((r: { name: string }) => r.name)).toEqual(['Item A'])

    const purchScoped = await (await getPurchaseSummary(getReq(`http://localhost/api/reports/purchase-summary?${qs}`))).json()
    expect(purchScoped.summary.totalPurchases).toBe(50)

    const svcScoped = await (await getServiceRevenue(getReq(`http://localhost/api/reports/service-revenue?${qs}`))).json()
    expect(svcScoped.totalServiceRevenue).toBe(50)

    // Company twin sees both in those reports
    actAs(OWNER_ID, 'owner')
    const marginCompany = await (await getMarginAnalysis(getReq(`http://localhost/api/reports/margin-analysis?${qs}`))).json()
    expect(marginCompany.data).toHaveLength(2)
    const purchCompany = await (await getPurchaseSummary(getReq(`http://localhost/api/reports/purchase-summary?${qs}`))).json()
    expect(purchCompany.summary.totalPurchases).toBe(350)
    const svcCompany = await (await getServiceRevenue(getReq(`http://localhost/api/reports/service-revenue?${qs}`))).json()
    expect(svcCompany.totalServiceRevenue).toBe(200)
  })

  it('payment-collection counts the collections of the branch of the scope and keeps the payment_entry rows inside the period', async () => {
    const qs = `fromDate=${fromDate}&toDate=${toDate}`

    // The rows of the ledger of the fixture:
    //   GL_SALE_A  the sale of Branch A, inside the period               -> counted
    //   GL_SALE_B  the sale of Branch B, inside the period               -> not counted
    //   GL_PE_A    the payment entry of the sale of Branch A             -> counted
    //   GL_PE_B    the payment entry of the sale of Branch B             -> not counted
    //   GL_PE_OLD  the payment entry of the sale of Branch A, before the period -> not counted
    //   GL_ZERO    a debit of zero, inside the period                    -> not counted
    actAs(USER_A, 'manager')
    const scoped = await (await getPaymentCollection(getReq(`http://localhost/api/reports/payment-collection?${qs}`))).json()
    expect(scoped.grandTotal).toBe(80) // GL_SALE_A + GL_PE_A
    expect(scoped.data).toHaveLength(1)
    expect(scoped.data[0]).toMatchObject({ method: 'cash', totalAmount: 80, transactionCount: 2 })

    actAs(OWNER_ID, 'owner')
    const all = await (await getPaymentCollection(getReq(`http://localhost/api/reports/payment-collection?${qs}`))).json()
    expect(all.grandTotal).toBe(190) // GL_SALE_A + GL_SALE_B + GL_PE_A + GL_PE_B
    expect(all.data).toHaveLength(1)
    expect(all.data[0]).toMatchObject({ method: 'cash', totalAmount: 190, transactionCount: 4 })

    const branchA = await (await getPaymentCollection(getReq(`http://localhost/api/reports/payment-collection?${qs}&branchId=${BRANCH_A}`))).json()
    expect(branchA.grandTotal).toBe(80) // GL_SALE_A + GL_PE_A
  })

  it('supplier-performance answers with a date range and does not leak another branch', async () => {
    // The window is wider than the day of the report, so the purchases of the
    // fixture are inside it whatever the timezone of the machine is.
    const from = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
    const to = new Date(Date.now() + 86400000).toISOString().slice(0, 10)

    // A date range must not break the report: the answer is 200 and a body.
    actAs(OWNER_ID, 'owner')
    const sameDay = await getSupplierPerformance(getReq(`http://localhost/api/reports/supplier-performance?from=${reportDate}&to=${reportDate}`))
    expect(sameDay.status).toBe(200)
    expect(Array.isArray(await sameDay.json())).toBe(true)

    const company = await getSupplierPerformance(getReq(`http://localhost/api/reports/supplier-performance?from=${from}&to=${to}`))
    expect(company.status).toBe(200)
    const companyBody = await company.json()
    expect(Array.isArray(companyBody)).toBe(true)
    // The report reads the purchases of a supplier through a correlated
    // subquery. A column interpolated into the sql template is rendered
    // without its table, so the subquery compared the purchase with itself
    // and every supplier came back without activity.
    expect(companyBody).toHaveLength(2)
    const supB = companyBody.find((s: { id: string }) => s.id === SUP_B)
    expect(supB).toBeDefined()
    expect(Number(supB.totalInvoices)).toBe(1)
    expect(Number(supB.totalPurchased)).toBe(300)

    // The purchase of Branch B belongs to another branch: the scoped person
    // must not see that supplier.
    actAs(USER_A, 'manager')
    const scoped = await getSupplierPerformance(getReq(`http://localhost/api/reports/supplier-performance?from=${from}&to=${to}`))
    expect(scoped.status).toBe(200)
    const scopedBody = await scoped.json()
    expect(Array.isArray(scopedBody)).toBe(true)
    expect(scopedBody.map((s: { id: string }) => s.id)).toEqual([SUP_A])
    expect(Number(scopedBody[0].totalPurchased)).toBe(50)
    expect(scopedBody.map((s: { name: string }) => s.name)).not.toContain('Sup B')
  })

  it('passing out-of-scope branchId to resolveBranchFilter reports returns 403 BRANCH_OUT_OF_SCOPE', async () => {
    actAs(USER_A, 'manager')
    const res = await getSalesSummary(
      getReq(`http://localhost/api/reports/sales-summary?fromDate=${fromDate}&toDate=${toDate}&branchId=${BRANCH_B}`)
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
  })

  it('company-only reports and all three workspace routes return 403 COMPANY_SCOPE_REQUIRED for scoped users and 200 for company', async () => {
    const qs = `fromDate=${fromDate}&toDate=${toDate}`
    const routes: Array<{ name: string; call: () => Promise<Response> }> = [
      { name: 'reports/day-book', call: () => getDayBook(getReq(`http://localhost/api/reports/day-book?${qs}`)) },
      { name: 'reports/expense-report', call: () => getExpenseReport(getReq(`http://localhost/api/reports/expense-report?${qs}`)) },
      { name: 'reports/general-ledger', call: () => getGeneralLedger(getReq(`http://localhost/api/reports/general-ledger?${qs}&accountId=${COA_ID}`)) },
      { name: 'accounting/reports/accounts-payable', call: () => getAccountsPayable(getReq(`http://localhost/api/accounting/reports/accounts-payable`)) },
      { name: 'accounting/reports/accounts-receivable', call: () => getAccountsReceivable(getReq(`http://localhost/api/accounting/reports/accounts-receivable`)) },
      { name: 'workspace/chart-data', call: () => getWorkspaceChartData(getReq(`http://localhost/api/workspace/chart-data?key=sales_last_7_days`)) },
      { name: 'workspace/number-card', call: () => getWorkspaceNumberCard(getReq(`http://localhost/api/workspace/number-card?keys=today_appointments`)) },
      { name: 'workspace/quick-list', call: () => getWorkspaceQuickList(getReq(`http://localhost/api/workspace/quick-list?key=recent_sales`)) },
    ]

    for (const r of routes) {
      actAs(USER_A, 'manager')
      const denied = await r.call()
      expect({ name: r.name, status: denied.status }).toEqual({ name: r.name, status: 403 })
      expect(await denied.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

      actAs(OWNER_ID, 'owner')
      const allowed = await r.call()
      expect({ name: r.name, status: allowed.status }).toEqual({ name: r.name, status: 200 })
    }
  })

  it('accounts-payable and accounts-receivable count the journal entries up to the as-of date only', async () => {
    actAs(OWNER_ID, 'owner')
    const ap = await getAccountsPayable(getReq(`http://localhost/api/accounting/reports/accounts-payable?asOfDate=${reportDate}`))
    expect(ap.status).toBe(200)
    const apBody = await ap.json()
    expect(apBody.filters.asOfDate).toBe(reportDate)
    const apInvoiceIds = apBody.data.flatMap((row: { invoices: Array<{ id: string }> }) => row.invoices.map(i => i.id))
    expect(apInvoiceIds).toContain(JE_ITEM_AP_ON)
    expect(apInvoiceIds).not.toContain(JE_ITEM_AP_AFTER)
    expect(apBody.totals.total).toBe(75)

    const ar = await getAccountsReceivable(getReq(`http://localhost/api/accounting/reports/accounts-receivable?asOfDate=${reportDate}`))
    expect(ar.status).toBe(200)
    const arBody = await ar.json()
    expect(arBody.filters.asOfDate).toBe(reportDate)
    const arInvoiceIds = arBody.data.flatMap((row: { invoices: Array<{ id: string }> }) => row.invoices.map(i => i.id))
    expect(arInvoiceIds).toContain(JE_ITEM_AR_ON)
    expect(arInvoiceIds).not.toContain(JE_ITEM_AR_AFTER)
    expect(arBody.totals.total).toBe(44)
  })

  it('the insights of the last month reach the last day of that month', async () => {
    const mockGenerateJSON = generateJSON as jest.Mock
    mockGenerateJSON.mockClear()

    // A sale of the last day of the previous month, at noon: that day
    // belongs to the last month, so the insights screen has to count it.
    const now = new Date()
    const lastMonthDay = new Date(now.getFullYear(), now.getMonth(), 0, 12, 0, 0)
    await withoutTenant(async (tx) => {
      await tx.insert(schema.sales).values({
        id: SALE_LAST_MONTH, tenantId: TENANT_ID, invoiceNo: 'INV-R-LM1', branchId: BRANCH_A, warehouseId: WH_A,
        customerId: CUST_A, customerName: 'Cust A', subtotal: '77.777', taxAmount: '0', total: '77.777',
        paidAmount: '77.777', paymentMethod: 'cash', status: 'completed', createdAt: lastMonthDay,
      })
    })

    actAs(OWNER_ID, 'owner')
    const res = await getInsights()
    expect(res.status).toBe(200)
    expect((await res.json()).enabled).toBe(true)

    // The metrics of the route travel in the prompt of the AI, so that is
    // where the sales of the last month are read.
    expect(mockGenerateJSON).toHaveBeenCalledTimes(1)
    const prompt = mockGenerateJSON.mock.calls[0][0] as string
    // The sale of the last day of the previous month (77.777) belongs to the
    // last month: the bound of the period must reach the end of that day.
    expect(prompt).toMatch(/Last Month's Sales: KWD 77[.,]777/)
  })
})
