/** @jest-environment node */

/**
 * Station 4.5, step 5: the legacy calculator may not claim an invoice the salon
 * commission owns (docs/pospay/specs/salon-4-5-plan.md, section 1.8, "Legacy
 * ownership").
 *
 * Both identifier paths are exercised, alone and together: the sale, the work
 * order and the pair. A salon invoice is refused even when it earns nothing,
 * and a legacy invoice keeps working exactly as before.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool, applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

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
import { POST as calculateCommission } from '@/app/api/commissions/calculate/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111114901'
const ACT_SALON = 'aaaa1111-1111-4111-8111-111111114901'
const BRANCH_SALON = 'bbbb1111-1111-4111-8111-111111114901'
const USER_OWNER = 'dddd1111-1111-4111-8111-111111114901'
const USER_STYLIST = 'dddd2222-2222-4222-8222-111111114902'
const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111114901'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111114901'

const SALE_SALON = '11111111-2222-4222-8222-111111114911'
const LINE_SALON = '11111111-3333-4333-8333-111111114912'
const SALE_SALON_EMPTY = '11111111-4444-4444-8444-111111114913'
const SALE_LEGACY = '11111111-5555-4555-8555-111111114914'
const LINE_LEGACY = '11111111-6666-4666-8666-111111114915'

const WO_SALON = '22222222-1111-4111-8111-111111114921'
const WO_LEGACY = '22222222-2222-4222-8222-111111114922'

function actAsOwner() {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: USER_OWNER,
      accountId: null,
      email: 'owner@salon45.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-45',
      tenantName: 'Salon 4.5',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(USER_OWNER)
}

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/commissions/calculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function commissionRows() {
  return withoutTenant(async (tx) => tx.select().from(schema.commissions))
}

describe('station 4.5 step 5: the legacy calculator and the salon ownership (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    await applySalon45Draft(pglite)
    testPool = pgliteAsPool(pglite)

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Salon 4.5',
        slug: 'salon-45',
        email: 'owner@salon45.test',
        businessType: 'salon',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
        timezone: 'Asia/Kuwait',
      })

      await tx.insert(schema.activities).values({
        id: ACT_SALON,
        tenantId: TENANT_ID,
        name: 'Salon',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.branches).values({
        id: BRANCH_SALON,
        tenantId: TENANT_ID,
        activityId: ACT_SALON,
        name: 'Salon branch',
        code: 'BR-S',
        isDefault: true,
        isActive: true,
        timezone: 'Asia/Kuwait',
      })

      await tx.insert(schema.users).values([
        { id: USER_OWNER, tenantId: TENANT_ID, email: 'owner@s45.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: USER_STYLIST, tenantId: TENANT_ID, email: 'stylist@s45.test', passwordHash: 'h', fullName: 'Stylist', role: 'cashier', accessMode: 'company', isActive: true },
      ])

      await tx.insert(schema.customers).values({ id: CUSTOMER_ID, tenantId: TENANT_ID, name: 'Noura' })

      await tx.insert(schema.items).values({
        id: SERVICE_ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Blowout',
        sellingPrice: '10.000',
        costPrice: '0',
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      })

      await tx.insert(schema.commissionRates).values({
        tenantId: TENANT_ID,
        userId: null,
        serviceTypeId: null,
        categoryId: null,
        rate: '10.000',
        rateType: 'percentage',
        isActive: true,
      })

      await tx.insert(schema.salonCommissionActivations).values({
        tenantId: TENANT_ID,
        epoch: 1,
        activatedAt: new Date('2026-01-01T00:00:00.000Z'),
        writerVersion: 'salon-4-5/1',
        poolZone: 'Asia/Kuwait',
      })

      await tx.insert(schema.workOrders).values([
        {
          id: WO_SALON,
          tenantId: TENANT_ID,
          branchId: BRANCH_SALON,
          orderNo: 'WO-SALON',
          customerId: CUSTOMER_ID,
          status: 'invoiced',
          subtotal: '10.000',
          total: '10.000',
          saleId: SALE_SALON,
        },
        {
          id: WO_LEGACY,
          tenantId: TENANT_ID,
          branchId: BRANCH_SALON,
          orderNo: 'WO-LEGACY',
          customerId: CUSTOMER_ID,
          status: 'invoiced',
          subtotal: '10.000',
          total: '10.000',
          saleId: SALE_LEGACY,
        },
      ])
      await tx.insert(schema.sales).values([
        {
          id: SALE_SALON,
          tenantId: TENANT_ID,
          branchId: BRANCH_SALON,
          invoiceNo: 'INV-SALON',
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'cash',
          status: 'completed',
          workOrderId: WO_SALON,
          salonPostingEpoch: 1,
          salonPostingWriter: 'pos',
          salonCommissionOwner: 'salon_v1',
        },
        {
          id: SALE_SALON_EMPTY,
          tenantId: TENANT_ID,
          branchId: BRANCH_SALON,
          invoiceNo: 'INV-SALON-EMPTY',
          subtotal: '0.000',
          total: '0.000',
          paidAmount: '0.000',
          paymentMethod: 'cash',
          status: 'completed',
          salonPostingEpoch: 1,
          salonPostingWriter: 'pos',
          salonCommissionOwner: 'salon_v1',
        },
        {
          id: SALE_LEGACY,
          tenantId: TENANT_ID,
          branchId: BRANCH_SALON,
          invoiceNo: 'INV-LEGACY',
          subtotal: '10.000',
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'cash',
          status: 'completed',
          workOrderId: WO_LEGACY,
          salonPostingEpoch: 1,
          salonPostingWriter: 'work_order_invoice',
          salonCommissionOwner: 'legacy',
        },
      ])

      await tx.insert(schema.saleItems).values([
        {
          id: LINE_SALON,
          tenantId: TENANT_ID,
          saleId: SALE_SALON,
          itemId: SERVICE_ITEM_ID,
          itemName: 'Blowout',
          quantity: '1.000',
          unitPrice: '10.000',
          total: '10.000',
          salonCommissionExpectedCount: 0,
          salonCommissionExpectedStaff: [],
        },
        {
          id: LINE_LEGACY,
          tenantId: TENANT_ID,
          saleId: SALE_LEGACY,
          itemId: SERVICE_ITEM_ID,
          itemName: 'Blowout',
          quantity: '1.000',
          unitPrice: '10.000',
          total: '10.000',
        },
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
    actAsOwner()
    await withoutTenant(async (tx) => {
      await tx.delete(schema.commissions)
    })
  })

  it('refuses the sale path on an invoice the salon commission owns', async () => {
    const res = await calculateCommission(makeRequest({ saleId: SALE_SALON, userId: USER_STYLIST }))

    expect(res.status).toBe(409)
    const body = (await res.json()) as { code: string }
    expect(body.code).toBe('COMMISSION_OWNED_BY_SALON')
    expect(await commissionRows()).toEqual([])
  })

  it('refuses a salon invoice that earns nothing', async () => {
    const res = await calculateCommission(makeRequest({ saleId: SALE_SALON_EMPTY, userId: USER_STYLIST }))

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe('COMMISSION_OWNED_BY_SALON')
    expect(await commissionRows()).toEqual([])
  })

  it('keeps the sale path working on an invoice the salon commission does not own', async () => {
    const res = await calculateCommission(makeRequest({ saleId: SALE_LEGACY, userId: USER_STYLIST }))

    expect(res.status).toBe(200)
    const rows = await commissionRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].saleId).toBe(SALE_LEGACY)
    expect(rows[0].userId).toBe(USER_STYLIST)
  })

  it('refuses the work-order path when the linked invoice belongs to the salon commission', async () => {
    const res = await calculateCommission(makeRequest({ workOrderId: WO_SALON, userId: USER_STYLIST }))

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe('COMMISSION_OWNED_BY_SALON')
    expect(await commissionRows()).toEqual([])
  })

  it('keeps the work-order path working on a work order the salon commission does not own', async () => {
    const res = await calculateCommission(makeRequest({ workOrderId: WO_LEGACY, userId: USER_STYLIST }))

    expect(res.status).toBe(200)
    const rows = await commissionRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].workOrderId).toBe(WO_LEGACY)
  })

  it('refuses both identifiers together when the sale does not belong to the work order', async () => {
    const res = await calculateCommission(
      makeRequest({ saleId: SALE_SALON, workOrderId: WO_LEGACY, userId: USER_STYLIST }),
    )

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe('COMMISSION_OWNERSHIP_MISMATCH')
    expect(await commissionRows()).toEqual([])
  })

  it('refuses both identifiers together when the pair is consistent and owned by the salon', async () => {
    const res = await calculateCommission(
      makeRequest({ saleId: SALE_SALON, workOrderId: WO_SALON, userId: USER_STYLIST }),
    )

    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe('COMMISSION_OWNED_BY_SALON')
    expect(await commissionRows()).toEqual([])
  })

  it('keeps the pair working when both identifiers are consistent and legacy', async () => {
    const res = await calculateCommission(
      makeRequest({ saleId: SALE_LEGACY, workOrderId: WO_LEGACY, userId: USER_STYLIST }),
    )

    expect(res.status).toBe(200)
    const rows = await commissionRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].saleId).toBe(SALE_LEGACY)
  })
})
