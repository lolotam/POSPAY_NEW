/** @jest-environment node */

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

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postGiftCardSaleToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createSale } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114001'
const USER_ID = '22222222-2222-4222-8222-222222224001'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111114001'
const BRANCH_ID = 'bbbb1111-1111-4111-8111-111111114001'
const WAREHOUSE_ID = 'cccc1111-1111-4111-8111-111111114001'
const CUSTOMER_ID = 'dddd1111-1111-4111-8111-111111114001'
const SERVICE_ID = 'eeee1111-1111-4111-8111-111111114001'
const PRODUCT_ID = 'eeee2222-2222-4222-8222-222222224001'
const POS_PROFILE_ID = 'ffff1111-1111-4111-8111-111111114001'
const SHIFT_ID = 'ffff2222-2222-4222-8222-222222224001'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-return-test',
      tenantName: 'Salon Return Test',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makeSaleRequest(body: unknown, idempotencyKey?: string): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
    body: JSON.stringify(body),
  })
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11).
 *
 * A cash sale needs an open shift of the cashier, and the cash of a refund
 * comes out of the drawer of the shift of the operation. The fixture opens
 * one shift for the cashier, with the register of the branch and a cash
 * opening balance, so the drawer of the shift holds the money a refund takes
 * out.
 */
async function openShiftForCashier() {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.posProfiles).values({
      id: POS_PROFILE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      warehouseId: WAREHOUSE_ID,
      name: 'Main POS',
      status: 'active',
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })

    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      isDefault: true,
    })

    await tx.insert(schema.posOpeningEntries).values({
      id: SHIFT_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      entryNumber: 'OPEN-000001',
      posProfileId: POS_PROFILE_ID,
      userId: USER_ID,
      warehouseId: WAREHOUSE_ID,
      status: 'open',
      openingTime: new Date('2026-12-01T08:00:00Z'),
    })

    await tx.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: SHIFT_ID,
      paymentMethod: 'cash',
      openingAmount: '100.000',
    })
  })
}

describe('POST /api/sales return of a service writes no stock movement (PGlite)', () => {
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
        name: 'Salon Return Test',
        slug: 'salon-return-test',
        email: 'cashier@example.com',
        businessType: 'salon',
        currency: 'KWD',
        timezone: 'UTC',
        taxRate: '0',
        taxInclusive: false,
      })

      // Station 4.5: the company of this fixture is on the live side of the
      // fence, so it carries the activation record of its pool calendar. Its
      // sales are salon invoices that earn nothing, because no line of them
      // names a performer.
      await tx.insert(schema.salonCommissionActivations).values({
        tenantId: TENANT_ID,
        epoch: 1,
        activatedAt: new Date('2026-01-01T00:00:00.000Z'),
        writerVersion: 'salon-4-5/1',
        poolZone: 'UTC',
      })

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'cashier@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Cashier',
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

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Walk-in Guest',
        balance: '0.000',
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
          sellingPrice: '10.000',
          costPrice: '5.000',
          kind: 'product',
          durationMinutes: null,
          trackStock: true,
          trackBatches: false,
          trackSerialNumbers: false,
        },
      ])
    })

    // The cashier opens a shift before the sale: the cash of the sale and the
    // cash of the refund belong to the drawer of that shift.
    await openShiftForCashier()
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
      await tx.delete(schema.refunds)
      await tx.delete(schema.payments)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.warehouseStock)
      await tx.delete(schema.saleItems)
      await tx.delete(schema.sales)
    })
  })

  it('writes no stockMovements or warehouseStock when returning a service', async () => {
    const saleRes = await createSale(
      makeSaleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: SERVICE_ID,
            name: 'Haircut',
            quantity: 1,
            unitPrice: 20,
          },
        ],
        subtotal: 20,
        discount: 0,
        tax: 0,
        total: 20,
        paymentMethod: 'cash',
        amountPaid: 20,
      })
    )
    expect(saleRes.status).toBe(200)
    const originalSale = await saleRes.json()
    const [originalLine] = await withoutTenant((tx) => tx.select({ id: schema.saleItems.id })
      .from(schema.saleItems).where(eq(schema.saleItems.saleId, originalSale.id)))

    const returnRes = await createSale(
      makeSaleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: SERVICE_ID,
            name: 'Haircut',
            quantity: -1,
            unitPrice: 20,
            originalSaleItemId: originalLine.id,
          },
        ],
        subtotal: 20,
        discount: 0,
        tax: 0,
        total: 20,
        isReturn: true,
        returnAgainst: originalSale.id,
        refundAmount: 20,
        refundMethod: 'cash',
      }, crypto.randomUUID())
    )
    expect(returnRes.status).toBe(200)
    const returnSale = await returnRes.json()
    expect(returnSale.isReturn).toBe(true)

    const movements = await withoutTenant((tx) => tx.select().from(schema.stockMovements))
    const stockRows = await withoutTenant((tx) => tx.select().from(schema.warehouseStock))
    expect(movements).toHaveLength(0)
    expect(stockRows).toHaveLength(0)
  })

  it('writes a stockMovement when returning a stock-tracked product (positive control)', async () => {
    const [originalSale] = await withoutTenant((tx) =>
      tx
        .insert(schema.sales)
        .values({
          tenantId: TENANT_ID,
          branchId: BRANCH_ID,
          invoiceNo: 'INV-CTRL-001',
          customerId: CUSTOMER_ID,
          warehouseId: WAREHOUSE_ID,
          subtotal: '10.000',
          discountAmount: '0.000',
          taxAmount: '0.000',
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'cash',
          status: 'completed',
          isReturn: false,
          createdBy: USER_ID,
          // Station 4.5: the company is on the live side, so the invoice carries
          // the writer that wrote it and the salon ownership of its commission.
          salonPostingEpoch: 1,
          salonPostingWriter: 'pos',
          salonCommissionOwner: 'salon_v1',
        })
        .returning()
    )

    const [originalLine] = await withoutTenant((tx) =>
      tx.insert(schema.saleItems).values({
        tenantId: TENANT_ID,
        saleId: originalSale.id,
        itemId: PRODUCT_ID,
        itemName: 'Shampoo',
        quantity: '1.000',
        unitPrice: '10.000',
        discount: '0.000',
        taxAmount: '0.000',
        taxRate: '0',
        total: '10.000',
        // Station 4.5: a line nobody was assigned earns nothing and carries a
        // checked expected count of zero.
        salonCommissionExpectedCount: 0,
        salonCommissionExpectedStaff: [],
      }).returning({ id: schema.saleItems.id })
    )

    const returnRes = await createSale(
      makeSaleRequest({
        customerId: CUSTOMER_ID,
        warehouseId: WAREHOUSE_ID,
        cartItems: [
          {
            itemId: PRODUCT_ID,
            name: 'Shampoo',
            quantity: -1,
            unitPrice: 10,
            originalSaleItemId: originalLine.id,
          },
        ],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        isReturn: true,
        returnAgainst: originalSale.id,
        refundAmount: 10,
        refundMethod: 'cash',
      }, crypto.randomUUID())
    )
    expect(returnRes.status).toBe(200)

    const movements = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.itemId, PRODUCT_ID))
    )
    expect(movements).toHaveLength(1)
    expect(movements[0].type).toBe('in')
    expect(movements[0].referenceType).toBe('return')
  })
})
