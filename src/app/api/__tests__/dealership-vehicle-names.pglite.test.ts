/** @jest-environment node */

/**
 * The names of a vehicle and the stock number of a vehicle (PGlite):
 * - every route that returns a vehicle returns the make and the model, so no
 *   screen reads a blank name;
 * - the name of the salesperson of a test drive is joined from the staff;
 * - a vehicle that is created without a stock number gets one.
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
import { GET as listInventory, POST as createInventory } from '@/app/api/vehicle-inventory/route'
import { GET as getInventory } from '@/app/api/vehicle-inventory/[id]/route'
import { GET as listTestDrives } from '@/app/api/test-drives/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SALES_REP_ID = '22222222-2222-4222-8222-222222222222'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_ID = '44444444-4444-4444-8444-444444444441'
const WH_ID = '55555555-5555-4555-8555-555555555551'

const MAKE_ID = '66666666-6666-4666-8666-666666666661'
const MODEL_ID = '66666666-6666-4666-8666-666666666662'
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'
const TEST_DRIVE_ID = '88888888-8888-4888-8888-888888888881'

function actAsOwner() {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: OWNER_ID,
      accountId: null,
      email: 'owner@vehicles.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'vehicles-test',
      tenantName: 'Vehicles Test',
      businessType: 'dealership',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(OWNER_ID)
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

function postReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the names of a vehicle and the stock number of a vehicle (PGlite)', () => {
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
        name: 'Vehicles Co',
        slug: 'vehicles-test',
        email: 'owner@vehicles.test',
        businessType: 'dealership',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'dealership',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values({
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch A',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.warehouses).values({
        id: WH_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'WH A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.users).values([
        {
          id: OWNER_ID,
          tenantId: TENANT_ID,
          email: 'owner@vehicles.test',
          passwordHash: 'h',
          fullName: 'Owner',
          role: 'owner',
          accessMode: 'company',
          isActive: true,
        },
        {
          id: SALES_REP_ID,
          tenantId: TENANT_ID,
          email: 'rep@vehicles.test',
          passwordHash: 'h',
          fullName: 'Sales Rep One',
          role: 'manager',
          accessMode: 'company',
          isActive: true,
        },
      ])
      await tx.insert(schema.vehicleMakes).values({ id: MAKE_ID, name: 'Toyota' })
      await tx.insert(schema.vehicleModels).values({ id: MODEL_ID, makeId: MAKE_ID, name: 'Corolla' })
      await tx.insert(schema.vehicleInventory).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        stockNo: 'STK-000001',
        makeId: MAKE_ID,
        modelId: MODEL_ID,
        year: 2024,
        warehouseId: WH_ID,
      })
      await tx.insert(schema.testDrives).values({
        id: TEST_DRIVE_ID,
        tenantId: TENANT_ID,
        vehicleInventoryId: VEHICLE_ID,
        customerName: 'Customer One',
        scheduledDate: '2026-12-20',
        salespersonId: SALES_REP_ID,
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
    actAsOwner()
  })

  it('the list of the inventory returns the make and the model of every vehicle', async () => {
    const res = await listInventory(getReq('http://localhost/api/vehicle-inventory?all=true'))
    const body = await res.json()
    const row = body.find((vehicle: { id: string }) => vehicle.id === VEHICLE_ID)

    expect(row.make).toBe('Toyota')
    expect(row.model).toBe('Corolla')
    expect(row.makeName).toBe('Toyota')
    expect(row.modelName).toBe('Corolla')
  })

  it('the vehicle of the inventory returns the make and the model too', async () => {
    const res = await getInventory(getReq(`http://localhost/api/vehicle-inventory/${VEHICLE_ID}`), {
      params: Promise.resolve({ id: VEHICLE_ID }),
    })
    const body = await res.json()

    expect(body.make).toBe('Toyota')
    expect(body.model).toBe('Corolla')
    expect(body.makeName).toBe('Toyota')
    expect(body.modelName).toBe('Corolla')
  })

  it('the list of the test drives returns the vehicle and the salesperson', async () => {
    const res = await listTestDrives(getReq('http://localhost/api/test-drives?all=true'))
    const body = await res.json()
    const row = body.find((drive: { id: string }) => drive.id === TEST_DRIVE_ID)

    expect(row.make).toBe('Toyota')
    expect(row.model).toBe('Corolla')
    expect(row.vehicleName).toBe('2024 Toyota Corolla')
    expect(row.salesperson).toBe('Sales Rep One')
  })

  it('a vehicle that is created without a stock number gets one', async () => {
    const res = await createInventory(
      postReq('http://localhost/api/vehicle-inventory', {
        makeId: MAKE_ID,
        modelId: MODEL_ID,
        year: 2024,
      })
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.stockNo).toBe('STK-000001')

    const second = await createInventory(
      postReq('http://localhost/api/vehicle-inventory', {
        makeId: MAKE_ID,
        modelId: MODEL_ID,
        year: 2023,
      })
    )
    const secondBody = await second.json()

    expect(secondBody.stockNo).toBe('STK-000002')
  })
})
