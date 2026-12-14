/** @jest-environment node */

/**
 * The duplicate vehicle types of a company: the copy of the company and the
 * row of the system defaults describe one type. The list a user sees carries
 * one entry for them, and a vehicle of the copy of the company takes the
 * inspection template of the row of the system defaults.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import {
  IDS,
  companyActorA,
  createTenantReferenceFixture,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'

let fixture: TenantReferenceFixture
let testPool: TenantReferenceFixture['pool']

function getTestPool() {
  if (!testPool) throw new Error('The PGlite pool is not initialized yet')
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
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as listVehicleTypes } from '@/app/api/vehicle-types/route'
import { POST as createInspection } from '@/app/api/work-orders/[id]/inspections/route'
import * as schema from '@/lib/db/schema'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The copy of the company of the system type "System Sedan". */
const COMPANY_SEDAN = '0a000000-0000-4000-8000-000000000401'
const COMPANY_SEDAN_VEHICLE = '0a000000-0000-4000-8000-000000000402'
const COMPANY_SEDAN_ORDER = '0a000000-0000-4000-8000-000000000403'
/** The default template of the system type "System Sedan". */
const SYSTEM_SEDAN_TEMPLATE = '0a000000-0000-4000-8000-000000000404'
const SYSTEM_SEDAN_CATEGORY = '0a000000-0000-4000-8000-000000000405'
const SYSTEM_SEDAN_ITEM = '0a000000-0000-4000-8000-000000000406'
/** The default template of the copy of the company. */
const COMPANY_SEDAN_TEMPLATE = '0a000000-0000-4000-8000-000000000407'
const COMPANY_SEDAN_CATEGORY = '0a000000-0000-4000-8000-000000000408'
const COMPANY_SEDAN_ITEM = '0a000000-0000-4000-8000-000000000409'

function actAs(actor: { user: Record<string, unknown> } | null): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor ? actor.user.id : null)
}

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function orderParams(workOrderId: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: workOrderId }) }
}

/**
 * The copy of the company of the system type "System Sedan", a vehicle of
 * that copy, a work order of that vehicle and the default templates of both
 * types.
 */
async function seedDuplicateVehicleType(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.vehicleTypes).values({
      id: COMPANY_SEDAN,
      tenantId: IDS.tenantA,
      name: 'Sedan',
      bodyType: 'sedan',
      isSystemDefault: true,
      isActive: true,
    })
    await tx.insert(schema.vehicles).values({
      id: COMPANY_SEDAN_VEHICLE,
      tenantId: IDS.tenantA,
      customerId: IDS.customerA,
      vehicleTypeId: COMPANY_SEDAN,
      make: 'Toyota',
      model: 'Camry',
      year: 2022,
      licensePlate: 'ALPHA-SED',
      vin: 'VIN-ALPHA-SED1',
    })
    await tx.insert(schema.workOrders).values({
      id: COMPANY_SEDAN_ORDER,
      tenantId: IDS.tenantA,
      orderNo: 'WO-A-SED',
      customerId: IDS.customerA,
      vehicleId: COMPANY_SEDAN_VEHICLE,
      warehouseId: IDS.warehouseA1,
      branchId: IDS.branchA1,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
    await tx.insert(schema.inspectionTemplates).values({
      id: SYSTEM_SEDAN_TEMPLATE,
      tenantId: null,
      vehicleTypeId: IDS.vehicleTypeSystem,
      name: 'System Sedan Check In',
      inspectionType: 'check_in',
      isDefault: true,
      isActive: true,
    })
    await tx.insert(schema.inspectionCategories).values({
      id: SYSTEM_SEDAN_CATEGORY,
      tenantId: null,
      templateId: SYSTEM_SEDAN_TEMPLATE,
      name: 'System Exterior',
      sortOrder: 0,
    })
    await tx.insert(schema.inspectionChecklistItems).values({
      id: SYSTEM_SEDAN_ITEM,
      tenantId: null,
      categoryId: SYSTEM_SEDAN_CATEGORY,
      itemName: 'System Lights',
      isRequired: false,
      sortOrder: 0,
    })
  })
}

/** The default template the company binds to its own copy of the type. */
async function seedCompanyTemplate(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.inspectionTemplates).values({
      id: COMPANY_SEDAN_TEMPLATE,
      tenantId: IDS.tenantA,
      vehicleTypeId: COMPANY_SEDAN,
      name: 'Company Sedan Check In',
      inspectionType: 'check_in',
      isDefault: true,
      isActive: true,
    })
    await tx.insert(schema.inspectionCategories).values({
      id: COMPANY_SEDAN_CATEGORY,
      tenantId: IDS.tenantA,
      templateId: COMPANY_SEDAN_TEMPLATE,
      name: 'Company Exterior',
      sortOrder: 0,
    })
    await tx.insert(schema.inspectionChecklistItems).values({
      id: COMPANY_SEDAN_ITEM,
      tenantId: IDS.tenantA,
      categoryId: COMPANY_SEDAN_CATEGORY,
      itemName: 'Company Lights',
      isRequired: false,
      sortOrder: 0,
    })
  })
}

async function storedTemplateOf(workOrderId: string): Promise<string | null> {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({ templateId: schema.vehicleInspections.templateId })
      .from(schema.vehicleInspections)
      .where(eq(schema.vehicleInspections.workOrderId, workOrderId))
    return rows.length > 0 ? rows[0].templateId : null
  })
}

async function storedResponseCount(): Promise<number> {
  return withoutTenant(async (tx) => {
    const rows = await tx.select({ id: schema.inspectionResponses.id }).from(schema.inspectionResponses)
    return rows.length
  })
}

describe('the duplicate vehicle types of a company', () => {
  beforeAll(async () => {
    fixture = await createTenantReferenceFixture()
    testPool = fixture.pool
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (fixture) await fixture.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    await fixture.reseed()
    actAs(companyActorA())
  })

  it('lists one entry for the copy of the company and the row of the system defaults', async () => {
    await seedDuplicateVehicleType()

    const response = await listVehicleTypes(
      new NextRequest('http://localhost/api/vehicle-types'),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as Array<{ id: string; name: string }>
    const sedans = body.filter((entry) => entry.id === COMPANY_SEDAN || entry.id === IDS.vehicleTypeSystem)
    expect(sedans).toHaveLength(1)
    expect(sedans[0].id).toBe(COMPANY_SEDAN)
    expect(sedans[0].name).toBe('Sedan')
  })

  it('gives the inspection of a vehicle of the copy of the company the template of the system type', async () => {
    await seedDuplicateVehicleType()

    const response = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + COMPANY_SEDAN_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(COMPANY_SEDAN_ORDER),
    )

    expect(response.status).toBe(200)
    expect(await storedTemplateOf(COMPANY_SEDAN_ORDER)).toBe(SYSTEM_SEDAN_TEMPLATE)
    // The checklist of the template of the system type is copied.
    expect(await storedResponseCount()).toBe(1)
  })

  it('keeps the template of the type of the vehicle when the company has one', async () => {
    await seedDuplicateVehicleType()
    // The company binds its own default template to its own copy of the type.
    await seedCompanyTemplate()

    const response = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + COMPANY_SEDAN_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(COMPANY_SEDAN_ORDER),
    )

    expect(response.status).toBe(200)
    expect(await storedTemplateOf(COMPANY_SEDAN_ORDER)).toBe(COMPANY_SEDAN_TEMPLATE)
  })
})
