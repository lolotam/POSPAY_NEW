/** @jest-environment node */

/**
 * WSR-012 regression and acceptance evidence of spec 007, slice 1, for the
 * appointment routes.
 *
 * The suite runs against two tenants on migrated PGlite storage, through the
 * real tenant transaction and the real scope loader. It asserts the public
 * refusal contract of the specification and nothing else:
 *
 *   - an unavailable reference (a missing id, the id of another tenant, an id
 *     outside the branch scope of the actor, or a child of the wrong parent)
 *     is refused with HTTP 400 and the body `{"error":"Validation failed"}`,
 *     or the negotiated representation of that body;
 *   - the refusal names no record, no owner, no branch and no constraint;
 *   - a refused operation writes nothing and notifies nobody.
 *
 * The routes under test are the current, unchanged ones, so every refusal
 * below is the failing-first evidence of the checkpoint.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  branchActorA,
  sessionOf,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import {
  EXPECTED_LEGACY_BODY,
  EXPECTED_V1_BODY,
  contractHeaders,
  expectedBody,
  readRaw,
  sameHeaders,
  variesByContract,
  withoutRequestId,
  type ContractMode,
  type RawResponse,
} from '@/lib/db/test-support/tenant-reference-equivalence'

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
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import * as schema from '@/lib/db/schema'
import { POST as createAppointment } from '@/app/api/appointments/route'
import { PUT as updateAppointment, DELETE as deleteAppointment } from '@/app/api/appointments/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockTriggerNotification = triggerNotification as jest.Mock

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The statements the database received, to read the locks a route takes. */
let recordedStatements: string[] = []

let recording = false

function recordStatements(): void {
  // The wrapper reads the current array, so it is installed once: a second
  // wrapper would record every statement twice.
  if (recording) return
  recording = true
  const target = fixture.pglite as unknown as { query: (...args: unknown[]) => Promise<unknown> }
  const original = target.query.bind(target)
  target.query = (...args: unknown[]) => {
    recordedStatements.push(String(args[0]))
    return original(...args)
  }
}

/** The recorded statements that read one table. */
function readsOf(table: string): string[] {
  return recordedStatements.filter((text) => text.includes(`from "${table}"`))
}

/**
 * Every read of the table takes the final lock of the rows the handler writes:
 * no statement of the transaction may still hold the weaker share lock a later
 * write would have to upgrade.
 */
function expectLockedForUpdate(table: string): void {
  const reads = readsOf(table)
  expect(reads.length).toBeGreaterThan(0)
  expect(reads.some((text) => /\bfor update\b/.test(text))).toBe(true)
  expect(reads.some((text) => /\bfor share\b/.test(text))).toBe(false)
}

/** At least one read of the table takes the final lock. */
function expectSomeLockedForUpdate(table: string): void {
  const reads = readsOf(table)
  expect(reads.length).toBeGreaterThan(0)
  expect(reads.some((text) => /\bfor update\b/.test(text))).toBe(true)
}

/**
 * The rows this suite needs and the shared fixture does not carry.
 *
 * They are inserted directly, as the privileged owner of the database, because
 * they describe the state a previous, unguarded write would have left behind:
 * a row that carries a reference of another tenant, or a child that hangs on
 * the parent of another tenant.
 */
const LOCAL = {
  /** An appointment of tenant A whose stored customer is the customer of tenant B. */
  appointmentForeignCustomer: '0c000000-0000-4000-8000-000000000001',
  /** An appointment of tenant A whose stored vehicle is the vehicle of tenant B. */
  appointmentForeignVehicle: '0c000000-0000-4000-8000-000000000002',
  /** An appointment of tenant A whose stored service type is the service type of tenant B. */
  appointmentForeignServiceType: '0c000000-0000-4000-8000-000000000003',
  /** An appointment of tenant A whose linked work order is the work order of tenant B. */
  appointmentForeignWorkOrder: '0c000000-0000-4000-8000-000000000004',
  /** An appointment of tenant A that belongs to the branch A2. */
  appointmentBranchA2: '0c000000-0000-4000-8000-000000000005',
  /** A recurring child of tenant A. */
  childOfTenantA: '0c000000-0000-4000-8000-000000000006',
  /** A recurring child of tenant B that hangs on the parent of tenant A. */
  childOfTenantB: '0c000000-0000-4000-8000-000000000007',
  /** A second customer of tenant A. */
  customerOfTenantA: '0c000000-0000-4000-8000-000000000008',
  /** A vehicle of tenant A that belongs to the second customer of tenant A. */
  vehicleOfCustomerOfTenantA: '0c000000-0000-4000-8000-000000000009',
  /** A person of tenant A whose scope is the branch A2. */
  userScopedToBranchA2: '0c000000-0000-4000-8000-00000000000a',
  /** The grant of the person whose scope is the branch A2. */
  scopeOfBranchA2: '0c000000-0000-4000-8000-00000000000b',
} as const

/** A date far enough ahead for the scheduling rules of the route. */
function futureDate(daysAhead = 30): string {
  const date = new Date()
  date.setDate(date.getDate() + daysAhead)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function actAs(actor: { user: Record<string, unknown> }): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor.user.id)
}

/** The actor of tenant A whose scope is the branch A2. */
function actorScopedToBranchA2(): { user: Record<string, unknown> } {
  return sessionOf({
    userId: LOCAL.userScopedToBranchA2,
    tenantId: IDS.tenantA,
    role: 'manager',
    name: 'Alpha A2 Advisor',
    slug: 'alpha-garage',
  })
}

function createRequest(body: Record<string, unknown>, mode: ContractMode = 'absent'): NextRequest {
  return new NextRequest('http://localhost/api/appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
    body: JSON.stringify(body),
  })
}

function updateRequest(
  id: string,
  body: Record<string, unknown>,
  mode: ContractMode = 'absent',
): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest(`http://localhost/api/appointments/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  ]
}

function deleteRequest(id: string): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest(`http://localhost/api/appointments/${id}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id }) },
  ]
}

/** A create whose every reference belongs to tenant A. */
function authorizedCreate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    customerId: IDS.customerA,
    vehicleId: IDS.vehicleA,
    serviceTypeId: IDS.serviceTypeA,
    scheduledDate: futureDate(),
    scheduledTime: '09:00',
    durationMinutes: 60,
    ...overrides,
  }
}

/** The public refusal of an unavailable reference, byte for byte. */
function expectRefusal(raw: RawResponse, mode: ContractMode = 'absent'): void {
  expect(raw.status).toBe(400)
  expect(raw.body).toBe(expectedBody(mode))
  expect(variesByContract(raw.vary)).toBe(true)
}

/**
 * The foreign row of an equivalence really exists.
 *
 * The comparison of a missing reference and a foreign reference only proves
 * something when the foreign identifier names a row of another tenant: two
 * identifiers that name no row would be refused for the same reason whatever
 * the validator does, and the comparison would prove nothing.
 */
async function expectForeignCustomerExists(): Promise<void> {
  const rows = await withoutTenant((tx) =>
    tx
      .select({ id: schema.customers.id, tenantId: schema.customers.tenantId })
      .from(schema.customers)
      .where(eq(schema.customers.id, IDS.customerB)),
  )
  expect(rows).toEqual([{ id: IDS.customerB, tenantId: IDS.tenantB }])
}

/** The foreign stock location of an equivalence really exists. */
async function expectForeignWarehouseExists(): Promise<void> {
  const rows = await withoutTenant((tx) =>
    tx
      .select({ id: schema.warehouses.id, tenantId: schema.warehouses.tenantId })
      .from(schema.warehouses)
      .where(eq(schema.warehouses.id, IDS.warehouseB1)),
  )
  expect(rows).toEqual([{ id: IDS.warehouseB1, tenantId: IDS.tenantB }])
}

interface AppointmentRow {
  id: string
  tenantId: string
  customerId: string | null
  vehicleId: string | null
  serviceTypeId: string | null
  branchId: string
  status: string
  workOrderId: string | null
  parentAppointmentId: string | null
}

interface WorkOrderRow {
  id: string
  tenantId: string
  customerId: string | null
  vehicleId: string | null
  warehouseId: string | null
  branchId: string
  orderNo: string
}

async function appointmentRows(): Promise<AppointmentRow[]> {
  return withoutTenant((tx) =>
    tx
      .select({
        id: schema.appointments.id,
        tenantId: schema.appointments.tenantId,
        customerId: schema.appointments.customerId,
        vehicleId: schema.appointments.vehicleId,
        serviceTypeId: schema.appointments.serviceTypeId,
        branchId: schema.appointments.branchId,
        status: schema.appointments.status,
        workOrderId: schema.appointments.workOrderId,
        parentAppointmentId: schema.appointments.parentAppointmentId,
      })
      .from(schema.appointments),
  )
}

async function workOrderRows(): Promise<WorkOrderRow[]> {
  return withoutTenant((tx) =>
    tx
      .select({
        id: schema.workOrders.id,
        tenantId: schema.workOrders.tenantId,
        customerId: schema.workOrders.customerId,
        vehicleId: schema.workOrders.vehicleId,
        warehouseId: schema.workOrders.warehouseId,
        branchId: schema.workOrders.branchId,
        orderNo: schema.workOrders.orderNo,
      })
      .from(schema.workOrders),
  )
}

interface BusinessState {
  appointments: number
  workOrders: number
  workOrderServices: number
  counters: number
}

async function businessState(): Promise<BusinessState> {
  return withoutTenant(async (tx) => {
    const [appointments, workOrders, services, counters] = await Promise.all([
      tx.select({ id: schema.appointments.id }).from(schema.appointments),
      tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
      tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
      // document_counters carries a composite key and no id column.
      tx.select({ series: schema.documentCounters.series }).from(schema.documentCounters),
    ])
    return {
      appointments: appointments.length,
      workOrders: workOrders.length,
      workOrderServices: services.length,
      counters: counters.length,
    }
  })
}

async function counterValues(): Promise<string[]> {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({
        tenantId: schema.documentCounters.tenantId,
        series: schema.documentCounters.series,
        lastValue: schema.documentCounters.lastValue,
      })
      .from(schema.documentCounters)
    return rows.map((row) => `${row.tenantId}:${row.series}=${row.lastValue}`)
  })
}

async function seed(sql: string): Promise<void> {
  await fixture.pglite.exec(sql)
}

/** An appointment of tenant A whose stored customer is the customer of tenant B. */
async function seedAppointmentWithForeignCustomer(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id)
     VALUES ('${LOCAL.appointmentForeignCustomer}', '${IDS.tenantA}', '${IDS.customerB}', '${IDS.vehicleA}', '${IDS.serviceTypeA}', '${futureDate()}', '09:00', 'scheduled', '${IDS.branchA1}');`,
  )
}

/** An appointment of tenant A whose stored vehicle is the vehicle of tenant B. */
async function seedAppointmentWithForeignVehicle(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id)
     VALUES ('${LOCAL.appointmentForeignVehicle}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleB}', '${IDS.serviceTypeA}', '${futureDate()}', '09:00', 'scheduled', '${IDS.branchA1}');`,
  )
}

/** An appointment of tenant A whose stored service type is the service type of tenant B. */
async function seedAppointmentWithForeignServiceType(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id)
     VALUES ('${LOCAL.appointmentForeignServiceType}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.serviceTypeB}', '${futureDate()}', '09:00', 'scheduled', '${IDS.branchA1}');`,
  )
}

/** An appointment of tenant A whose linked work order is the work order of tenant B. */
async function seedAppointmentWithForeignWorkOrder(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id, work_order_id)
     VALUES ('${LOCAL.appointmentForeignWorkOrder}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.serviceTypeA}', '${futureDate()}', '09:00', 'scheduled', '${IDS.branchA1}', '${IDS.workOrderB}');`,
  )
}

/** An appointment of tenant A that belongs to the branch A2. */
async function seedAppointmentInBranchA2(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id)
     VALUES ('${LOCAL.appointmentBranchA2}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.serviceTypeA}', '${futureDate()}', '09:00', 'scheduled', '${IDS.branchA2}');`,
  )
}

/** A recurring child of tenant A that hangs on the appointment of tenant A. */
async function seedChildOfTenantA(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id, parent_appointment_id)
     VALUES ('${LOCAL.childOfTenantA}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.serviceTypeA}', '${futureDate(45)}', '09:00', 'scheduled', '${IDS.branchA1}', '${IDS.appointmentA}');`,
  )
}

/** A recurring child of tenant B that hangs on the appointment of tenant A. */
async function seedChildOfTenantB(): Promise<void> {
  await seed(
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id, parent_appointment_id)
     VALUES ('${LOCAL.childOfTenantB}', '${IDS.tenantB}', '${IDS.customerB}', '${IDS.vehicleB}', '${IDS.serviceTypeB}', '${futureDate(45)}', '09:00', 'scheduled', '${IDS.branchB1}', '${IDS.appointmentA}');`,
  )
}

/** A second customer of tenant A and the vehicle that belongs to it. */
async function seedCustomerAndVehicleOfTenantA(): Promise<void> {
  await seed(
    `INSERT INTO customers (id, tenant_id, name) VALUES ('${LOCAL.customerOfTenantA}', '${IDS.tenantA}', 'Alpha Second Driver');`,
  )
  await seed(
    `INSERT INTO vehicles (id, tenant_id, customer_id, make, model, year, license_plate, vin)
     VALUES ('${LOCAL.vehicleOfCustomerOfTenantA}', '${IDS.tenantA}', '${LOCAL.customerOfTenantA}', 'Toyota', 'Hilux', 2023, 'ALPHA-2', 'VIN-ALPHA-0002');`,
  )
}

/** A person of tenant A whose scope is the branch A2. */
async function seedUserScopedToBranchA2(): Promise<void> {
  await seed(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, is_active, access_mode)
     VALUES ('${LOCAL.userScopedToBranchA2}', '${IDS.tenantA}', 'a2-advisor@alpha.test', 'hash', 'Alpha A2 Advisor', 'manager', true, 'scoped');`,
  )
  await seed(
    `INSERT INTO user_scopes (id, tenant_id, user_id, branch_id)
     VALUES ('${LOCAL.scopeOfBranchA2}', '${IDS.tenantA}', '${LOCAL.userScopedToBranchA2}', '${IDS.branchA2}');`,
  )
}

describe('spec 007 slice 1: appointment writes (WSR-012)', () => {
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
  })

  describe('POST /api/appointments: authorized behavior is preserved', () => {
    it('creates an appointment with authorized references and persists it', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate()))
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const state = await businessState()
      expect(state.appointments).toBe(before.appointments + 1)

      const created = (await appointmentRows()).filter(
        (row) => row.tenantId === IDS.tenantA && row.id !== IDS.appointmentA,
      )
      expect(created).toHaveLength(1)
      expect(created[0].tenantId).toBe(IDS.tenantA)
      expect(created[0].customerId).toBe(IDS.customerA)
      expect(created[0].vehicleId).toBe(IDS.vehicleA)
      expect(created[0].serviceTypeId).toBe(IDS.serviceTypeA)
      expect(created[0].branchId).toBe(IDS.branchA1)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('creates the recurring children of a series in the same tenant and branch', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(
        createRequest(
          authorizedCreate({
            recurrencePattern: 'weekly',
            recurrenceEndDate: futureDate(45),
          }),
        ),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const state = await businessState()
      expect(state.appointments).toBe(before.appointments + 3)

      const rows = await appointmentRows()
      const series = rows.filter((row) => row.tenantId === IDS.tenantA && row.id !== IDS.appointmentA)
      expect(series).toHaveLength(3)
      for (const row of series) {
        expect(row.branchId).toBe(IDS.branchA1)
        expect(row.customerId).toBe(IDS.customerA)
        expect(row.vehicleId).toBe(IDS.vehicleA)
        expect(row.serviceTypeId).toBe(IDS.serviceTypeA)
      }
      const parent = series.find((row) => row.parentAppointmentId === null)
      expect(parent).toBeDefined()
      for (const child of series.filter((row) => row.parentAppointmentId !== null)) {
        expect(child.parentAppointmentId).toBe(parent?.id)
      }
    })

    it('creates the appointment in the default branch for a branch actor', async () => {
      actAs(branchActorA())
      const response = await createAppointment(createRequest(authorizedCreate()))
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const created = (await appointmentRows()).filter(
        (row) => row.tenantId === IDS.tenantA && row.id !== IDS.appointmentA,
      )
      expect(created).toHaveLength(1)
      expect(created[0].branchId).toBe(IDS.branchA1)
    })
  })

  describe('POST /api/appointments: an unavailable reference is refused', () => {
    it('refuses a customer that does not exist and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate({ customerId: IDS.missing })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the customer of another tenant and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate({ customerId: IDS.customerB })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a vehicle that does not exist and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate({ vehicleId: IDS.missing })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the vehicle of another tenant and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate({ vehicleId: IDS.vehicleB })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a service type that does not exist and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate({ serviceTypeId: IDS.missing })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the service type of another tenant and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate({ serviceTypeId: IDS.serviceTypeB })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a mixed submission without a partial write', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(
        createRequest(authorizedCreate({ vehicleId: IDS.vehicleB, serviceTypeId: IDS.serviceTypeA })),
      )
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('never lets a client acknowledgement waive the ownership of a reference', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(
        createRequest(authorizedCreate({ customerId: IDS.customerB, confirmCustomerMismatch: true })),
      )
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('names no record, owner or constraint in the refusal', async () => {
      actAs(companyActorA())
      const response = await createAppointment(createRequest(authorizedCreate({ customerId: IDS.customerB })))
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(raw.body).not.toContain(IDS.customerB)
      expect(raw.body).not.toContain(IDS.tenantB)
      expect(raw.body).not.toContain('Beta Driver')
      expect(raw.body).not.toContain('customer')
      expect(raw.body).not.toContain('vehicle')
      expect(raw.body).not.toContain('branch')
      expect(raw.body).not.toContain('tenant')
    })

    it('refuses the appointment of a branch outside the scope of the actor', async () => {
      await seedUserScopedToBranchA2()
      actAs(actorScopedToBranchA2())
      const before = await businessState()
      const response = await createAppointment(createRequest(authorizedCreate()))
      const raw = await readRaw(response)

      // The operation itself is outside the branch of the person, so the
      // established refusal of the route applies: a 403 of the scope, or the
      // 404 of a hidden row.
      expect([403, 404]).toContain(raw.status)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/appointments: the owner of a vehicle', () => {
    it('keeps the confirmation behavior of an authorized customer and vehicle mismatch', async () => {
      await seedCustomerAndVehicleOfTenantA()
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(
        createRequest(authorizedCreate({ vehicleId: LOCAL.vehicleOfCustomerOfTenantA })),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(409)
      expect(raw.body).toContain('CUSTOMER_VEHICLE_MISMATCH')
      expect(raw.body).toContain('Alpha Second Driver')
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('creates the appointment of an acknowledged mismatch', async () => {
      await seedCustomerAndVehicleOfTenantA()
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(
        createRequest(
          authorizedCreate({
            vehicleId: LOCAL.vehicleOfCustomerOfTenantA,
            confirmCustomerMismatch: true,
          }),
        ),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)
      expect((await businessState()).appointments).toBe(before.appointments + 1)
    })

    it('discloses no owner of a vehicle of another tenant', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createAppointment(
        createRequest(authorizedCreate({ vehicleId: IDS.vehicleB })),
      )
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(raw.body).not.toContain('Beta Driver')
      expect(raw.body).not.toContain(IDS.customerB)
      expect(raw.body).not.toContain(IDS.vehicleB)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('PUT /api/appointments/[id]: authorized behavior is preserved', () => {
    it('updates an appointment with authorized references', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.appointmentA, {
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        serviceTypeId: IDS.serviceTypeA,
        notes: 'Brakes inspected',
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.customerId).toBe(IDS.customerA)
      expect(stored?.vehicleId).toBe(IDS.vehicleA)
      expect(stored?.serviceTypeId).toBe(IDS.serviceTypeA)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('links an authorized work order of the same branch', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.appointmentA, { workOrderId: IDS.workOrderA1 })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.workOrderId).toBe(IDS.workOrderA1)
    })

    it('keeps an unrelated edit possible when no reference is resubmitted', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.appointmentA, { notes: 'Customer called' })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)
    })
  })

  describe('PUT /api/appointments/[id]: an unavailable reference is refused', () => {
    it('refuses a customer that does not exist and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { customerId: IDS.missing })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.customerId).toBe(IDS.customerA)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the customer of another tenant and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { customerId: IDS.customerB })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.customerId).toBe(IDS.customerA)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a vehicle that does not exist and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { vehicleId: IDS.missing })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.vehicleId).toBe(IDS.vehicleA)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the vehicle of another tenant and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { vehicleId: IDS.vehicleB })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.vehicleId).toBe(IDS.vehicleA)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a service type that does not exist and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { serviceTypeId: IDS.missing })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.serviceTypeId).toBe(IDS.serviceTypeA)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the service type of another tenant and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { serviceTypeId: IDS.serviceTypeB })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.serviceTypeId).toBe(IDS.serviceTypeA)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the work order of another tenant and keeps the appointment unlinked', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { workOrderId: IDS.workOrderB })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.workOrderId).toBeNull()
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the work order of another branch of the same tenant and keeps the appointment unlinked', async () => {
      actAs(branchActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { workOrderId: IDS.workOrderA2 })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.workOrderId).toBeNull()
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the warehouse of another tenant', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { warehouseId: IDS.warehouseB1 })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the linked work order of another tenant when its state is consulted', async () => {
      await seedAppointmentWithForeignWorkOrder()
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.appointmentForeignWorkOrder, {
        notes: 'Customer called',
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('PUT /api/appointments/[id]: the conversion into a work order', () => {
    it('converts an appointment into a work order of the same branch', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, { createWorkOrder: true })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const state = await businessState()
      expect(state.workOrders).toBe(before.workOrders + 1)

      const created = (await workOrderRows()).filter((row) => row.id !== IDS.workOrderA1 && row.id !== IDS.workOrderA2 && row.id !== IDS.workOrderB)
      expect(created).toHaveLength(1)
      expect(created[0].tenantId).toBe(IDS.tenantA)
      expect(created[0].customerId).toBe(IDS.customerA)
      expect(created[0].vehicleId).toBe(IDS.vehicleA)
      expect(created[0].branchId).toBe(IDS.branchA1)
      // The effective stock location is derived from the branch of the appointment.
      expect(created[0].warehouseId).toBe(IDS.warehouseA1)

      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored?.workOrderId).toBe(created[0].id)
    })

    it('uses the supplied stock location of the branch of the appointment', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.appointmentA, {
        createWorkOrder: true,
        warehouseId: IDS.warehouseA1,
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const created = (await workOrderRows()).filter(
        (row) => row.id !== IDS.workOrderA1 && row.id !== IDS.workOrderA2 && row.id !== IDS.workOrderB,
      )
      expect(created).toHaveLength(1)
      expect(created[0].warehouseId).toBe(IDS.warehouseA1)
    })

    it('refuses a stock location that does not exist and creates no work order', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(IDS.appointmentA, {
        createWorkOrder: true,
        warehouseId: IDS.missing,
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the stock location of another tenant and creates no work order', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(IDS.appointmentA, {
        createWorkOrder: true,
        warehouseId: IDS.warehouseB1,
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a stock location outside the branch scope of the actor and creates no work order', async () => {
      actAs(branchActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(IDS.appointmentA, {
        createWorkOrder: true,
        warehouseId: IDS.warehouseA2,
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the hierarchy conflict of an authorized stock location of another branch', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.appointmentA, {
        createWorkOrder: true,
        warehouseId: IDS.warehouseA2,
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(409)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the stored customer of another tenant and creates no work order', async () => {
      await seedAppointmentWithForeignCustomer()
      actAs(companyActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(LOCAL.appointmentForeignCustomer, { createWorkOrder: true })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the stored vehicle of another tenant and creates no work order', async () => {
      await seedAppointmentWithForeignVehicle()
      actAs(companyActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(LOCAL.appointmentForeignVehicle, { createWorkOrder: true })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the stored service type of another tenant and creates no work order', async () => {
      await seedAppointmentWithForeignServiceType()
      actAs(companyActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(LOCAL.appointmentForeignServiceType, { createWorkOrder: true })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an explicitly supplied reference of another tenant and creates no work order', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(IDS.appointmentA, {
        createWorkOrder: true,
        customerId: IDS.customerB,
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the conversion of an appointment outside the branch scope of the actor', async () => {
      await seedAppointmentInBranchA2()
      actAs(branchActorA())
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(LOCAL.appointmentBranchA2, { createWorkOrder: true })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      // The operation itself is outside the branch of the person, so the
      // established refusal of the route applies: a 403 of the scope, or the
      // 404 of a hidden row.
      expect([403, 404]).toContain(raw.status)
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the conversion of an appointment that already has a work order', async () => {
      actAs(companyActorA())
      await seed(
        `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id, work_order_id)
         VALUES ('${LOCAL.appointmentForeignWorkOrder}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.serviceTypeA}', '${futureDate()}', '09:00', 'scheduled', '${IDS.branchA1}', '${IDS.workOrderA1}');`,
      )
      const before = await businessState()
      const counters = await counterValues()
      const [request, context] = updateRequest(LOCAL.appointmentForeignWorkOrder, { createWorkOrder: true })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe('{"error":"Work order already exists for this appointment"}')
      expect(await businessState()).toEqual(before)
      expect(await counterValues()).toEqual(counters)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('DELETE /api/appointments/[id]', () => {
    it('deletes an appointment of the tenant', async () => {
      actAs(companyActorA())
      const [request, context] = deleteRequest(IDS.appointmentA)
      const response = await deleteAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const stored = (await appointmentRows()).find((row) => row.id === IDS.appointmentA)
      expect(stored).toBeUndefined()
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('deletes the recurring children of the same tenant', async () => {
      await seedChildOfTenantA()
      actAs(companyActorA())
      const [request, context] = deleteRequest(IDS.appointmentA)
      const response = await deleteAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const rows = await appointmentRows()
      expect(rows.find((row) => row.id === IDS.appointmentA)).toBeUndefined()
      expect(rows.find((row) => row.id === LOCAL.childOfTenantA)).toBeUndefined()
    })

    it('keeps the recurring child of another tenant', async () => {
      await seedChildOfTenantB()
      actAs(companyActorA())
      const [request, context] = deleteRequest(IDS.appointmentA)
      const response = await deleteAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      const rows = await appointmentRows()
      expect(rows.find((row) => row.id === IDS.appointmentA)).toBeUndefined()
      // The child of the other tenant is not touched by the deletion.
      expect(rows.find((row) => row.id === LOCAL.childOfTenantB)).toBeDefined()
    })

    it('refuses to delete an appointment of another tenant', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = deleteRequest(IDS.appointmentB)
      const response = await deleteAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(404)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses to delete an appointment whose linked work order is of another tenant', async () => {
      await seedAppointmentWithForeignWorkOrder()
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = deleteRequest(LOCAL.appointmentForeignWorkOrder)
      const response = await deleteAppointment(request, context)
      const raw = await readRaw(response)

      expectRefusal(raw)
      const stored = (await appointmentRows()).find((row) => row.id === LOCAL.appointmentForeignWorkOrder)
      expect(stored).toBeDefined()
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('R1-06 sweep: a row the handler writes is locked for update at its first read', () => {
    it('takes FOR UPDATE on the work order it links and writes', async () => {
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const [request, context] = updateRequest(IDS.appointmentA, { workOrderId: IDS.workOrderA1 })
      const raw = await readRaw(await updateAppointment(request, context))

      expect(raw.status).toBe(200)
      expectLockedForUpdate('work_orders')
    })

    it('takes FOR UPDATE on the recurring children it deletes', async () => {
      await seedChildOfTenantA()
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const [request, context] = deleteRequest(IDS.appointmentA)
      const raw = await readRaw(await deleteAppointment(request, context))

      expect(raw.status).toBe(200)
      expectLockedForUpdate('appointments')
    })
  })

  describe('the public refusal is the same in every representation', () => {
    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)('answers the same body for a missing and a foreign customer on create in the %s representation', async (mode, body) => {
      actAs(companyActorA())

      const missing = await readRaw(
        await createAppointment(createRequest(authorizedCreate({ customerId: IDS.missing }), mode)),
      )
      const foreign = await readRaw(
        await createAppointment(createRequest(authorizedCreate({ customerId: IDS.customerB }), mode)),
      )

      await expectForeignCustomerExists()
      expect(missing.status).toBe(400)
      expect(missing.body).toBe(body)
      expect(foreign.status).toBe(400)
      expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
      expect(variesByContract(missing.vary)).toBe(true)
      expect(variesByContract(foreign.vary)).toBe(true)
      expect(sameHeaders(missing, foreign)).toBe(true)
      expect(expectedBody(mode)).toBe(body)
    })

    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)('answers the same body for a missing and a foreign customer on update in the %s representation', async (mode, body) => {
      actAs(companyActorA())

      const missing = await readRaw(
        (await updateAppointment(...updateRequest(IDS.appointmentA, { customerId: IDS.missing }, mode))),
      )
      const foreign = await readRaw(
        (await updateAppointment(...updateRequest(IDS.appointmentA, { customerId: IDS.customerB }, mode))),
      )

      await expectForeignCustomerExists()
      expect(missing.status).toBe(400)
      expect(missing.body).toBe(body)
      expect(foreign.status).toBe(400)
      expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
      expect(variesByContract(missing.vary)).toBe(true)
      expect(variesByContract(foreign.vary)).toBe(true)
      expect(sameHeaders(missing, foreign)).toBe(true)
      expect(expectedBody(mode)).toBe(body)
    })

    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)('answers the same body for a missing and a foreign stock location on conversion in the %s representation', async (mode, body) => {
      actAs(companyActorA())

      const missing = await readRaw(
        (
          await updateAppointment(
            ...updateRequest(IDS.appointmentA, { createWorkOrder: true, warehouseId: IDS.missing }, mode),
          )
        ),
      )
      const foreign = await readRaw(
        (
          await updateAppointment(
            ...updateRequest(IDS.appointmentA, { createWorkOrder: true, warehouseId: IDS.warehouseB1 }, mode),
          )
        ),
      )

      await expectForeignWarehouseExists()
      expect(missing.status).toBe(400)
      expect(missing.body).toBe(body)
      expect(foreign.status).toBe(400)
      expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
      expect(variesByContract(missing.vary)).toBe(true)
      expect(variesByContract(foreign.vary)).toBe(true)
      expect(sameHeaders(missing, foreign)).toBe(true)
      expect(expectedBody(mode)).toBe(body)
    })
  })

  describe('SC-009: a refused operation notifies nobody', () => {
    it('creates no notification for a refused update', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.appointmentA, {
        customerId: IDS.customerB,
        status: 'confirmed',
      })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('creates no notification and no broadcast for a refused create', async () => {
      actAs(companyActorA())
      const response = await createAppointment(createRequest(authorizedCreate({ vehicleId: IDS.vehicleB })))
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('notifies with the identifiers of the current tenant only on a valid save', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.appointmentA, { status: 'confirmed' })
      const response = await updateAppointment(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(200)

      // The notification really happened and names the customer of the current
      // tenant. An assertion that only forbids the identifiers of the other
      // tenant would pass when no notification was sent at all.
      expect(mockTriggerNotification).toHaveBeenCalledTimes(1)
      expect(mockTriggerNotification).toHaveBeenCalledWith(IDS.tenantA, 'appointment_confirmed', {
        tenantId: IDS.tenantA,
        customerId: IDS.customerA,
        appointmentId: IDS.appointmentA,
      })

      const payloads = JSON.stringify(mockTriggerNotification.mock.calls)
      expect(payloads).not.toContain(IDS.customerB)
      expect(payloads).not.toContain(IDS.vehicleB)
      expect(payloads).not.toContain(IDS.tenantB)
    })
  })
})
