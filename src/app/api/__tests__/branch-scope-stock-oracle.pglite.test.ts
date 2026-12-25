/** @jest-environment node */

/**
 * Station 1.9b, review round 1: the stock oracle of a scoped person, the document
 * counters of a refused request, and the service guard that runs before the branch
 * check (PGlite).
 *
 * What every test pins:
 * - A1/A2: POST /api/work-orders resolves the branch and refuses it BEFORE the stock
 *   of that branch is read, and the stock oracle of a scoped person sums only the
 *   warehouses of the branches of that person.
 * - B1/B2/B3: the stock oracle of a parent without a stock location answers instead of
 *   failing with a PostgreSQL error, and it reads the warehouses of the branches of
 *   the person only.
 * - B4: the null-warehouse branch does not lock an aggregate any more (PostgreSQL
 *   refuses FOR UPDATE on an aggregate with 0A000).
 * - C1..C4: a refused request consumes no document number.
 * - D1/D2: a service item is refused with 400 SERVICE_ITEM before the branch check.
 *
 * The null-warehouse branch of getAvailableStock() reads the warehouses of the
 * branches of the person as a subquery, never as a correlated reference to the
 * outer table: the relational API of drizzle aliases that table, and PostgreSQL
 * refuses a reference to the name it was given (42P01).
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
  checkWorkOrderAnomalies: jest.fn(),
  checkStockAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkPurchaseAnomalies: jest.fn(),
  checkPriceChangeAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postPurchaseToGL: jest.fn(async () => null),
  postStockAdjustmentToGL: jest.fn(async () => null),
  postStockTransferToGL: jest.fn(async () => null),
  postVoidToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
  auditPurchaseIntegrity: jest.fn(),
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { PUT as updateWorkOrderPart } from '@/app/api/work-orders/[id]/parts/route'
import { POST as addEstimateItem } from '@/app/api/insurance-estimates/[id]/items/route'
import { POST as createHeldSale } from '@/app/api/held-sales/route'
import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import { POST as createPurchase } from '@/app/api/purchases/route'
import { POST as createPurchaseOrder } from '@/app/api/purchase-orders/route'
import { POST as adjustWarehouseStock } from '@/app/api/warehouses/[id]/stock/route'
import { PUT as updateStockTransfer } from '@/app/api/stock-transfers/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111911'
const OWNER_ID = '22222222-2222-4222-8222-222222229211'
const SCOPED_A_ID = '22222222-2222-4222-8222-222222229212'
const COMPANY_MGR_ID = '22222222-2222-4222-8222-222222229213'

const ACT_ID = '33333333-3333-4333-8333-333333339311'
/** The branch of the scoped person. */
const BRANCH_A = '44444444-4444-4444-8444-444444449411'
/** The default branch of the company: outside the scope of the scoped person. */
const BRANCH_B = '44444444-4444-4444-8444-444444449412'

const WH_A = '55555555-5555-4555-8555-555555559411'
const WH_B = '55555555-5555-4555-8555-555555559412'

const SUPPLIER_ID = '77777777-7777-4777-8777-777777779411'
const CUSTOMER_ID = '88888888-8888-4888-8888-888888889411'
const VEHICLE_ID = '99999999-9999-4999-8999-999999999411'

/** The item of both branches: 5 units in the stock location of branch A, 20 in branch B. */
const ITEM_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa411'
/** The item of branch B: 20 units, in the stock location of branch B only. */
const ITEM_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa412'
/** A service: it carries no stock. */
const SERVICE_ITEM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa413'
const PRODUCT_ITEM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa414'

/** A work order of branch A without a stock location. */
const WO_NO_WH = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb411'
const WO_PART = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb412'
/** An estimate without a stock location. */
const ESTIMATE_NO_WH = 'cccccccc-cccc-4ccc-8ccc-cccccccc4411'
/** A draft transfer that leaves branch B and arrives in branch A. */
const TRANSFER_B_A = 'dddddddd-dddd-4ddd-8ddd-dddddddd4411'
const TRANSFER_ITEM = 'dddddddd-dddd-4ddd-8ddd-dddddddd4412'

type TestRole = 'owner' | 'manager'

function buildSession(userId: string, role: TestRole) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: userId + '@scope-oracle.test',
      name: 'User ' + userId,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'scope-oracle-test',
      tenantName: 'Scope Oracle Test',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

/**
 * The session of the request. A fresh object per call, like authWithCompany()
 * in production: the scope is kept on the session object (scope.ts).
 */
function actAs(userId: string, role: TestRole = 'manager') {
  mockAuthWithCompany.mockImplementation(async () => buildSession(userId, role))
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...(url.includes('/restaurant-orders') ? { 'Idempotency-Key': crypto.randomUUID() } : {}) } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

interface RouteAnswer {
  status: number
  body: unknown
  /** True when the handler threw instead of answering (the server would answer 500). */
  threw: boolean
}

/**
 * The answer of a route handler. A handler that rethrows an unknown error (the
 * routes do that for a database fault) is answered with the 500 the server
 * would send, so a test can say "never 500" and read the error of the database.
 */
async function callRoute(handler: () => Promise<Response | undefined>): Promise<RouteAnswer> {
  try {
    const res = await handler()
    if (!res) return { status: 500, body: { error: 'the handler answered nothing' }, threw: true }
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    return { status: res.status, body, threw: false }
  } catch (error) {
    const chain: string[] = []
    let current: unknown = error
    for (let depth = 0; depth < 6 && current; depth++) {
      const candidate = current as { message?: unknown }
      chain.push(String(candidate && candidate.message ? candidate.message : current))
      current = (current as { cause?: unknown }).cause
    }
    return { status: 500, body: { error: chain.join(' | ') }, threw: true }
  }
}

/** The day of a date as the daily counter series name it (UTC, YYYYMMDD). */
function utcDayStamp(date: Date): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '')
}

/** The value of the counter row of a series, or null when there is no row. */
async function readCounter(series: string): Promise<number | null> {
  const rows = await withoutTenant((tx) =>
    tx
      .select({ lastValue: schema.documentCounters.lastValue })
      .from(schema.documentCounters)
      .where(
        and(
          eq(schema.documentCounters.tenantId, TENANT_ID),
          eq(schema.documentCounters.series, series)
        )
      )
      .limit(1)
  )
  return rows.length > 0 ? Number(rows[0].lastValue) : null
}

describe('Station 1.9b review round 1: scoped stock oracle, counters and service guards (PGlite)', () => {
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
        name: 'Scope Oracle Test',
        slug: 'scope-oracle-test',
        email: 'owner@scope-oracle.test',
        businessType: 'auto_service',
        currency: 'KWD',
        timezone: 'UTC',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })

      // The default branch of the company is branch B: a person who is scoped to
      // branch A may not write a document that lands in the default branch.
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: false, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: true, isActive: true },
      ])

      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@scope-oracle.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_A_ID, tenantId: TENANT_ID, email: 'scoped-a@scope-oracle.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
        { id: COMPANY_MGR_ID, tenantId: TENANT_ID, email: 'company@scope-oracle.test', passwordHash: 'h', fullName: 'Company Mgr', role: 'manager', accessMode: 'company', isActive: true },
      ])

      // The scoped person of branch A: branch A only.
      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: SCOPED_A_ID, branchId: BRANCH_A, createdBy: OWNER_ID },
      ])

      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Scope Oracle Supplier',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Scope Oracle Customer',
      })

      await tx.insert(schema.vehicles).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        customerId: CUSTOMER_ID,
        make: 'Toyota',
        model: 'Camry',
        licensePlate: 'ABC-123',
      })

      await tx.insert(schema.items).values([
        { id: ITEM_A, tenantId: TENANT_ID, name: 'Filter A', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '5.000' },
        { id: ITEM_B, tenantId: TENANT_ID, name: 'Filter B', kind: 'product', trackStock: true, sellingPrice: '10.000', costPrice: '5.000' },
        { id: SERVICE_ITEM, tenantId: TENANT_ID, name: 'Diagnostic', kind: 'service', durationMinutes: 30, trackStock: false, trackBatches: false, trackSerialNumbers: false, sellingPrice: '20.000', costPrice: '0.000' },
        { id: PRODUCT_ITEM, tenantId: TENANT_ID, name: 'Wiper', kind: 'product', trackStock: true, sellingPrice: '8.000', costPrice: '3.000' },
      ])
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

    await withoutTenant(async (tx) => {
      await tx.delete(schema.workOrderParts)
      await tx.delete(schema.workOrders)
      await tx.delete(schema.insuranceEstimateItems)
      await tx.delete(schema.insuranceEstimates)
      await tx.delete(schema.heldSales)
      await tx.delete(schema.restaurantCustomerCollectionItems)
      await tx.delete(schema.restaurantCustomerCollections)
      await tx.delete(schema.restaurantCustomerDisplayReadiness)
      await tx.delete(schema.kitchenOrders)
      await tx.delete(schema.restaurantOrders)
      await tx.delete(schema.purchaseItems)
      await tx.delete(schema.purchases)
      await tx.delete(schema.purchaseOrderItems)
      await tx.delete(schema.purchaseOrders)
      await tx.delete(schema.stockTransferItems)
      await tx.delete(schema.stockTransfers)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.warehouseStock)
      await tx.delete(schema.documentCounters)

      await tx.insert(schema.warehouseStock).values([
        { tenantId: TENANT_ID, warehouseId: WH_A, itemId: ITEM_A, currentStock: '5.000', minStock: '0' },
        { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_A, currentStock: '20.000', minStock: '0' },
        { tenantId: TENANT_ID, warehouseId: WH_B, itemId: ITEM_B, currentStock: '20.000', minStock: '0' },
      ])

      // A work order of branch A without a stock location, with one part line.
      await tx.insert(schema.workOrders).values({
        id: WO_NO_WH,
        tenantId: TENANT_ID,
        orderNo: 'WO-SEED-0001',
        customerId: CUSTOMER_ID,
        vehicleId: VEHICLE_ID,
        warehouseId: null,
        branchId: BRANCH_A,
        status: 'draft',
        subtotal: '10.000',
        total: '10.000',
      })
      await tx.insert(schema.workOrderParts).values({
        id: WO_PART,
        tenantId: TENANT_ID,
        workOrderId: WO_NO_WH,
        itemId: ITEM_A,
        quantity: '1.000',
        unitPrice: '10.000',
        discount: '0',
        total: '10.000',
      })

      // An estimate without a stock location.
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_NO_WH,
        tenantId: TENANT_ID,
        estimateNo: 'EST-SEED-0001',
        estimateType: 'direct',
        customerId: CUSTOMER_ID,
        vehicleId: VEHICLE_ID,
        warehouseId: null,
        status: 'draft',
      })

      // A draft transfer that leaves branch B and arrives in branch A.
      await tx.insert(schema.stockTransfers).values({
        id: TRANSFER_B_A,
        tenantId: TENANT_ID,
        transferNo: 'ST202600001',
        fromWarehouseId: WH_B,
        toWarehouseId: WH_A,
        fromBranchId: BRANCH_B,
        toBranchId: BRANCH_A,
        status: 'draft',
      })
      await tx.insert(schema.stockTransferItems).values({
        id: TRANSFER_ITEM,
        tenantId: TENANT_ID,
        transferId: TRANSFER_B_A,
        itemId: PRODUCT_ITEM,
        quantity: '2.000',
        receivedQuantity: '0.000',
      })
    })
  })

  // ==================== A. THE STOCK ORACLE OF A WORK ORDER ====================

  describe('A. POST /api/work-orders reads no stock of a branch outside the scope', () => {
    it('A1: refuses the work order of another branch before the stock of that branch is read', async () => {
      actAs(SCOPED_A_ID, 'manager')
      const counterBefore = await readCounter('WO')

      const res = await callRoute(() =>
        createWorkOrder(
          makeRequest('http://localhost/api/work-orders', 'POST', {
            customerId: CUSTOMER_ID,
            vehicleId: VEHICLE_ID,
            odometerIn: 12000,
            warehouseId: WH_B,
            parts: [{ itemId: ITEM_B, quantity: 25, unitPrice: '10.000', discount: '0' }],
            services: [],
          })
        )
      )

      // Spec 007 (T034): the supplied stock location of another branch is an
      // unavailable reference, so the answer is the generic 400 of the
      // reference contract, which names neither the branch nor the record.
      // The operation-level 403 stays where the operation itself is branch
      // gated; this assertion covers the supplied relationship only.
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'Validation failed' })
      // The stock of branch B never reaches the answer of the person of branch A.
      expect(JSON.stringify(res.body)).not.toContain('Insufficient stock')
      expect(JSON.stringify(res.body)).not.toContain('Available: 20')

      const orders = await withoutTenant((tx) => tx.select().from(schema.workOrders))
      expect(orders).toHaveLength(1)

      // The refused request consumed no work order number.
      expect(await readCounter('WO')).toBe(counterBefore)
    })

    it('A2: the stock of a scoped person is the stock of the branches of that person', async () => {
      actAs(SCOPED_A_ID, 'manager')
      const counterBefore = await readCounter('WO')

      // The part is stocked in branch B only: the person of branch A has none of it.
      const body = {
        customerId: CUSTOMER_ID,
        vehicleId: VEHICLE_ID,
        odometerIn: 12000,
        warehouseId: WH_A,
        parts: [{ itemId: ITEM_B, quantity: 3, unitPrice: '10.000', discount: '0' }],
        services: [],
      }

      const refused = await callRoute(() =>
        createWorkOrder(makeRequest('http://localhost/api/work-orders', 'POST', body))
      )

      expect(refused.status).toBe(400)
      expect(String((refused.body as { error?: string }).error)).toContain('Insufficient stock')
      expect(String((refused.body as { error?: string }).error)).toContain('Available: 0')

      // The refused request consumed no work order number.
      expect(await readCounter('WO')).toBe(counterBefore)

      // The company-wide person reads the stock of every warehouse of the company.
      actAs(COMPANY_MGR_ID, 'manager')
      const allowed = await callRoute(() =>
        createWorkOrder(makeRequest('http://localhost/api/work-orders', 'POST', body))
      )
      expect(allowed.status).toBe(200)
    })
  })

  // ==================== B. THE STOCK ORACLE OF A PARENT WITHOUT A STOCK LOCATION ====================

  describe('B. A parent without a stock location reads the stock row by row', () => {
    it('B1: the available stock of a scoped person excludes the warehouses of the other branches', async () => {
      actAs(SCOPED_A_ID, 'manager')

      const res = await callRoute(() =>
        updateWorkOrderPart(
          makeRequest('http://localhost/api/work-orders/' + WO_NO_WH + '/parts', 'PUT', {
            partId: WO_PART,
            quantity: 10,
            unitPrice: '10.000',
          }),
          idParams(WO_NO_WH)
        )
      )

      // The route answers; it never fails with a PostgreSQL error.
      expect(res.threw).toBe(false)
      expect(res.status).not.toBe(500)

      // The person of branch A sees the 5 units of branch A, not the 20 of branch B.
      expect(res.status).toBe(400)
      const message = String((res.body as { error?: string }).error)
      expect(message).toContain('Insufficient stock')
      expect(message).toContain('Available: 5')
    })

    it('B2: the same line is written for a company-wide person, which sees every warehouse', async () => {
      actAs(COMPANY_MGR_ID, 'manager')

      const res = await callRoute(() =>
        updateWorkOrderPart(
          makeRequest('http://localhost/api/work-orders/' + WO_NO_WH + '/parts', 'PUT', {
            partId: WO_PART,
            quantity: 10,
            unitPrice: '10.000',
          }),
          idParams(WO_NO_WH)
        )
      )

      expect(res.threw).toBe(false)
      expect(res.status).not.toBe(500)
      expect(res.status).toBe(200)
    })

    it('B3: an estimate without a stock location does not fail with a PostgreSQL error', async () => {
      actAs(OWNER_ID, 'owner')

      const res = await callRoute(() =>
        addEstimateItem(
          makeRequest('http://localhost/api/insurance-estimates/' + ESTIMATE_NO_WH + '/items', 'POST', {
            itemType: 'part',
            itemId: ITEM_A,
            partName: 'Filter A',
            quantity: '2',
            unitPrice: '10.000',
          }),
          idParams(ESTIMATE_NO_WH)
        )
      )

      expect(res.threw).toBe(false)
      expect(res.status).not.toBe(500)
      expect(res.status).toBe(200)
    })

    it('B4: the null-warehouse branch does not lock an aggregate any more', async () => {
      actAs(COMPANY_MGR_ID, 'manager')

      const res = await callRoute(() =>
        updateWorkOrderPart(
          makeRequest('http://localhost/api/work-orders/' + WO_NO_WH + '/parts', 'PUT', {
            partId: WO_PART,
            quantity: 10,
            unitPrice: '10.000',
          }),
          idParams(WO_NO_WH)
        )
      )

      // PostgreSQL refuses FOR UPDATE on an aggregate (0A000). The branch without
      // a stock location locks its rows one by one and sums them in the code, so
      // that error is gone.
      const failure = res.threw ? JSON.stringify(res.body) : ''
      expect(failure).not.toContain('FOR UPDATE is not allowed with aggregate functions')
    })
  })

  // ==================== C. A REFUSED REQUEST CONSUMES NO NUMBER ====================

  describe('C. A refused request consumes no document number', () => {
    it('C1: a hold of the default branch is refused and consumes no hold number', async () => {
      actAs(SCOPED_A_ID, 'manager')
      const counterBefore = await readCounter('HOLD')

      // No stock location and no shift: the branch of the hold is the default
      // branch of the company, which is branch B.
      const res = await callRoute(() =>
        createHeldSale(
          makeRequest('http://localhost/api/held-sales', 'POST', {
            customerId: CUSTOMER_ID,
            cartItems: [{ itemId: ITEM_A, name: 'Filter A', quantity: 1, unitPrice: '10.000', total: '10.000' }],
            subtotal: '10.000',
          })
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
      expect(await readCounter('HOLD')).toBe(counterBefore)
    })

    it('C2: a restaurant order of the default branch is refused and consumes no order number', async () => {
      actAs(SCOPED_A_ID, 'manager')
      const counterBefore = await readCounter('RO')

      // No shift of the actor: the branch of the order is the default branch of
      // the company, which is branch B.
      const res = await callRoute(() =>
        createRestaurantOrder(
          makeRequest('http://localhost/api/restaurant-orders', 'POST', {
            items: [{ itemId: ITEM_A, quantity: 1, unitPrice: '12.000' }],
            orderType: 'takeaway',
            customerCount: 1,
          })
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
      expect(await readCounter('RO')).toBe(counterBefore)
    })

    it('C3: a purchase of the stock location of another branch is refused and consumes no invoice number', async () => {
      actAs(SCOPED_A_ID, 'manager')
      const series = 'PI-' + utcDayStamp(new Date())
      const counterBefore = await readCounter(series)

      const res = await callRoute(() =>
        createPurchase(
          makeRequest('http://localhost/api/purchases', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_B,
            items: [{ itemName: 'Filter B', quantity: 1, unitPrice: '5.000' }],
          })
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
      expect(await readCounter(series)).toBe(counterBefore)
    })

    it('C4: a purchase order of the stock location of another branch is refused and consumes no order number', async () => {
      actAs(SCOPED_A_ID, 'manager')
      const series = 'PO-' + utcDayStamp(new Date())
      const counterBefore = await readCounter(series)

      const res = await callRoute(() =>
        createPurchaseOrder(
          makeRequest('http://localhost/api/purchase-orders', 'POST', {
            supplierId: SUPPLIER_ID,
            warehouseId: WH_B,
            items: [{ itemName: 'Filter B', quantity: 1, unitPrice: '5.000' }],
          })
        )
      )

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
      expect(await readCounter(series)).toBe(counterBefore)
    })
  })

  // ==================== D. THE SERVICE GUARD RUNS BEFORE THE BRANCH CHECK ====================

  describe('D. A service item is refused before the branch check', () => {
    it('D1: a service cannot be given a stock in the stock location of another branch', async () => {
      actAs(SCOPED_A_ID, 'manager')

      const res = await callRoute(() =>
        adjustWarehouseStock(
          makeRequest('http://localhost/api/warehouses/' + WH_B + '/stock', 'POST', {
            itemId: SERVICE_ITEM,
            quantity: 1,
            type: 'add',
          }),
          idParams(WH_B)
        )
      )

      // The service is refused as a service, not as a branch outside the scope.
      expect(res.status).toBe(400)
      expect(res.status).not.toBe(403)
      expect(res.body).toMatchObject({ code: 'SERVICE_ITEM' })
      expect(JSON.stringify(res.body)).not.toContain('BRANCH_OUT_OF_SCOPE')

      const stock = await withoutTenant((tx) => tx.select().from(schema.warehouseStock))
      expect(stock.some((row) => row.itemId === SERVICE_ITEM)).toBe(false)
      const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
      expect(movements).toHaveLength(0)
    })

    it('D2: a service cannot be moved by a transfer that leaves another branch', async () => {
      actAs(SCOPED_A_ID, 'manager')

      const res = await callRoute(() =>
        updateStockTransfer(
          makeRequest('http://localhost/api/stock-transfers/' + TRANSFER_B_A, 'PUT', {
            action: 'update',
            items: [{ itemId: SERVICE_ITEM, quantity: 1 }],
          }),
          idParams(TRANSFER_B_A)
        )
      )

      // The service is refused as a service, not as a branch outside the scope.
      expect(res.status).toBe(400)
      expect(res.status).not.toBe(403)
      expect(res.body).toMatchObject({ code: 'SERVICE_ITEM' })
      expect(JSON.stringify(res.body)).not.toContain('BRANCH_OUT_OF_SCOPE')
    })
  })
})
