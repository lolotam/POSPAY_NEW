/** @jest-environment node */

/**
 * Station 1.8 dispatch 5 (commit fd06a9a):
 * POST /api/insurance-estimates/[id]/convert must return 409 (not 500) on
 * hierarchy conflicts inside its transaction and roll back all writes
 * (work order, services, parts, estimate status/items, document counter).
 */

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
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222221'
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333331'
const ITEM_ID = '44444444-4444-4444-8444-444444444441'

const ACT_ACTIVE = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_INACTIVE = 'aaaa1111-1111-4111-8111-111111111112'
const BRANCH_ACTIVE = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_INACTIVE = 'bbbb1111-1111-4111-8111-111111111112'
const BRANCH_ACT_INACTIVE = 'bbbb1111-1111-4111-8111-111111111113'

const WH_ACTIVE = 'cccc1111-1111-4111-8111-111111111111'
const WH_INACTIVE_BR = 'cccc1111-1111-4111-8111-111111111112'
const WH_INACTIVE_ACT = 'cccc1111-1111-4111-8111-111111111113'

const EST_ID = 'dddd1111-1111-4111-8111-111111111111'
const EST_SVC_ID = 'dddd2222-2222-4222-8222-222222222221'
const EST_PART_ID = 'dddd2222-2222-4222-8222-222222222222'

function makeConvertRequest(estimateId: string): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest(`http://localhost/api/insurance-estimates/${estimateId}/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }),
    { params: Promise.resolve({ id: estimateId }) },
  ]
}

async function seedFixture(options: {
  warehouseId: string | null
  defaultBranchActive?: boolean
}) {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.workOrderParts)
    await tx.delete(schema.workOrderServices)
    await tx.delete(schema.insuranceEstimateItems)
    await tx.delete(schema.insuranceEstimates)
    await tx.delete(schema.workOrders)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.documentCounters)

    await tx.insert(schema.activities).values([
      {
        id: ACT_ACTIVE,
        tenantId: TENANT_ID,
        name: 'Auto Service',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_INACTIVE,
        tenantId: TENANT_ID,
        name: 'Closed Service',
        businessType: 'auto_service',
        isDefault: false,
        isActive: false,
      },
    ])

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_ACTIVE,
        tenantId: TENANT_ID,
        activityId: ACT_ACTIVE,
        name: 'Main Garage',
        code: 'MAIN',
        isDefault: true,
        isActive: options.defaultBranchActive ?? true,
      },
      {
        id: BRANCH_INACTIVE,
        tenantId: TENANT_ID,
        activityId: ACT_ACTIVE,
        name: 'Closed Garage',
        code: 'CLSD',
        isDefault: false,
        isActive: false,
      },
      {
        id: BRANCH_ACT_INACTIVE,
        tenantId: TENANT_ID,
        activityId: ACT_INACTIVE,
        name: 'Paused Activity Garage',
        code: 'PAUS',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      { id: WH_ACTIVE, tenantId: TENANT_ID, branchId: BRANCH_ACTIVE, name: 'Active Bay', code: 'WH-ACT', isDefault: true, isActive: true },
      { id: WH_INACTIVE_BR, tenantId: TENANT_ID, branchId: BRANCH_INACTIVE, name: 'Closed Bay', code: 'WH-INB', isDefault: false, isActive: true },
      { id: WH_INACTIVE_ACT, tenantId: TENANT_ID, branchId: BRANCH_ACT_INACTIVE, name: 'Paused Bay', code: 'WH-INA', isDefault: false, isActive: true },
    ])

    if (options.warehouseId) {
      await tx.insert(schema.warehouseStock).values({
        tenantId: TENANT_ID,
        warehouseId: options.warehouseId,
        itemId: ITEM_ID,
        currentStock: '10.000',
        minStock: '0.000',
      })
    }

    await tx.insert(schema.insuranceEstimates).values({
      id: EST_ID,
      tenantId: TENANT_ID,
      estimateNo: 'EST-001',
      estimateType: 'insurance',
      customerId: CUSTOMER_ID,
      warehouseId: options.warehouseId,
      status: 'approved',
      originalSubtotal: '150.000',
      originalTotal: '150.000',
      approvedSubtotal: '150.000',
      approvedTotal: '150.000',
      createdBy: USER_ID,
    })

    await tx.insert(schema.insuranceEstimateItems).values([
      {
        id: EST_SVC_ID,
        tenantId: TENANT_ID,
        estimateId: EST_ID,
        itemType: 'service',
        description: 'Wheel Alignment',
        hours: '1.00',
        rate: '50.000',
        originalAmount: '50.000',
        approvedAmount: '50.000',
        status: 'approved',
      },
      {
        id: EST_PART_ID,
        tenantId: TENANT_ID,
        estimateId: EST_ID,
        itemType: 'part',
        itemId: ITEM_ID,
        partName: 'Shock Absorber',
        quantity: '2.000',
        unitPrice: '50.000',
        originalAmount: '100.000',
        approvedAmount: '100.000',
        status: 'approved',
      },
    ])
  })
}

describe('Station 1.8 dispatch 5: POST /api/insurance-estimates/[id]/convert conflict handling (PGlite)', () => {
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
        name: 'Garage Co',
        slug: 'garage-co',
        email: 'owner@example.com',
        businessType: 'auto_service',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'owner@example.com',
        passwordHash: 'hash',
        fullName: 'Garage Owner',
        role: 'owner',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Driver One',
      })

      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Shock Absorber',
        trackStock: true,
        costPrice: '30.000',
        sellingPrice: '50.000',
      })
    })
  }, 240_000)

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: USER_ID,
        accountId: null,
        email: 'owner@example.com',
        name: 'Garage Owner',
        role: 'owner',
        tenantId: TENANT_ID,
        tenantSlug: 'garage-co',
        tenantName: 'Garage Co',
        businessType: 'auto_service',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    })
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it.each([
    {
      name: 'warehouse on inactive branch',
      warehouseId: WH_INACTIVE_BR,
      defaultBranchActive: true,
      expectedReason: 'BRANCH_INACTIVE',
    },
    {
      name: 'warehouse on branch with inactive activity',
      warehouseId: WH_INACTIVE_ACT,
      defaultBranchActive: true,
      expectedReason: 'BRANCH_ACTIVITY_INACTIVE',
    },
    {
      name: 'no warehouse and default branch inactive',
      warehouseId: null,
      defaultBranchActive: false,
      expectedReason: 'BRANCH_INACTIVE',
    },
  ])(
    'returns 409 $expectedReason (not 500) and rolls back all writes when $name',
    async ({ warehouseId, defaultBranchActive, expectedReason }) => {
      await seedFixture({ warehouseId, defaultBranchActive })

      const [req, ctx] = makeConvertRequest(EST_ID)
      const res = await convertEstimate(req, ctx)
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ reason: expectedReason })
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const [woRows, svcRows, partRows, estRow, estItems, counters] = await withoutTenant((tx) =>
        Promise.all([
          tx.select().from(schema.workOrders).where(eq(schema.workOrders.tenantId, TENANT_ID)),
          tx.select().from(schema.workOrderServices).where(eq(schema.workOrderServices.tenantId, TENANT_ID)),
          tx.select().from(schema.workOrderParts).where(eq(schema.workOrderParts.tenantId, TENANT_ID)),
          tx.query.insuranceEstimates.findFirst({ where: eq(schema.insuranceEstimates.id, EST_ID) }),
          tx.select().from(schema.insuranceEstimateItems).where(eq(schema.insuranceEstimateItems.estimateId, EST_ID)),
          tx.select().from(schema.documentCounters).where(eq(schema.documentCounters.tenantId, TENANT_ID)),
        ])
      )

      expect(woRows).toHaveLength(0)
      expect(svcRows).toHaveLength(0)
      expect(partRows).toHaveLength(0)
      expect(estRow?.status).toBe('approved')
      expect(estRow?.workOrderId).toBeNull()
      expect(estRow?.workOrderIds).toEqual([])
      for (const item of estItems) {
        expect(item.convertedToWorkOrderId).toBeNull()
      }
      expect(counters).toHaveLength(0)
    }
  )

  it('converts cleanly on an active branch warehouse and stamps work_orders.branch_id', async () => {
    await seedFixture({ warehouseId: WH_ACTIVE, defaultBranchActive: true })

    const [req, ctx] = makeConvertRequest(EST_ID)
    const res = await convertEstimate(req, ctx)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { success: boolean; workOrder: { id: string; branchId: string } }
    expect(body.success).toBe(true)
    expect(body.workOrder.branchId).toBe(BRANCH_ACTIVE)
  })
})
