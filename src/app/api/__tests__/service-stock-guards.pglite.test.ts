/** @jest-environment node */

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

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postPurchaseToGL: jest.fn(async () => null),
  postStockAdjustmentToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkStockAnomalies: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as receivePurchaseOrder } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as createPurchaseInvoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { POST as adjustWarehouseStock } from '@/app/api/warehouses/[id]/stock/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111113001'
const USER_ID = '22222222-2222-4222-8222-222222223001'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111113001'
const BRANCH_ID = 'bbbb1111-1111-4111-8111-111111113001'
const WAREHOUSE_ID = 'cccc1111-1111-4111-8111-111111113001'
const SUPPLIER_ID = 'dddd1111-1111-4111-8111-111111113001'
const SERVICE_ID = 'eeee1111-1111-4111-8111-111111113001'
const PO_ID = 'ffff1111-1111-4111-8111-111111113001'
const PO_ITEM_ID = 'ffff2222-2222-4222-8222-222222223001'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'salon@example.com',
      name: 'Salon Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-guards-test',
      tenantName: 'Salon Guards Test',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function mustRespond(res: Response | undefined): Response {
  expect(res).toBeDefined()
  return res!
}

describe('service stock guards on PO and warehouse stock routes (PGlite)', () => {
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
        name: 'Salon Guards Test',
        slug: 'salon-guards-test',
        email: 'salon@example.com',
        businessType: 'salon',
        currency: 'KWD',
        timezone: 'UTC',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'salon@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Salon Owner',
        role: 'owner',
      })

      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Salon Main',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.branches).values({
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Main Branch',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.warehouses).values({
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main Store',
        code: 'MAIN-WH',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Salon Supplier',
      })

      await tx.insert(schema.items).values({
        id: SERVICE_ID,
        tenantId: TENANT_ID,
        name: 'Haircut',
        sellingPrice: '20.000',
        costPrice: '0.000',
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      })

      await tx.insert(schema.purchaseOrders).values({
        id: PO_ID,
        tenantId: TENANT_ID,
        orderNo: 'PO-SRV-001',
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
        branchId: BRANCH_ID,
        subtotal: '20.000',
        total: '20.000',
        status: 'confirmed',
      })

      await tx.insert(schema.purchaseOrderItems).values({
        id: PO_ITEM_ID,
        tenantId: TENANT_ID,
        purchaseOrderId: PO_ID,
        itemId: SERVICE_ID,
        itemName: 'Haircut',
        quantity: '2.000',
        receivedQuantity: '0.000',
        unitPrice: '10.000',
        total: '20.000',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
    __resetAppRoleCheckForTests()
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
  })

  it('POST /api/purchase-orders/[id]/receive returns 400 when PO contains a service', async () => {
    const res = mustRespond(
      await receivePurchaseOrder(
        makeRequest(`http://localhost/api/purchase-orders/${PO_ID}/receive`, {
          items: [{ itemId: PO_ITEM_ID, receivedQuantity: 1 }],
          updateStock: true,
        }),
        idParams(PO_ID)
      )
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const receipts = await withoutTenant((tx) => tx.select().from(schema.purchaseReceipts))
    const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
    expect(receipts).toHaveLength(0)
    expect(movements).toHaveLength(0)
  })

  it('POST /api/purchase-orders/[id]/create-invoice returns 400 when PO contains a service', async () => {
    const res = mustRespond(
      await createPurchaseInvoice(
        makeRequest(`http://localhost/api/purchase-orders/${PO_ID}/create-invoice`, {
          supplierInvoiceNo: 'SINV-1',
          updateStock: true,
        }),
        idParams(PO_ID)
      )
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const purchases = await withoutTenant((tx) => tx.select().from(schema.purchases))
    const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
    expect(purchases).toHaveLength(0)
    expect(movements).toHaveLength(0)
  })

  it('POST /api/warehouses/[id]/stock returns 400 when adjusting stock for a service', async () => {
    const res = await adjustWarehouseStock(
      makeRequest(`http://localhost/api/warehouses/${WAREHOUSE_ID}/stock`, {
        itemId: SERVICE_ID,
        quantity: 5,
        type: 'add',
      }),
      idParams(WAREHOUSE_ID)
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const stockRows = await withoutTenant((tx) => tx.select().from(schema.warehouseStock))
    const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
    expect(stockRows).toHaveLength(0)
    expect(movements).toHaveLength(0)
  })
})
