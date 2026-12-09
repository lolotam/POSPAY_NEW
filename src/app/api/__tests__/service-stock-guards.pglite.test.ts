/** @jest-environment node */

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
  postVoidToGL: jest.fn(async () => null),
  postStockAdjustmentToGL: jest.fn(async () => null),
  postStockTransferToGL: jest.fn(async () => null),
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
  checkPurchaseAnomalies: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditPurchaseIntegrity: jest.fn(),
}))

jest.mock('@/lib/utils/activity-log', () => ({
  logStatusChange: jest.fn(async () => {}),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as receivePurchaseOrder } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as createPurchaseInvoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { POST as adjustWarehouseStock } from '@/app/api/warehouses/[id]/stock/route'
import { POST as createPurchase } from '@/app/api/purchases/route'
import { POST as addPurchaseItem } from '@/app/api/purchases/[id]/items/route'
import { PUT as updatePurchase } from '@/app/api/purchases/[id]/route'
import { POST as createItemBatch } from '@/app/api/items/[id]/batches/route'
import { POST as createItemSerials } from '@/app/api/items/[id]/serial-numbers/route'
import { POST as createStockTransfer } from '@/app/api/stock-transfers/route'
import { PUT as updateStockTransfer } from '@/app/api/stock-transfers/[id]/route'
import { POST as bulkStockAdjust } from '@/app/api/stock-adjustments/bulk/route'
import { POST as createStockTake } from '@/app/api/stock-takes/route'
import { POST as completeStockTake } from '@/app/api/stock-takes/[id]/complete/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111113001'
const USER_ID = '22222222-2222-4222-8222-222222223001'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111113001'
const BRANCH_ID = 'bbbb1111-1111-4111-8111-111111113001'
const WAREHOUSE_ID = 'cccc1111-1111-4111-8111-111111113001'
const WAREHOUSE_2_ID = 'cccc2222-2222-4222-8222-222222223001'
const SUPPLIER_ID = 'dddd1111-1111-4111-8111-111111113001'
const SERVICE_ID = 'eeee1111-1111-4111-8111-111111113001'
const PRODUCT_ID = 'eeee2222-2222-4222-8222-222222223001'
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

function makeRequest(url: string, body: unknown, method = 'POST'): NextRequest {
  return new NextRequest(url, {
    method,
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

      await tx.insert(schema.warehouses).values([
        {
          id: WAREHOUSE_ID,
          tenantId: TENANT_ID,
          branchId: BRANCH_ID,
          name: 'Main Store',
          code: 'MAIN-WH',
          isDefault: true,
          isActive: true,
        },
        {
          id: WAREHOUSE_2_ID,
          tenantId: TENANT_ID,
          branchId: BRANCH_ID,
          name: 'Back Room',
          code: 'BACK-WH',
          isDefault: false,
          isActive: true,
        },
      ])

      await tx.insert(schema.suppliers).values({
        id: SUPPLIER_ID,
        tenantId: TENANT_ID,
        name: 'Salon Supplier',
      })

      await tx.insert(schema.items).values([
        {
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
        },
        {
          id: PRODUCT_ID,
          tenantId: TENANT_ID,
          name: 'Shampoo',
          sellingPrice: '12.000',
          costPrice: '5.000',
          kind: 'product',
          durationMinutes: null,
          trackStock: true,
          trackBatches: false,
          trackSerialNumbers: false,
        },
      ])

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

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
    await withoutTenant(async (tx) => {
      await tx.delete(schema.stockTakeItems)
      await tx.delete(schema.stockTakes)
      await tx.delete(schema.stockTransferItems)
      await tx.delete(schema.stockTransfers)
      await tx.delete(schema.serialNumberMovements)
      await tx.delete(schema.itemSerialNumbers)
      await tx.delete(schema.itemBatches)
      await tx.delete(schema.purchaseItems)
      await tx.delete(schema.purchases)
      await tx.delete(schema.purchaseReceipts)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.warehouseStock)
    })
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

  it('POST /api/purchases returns 400 SERVICE_ITEM when creating a purchase with a service', async () => {
    const res = mustRespond(
      await createPurchase(
        makeRequest('http://localhost/api/purchases', {
          supplierId: SUPPLIER_ID,
          warehouseId: WAREHOUSE_ID,
          items: [
            {
              itemId: SERVICE_ID,
              itemName: 'Haircut',
              quantity: 1,
              unitPrice: 10,
            },
          ],
        })
      )
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const purchases = await withoutTenant((tx) => tx.select().from(schema.purchases))
    expect(purchases).toHaveLength(0)
  })

  it('POST /api/purchases/[id]/items returns 400 SERVICE_ITEM when adding a service to a draft purchase', async () => {
    const [draftPurchase] = await withoutTenant((tx) =>
      tx
        .insert(schema.purchases)
        .values({
          tenantId: TENANT_ID,
          purchaseNo: 'PI-DRAFT-001',
          supplierId: SUPPLIER_ID,
          warehouseId: WAREHOUSE_ID,
          branchId: BRANCH_ID,
          subtotal: '0.000',
          taxAmount: '0.000',
          total: '0.000',
          paidAmount: '0.000',
          status: 'draft',
          createdBy: USER_ID,
        })
        .returning()
    )

    const res = mustRespond(
      await addPurchaseItem(
        makeRequest(`http://localhost/api/purchases/${draftPurchase.id}/items`, {
          itemId: SERVICE_ID,
          itemName: 'Haircut',
          quantity: 1,
          unitPrice: 10,
        }),
        idParams(draftPurchase.id)
      )
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const lines = await withoutTenant((tx) => tx.select().from(schema.purchaseItems))
    expect(lines).toHaveLength(0)
  })

  it('PUT /api/purchases/[id] returns 400 SERVICE_ITEM when approving a purchase containing a service', async () => {
    const [draftPurchase] = await withoutTenant((tx) =>
      tx
        .insert(schema.purchases)
        .values({
          tenantId: TENANT_ID,
          purchaseNo: 'PI-SUBMIT-001',
          supplierId: SUPPLIER_ID,
          warehouseId: WAREHOUSE_ID,
          branchId: BRANCH_ID,
          subtotal: '10.000',
          taxAmount: '0.000',
          total: '10.000',
          paidAmount: '0.000',
          status: 'draft',
          createdBy: USER_ID,
        })
        .returning()
    )

    await withoutTenant((tx) =>
      tx.insert(schema.purchaseItems).values({
        tenantId: TENANT_ID,
        purchaseId: draftPurchase.id,
        itemId: SERVICE_ID,
        itemName: 'Haircut',
        quantity: '1.000',
        unitPrice: '10.000',
        tax: '0.000',
        total: '10.000',
      })
    )

    const res = mustRespond(
      await updatePurchase(
        makeRequest(
          `http://localhost/api/purchases/${draftPurchase.id}`,
          { status: 'pending' },
          'PUT'
        ),
        idParams(draftPurchase.id)
      )
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const stockRows = await withoutTenant((tx) => tx.select().from(schema.warehouseStock))
    const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
    expect(stockRows).toHaveLength(0)
    expect(movements).toHaveLength(0)
  })

  it('POST /api/items/[id]/batches returns 400 SERVICE_ITEM for a service', async () => {
    const res = mustRespond(
      await createItemBatch(
        makeRequest(`http://localhost/api/items/${SERVICE_ID}/batches`, {
          batchNumber: 'BATCH-SRV-1',
          initialQuantity: 5,
          warehouseId: WAREHOUSE_ID,
        }),
        idParams(SERVICE_ID)
      )
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const batches = await withoutTenant((tx) => tx.select().from(schema.itemBatches))
    expect(batches).toHaveLength(0)
  })

  it('POST /api/items/[id]/serial-numbers returns 400 SERVICE_ITEM for a service', async () => {
    const res = await createItemSerials(
      makeRequest(`http://localhost/api/items/${SERVICE_ID}/serial-numbers`, {
        serialNumbers: 'SN-SRV-001',
        warehouseId: WAREHOUSE_ID,
      }),
      idParams(SERVICE_ID)
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const serials = await withoutTenant((tx) => tx.select().from(schema.itemSerialNumbers))
    expect(serials).toHaveLength(0)
  })

  it('POST /api/stock-transfers returns 400 SERVICE_ITEM when transferring a service', async () => {
    const res = await createStockTransfer(
      makeRequest('http://localhost/api/stock-transfers', {
        fromWarehouseId: WAREHOUSE_ID,
        toWarehouseId: WAREHOUSE_2_ID,
        items: [{ itemId: SERVICE_ID, quantity: 1 }],
      })
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const transfers = await withoutTenant((tx) => tx.select().from(schema.stockTransfers))
    expect(transfers).toHaveLength(0)
  })

  it('PUT /api/stock-transfers/[id] action=update returns 400 SERVICE_ITEM when updating items with a service', async () => {
    const [transfer] = await withoutTenant((tx) =>
      tx
        .insert(schema.stockTransfers)
        .values({
          tenantId: TENANT_ID,
          transferNo: 'ST-DRAFT-001',
          fromWarehouseId: WAREHOUSE_ID,
          toWarehouseId: WAREHOUSE_2_ID,
          fromBranchId: BRANCH_ID,
          toBranchId: BRANCH_ID,
          status: 'draft',
          requestedBy: USER_ID,
        })
        .returning()
    )

    await withoutTenant((tx) =>
      tx.insert(schema.stockTransferItems).values({
        tenantId: TENANT_ID,
        transferId: transfer.id,
        itemId: PRODUCT_ID,
        quantity: '2.000',
      })
    )

    const res = await updateStockTransfer(
      makeRequest(
        `http://localhost/api/stock-transfers/${transfer.id}`,
        {
          action: 'update',
          items: [{ itemId: SERVICE_ID, quantity: 1 }],
        },
        'PUT'
      ),
      idParams(transfer.id)
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const transferItems = await withoutTenant((tx) => tx.select().from(schema.stockTransferItems))
    expect(transferItems).toHaveLength(1)
    expect(transferItems[0].itemId).toBe(PRODUCT_ID)
  })

  it('PUT /api/stock-transfers/[id] action=update with notes + service item returns 400 and leaves notes and updatedAt unchanged', async () => {
    const initialUpdatedAt = new Date('2026-01-01T00:00:00.000Z')
    const [transfer] = await withoutTenant((tx) =>
      tx
        .insert(schema.stockTransfers)
        .values({
          tenantId: TENANT_ID,
          transferNo: 'ST-DRAFT-NOTES-001',
          fromWarehouseId: WAREHOUSE_ID,
          toWarehouseId: WAREHOUSE_2_ID,
          fromBranchId: BRANCH_ID,
          toBranchId: BRANCH_ID,
          status: 'draft',
          notes: 'Original notes',
          requestedBy: USER_ID,
          updatedAt: initialUpdatedAt,
        })
        .returning()
    )

    await withoutTenant((tx) =>
      tx.insert(schema.stockTransferItems).values({
        tenantId: TENANT_ID,
        transferId: transfer.id,
        itemId: PRODUCT_ID,
        quantity: '2.000',
      })
    )

    const [beforeTransfer] = await withoutTenant((tx) =>
      tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, transfer.id))
    )

    const res = await updateStockTransfer(
      makeRequest(
        `http://localhost/api/stock-transfers/${transfer.id}`,
        {
          action: 'update',
          notes: 'Mutated notes that must not persist',
          items: [{ itemId: SERVICE_ID, quantity: 1 }],
        },
        'PUT'
      ),
      idParams(transfer.id)
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('SERVICE_ITEM')

    const [persistedTransfer] = await withoutTenant((tx) =>
      tx.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.id, transfer.id))
    )
    expect(persistedTransfer.notes).toBe('Original notes')
    expect(persistedTransfer.updatedAt.getTime()).toBe(beforeTransfer.updatedAt.getTime())

    const transferItems = await withoutTenant((tx) => tx.select().from(schema.stockTransferItems))
    expect(transferItems).toHaveLength(1)
    expect(transferItems[0].itemId).toBe(PRODUCT_ID)
  })

  it('POST /api/stock-adjustments/bulk skips a service with an error entry even when a stale warehouseStock row exists', async () => {
    await withoutTenant((tx) =>
      tx.insert(schema.warehouseStock).values({
        tenantId: TENANT_ID,
        warehouseId: WAREHOUSE_ID,
        itemId: SERVICE_ID,
        currentStock: '0.000',
      })
    )

    const res = mustRespond(
      await bulkStockAdjust(
        makeRequest('http://localhost/api/stock-adjustments/bulk', {
          warehouseId: WAREHOUSE_ID,
          adjustments: [{ itemId: SERVICE_ID, newQuantity: 5, reason: 'Should skip' }],
        })
      )
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.adjusted).toBe(0)
    expect(body.errors).toHaveLength(1)
    expect(body.errors[0]).toContain('SERVICE_ITEM')

    const [stockRow] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, SERVICE_ID))
    )
    expect(parseFloat(stockRow.currentStock)).toBe(0)

    const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
    expect(movements).toHaveLength(0)
  })

  it('POST /api/stock-takes excludes services even if a warehouseStock row exists', async () => {
    await withoutTenant((tx) =>
      tx.insert(schema.warehouseStock).values([
        {
          tenantId: TENANT_ID,
          warehouseId: WAREHOUSE_ID,
          itemId: SERVICE_ID,
          currentStock: '0.000',
        },
        {
          tenantId: TENANT_ID,
          warehouseId: WAREHOUSE_ID,
          itemId: PRODUCT_ID,
          currentStock: '10.000',
        },
      ])
    )

    const res = mustRespond(
      await createStockTake(
        makeRequest('http://localhost/api/stock-takes', {
          warehouseId: WAREHOUSE_ID,
          countType: 'full',
        })
      )
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.totalItems).toBe(1)

    const takeItems = await withoutTenant((tx) =>
      tx.select().from(schema.stockTakeItems).where(eq(schema.stockTakeItems.stockTakeId, body.id))
    )
    expect(takeItems).toHaveLength(1)
    expect(takeItems[0].itemId).toBe(PRODUCT_ID)
  })

  it('POST /api/stock-takes/[id]/complete skips services and writes no stock movement for them', async () => {
    await withoutTenant((tx) =>
      tx.insert(schema.warehouseStock).values([
        {
          tenantId: TENANT_ID,
          warehouseId: WAREHOUSE_ID,
          itemId: SERVICE_ID,
          currentStock: '0.000',
        },
        {
          tenantId: TENANT_ID,
          warehouseId: WAREHOUSE_ID,
          itemId: PRODUCT_ID,
          currentStock: '10.000',
        },
      ])
    )

    const [stockTake] = await withoutTenant((tx) =>
      tx
        .insert(schema.stockTakes)
        .values({
          tenantId: TENANT_ID,
          countNo: 'SC-TEST-001',
          warehouseId: WAREHOUSE_ID,
          countType: 'full',
          status: 'in_progress',
          totalItems: 2,
          itemsCounted: 2,
          varianceCount: 2,
          createdBy: USER_ID,
        })
        .returning()
    )

    await withoutTenant((tx) =>
      tx.insert(schema.stockTakeItems).values([
        {
          tenantId: TENANT_ID,
          stockTakeId: stockTake.id,
          itemId: SERVICE_ID,
          itemName: 'Haircut',
          expectedQuantity: '0.000',
          countedQuantity: '5.000',
          variance: '5.000',
          costPrice: '0.000',
        },
        {
          tenantId: TENANT_ID,
          stockTakeId: stockTake.id,
          itemId: PRODUCT_ID,
          itemName: 'Shampoo',
          expectedQuantity: '10.000',
          countedQuantity: '8.000',
          variance: '-2.000',
          costPrice: '5.000',
        },
      ])
    )

    const res = mustRespond(
      await completeStockTake(
        makeRequest(`http://localhost/api/stock-takes/${stockTake.id}/complete`, {}),
        idParams(stockTake.id)
      )
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.skippedServices).toBe(1)
    expect(body.adjustmentCount).toBe(1)

    const [serviceStock] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouseStock).where(and(
        eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID),
        eq(schema.warehouseStock.itemId, SERVICE_ID)
      ))
    )
    expect(parseFloat(serviceStock.currentStock)).toBe(0)

    const [productStock] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouseStock).where(and(
        eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID),
        eq(schema.warehouseStock.itemId, PRODUCT_ID)
      ))
    )
    expect(parseFloat(productStock.currentStock)).toBe(8)

    const serviceMovements = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.itemId, SERVICE_ID))
    )
    expect(serviceMovements).toHaveLength(0)

    const productMovements = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.itemId, PRODUCT_ID))
    )
    expect(productMovements).toHaveLength(1)
  })

  it('POST /api/stock-takes/[id]/complete succeeds when an uncounted service item has countedQuantity null', async () => {
    await withoutTenant((tx) =>
      tx.insert(schema.warehouseStock).values([
        {
          tenantId: TENANT_ID,
          warehouseId: WAREHOUSE_ID,
          itemId: SERVICE_ID,
          currentStock: '0.000',
        },
        {
          tenantId: TENANT_ID,
          warehouseId: WAREHOUSE_ID,
          itemId: PRODUCT_ID,
          currentStock: '10.000',
        },
      ])
    )

    const [stockTake] = await withoutTenant((tx) =>
      tx
        .insert(schema.stockTakes)
        .values({
          tenantId: TENANT_ID,
          countNo: 'SC-TEST-NULL-SVC',
          warehouseId: WAREHOUSE_ID,
          countType: 'full',
          status: 'in_progress',
          totalItems: 2,
          itemsCounted: 1,
          varianceCount: 1,
          createdBy: USER_ID,
        })
        .returning()
    )

    await withoutTenant((tx) =>
      tx.insert(schema.stockTakeItems).values([
        {
          tenantId: TENANT_ID,
          stockTakeId: stockTake.id,
          itemId: SERVICE_ID,
          itemName: 'Haircut',
          expectedQuantity: '0.000',
          countedQuantity: null,
          variance: null,
          costPrice: '0.000',
        },
        {
          tenantId: TENANT_ID,
          stockTakeId: stockTake.id,
          itemId: PRODUCT_ID,
          itemName: 'Shampoo',
          expectedQuantity: '10.000',
          countedQuantity: '8.000',
          variance: '-2.000',
          costPrice: '5.000',
        },
      ])
    )

    const res = mustRespond(
      await completeStockTake(
        makeRequest(`http://localhost/api/stock-takes/${stockTake.id}/complete`, {}),
        idParams(stockTake.id)
      )
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.skippedServices).toBe(1)
    expect(body.adjustmentCount).toBe(1)

    const [completedTake] = await withoutTenant((tx) =>
      tx.select().from(schema.stockTakes).where(eq(schema.stockTakes.id, stockTake.id))
    )
    expect(completedTake.status).toBe('completed')

    const [productStock] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouseStock).where(and(
        eq(schema.warehouseStock.warehouseId, WAREHOUSE_ID),
        eq(schema.warehouseStock.itemId, PRODUCT_ID)
      ))
    )
    expect(parseFloat(productStock.currentStock)).toBe(8)

    const serviceMovements = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.itemId, SERVICE_ID))
    )
    expect(serviceMovements).toHaveLength(0)

    const productMovements = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.itemId, PRODUCT_ID))
    )
    expect(productMovements).toHaveLength(1)
  })
})
