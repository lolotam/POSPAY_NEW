/** @jest-environment node */

/**
 * Station 1.9b, Codex final review: the behaviour of the seven approved fixes
 * (PGlite).
 *
 * - P0 #1: the full history of a gift card is company-only; the lookup at the
 *   POS stays open and answers no transaction.
 * - P0 #4: the supplier/item purchase totals are company-only.
 * - P0 #5: the balance snapshots of a supplier, of the credit of a customer
 *   and of the loyalty points are company-only.
 * - P0 #6: the vehicle sale of an in-scope branch answers no current VIN or
 *   stock number of a vehicle that now sits in an out-of-scope stock location,
 *   and the search cannot find it.
 * - P1 #2: moving a branch to another activity refreshes the scope of the
 *   live connections of the people the move touches.
 * - P0 #2 (report part): the payment collection report sums the allocations
 *   of a payment entry that are visible to the person, not the whole entry.
 *
 * The realtime fix of P1 #1 (gl-entry) is pinned in
 * src/lib/websocket/__tests__/branch-delivery.test.ts.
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
  auth: jest.fn(),
}))

jest.mock('@/lib/auth/roles', () => {
  const actual = jest.requireActual('@/lib/auth/roles')
  return { ...actual, requirePermission: jest.fn(() => null), hasPermission: jest.fn(() => true) }
})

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

jest.mock('@/lib/accounting/auto-post', () => ({
  postGiftCardBreakageToGL: jest.fn(async () => null),
  postCustomerCreditToGL: jest.fn(async () => null),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { GET as getGiftCard } from '@/app/api/gift-cards/[id]/route'
import { GET as lookupGiftCard } from '@/app/api/gift-cards/lookup/route'
import { GET as getItemSupplierCosts } from '@/app/api/items/[id]/supplier-costs/route'
import { GET as getSupplierItemCosts } from '@/app/api/suppliers/[id]/item-costs/route'
import { GET as getBalanceHistory } from '@/app/api/suppliers/[id]/balance-history/route'
import { GET as getCustomerCredit } from '@/app/api/customers/[id]/credit/route'
import { GET as getLoyaltyTransactions } from '@/app/api/loyalty-transactions/route'
import { GET as listVehicleSales } from '@/app/api/vehicle-sales/route'
import { GET as getVehicleSale } from '@/app/api/vehicle-sales/[id]/route'
import { PATCH as patchBranch } from '@/app/api/branches/[id]/route'
import { GET as getPaymentCollection } from '@/app/api/reports/payment-collection/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockNotifyUserScopeChanged = notifyUserScopeChanged as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111f1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222f1'
const SCOPED_ID = '22222222-2222-4222-8222-2222222222f2'
const OTHER_ID = '22222222-2222-4222-8222-2222222222f3'
const ACT1_USER_ID = '22222222-2222-4222-8222-2222222222f4'
const ACT2_USER_ID = '22222222-2222-4222-8222-2222222222f5'

const ACT_1 = '33333333-3333-4333-8333-3333333333f1'
const ACT_2 = '33333333-3333-4333-8333-3333333333f2'
const BRANCH_A = '44444444-4444-4444-8444-4444444444f1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444f2'
const BRANCH_C = '44444444-4444-4444-8444-4444444444f3'
const WH_A = '55555555-5555-4555-8555-5555555555f1'
const WH_B = '55555555-5555-4555-8555-5555555555f2'

const ITEM_ID = '66666666-6666-4666-8666-6666666666f1'
const SUPPLIER_ID = '66666666-6666-4666-8666-6666666666f2'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666f3'
const COA_ID = '66666666-6666-4666-8666-6666666666f4'

const SALE_A = '77777777-7777-4777-8777-7777777777f1'
const SALE_A2 = '77777777-7777-4777-8777-7777777777f2'
const SALE_B = '77777777-7777-4777-8777-7777777777f3'
const PURCH_A = '77777777-7777-4777-8777-7777777777f4'
const PURCH_B = '77777777-7777-4777-8777-7777777777f5'

const CARD_ID = '88888888-8888-4888-8888-8888888888f1'
const CARD_TX_A = '88888888-8888-4888-8888-8888888888f2'
const CARD_TX_B = '88888888-8888-4888-8888-8888888888f3'
const COST_ID = '88888888-8888-4888-8888-8888888888f4'
const AUDIT_A = '88888888-8888-4888-8888-8888888888f5'
const AUDIT_B = '88888888-8888-4888-8888-8888888888f6'
const CREDIT_A = '88888888-8888-4888-8888-8888888888f7'
const CREDIT_B = '88888888-8888-4888-8888-8888888888f8'
const LOYALTY_A = '88888888-8888-4888-8888-8888888888f9'
const LOYALTY_B = '88888888-8888-4888-8888-8888888888fa'

const VEHICLE_MOVED = '99999999-9999-4999-8999-9999999999f1'
const VEHICLE_IN_SCOPE = '99999999-9999-4999-8999-9999999999f2'
const VEHICLE_SALE_MOVED = '99999999-9999-4999-8999-9999999999f3'
const VEHICLE_SALE_IN_SCOPE = '99999999-9999-4999-8999-9999999999f4'

const PE_MIX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf1'
const REF_MIX_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf2'
const REF_MIX_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf3'
const GL_PE_MIX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf4'

const VIN_MOVED = 'VIN-OUT-OF-SCOPE'
const STOCK_MOVED = 'STK-OUT-OF-SCOPE'
const VIN_IN_SCOPE = 'VIN-IN-SCOPE'

function actAs(userId: string, role: 'owner' | 'manager') {
  const session = {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@codex-final.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'codex-final',
      tenantName: 'Codex Final',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
  mockAuthWithCompany.mockImplementation(async () => session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

/** The answer of a handler: the routes of this station answer, or throw. */
function answered(res: Response | undefined): Response {
  if (!res) throw new Error('the handler answered nothing')
  return res
}

describe('Station 1.9b, Codex final review: the seven approved fixes (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  const reportDate = new Date().toISOString().slice(0, 10)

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
        name: 'Codex Final Co',
        slug: 'codex-final',
        email: 'owner@codex-final.test',
        businessType: 'auto_service',
      })
      await tx.insert(schema.activities).values([
        { id: ACT_1, tenantId: TENANT_ID, name: 'Main', businessType: 'auto_service', isDefault: true, isActive: true },
        { id: ACT_2, tenantId: TENANT_ID, name: 'Second', businessType: 'auto_service', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_1, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_1, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
        { id: BRANCH_C, tenantId: TENANT_ID, activityId: ACT_1, name: 'Branch C', code: 'BR-C', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, name: 'Warehouse A', code: 'WH-A', branchId: BRANCH_A, isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, name: 'Warehouse B', code: 'WH-B', branchId: BRANCH_B, isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@codex-final.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_ID, tenantId: TENANT_ID, email: 'scoped@codex-final.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: OTHER_ID, tenantId: TENANT_ID, email: 'other@codex-final.test', passwordHash: 'h', fullName: 'Scoped B', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: ACT1_USER_ID, tenantId: TENANT_ID, email: 'act1@codex-final.test', passwordHash: 'h', fullName: 'Activity 1', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: ACT2_USER_ID, tenantId: TENANT_ID, email: 'act2@codex-final.test', passwordHash: 'h', fullName: 'Activity 2', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: SCOPED_ID, branchId: BRANCH_A, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: OTHER_ID, branchId: BRANCH_B, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: ACT1_USER_ID, activityId: ACT_1, createdBy: OWNER_ID },
        { tenantId: TENANT_ID, userId: ACT2_USER_ID, activityId: ACT_2, createdBy: OWNER_ID },
      ])

      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Cust' })
      await tx.insert(schema.suppliers).values({ id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Sup' })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Brake Pad',
        sellingPrice: '10.000',
        costPrice: '5.000',
        isActive: true,
      })
      await tx.insert(schema.chartOfAccounts).values({
        id: COA_ID,
        tenantId: TENANT_ID,
        accountNumber: '1000',
        name: 'Cash',
        rootType: 'asset',
        accountType: 'cash',
      })

      const nowTs = new Date()
      await tx.insert(schema.sales).values([
        { id: SALE_A, tenantId: TENANT_ID, invoiceNo: 'INV-CF-A1', branchId: BRANCH_A, warehouseId: WH_A, customerId: CUSTOMER_ID, customerName: 'Cust', subtotal: '100.000', total: '100.000', status: 'completed', createdAt: nowTs },
        { id: SALE_A2, tenantId: TENANT_ID, invoiceNo: 'INV-CF-A2', branchId: BRANCH_A, warehouseId: WH_A, customerId: CUSTOMER_ID, customerName: 'Cust', subtotal: '50.000', total: '50.000', status: 'completed', createdAt: nowTs },
        { id: SALE_B, tenantId: TENANT_ID, invoiceNo: 'INV-CF-B1', branchId: BRANCH_B, warehouseId: WH_B, customerId: CUSTOMER_ID, customerName: 'Cust', subtotal: '200.000', total: '200.000', status: 'completed', createdAt: nowTs },
      ])
      await tx.insert(schema.purchases).values([
        { id: PURCH_A, tenantId: TENANT_ID, purchaseNo: 'PI-CF-A1', branchId: BRANCH_A, warehouseId: WH_A, supplierId: SUPPLIER_ID, subtotal: '20.000', total: '20.000', status: 'paid', createdAt: nowTs },
        { id: PURCH_B, tenantId: TENANT_ID, purchaseNo: 'PI-CF-B1', branchId: BRANCH_B, warehouseId: WH_B, supplierId: SUPPLIER_ID, subtotal: '80.000', total: '80.000', status: 'paid', createdAt: nowTs },
      ])

      // Gift card used by both branches.
      await tx.insert(schema.giftCards).values({
        id: CARD_ID,
        tenantId: TENANT_ID,
        cardNumber: 'GC-CODEX-1',
        initialBalance: '100.000',
        currentBalance: '40.000',
        status: 'active',
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.giftCardTransactions).values([
        { id: CARD_TX_A, tenantId: TENANT_ID, giftCardId: CARD_ID, type: 'redeem', amount: '30.000', balanceAfter: '70.000', saleId: SALE_A, createdBy: OWNER_ID },
        { id: CARD_TX_B, tenantId: TENANT_ID, giftCardId: CARD_ID, type: 'redeem', amount: '30.000', balanceAfter: '40.000', saleId: SALE_B, createdBy: OWNER_ID },
      ])

      // The purchase totals of the supplier: 20 units in A, 80 units in B.
      await tx.insert(schema.itemSupplierCosts).values({
        id: COST_ID,
        tenantId: TENANT_ID,
        itemId: ITEM_ID,
        supplierId: SUPPLIER_ID,
        lastCostPrice: '5.000',
        lastPurchaseId: PURCH_B,
        totalPurchasedQty: '100.000',
      })
      await tx.insert(schema.supplierBalanceAudit).values([
        { id: AUDIT_A, tenantId: TENANT_ID, supplierId: SUPPLIER_ID, type: 'purchase', amount: '20.000', previousBalance: '0.000', newBalance: '20.000', referenceType: 'purchase', referenceId: PURCH_A, createdBy: OWNER_ID },
        { id: AUDIT_B, tenantId: TENANT_ID, supplierId: SUPPLIER_ID, type: 'purchase', amount: '80.000', previousBalance: '20.000', newBalance: '100.000', referenceType: 'purchase', referenceId: PURCH_B, createdBy: OWNER_ID },
      ])
      await tx.insert(schema.customerCreditTransactions).values([
        { id: CREDIT_A, tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: 'use', amount: '30.000', balanceAfter: '70.000', referenceType: 'sale', referenceId: SALE_A, createdBy: OWNER_ID },
        { id: CREDIT_B, tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: 'use', amount: '30.000', balanceAfter: '40.000', referenceType: 'sale', referenceId: SALE_B, createdBy: OWNER_ID },
      ])
      await tx.insert(schema.loyaltyTransactions).values([
        { id: LOYALTY_A, tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: 'earn', points: 30, balanceAfter: 70, saleId: SALE_A },
        { id: LOYALTY_B, tenantId: TENANT_ID, customerId: CUSTOMER_ID, type: 'earn', points: 30, balanceAfter: 40, saleId: SALE_B },
      ])

      // A vehicle sale of Branch A whose vehicle now sits in the stock location
      // of Branch B, and a second one whose vehicle is still in Branch A.
      await tx.insert(schema.vehicleInventory).values([
        { id: VEHICLE_MOVED, tenantId: TENANT_ID, vin: VIN_MOVED, stockNo: STOCK_MOVED, year: 2024, exteriorColor: 'Red', condition: 'used', status: 'sold', warehouseId: WH_B, saleId: SALE_A },
        { id: VEHICLE_IN_SCOPE, tenantId: TENANT_ID, vin: VIN_IN_SCOPE, stockNo: 'STK-IN-SCOPE', year: 2023, exteriorColor: 'Blue', condition: 'new', status: 'sold', warehouseId: WH_A, saleId: SALE_A2 },
      ])
      await tx.insert(schema.vehicleSaleDetails).values([
        { id: VEHICLE_SALE_MOVED, tenantId: TENANT_ID, saleId: SALE_A, vehicleInventoryId: VEHICLE_MOVED },
        { id: VEHICLE_SALE_IN_SCOPE, tenantId: TENANT_ID, saleId: SALE_A2, vehicleInventoryId: VEHICLE_IN_SCOPE },
      ])

      // One payment entry of 100 settled 30 on the sale of Branch A and 70 on
      // the sale of Branch B.
      await tx.insert(schema.paymentEntries).values({
        id: PE_MIX,
        tenantId: TENANT_ID,
        entryNumber: 'PE-CF-001',
        paymentType: 'receive',
        postingDate: reportDate,
        partyType: 'customer',
        partyId: CUSTOMER_ID,
        partyName: 'Cust',
        receivedAmount: '100.000',
        totalAllocatedAmount: '100.000',
        status: 'draft',
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.paymentEntryReferences).values([
        { id: REF_MIX_A, tenantId: TENANT_ID, paymentEntryId: PE_MIX, referenceType: 'sale', referenceId: SALE_A, referenceNumber: 'INV-CF-A1', totalAmount: '30.000', outstandingAmount: '0.000', allocatedAmount: '30.000' },
        { id: REF_MIX_B, tenantId: TENANT_ID, paymentEntryId: PE_MIX, referenceType: 'sale', referenceId: SALE_B, referenceNumber: 'INV-CF-B1', totalAmount: '70.000', outstandingAmount: '0.000', allocatedAmount: '70.000' },
      ])
      await tx.insert(schema.glEntries).values({
        id: GL_PE_MIX,
        tenantId: TENANT_ID,
        postingDate: reportDate,
        accountId: COA_ID,
        debit: '100.000',
        credit: '0',
        voucherType: 'payment_entry',
        voucherId: PE_MIX,
        voucherNumber: 'PE-CF-001',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
  })

  it('P0 #1: the full history of a gift card is company-only and the lookup answers no transaction', async () => {
    actAs(SCOPED_ID, 'manager')
    const refused = await getGiftCard(makeRequest(`http://localhost/api/gift-cards/${CARD_ID}`), idParams(CARD_ID))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    // The lookup stays usable at the POS and carries no transaction of any branch.
    const lookup = await lookupGiftCard(makeRequest('http://localhost/api/gift-cards/lookup?cardNumber=GC-CODEX-1'))
    expect(lookup.status).toBe(200)
    const card = await lookup.json()
    expect(card).toMatchObject({ id: CARD_ID, cardNumber: 'GC-CODEX-1' })
    expect(Object.keys(card).sort()).toEqual(
      ['cardNumber', 'currentBalance', 'customerName', 'expiryDate', 'id', 'status'].sort()
    )

    actAs(OWNER_ID, 'owner')
    const allowed = await getGiftCard(makeRequest(`http://localhost/api/gift-cards/${CARD_ID}`), idParams(CARD_ID))
    expect(allowed.status).toBe(200)
    const body = await allowed.json()
    expect(body.transactions.map((t: { id: string }) => t.id).sort()).toEqual([CARD_TX_A, CARD_TX_B].sort())
  })

  it('P0 #4: the supplier and item purchase totals are company-only', async () => {
    actAs(SCOPED_ID, 'manager')
    const byItem = await getItemSupplierCosts(
      makeRequest(`http://localhost/api/items/${ITEM_ID}/supplier-costs`),
      idParams(ITEM_ID)
    )
    expect(byItem.status).toBe(403)
    expect(await byItem.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    const bySupplier = await getSupplierItemCosts(
      makeRequest(`http://localhost/api/suppliers/${SUPPLIER_ID}/item-costs`),
      idParams(SUPPLIER_ID)
    )
    expect(bySupplier.status).toBe(403)
    expect(await bySupplier.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    actAs(OWNER_ID, 'owner')
    const itemCosts = await (await getItemSupplierCosts(
      makeRequest(`http://localhost/api/items/${ITEM_ID}/supplier-costs`),
      idParams(ITEM_ID)
    )).json()
    expect(itemCosts).toHaveLength(1)
    expect(itemCosts[0].totalPurchasedQty).toBe('100.000')

    const supplierCosts = await (await getSupplierItemCosts(
      makeRequest(`http://localhost/api/suppliers/${SUPPLIER_ID}/item-costs`),
      idParams(SUPPLIER_ID)
    )).json()
    expect(supplierCosts.data).toHaveLength(1)
    expect(supplierCosts.pagination.total).toBe(1)
  })

  it('P0 #5: the balance snapshots of a supplier, of a customer credit and of the loyalty points are company-only', async () => {
    actAs(SCOPED_ID, 'manager')

    const history = answered(await getBalanceHistory(
      makeRequest(`http://localhost/api/suppliers/${SUPPLIER_ID}/balance-history`),
      idParams(SUPPLIER_ID)
    ))
    expect(history.status).toBe(403)
    expect(await history.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    const credit = await getCustomerCredit(
      makeRequest(`http://localhost/api/customers/${CUSTOMER_ID}/credit`),
      idParams(CUSTOMER_ID)
    )
    expect(credit.status).toBe(403)
    expect(await credit.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    // The guard runs before the query string is parsed: a request without the
    // customer is refused the same way.
    const loyalty = answered(await getLoyaltyTransactions(makeRequest('http://localhost/api/loyalty-transactions')))
    expect(loyalty.status).toBe(403)
    expect(await loyalty.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })

    actAs(OWNER_ID, 'owner')
    const companyHistory = await answered(await getBalanceHistory(
      makeRequest(`http://localhost/api/suppliers/${SUPPLIER_ID}/balance-history`),
      idParams(SUPPLIER_ID)
    )).json()
    expect(companyHistory.records.map((r: { id: string }) => r.id).sort()).toEqual([AUDIT_A, AUDIT_B].sort())

    const companyCredit = await (await getCustomerCredit(
      makeRequest(`http://localhost/api/customers/${CUSTOMER_ID}/credit`),
      idParams(CUSTOMER_ID)
    )).json()
    expect(companyCredit.transactions.map((t: { id: string }) => t.id).sort()).toEqual([CREDIT_A, CREDIT_B].sort())

    const companyLoyalty = await answered(await getLoyaltyTransactions(
      makeRequest(`http://localhost/api/loyalty-transactions?customerId=${CUSTOMER_ID}`)
    )).json()
    expect(companyLoyalty.map((t: { id: string }) => t.id).sort()).toEqual([LOYALTY_A, LOYALTY_B].sort())
  })

  it('P0 #6: a vehicle sale of an in-scope branch answers no current VIN or stock number of an out-of-scope stock location', async () => {
    actAs(SCOPED_ID, 'manager')

    const list = await (await listVehicleSales(makeRequest('http://localhost/api/vehicle-sales'))).json()
    expect(list.data).toHaveLength(2)
    const moved = list.data.find((row: { id: string }) => row.id === VEHICLE_SALE_MOVED)
    const inScope = list.data.find((row: { id: string }) => row.id === VEHICLE_SALE_IN_SCOPE)
    expect(moved.vehicleVin).toBeNull()
    expect(moved.vehicleStockNo).toBeNull()
    expect(inScope.vehicleVin).toBe(VIN_IN_SCOPE)

    // The search cannot find the current VIN or stock number of the moved vehicle.
    const byVin = await (await listVehicleSales(
      makeRequest(`http://localhost/api/vehicle-sales?search=${VIN_MOVED}`)
    )).json()
    expect(byVin.data).toHaveLength(0)
    expect(byVin.pagination.total).toBe(0)

    const byStock = await (await listVehicleSales(
      makeRequest(`http://localhost/api/vehicle-sales?search=${STOCK_MOVED}`)
    )).json()
    expect(byStock.data).toHaveLength(0)
    expect(byStock.pagination.total).toBe(0)

    const detail = await (await getVehicleSale(
      makeRequest(`http://localhost/api/vehicle-sales/${VEHICLE_SALE_MOVED}`),
      idParams(VEHICLE_SALE_MOVED)
    )).json()
    expect(detail.vehicleVin).toBeNull()
    expect(detail.vehicleStockNo).toBeNull()
    expect(detail.vehicleColor).toBeNull()

    actAs(OWNER_ID, 'owner')
    const companyDetail = await (await getVehicleSale(
      makeRequest(`http://localhost/api/vehicle-sales/${VEHICLE_SALE_MOVED}`),
      idParams(VEHICLE_SALE_MOVED)
    )).json()
    expect(companyDetail.vehicleVin).toBe(VIN_MOVED)
    expect(companyDetail.vehicleStockNo).toBe(STOCK_MOVED)
  })

  it('P1 #2: moving a branch to another activity refreshes the scope of the people the move touches', async () => {
    actAs(OWNER_ID, 'owner')

    const renamed = await patchBranch(
      makeRequest(`http://localhost/api/branches/${BRANCH_C}`, 'PATCH', { name: 'Branch C renamed' }),
      idParams(BRANCH_C)
    )
    expect(renamed.status).toBe(200)
    // A change that leaves the activity alone touches no scope.
    expect(mockNotifyUserScopeChanged).not.toHaveBeenCalled()

    const moved = await patchBranch(
      makeRequest(`http://localhost/api/branches/${BRANCH_C}`, 'PATCH', { activityId: ACT_2 }),
      idParams(BRANCH_C)
    )
    expect(moved.status).toBe(200)
    expect((await moved.json()).activityId).toBe(ACT_2)

    const notified = mockNotifyUserScopeChanged.mock.calls.map((call) => call[1]).sort()
    expect(notified).toEqual([ACT1_USER_ID, ACT2_USER_ID].sort())
    for (const call of mockNotifyUserScopeChanged.mock.calls) {
      expect(call[0]).toBe(TENANT_ID)
      expect(call[2]).toBe('refresh')
    }
  })

  it('P0 #2: the payment collection report sums the allocations visible to the person, not the whole payment entry', async () => {
    const qs = `fromDate=${reportDate}&toDate=${reportDate}`

    actAs(SCOPED_ID, 'manager')
    const scoped = await (await getPaymentCollection(
      makeRequest(`http://localhost/api/reports/payment-collection?${qs}`)
    )).json()
    expect(scoped.grandTotal).toBe(30)

    actAs(OWNER_ID, 'owner')
    const company = await (await getPaymentCollection(
      makeRequest(`http://localhost/api/reports/payment-collection?${qs}`)
    )).json()
    expect(company.grandTotal).toBe(100)
  })
})
