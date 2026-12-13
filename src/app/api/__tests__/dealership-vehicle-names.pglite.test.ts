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
import { eq } from 'drizzle-orm'
import { setRequestScope, type BranchScope } from '@/lib/branches/scope'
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
import { GET as getInventory, PUT as updateInventory } from '@/app/api/vehicle-inventory/[id]/route'
import { GET as listTestDrives, POST as createTestDrive } from '@/app/api/test-drives/route'
import { GET as getTestDrive, PUT as updateTestDrive } from '@/app/api/test-drives/[id]/route'
import { PUT as updateTradeIn } from '@/app/api/trade-ins/[id]/route'
import { GET as listImports } from '@/app/api/vehicle-imports/route'
import { GET as listAllocations } from '@/app/api/dealer-allocations/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const FOREIGN_USER_ID = '22222222-2222-4222-8222-222222222223'
const FOREIGN_VEHICLE_ID = '77777777-7777-4777-8777-777777777772'
const OTHER_BRANCH_ID = '44444444-4444-8444-8444-444444444442'
const OTHER_WH_ID = '55555555-5555-4555-8555-555555555552'
const OWNER_ID = '22222222-2222-4222-8222-222222222221'
const SALES_REP_ID = '22222222-2222-4222-8222-222222222222'

const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_ID = '44444444-4444-4444-8444-444444444441'
const WH_ID = '55555555-5555-4555-8555-555555555551'

let makeId: string
let modelId: string
const VEHICLE_ID = '77777777-7777-4777-8777-777777777771'
const TEST_DRIVE_ID = '88888888-8888-4888-8888-888888888881'

function actAsOwner(scope?: BranchScope, identity = { id: OWNER_ID, tenantId: TENANT_ID }) {
  const session = {
    user: {
      ...identity,
      accountId: null,
      email: 'owner@vehicles.test',
      name: 'Owner',
      role: 'owner',
      tenantSlug: 'vehicles-test',
      tenantName: 'Vehicles Test',
      businessType: 'dealership',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
  if (scope) setRequestScope(session, scope)
  mockAuthWithCompany.mockResolvedValue(session)
  mockResolveUserIdRequired.mockResolvedValue(identity.id)
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

function jsonReq(url: string, body: unknown, method = 'POST'): NextRequest {
  return new NextRequest(url, {
    method,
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
      await tx.insert(schema.tenants).values({
        id: OTHER_TENANT_ID,
        name: 'Other Vehicles Co',
        slug: 'other-vehicles',
        email: 'owner@other-vehicles.test',
        businessType: 'dealership',
      })
      await tx.insert(schema.users).values({
        id: FOREIGN_USER_ID,
        tenantId: OTHER_TENANT_ID,
        email: 'rep@other-vehicles.test',
        passwordHash: 'h',
        fullName: 'Sales Rep One',
        role: 'manager',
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
      await tx.insert(schema.branches).values({
        id: OTHER_BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch B',
        code: 'BR-B',
      })
      await tx.insert(schema.warehouses).values({
        id: OTHER_WH_ID,
        tenantId: TENANT_ID,
        branchId: OTHER_BRANCH_ID,
        name: 'WH B',
        code: 'WH-B',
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
      const make = await tx.query.vehicleMakes.findFirst({ where: eq(schema.vehicleMakes.name, 'Toyota') })
      if (!make) throw new Error('Toyota is missing from the seeded catalog')
      const model = await tx.query.vehicleModels.findFirst({
        where: (models, { and, eq }) => and(eq(models.makeId, make.id), eq(models.name, 'Corolla')),
      })
      if (!model) throw new Error('Toyota Corolla is missing from the seeded catalog')
      makeId = make.id
      modelId = model.id
      await tx.insert(schema.vehicleInventory).values({
        id: VEHICLE_ID,
        tenantId: TENANT_ID,
        stockNo: 'STK-000001',
        makeId,
        modelId,
        year: 2024,
        warehouseId: WH_ID,
      })
      await tx.insert(schema.vehicleInventory).values({
        id: FOREIGN_VEHICLE_ID,
        tenantId: OTHER_TENANT_ID,
        stockNo: 'STK-000002',
        makeId,
        modelId,
        year: 2023,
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

  it('allocates STK-000101 after 100 manually assigned stock numbers', async () => {
    actAsOwner(undefined, { id: FOREIGN_USER_ID, tenantId: OTHER_TENANT_ID })
    const manualStockNumbers = Array.from({ length: 100 }, (_, index) => index + 1)
      .filter((number) => number !== 2) // STK-000002 is already seeded for this tenant.
      .map((number) => ({
        tenantId: OTHER_TENANT_ID,
        stockNo: `STK-${String(number).padStart(6, '0')}`,
        makeId,
        modelId,
        year: 2024,
      }))
    await withoutTenant((tx) => tx.insert(schema.vehicleInventory).values(manualStockNumbers))

    const res = await createInventory(jsonReq('http://localhost/api/vehicle-inventory', {
      makeId, modelId, year: 2024,
    }))

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ stockNo: 'STK-000101' })
  })

  it('skips a manual stock number in another branch and ignores another tenant?s stock', async () => {
    actAsOwner({ mode: 'scoped', branchIds: [OTHER_BRANCH_ID] })
    const vehicle = { makeId, modelId, year: 2024, warehouseId: OTHER_WH_ID }
    const url = 'http://localhost/api/vehicle-inventory'
    const explicitDuplicate = await createInventory(jsonReq(url, { ...vehicle, stockNo: 'STK-000001' }))
    expect(explicitDuplicate.status).toBe(400)

    const first = await createInventory(jsonReq(url, vehicle))
    expect(first.status).toBe(200)
    const created = await first.json()
    expect(created.stockNo).toBe('STK-000002')

    const second = await createInventory(jsonReq(url, vehicle))
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ stockNo: 'STK-000003' })

    const params = { params: Promise.resolve({ id: created.id }) }
    const duplicate = await updateInventory(
      jsonReq(`${url}/${created.id}`, { stockNo: 'STK-000001' }, 'PUT'), params,
    )
    expect(duplicate.status).toBe(409)
    const same = await updateInventory(
      jsonReq(`${url}/${created.id}`, { stockNo: 'STK-000002' }, 'PUT'), params,
    )
    expect(same.status).toBe(200)
  })

  const testDrivesUrl = 'http://localhost/api/test-drives'
  const driveBody = { vehicleInventoryId: VEHICLE_ID, customerName: 'Customer Two', scheduledDate: '2026-12-21' }

  it.each([
    [{ salespersonId: FOREIGN_USER_ID }, 'Salesperson must belong to this company'],
    [{ salesperson: 'Sales Rep' }, 'Salesperson must match one staff member'],
    [{ salesperson: 'Duplicate Name' }, 'Salesperson must match one staff member'],
  ])('rejects invalid salesperson input on both writes (%j)', async (salesperson, error) => {
    if ('salesperson' in salesperson && salesperson.salesperson === 'Duplicate Name') {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.users).values(['Duplicate Name', 'DUPLICATE NAME'].map((fullName, index) => ({
          tenantId: TENANT_ID,
          email: `duplicates-${index}@vehicles.test`,
          passwordHash: 'h',
          fullName,
          role: 'manager' as const,
        })))
      })
    }
    const post = await createTestDrive(jsonReq(testDrivesUrl, { ...driveBody, ...salesperson }))
    expect(post.status).toBe(400)
    expect(await post.json()).toEqual({ error })

    const url = `${testDrivesUrl}/${TEST_DRIVE_ID}`
    const params = { params: Promise.resolve({ id: TEST_DRIVE_ID }) }
    const put = await updateTestDrive(jsonReq(url, salesperson, 'PUT'), params)
    expect(put.status).toBe(400)
    expect(await put.json()).toEqual({ error })
    const current = await getTestDrive(getReq(url), params)
    expect(await current.json()).toMatchObject({ salespersonId: SALES_REP_ID })
  })

  it('matches exact names case-insensitively and distinguishes omitted and cleared values', async () => {
    const post = await createTestDrive(jsonReq(testDrivesUrl, { ...driveBody, salesperson: 'sALES rEP ONE' }))
    expect(post.status).toBe(200)
    const drive = await post.json()
    expect(drive.salespersonId).toBe(SALES_REP_ID)

    const url = `${testDrivesUrl}/${drive.id}`
    const params = { params: Promise.resolve({ id: drive.id }) }
    const put = (body: unknown) => updateTestDrive(jsonReq(url, body, 'PUT'), params)
    expect(await (await put({ notes: 'Updated' })).json()).toMatchObject({ salespersonId: SALES_REP_ID })
    for (const clear of [{ salesperson: null }, { salesperson: '' }, { salespersonId: null }, { salespersonId: '' }]) {
      expect(await (await put(clear)).json()).toMatchObject({ salespersonId: null })
      expect(await (await put({ salespersonId: SALES_REP_ID })).json()).toMatchObject({ salespersonId: SALES_REP_ID })
    }
    expect(await (await put({ salesperson: 'sAlEs ReP oNe' })).json()).toMatchObject({ salespersonId: SALES_REP_ID })
  })

  it('rejects a trade-in model outside the make and converts a matching catalog pair', async () => {
    const tradeIn = await withoutTenant(async (tx) => {
      const [otherMake] = await tx.insert(schema.vehicleMakes).values({ name: 'Other Catalog Make' }).returning()
      await tx.insert(schema.vehicleModels).values({ makeId: otherMake.id, name: 'Other Catalog Model' })
      const [row] = await tx.insert(schema.tradeInVehicles).values({
        tenantId: TENANT_ID, make: 'tOyOtA', model: 'Other Catalog Model', status: 'accepted', year: 2023,
      }).returning()
      return row
    })
    const url = `http://localhost/api/trade-ins/${tradeIn.id}`
    const params = { params: Promise.resolve({ id: tradeIn.id }) }
    const convert = (fields = {}) => updateTradeIn(jsonReq(url, { status: 'added_to_inventory', ...fields }, 'PUT'), params)
    const invalid = await convert()
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toEqual({ error: 'Make/model not found in the catalog: tOyOtA / Other Catalog Model' })
    const unchanged = await withoutTenant((tx) => tx.query.tradeInVehicles.findFirst({
      where: eq(schema.tradeInVehicles.id, tradeIn.id),
    }))
    expect(unchanged).toMatchObject({ status: 'accepted', addedToInventoryId: null })

    const converted = await convert({ model: 'cOROLLA' })
    expect(converted.status).toBe(200)
    const body = await converted.json()
    expect(body.addedToInventoryId).toEqual(expect.any(String))
    const inventory = await withoutTenant((tx) => tx.query.vehicleInventory.findFirst({
      where: eq(schema.vehicleInventory.id, body.addedToInventoryId),
    }))
    expect(inventory).toMatchObject({ makeId, modelId })
    expect(await (await convert()).json()).toMatchObject({ addedToInventoryId: body.addedToInventoryId })
  })

  it('joins only same-tenant vehicles and salespeople even without the app role', async () => {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.vehicleImports).values([
        { tenantId: TENANT_ID, importNo: 'IM-LOCAL', vehicleInventoryId: VEHICLE_ID },
        { tenantId: TENANT_ID, importNo: 'IM-FOREIGN', vehicleInventoryId: FOREIGN_VEHICLE_ID },
      ])
      const [dealer] = await tx.insert(schema.dealers).values({
        tenantId: TENANT_ID, code: 'DEALER-ONE', name: 'Dealer One',
      }).returning()
      await tx.insert(schema.dealerAllocations).values([
        { tenantId: TENANT_ID, dealerId: dealer.id, vehicleInventoryId: VEHICLE_ID },
        { tenantId: TENANT_ID, dealerId: dealer.id, vehicleInventoryId: FOREIGN_VEHICLE_ID },
      ])
      await tx.update(schema.testDrives).set({ salespersonId: FOREIGN_USER_ID })
        .where(eq(schema.testDrives.id, TEST_DRIVE_ID))
    })

    delete process.env.DATABASE_APP_ROLE
    const imports = await listImports(getReq('http://localhost/api/vehicle-imports'))
    expect(imports.status).toBe(200)
    expect((await imports.json()).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ importNo: 'IM-LOCAL', make: 'Toyota', model: 'Corolla', stockNo: 'STK-000001', year: 2024 }),
      expect.objectContaining({ importNo: 'IM-FOREIGN', make: null, model: null, stockNo: null, year: null }),
    ]))

    const allocations = await listAllocations(getReq('http://localhost/api/dealer-allocations?all=true'))
    expect(allocations.status).toBe(200)
    expect(await allocations.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ vehicleInventoryId: VEHICLE_ID, vehicleInventory: expect.objectContaining({ make: 'Toyota', model: 'Corolla' }) }),
      expect.objectContaining({ vehicleInventoryId: FOREIGN_VEHICLE_ID, vehicleInventory: null }),
    ]))

    const drives = await listTestDrives(getReq(`${testDrivesUrl}?all=true`))
    expect(drives.status).toBe(200)
    expect(await drives.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: TEST_DRIVE_ID, salesperson: null }),
    ]))
    const detail = await getTestDrive(getReq(`${testDrivesUrl}/${TEST_DRIVE_ID}`), {
      params: Promise.resolve({ id: TEST_DRIVE_ID }),
    })
    expect(await detail.json()).toMatchObject({ salesperson: null })
  })
})
