/** @jest-environment node */

/**
 * The default inspection template of a vehicle (review round 1, P1-1 and
 * P2-1).
 *
 * - The name of a type is its identity: the copy of a company and the row of
 *   the system defaults that carry the same name are one type, the list a
 *   user sees carries one entry for them, and a vehicle of the copy of the
 *   company takes the inspection template of the row of the system defaults.
 * - Two types of the same company are two types: a vehicle of a "Compact SUV"
 *   never takes the template of a "Full-size SUV".
 * - A vehicle that carries no type at all takes the template that names no
 *   vehicle type, so its checklist is never empty because of a missing type.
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

/** The row of the system defaults named "Sedan". */
const SYSTEM_SEDAN_TYPE = '0a000000-0000-4000-8000-000000000400'
/** The copy of the company of that row. */
const COMPANY_SEDAN = '0a000000-0000-4000-8000-000000000401'
const COMPANY_SEDAN_VEHICLE = '0a000000-0000-4000-8000-000000000402'
const COMPANY_SEDAN_ORDER = '0a000000-0000-4000-8000-000000000403'
/** The default template of the row of the system defaults. */
const SYSTEM_SEDAN_TEMPLATE = '0a000000-0000-4000-8000-000000000404'
const SYSTEM_SEDAN_CATEGORY = '0a000000-0000-4000-8000-000000000405'
const SYSTEM_SEDAN_ITEM = '0a000000-0000-4000-8000-000000000406'
/** The default template of the copy of the company. */
const COMPANY_SEDAN_TEMPLATE = '0a000000-0000-4000-8000-000000000407'
const COMPANY_SEDAN_CATEGORY = '0a000000-0000-4000-8000-000000000408'
const COMPANY_SEDAN_ITEM = '0a000000-0000-4000-8000-000000000409'

/** The two types of the company that share a body type. */
const COMPANY_COMPACT_SUV = '0a000000-0000-4000-8000-000000000411'
const COMPANY_FULL_SUV = '0a000000-0000-4000-8000-000000000412'
const COMPACT_SUV_VEHICLE = '0a000000-0000-4000-8000-000000000413'
const FULL_SUV_VEHICLE = '0a000000-0000-4000-8000-000000000414'
const COMPACT_SUV_ORDER = '0a000000-0000-4000-8000-000000000415'
const FULL_SUV_ORDER = '0a000000-0000-4000-8000-000000000416'
const COMPACT_SUV_TEMPLATE = '0a000000-0000-4000-8000-000000000417'
const FULL_SUV_TEMPLATE = '0a000000-0000-4000-8000-000000000418'

/** A vehicle that carries no type at all. */
const TYPELESS_VEHICLE = '0a000000-0000-4000-8000-000000000421'
const TYPELESS_ORDER = '0a000000-0000-4000-8000-000000000422'
/** The template that names no vehicle type, of the company and of the system. */
const TYPELESS_COMPANY_TEMPLATE = '0a000000-0000-4000-8000-000000000423'
const TYPELESS_SHARED_TEMPLATE = '0a000000-0000-4000-8000-000000000424'
const TYPELESS_COMPANY_CATEGORY = '0a000000-0000-4000-8000-000000000425'
const TYPELESS_COMPANY_ITEM = '0a000000-0000-4000-8000-000000000426'
const TYPELESS_SHARED_CATEGORY = '0a000000-0000-4000-8000-000000000427'
const TYPELESS_SHARED_ITEM = '0a000000-0000-4000-8000-000000000428'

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
 * The row of the system defaults named "Sedan", the copy of the company of
 * that row, a vehicle of that copy, a work order of that vehicle and the
 * default template of the row of the system defaults.
 */
async function seedDuplicateVehicleType(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.vehicleTypes).values({
      id: SYSTEM_SEDAN_TYPE,
      tenantId: null,
      name: 'Sedan',
      bodyType: 'sedan',
      isSystemDefault: true,
      isActive: true,
    })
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
      vehicleTypeId: SYSTEM_SEDAN_TYPE,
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

/**
 * Two types of the company that share a body type, a vehicle of each of
 * them, a work order of each of them and the default template of each type.
 */
async function seedTwoCompanySuvTypes(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.vehicleTypes).values([
      {
        id: COMPANY_COMPACT_SUV,
        tenantId: IDS.tenantA,
        name: 'Compact SUV',
        bodyType: 'suv',
        isActive: true,
      },
      {
        id: COMPANY_FULL_SUV,
        tenantId: IDS.tenantA,
        name: 'Full-size SUV',
        bodyType: 'suv',
        isActive: true,
      },
    ])
    await tx.insert(schema.vehicles).values([
      {
        id: COMPACT_SUV_VEHICLE,
        tenantId: IDS.tenantA,
        customerId: IDS.customerA,
        vehicleTypeId: COMPANY_COMPACT_SUV,
        make: 'Toyota',
        model: 'RAV4',
        year: 2022,
        licensePlate: 'ALPHA-CMP',
        vin: 'VIN-ALPHA-CMP1',
      },
      {
        id: FULL_SUV_VEHICLE,
        tenantId: IDS.tenantA,
        customerId: IDS.customerA,
        vehicleTypeId: COMPANY_FULL_SUV,
        make: 'Toyota',
        model: 'Land Cruiser',
        year: 2022,
        licensePlate: 'ALPHA-FUL',
        vin: 'VIN-ALPHA-FUL1',
      },
    ])
    await tx.insert(schema.workOrders).values([
      {
        id: COMPACT_SUV_ORDER,
        tenantId: IDS.tenantA,
        orderNo: 'WO-A-CMP',
        customerId: IDS.customerA,
        vehicleId: COMPACT_SUV_VEHICLE,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
      },
      {
        id: FULL_SUV_ORDER,
        tenantId: IDS.tenantA,
        orderNo: 'WO-A-FUL',
        customerId: IDS.customerA,
        vehicleId: FULL_SUV_VEHICLE,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
      },
    ])
    await tx.insert(schema.inspectionTemplates).values([
      {
        id: COMPACT_SUV_TEMPLATE,
        tenantId: IDS.tenantA,
        vehicleTypeId: COMPANY_COMPACT_SUV,
        name: 'Compact SUV Check In',
        inspectionType: 'check_in',
        isDefault: true,
        isActive: true,
      },
      {
        id: FULL_SUV_TEMPLATE,
        tenantId: IDS.tenantA,
        vehicleTypeId: COMPANY_FULL_SUV,
        name: 'Full-size SUV Check In',
        inspectionType: 'check_in',
        isDefault: true,
        isActive: true,
      },
    ])
  })
}

/** A vehicle that carries no type, and a work order of that vehicle. */
async function seedTypelessVehicle(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.vehicles).values({
      id: TYPELESS_VEHICLE,
      tenantId: IDS.tenantA,
      customerId: IDS.customerA,
      vehicleTypeId: null,
      make: 'Toyota',
      model: 'Hiace',
      year: 2020,
      licensePlate: 'ALPHA-TYP',
      vin: 'VIN-ALPHA-TYP1',
    })
    await tx.insert(schema.workOrders).values({
      id: TYPELESS_ORDER,
      tenantId: IDS.tenantA,
      orderNo: 'WO-A-TYP',
      customerId: IDS.customerA,
      vehicleId: TYPELESS_VEHICLE,
      warehouseId: IDS.warehouseA1,
      branchId: IDS.branchA1,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
  })
}

/** The template that names no vehicle type, with a category and an item. */
async function seedTypelessTemplate(options: {
  tenantId: string | null
  templateId: string
  categoryId: string
  itemId: string
}): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.inspectionTemplates).values({
      id: options.templateId,
      tenantId: options.tenantId,
      vehicleTypeId: null,
      name: 'General Check In',
      inspectionType: 'check_in',
      isDefault: true,
      isActive: true,
    })
    await tx.insert(schema.inspectionCategories).values({
      id: options.categoryId,
      tenantId: null,
      templateId: options.templateId,
      name: 'General Exterior',
      sortOrder: 0,
    })
    await tx.insert(schema.inspectionChecklistItems).values({
      id: options.itemId,
      tenantId: null,
      categoryId: options.categoryId,
      itemName: 'General Lights',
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

describe('the duplicate vehicle types of a company', () => {
  it('lists one entry for the copy of the company and the row of the system defaults', async () => {
    await seedDuplicateVehicleType()

    const response = await listVehicleTypes(
      new NextRequest('http://localhost/api/vehicle-types'),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as Array<{ id: string; name: string }>
    const sedans = body.filter(
      (entry) => entry.id === COMPANY_SEDAN || entry.id === SYSTEM_SEDAN_TYPE,
    )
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

  it('accepts the template of the system type when it is picked by hand', async () => {
    // Review round 2, P2: the copy of the company and the row of the system
    // defaults are one type, so the template of the system type applies to the
    // vehicle of the copy and may be picked by hand.
    await seedDuplicateVehicleType()
    await seedCompanyTemplate()

    const response = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + COMPANY_SEDAN_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in', templateId: SYSTEM_SEDAN_TEMPLATE },
      ),
      orderParams(COMPANY_SEDAN_ORDER),
    )

    expect(response.status).toBe(200)
    expect(await storedTemplateOf(COMPANY_SEDAN_ORDER)).toBe(SYSTEM_SEDAN_TEMPLATE)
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

describe('the two types of a company that share a body type', () => {
  it('shows both types on the screen', async () => {
    await seedTwoCompanySuvTypes()

    const response = await listVehicleTypes(
      new NextRequest('http://localhost/api/vehicle-types'),
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as Array<{ id: string }>
    const suvs = body.filter((entry) => entry.id === COMPANY_COMPACT_SUV || entry.id === COMPANY_FULL_SUV)
    expect(suvs).toHaveLength(2)
  })

  it('gives the vehicle of each type the template of its own type', async () => {
    await seedTwoCompanySuvTypes()

    const compact = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + COMPACT_SUV_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(COMPACT_SUV_ORDER),
    )
    const full = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + FULL_SUV_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(FULL_SUV_ORDER),
    )

    expect(compact.status).toBe(200)
    expect(full.status).toBe(200)
    expect(await storedTemplateOf(COMPACT_SUV_ORDER)).toBe(COMPACT_SUV_TEMPLATE)
    expect(await storedTemplateOf(FULL_SUV_ORDER)).toBe(FULL_SUV_TEMPLATE)
  })
})

describe('the vehicle that carries no type', () => {
  it('takes the template of the company that names no vehicle type', async () => {
    await seedTypelessVehicle()
    await seedTypelessTemplate({
      tenantId: IDS.tenantA,
      templateId: TYPELESS_COMPANY_TEMPLATE,
      categoryId: TYPELESS_COMPANY_CATEGORY,
      itemId: TYPELESS_COMPANY_ITEM,
    })

    const response = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + TYPELESS_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(TYPELESS_ORDER),
    )

    expect(response.status).toBe(200)
    expect(await storedTemplateOf(TYPELESS_ORDER)).toBe(TYPELESS_COMPANY_TEMPLATE)
    // The checklist of the template is copied.
    expect(await storedResponseCount()).toBe(1)
  })

  it('takes the shared template that names no vehicle type', async () => {
    await seedTypelessVehicle()
    await seedTypelessTemplate({
      tenantId: null,
      templateId: TYPELESS_SHARED_TEMPLATE,
      categoryId: TYPELESS_SHARED_CATEGORY,
      itemId: TYPELESS_SHARED_ITEM,
    })

    const response = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + TYPELESS_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(TYPELESS_ORDER),
    )

    expect(response.status).toBe(200)
    expect(await storedTemplateOf(TYPELESS_ORDER)).toBe(TYPELESS_SHARED_TEMPLATE)
    expect(await storedResponseCount()).toBe(1)
  })

  it('prefers the template of the company over the shared one', async () => {
    await seedTypelessVehicle()
    await seedTypelessTemplate({
      tenantId: null,
      templateId: TYPELESS_SHARED_TEMPLATE,
      categoryId: TYPELESS_SHARED_CATEGORY,
      itemId: TYPELESS_SHARED_ITEM,
    })
    await seedTypelessTemplate({
      tenantId: IDS.tenantA,
      templateId: TYPELESS_COMPANY_TEMPLATE,
      categoryId: TYPELESS_COMPANY_CATEGORY,
      itemId: TYPELESS_COMPANY_ITEM,
    })

    const response = await createInspection(
      jsonRequest(
        'http://localhost/api/work-orders/' + TYPELESS_ORDER + '/inspections',
        'POST',
        { inspectionType: 'check_in' },
      ),
      orderParams(TYPELESS_ORDER),
    )

    expect(response.status).toBe(200)
    expect(await storedTemplateOf(TYPELESS_ORDER)).toBe(TYPELESS_COMPANY_TEMPLATE)
  })
})
