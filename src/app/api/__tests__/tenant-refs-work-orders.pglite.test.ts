/** @jest-environment node */

/**
 * WSR-012 regression and acceptance evidence of spec 007, slice 1, for the
 * direct work-order writes.
 *
 * The suite runs against two tenants on migrated PGlite storage, through the
 * real tenant transaction and the real scope loader.
 */

import { NextRequest } from 'next/server'
import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  branchActorA,
  activityActorA,
  emptyActorA,
  companyActorB,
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

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkWorkOrderAnomalies: jest.fn(async () => undefined),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postVoidToGL: jest.fn(async () => null),
  postSaleToGL: jest.fn(async () => null),
  postWorkOrderInvoiceWipToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteWorkOrderInspectionFiles: jest.fn(async () => undefined),
  deleteFilesByDocument: jest.fn(async () => undefined),
  releaseDocumentFiles: jest.fn(async () => []),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import * as schema from '@/lib/db/schema'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { PUT as updateWorkOrder, DELETE as deleteWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as addPart, PUT as updatePart, DELETE as deletePart } from '@/app/api/work-orders/[id]/parts/route'
import { POST as createInvoice } from '@/app/api/work-orders/[id]/invoice/route'
import { deleteFilesByDocument } from '@/lib/utils/file-cleanup'
import { POST as addService, PUT as updateService, DELETE as deleteService } from '@/app/api/work-orders/[id]/services/route'
import { checkWorkOrderAnomalies } from '@/lib/ai/anomaly-detector'
import { eq } from 'drizzle-orm'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockTriggerNotification = triggerNotification as jest.Mock
const mockCheckWorkOrderAnomalies = checkWorkOrderAnomalies as jest.Mock
const mockDeleteFilesByDocument = deleteFilesByDocument as jest.Mock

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


function actAs(actor: { user: Record<string, unknown> }): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor.user.id)
}

function createRequest(body: Record<string, unknown>, mode: ContractMode = 'absent'): NextRequest {
  return new NextRequest('http://localhost/api/work-orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
    body: JSON.stringify(body),
  })
}

function updateRequest(id: string, body: Record<string, unknown>, mode: ContractMode = 'absent'): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest(`http://localhost/api/work-orders/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  ]
}

/** A body every reference of which belongs to tenant A. */
function authorizedCreate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    customerId: IDS.customerA,
    vehicleId: IDS.vehicleA,
    warehouseId: IDS.warehouseA1,
    odometerIn: 12000,
    services: [{ serviceTypeId: IDS.serviceTypeA, hours: 1, rate: 10 }],
    parts: [{ itemId: IDS.itemA, quantity: 1, unitPrice: '5.000' }],
    ...overrides,
  }
}

interface BusinessState {
  workOrders: number
  services: number
  parts: number
  counters: number
}

async function businessState(): Promise<BusinessState> {
  return withoutTenant(async (tx) => {
    const [workOrders, services, parts, counters] = await Promise.all([
      tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
      tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
      tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts),
      // document_counters carries a composite key and no id column.
      tx.select({ series: schema.documentCounters.series }).from(schema.documentCounters),
    ])
    return {
      workOrders: workOrders.length,
      services: services.length,
      parts: parts.length,
      counters: counters.length,
    }
  })
}

describe('spec 007 slice 1: direct work-order writes (WSR-012)', () => {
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

  describe('authorized behavior is preserved', () => {
    it('creates a work order with authorized references and its lines', async () => {
      actAs(companyActorA())
      const response = await createWorkOrder(createRequest(authorizedCreate()))
      expect(response.status).toBe(200)

      const state = await businessState()
      expect(state.workOrders).toBe(4) // three seeded orders and the new one
      expect(state.services).toBe(1)
      expect(state.parts).toBe(1)
    })

    it('lets a branch actor use a warehouse of its own branch', async () => {
      actAs(branchActorA())
      const response = await createWorkOrder(createRequest(authorizedCreate()))
      expect(response.status).toBe(200)
    })

    it('keeps a tenant-wide master available to a branch actor', async () => {
      actAs(branchActorA())
      const response = await createWorkOrder(
        createRequest(authorizedCreate({ costCenterId: IDS.costCenterA, assignedTo: IDS.otherUserA })),
      )
      expect(response.status).toBe(200)
    })
  })

  describe('WSR-012: a reference of another tenant is refused and nothing is written', () => {
    it('refuses a foreign customer and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(createRequest(authorizedCreate({ customerId: IDS.customerB })))
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a foreign assignee and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(createRequest(authorizedCreate({ assignedTo: IDS.ownerB })))
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses a foreign cost center and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(createRequest(authorizedCreate({ costCenterId: IDS.costCenterB })))
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses a foreign vehicle and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(createRequest(authorizedCreate({ vehicleId: IDS.vehicleB })))
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses a foreign service type of a line and writes no part of the document', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(
        createRequest(
          authorizedCreate({ services: [{ serviceTypeId: IDS.serviceTypeB, hours: 1, rate: 10 }] }),
        ),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses a foreign inventory item of a line and writes no part of the document', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(
        createRequest(authorizedCreate({ parts: [{ itemId: IDS.itemB, quantity: 1, unitPrice: '5.000' }] })),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses an invalid last line of a multi-line submission without a partial write', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(
        createRequest(
          authorizedCreate({
            parts: [
              { itemId: IDS.itemA, quantity: 1, unitPrice: '5.000' },
              { itemId: IDS.itemB, quantity: 1, unitPrice: '5.000' },
            ],
          }),
        ),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('never lets a client acknowledgement waive tenant ownership', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createWorkOrder(
        createRequest(authorizedCreate({ customerId: IDS.customerB, confirmCustomerMismatch: true })),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })
  })

  describe('a reference outside the branch scope is refused without disclosure', () => {
    it('refuses a warehouse of another branch of the same tenant', async () => {
      actAs(branchActorA())
      const before = await businessState()
      const response = await createWorkOrder(createRequest(authorizedCreate({ warehouseId: IDS.warehouseA2 })))
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })
  })

  describe('a missing reference and a foreign reference are indistinguishable', () => {
    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)('answers the same body for both in the %s representation', async (mode, body) => {
      actAs(companyActorA())

      const missing = await readRaw(
        await createWorkOrder(createRequest(authorizedCreate({ assignedTo: IDS.missing }), mode)),
      )
      const foreign = await readRaw(
        await createWorkOrder(createRequest(authorizedCreate({ assignedTo: IDS.ownerB }), mode)),
      )
      const outOfScope = await readRaw(
        await createWorkOrder(createRequest(authorizedCreate({ warehouseId: IDS.warehouseB1 }), mode)),
      )

      expect(missing.status).toBe(400)
      expect(missing.body).toBe(body)
      expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
      expect(withoutRequestId(outOfScope.body)).toBe(withoutRequestId(missing.body))
      expect(variesByContract(missing.vary)).toBe(true)
      expect(variesByContract(foreign.vary)).toBe(true)
      expect(sameHeaders(missing, foreign)).toBe(true)
      expect(expectedBody(mode)).toBe(body)
    })
  })

  describe('update refuses a reference of another tenant', () => {
    it('refuses a foreign customer and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(IDS.workOrderA1, { customerId: IDS.customerB })
      const response = await updateWorkOrder(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)

      const stored = await withoutTenant((tx) =>
        tx.query.workOrders.findFirst({ where: (table, { eq }) => eq(table.id, IDS.workOrderA1) }),
      )
      expect(stored?.customerId).toBe(IDS.customerA)
    })

    it('refuses a foreign assignee and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { assignedTo: IDS.ownerB })
      const response = await updateWorkOrder(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
    })

    it('keeps an unrelated edit possible when no reference is resubmitted', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { customerComplaint: 'Squeaking brakes' })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)
    })
  })

  describe('SC-009: a refused operation produces no notification', () => {
    it('creates no notification for a refused save carrying a foreign customer', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, {
        customerId: IDS.customerB,
        status: 'confirmed',
      })
      const response = await updateWorkOrder(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
    })

    it('creates no notification for a refused create carrying a foreign vehicle', async () => {
      actAs(companyActorA())
      const response = await createWorkOrder(createRequest(authorizedCreate({ vehicleId: IDS.vehicleB })))
      expect(response.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('notifies with the identifiers of the current tenant only on a valid save', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'confirmed' })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)

      const payloads = JSON.stringify(mockTriggerNotification.mock.calls)
      expect(payloads).not.toContain(IDS.customerB)
      expect(payloads).not.toContain(IDS.vehicleB)
      expect(payloads).not.toContain(IDS.ownerB)
    })
  })
})

// ==================== WORK-ORDER CHILDREN (T032, T033, T040, T041) ====================

const PART_ON_A1 = '0a000000-0000-4000-8000-0000000004a1'
const PART_ON_A2 = '0a000000-0000-4000-8000-0000000004a2'
const PART_ON_B1 = '0b000000-0000-4000-8000-0000000004b1'
const SERVICE_ON_A1 = '0a000000-0000-4000-8000-0000000005a1'
const SERVICE_ON_A2 = '0a000000-0000-4000-8000-0000000005a2'
const SERVICE_ON_B1 = '0b000000-0000-4000-8000-0000000005b1'
const WORK_ORDER_NO_WAREHOUSE = '0a000000-0000-4000-8000-0000000004c1'
const PART_ON_NO_WAREHOUSE = '0a000000-0000-4000-8000-0000000004c2'

function childContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

function childRequest(
  method: string,
  url: string,
  body?: Record<string, unknown>,
  mode: ContractMode = 'absent',
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

function partsUrl(id: string): string {
  return 'http://localhost/api/work-orders/' + id + '/parts'
}

function servicesUrl(id: string): string {
  return 'http://localhost/api/work-orders/' + id + '/services'
}

/** The status of an answer of a child route, read through the raw reader. */
/** A work order of tenant A that this suite cancels. */
const WORK_ORDER_TO_CANCEL = '0a000000-0000-4000-8000-0000000007c1'
/** An estimate of tenant A that points at another work order. */
const ESTIMATE_SPLIT = '0a000000-0000-4000-8000-0000000007c2'
/** A line of that estimate, converted into the work order that is cancelled. */
const LINE_SPLIT = '0a000000-0000-4000-8000-0000000007c3'

async function statusOf(response: Response | undefined): Promise<number> {
  return (await readRaw(response)).status
}

interface ChildState {
  parts: number
  services: number
  subtotal: string | null
  total: string | null
  stock: string | null
  technicians: Array<string | null>
}

/** The persisted state the child writes of this family may change. */
async function childState(): Promise<ChildState> {
  return withoutTenant(async (tx) => {
    const [parts, services, order, stock, technicians] = await Promise.all([
      tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts),
      tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
      tx.query.workOrders.findFirst({
        where: (table, { eq: equals }) => equals(table.id, IDS.workOrderA1),
        columns: { subtotal: true, total: true },
      }),
      tx.query.warehouseStock.findFirst({
        where: (table, { and: all, eq: equals }) =>
          all(equals(table.warehouseId, IDS.warehouseA1), equals(table.itemId, IDS.itemA)),
        columns: { currentStock: true },
      }),
      tx.select({ technicianId: schema.workOrderServices.technicianId }).from(schema.workOrderServices),
    ])
    return {
      parts: parts.length,
      services: services.length,
      subtotal: order?.subtotal ?? null,
      total: order?.total ?? null,
      stock: stock?.currentStock ?? null,
      technicians: technicians.map((row) => row.technicianId ?? null).sort(),
    }
  })
}

async function seedPart(id: string, workOrderId: string, tenantId: string, itemId: string): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.workOrderParts).values({
      id,
      tenantId,
      workOrderId,
      itemId,
      quantity: '1',
      unitPrice: '10.000',
      total: '10.000',
    })
  })
}

async function seedService(
  id: string,
  workOrderId: string,
  tenantId: string,
  technicianId: string | null = null,
): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.workOrderServices).values({
      id,
      tenantId,
      workOrderId,
      serviceTypeId: tenantId === IDS.tenantA ? IDS.serviceTypeA : IDS.serviceTypeB,
      description: 'Seeded labor',
      hours: '1',
      rate: '10.000',
      amount: '10.000',
      technicianId,
    })
  })
}

async function moveWorkOrderToWarehouse(id: string, warehouseId: string | null): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.update(schema.workOrders).set({ warehouseId }).where(eq(schema.workOrders.id, id))
  })
}

async function seedWorkOrderWithoutWarehouse(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.workOrders).values({
      id: WORK_ORDER_NO_WAREHOUSE,
      tenantId: IDS.tenantA,
      orderNo: 'WO-NO-WH',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId: null,
      branchId: IDS.branchA1,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
  })
}

async function technicianOf(id: string): Promise<string | null> {
  const row = await withoutTenant((tx) =>
    tx.query.workOrderServices.findFirst({
      where: (table, { eq: equals }) => equals(table.id, id),
      columns: { technicianId: true },
    }),
  )
  return row?.technicianId ?? null
}

const LINKED_APPOINTMENT = '0a000000-0000-4000-8000-0000000006a2'
const LINKED_ESTIMATE = '0a000000-0000-4000-8000-0000000007a2'
const LINKED_ESTIMATE_LINE = '0a000000-0000-4000-8000-0000000008a2'
const CUSTOMER_A_SECOND = '0a000000-0000-4000-8000-0000000009a2'
const VEHICLE_A_SECOND = '0a000000-0000-4000-8000-0000000009b2'

function invoiceUrl(id: string): string {
  return 'http://localhost/api/work-orders/' + id + '/invoice'
}

function workOrderUrl(id: string): string {
  return 'http://localhost/api/work-orders/' + id
}

interface InvoiceState {
  sales: number
  saleItems: number
  payments: number
  stockMovements: number
  stock: string | null
  status: string | null
  saleId: string | null
}

/** The persisted state an invoice may change. */
async function invoiceState(): Promise<InvoiceState> {
  return withoutTenant(async (tx) => {
    const [saleRows, itemRows, paymentRows, movementRows, order, stock] = await Promise.all([
      tx.select({ id: schema.sales.id }).from(schema.sales),
      tx.select({ id: schema.saleItems.id }).from(schema.saleItems),
      tx.select({ id: schema.payments.id }).from(schema.payments),
      tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements),
      tx.query.workOrders.findFirst({
        where: (table, { eq: equals }) => equals(table.id, IDS.workOrderA1),
        columns: { status: true, saleId: true },
      }),
      tx.query.warehouseStock.findFirst({
        where: (table, { and: all, eq: equals }) =>
          all(equals(table.warehouseId, IDS.warehouseA1), equals(table.itemId, IDS.itemA)),
        columns: { currentStock: true },
      }),
    ])
    return {
      sales: saleRows.length,
      saleItems: itemRows.length,
      payments: paymentRows.length,
      stockMovements: movementRows.length,
      stock: stock?.currentStock ?? null,
      status: order?.status ?? null,
      saleId: order?.saleId ?? null,
    }
  })
}

interface DocumentState {
  workOrders: number
  appointmentLink: string | null
  estimateLink: string | null
  convertedLine: string | null
  saleStatus: string | null
  paymentVoidedAt: string | null
  stock: string | null
}

/** The persisted state a cancellation or a deletion may change. */
async function documentState(): Promise<DocumentState> {
  return withoutTenant(async (tx) => {
    const [orders, appointment, estimate, line, sale, payment, stock] = await Promise.all([
      tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
      tx.query.appointments.findFirst({
        where: (table, { eq: equals }) => equals(table.id, LINKED_APPOINTMENT),
        columns: { workOrderId: true },
      }),
      tx.query.insuranceEstimates.findFirst({
        where: (table, { eq: equals }) => equals(table.id, LINKED_ESTIMATE),
        columns: { workOrderId: true },
      }),
      tx.query.insuranceEstimateItems.findFirst({
        where: (table, { eq: equals }) => equals(table.id, LINKED_ESTIMATE_LINE),
        columns: { convertedToWorkOrderId: true },
      }),
      tx.query.sales.findFirst({ columns: { status: true } }),
      tx.query.payments.findFirst({ columns: { voidedAt: true } }),
      tx.query.warehouseStock.findFirst({
        where: (table, { and: all, eq: equals }) =>
          all(equals(table.warehouseId, IDS.warehouseA1), equals(table.itemId, IDS.itemA)),
        columns: { currentStock: true },
      }),
    ])
    return {
      workOrders: orders.length,
      appointmentLink: appointment?.workOrderId ?? null,
      estimateLink: estimate?.workOrderId ?? null,
      convertedLine: line?.convertedToWorkOrderId ?? null,
      saleStatus: sale?.status ?? null,
      paymentVoidedAt: payment?.voidedAt ? payment.voidedAt.toISOString() : null,
      stock: stock?.currentStock ?? null,
    }
  })
}

/** A work order of tenant A with one authorized part and one authorized service. */
async function prepareInvoiceableWorkOrder(): Promise<void> {
  actAs(companyActorA())
  const part = await addPart(
    childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 2 }),
    childContext(IDS.workOrderA1),
  )
  expect(await statusOf(part)).toBe(200)
  const service = await addService(
    childRequest('POST', servicesUrl(IDS.workOrderA1), { serviceTypeId: IDS.serviceTypeA, hours: 1, rate: 10 }),
    childContext(IDS.workOrderA1),
  )
  expect(await statusOf(service)).toBe(200)
}

/** An invoice of tenant B, created by tenant B itself through the same route. */
async function prepareForeignInvoice(): Promise<string> {
  actAs(companyActorB())
  const part = await addPart(
    childRequest('POST', partsUrl(IDS.workOrderB), { itemId: IDS.itemB, quantity: 1 }),
    childContext(IDS.workOrderB),
  )
  expect(await statusOf(part)).toBe(200)
  const invoiced = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderB), {}), childContext(IDS.workOrderB))
  expect(await statusOf(invoiced)).toBe(200)

  const sale = await withoutTenant((tx) =>
    tx.query.sales.findFirst({
      where: (table, { eq: equals }) => equals(table.tenantId, IDS.tenantB),
      columns: { id: true },
    }),
  )
  const id = sale?.id
  if (!id) throw new Error('The invoice of tenant B was not stored')
  actAs(companyActorA())
  return id
}

async function seedLinkedAppointment(id: string, workOrderId: string, branchId: string): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.appointments).values({
      id,
      tenantId: IDS.tenantA,
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      serviceTypeId: IDS.serviceTypeA,
      scheduledDate: '2026-12-21',
      scheduledTime: '10:00',
      status: 'scheduled',
      branchId,
      workOrderId,
    })
  })
}

async function seedLinkedEstimate(
  id: string,
  lineId: string,
  workOrderId: string,
  warehouseId: string,
): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id,
      tenantId: IDS.tenantA,
      estimateNo: 'EST-LINKED',
      estimateType: 'insurance',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId,
      insuranceCompanyId: IDS.insuranceCompanyA,
      status: 'approved',
      createdBy: IDS.ownerA,
      workOrderId,
    })
    await tx.insert(schema.insuranceEstimateItems).values({
      id: lineId,
      tenantId: IDS.tenantA,
      estimateId: id,
      itemType: 'part',
      itemId: IDS.itemA,
      partName: 'Alpha Shock Absorber',
      quantity: '1.000',
      unitPrice: '45.000',
      originalAmount: '45.000',
      approvedAmount: '45.000',
      status: 'approved',
      convertedToWorkOrderId: workOrderId,
    })
  })
}

/** A second customer of tenant A with a vehicle of its own. */
async function seedSecondCustomerOfTenantA(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.customers).values({
      id: CUSTOMER_A_SECOND,
      tenantId: IDS.tenantA,
      name: 'Alpha Second Driver',
    })
    await tx.insert(schema.vehicles).values({
      id: VEHICLE_A_SECOND,
      tenantId: IDS.tenantA,
      customerId: CUSTOMER_A_SECOND,
      vehicleTypeId: IDS.vehicleTypeA,
      make: 'Toyota',
      model: 'Hilux',
      year: 2023,
      licensePlate: 'ALPHA-2',
      vin: 'VIN-ALPHA-0002',
    })
  })
}

const WORK_ORDER_WITHOUT_INSPECTION = '0a000000-0000-4000-8000-000000000aa3'

/**
 * A draft work order of tenant A on branch A1 that carries no inspection.
 *
 * `vehicle_inspections.work_order_id` is a foreign key without a cascade, so
 * the delete route can only remove a work order without an inspection, and
 * both fixture work orders of tenant A carry one.
 */
async function seedDeletableWorkOrder(): Promise<string> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.workOrders).values({
      id: WORK_ORDER_WITHOUT_INSPECTION,
      tenantId: IDS.tenantA,
      orderNo: 'WO-A3',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId: IDS.warehouseA1,
      branchId: IDS.branchA1,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
  })
  return WORK_ORDER_WITHOUT_INSPECTION
}

describe('spec 007 slice 1: work-order children (T032, T033, T040, T041)', () => {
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

  describe('parts: authorized behavior is preserved', () => {
    it('adds a part with an authorized inventory item', async () => {
      actAs(companyActorA())
      const response = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 2 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const stored = await withoutTenant((tx) =>
        tx.query.workOrderParts.findFirst({
          where: (table, { eq: equals }) => equals(table.workOrderId, IDS.workOrderA1),
        }),
      )
      expect(stored?.itemId).toBe(IDS.itemA)
      expect(Number(stored?.quantity)).toBe(2)
    })

    it('merges the quantity of a second line of the same item and price', async () => {
      actAs(companyActorA())
      await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const merged = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 2 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(merged)).toBe(200)

      const rows = await withoutTenant((tx) =>
        tx.select({ quantity: schema.workOrderParts.quantity }).from(schema.workOrderParts),
      )
      expect(rows.map((row) => Number(row.quantity))).toEqual([3])
    })

    it('updates and deletes a part of the work order', async () => {
      actAs(companyActorA())
      await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const stored = await withoutTenant((tx) =>
        tx.query.workOrderParts.findFirst({
          where: (table, { eq: equals }) => equals(table.workOrderId, IDS.workOrderA1),
        }),
      )
      const partId = stored?.id
      if (!partId) throw new Error('The part was not stored')

      const updated = await updatePart(
        childRequest('PUT', partsUrl(IDS.workOrderA1), { partId, quantity: 3, unitPrice: '12.000' }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(updated)).toBe(200)

      const afterUpdate = await withoutTenant((tx) =>
        tx.query.workOrderParts.findFirst({
          where: (table, { eq: equals }) => equals(table.id, partId),
        }),
      )
      expect(Number(afterUpdate?.quantity)).toBe(3)

      const removed = await deletePart(
        childRequest('DELETE', partsUrl(IDS.workOrderA1) + '?partId=' + partId),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(removed)).toBe(200)

      const remaining = await withoutTenant((tx) =>
        tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts),
      )
      expect(remaining).toHaveLength(0)
    })

    it('keeps the scoped stock oracle of a work order without a stock location', async () => {
      await seedWorkOrderWithoutWarehouse()
      await seedPart(PART_ON_NO_WAREHOUSE, WORK_ORDER_NO_WAREHOUSE, IDS.tenantA, IDS.itemA)
      actAs(branchActorA())
      const refused = await readRaw(
        await updatePart(
          childRequest('PUT', partsUrl(WORK_ORDER_NO_WAREHOUSE), {
            partId: PART_ON_NO_WAREHOUSE,
            quantity: 150,
            unitPrice: '10.000',
          }),
          childContext(WORK_ORDER_NO_WAREHOUSE),
        ),
      )
      expect(refused.status).toBe(400)
      expect(refused.body).toContain('Insufficient stock')
      expect(refused.body).toContain('Available: 100')

      actAs(companyActorA())
      const allowed = await updatePart(
        childRequest('PUT', partsUrl(WORK_ORDER_NO_WAREHOUSE), {
          partId: PART_ON_NO_WAREHOUSE,
          quantity: 150,
          unitPrice: '10.000',
        }),
        childContext(WORK_ORDER_NO_WAREHOUSE),
      )
      expect(await statusOf(allowed)).toBe(200)
    })
  })

  describe('parts: an unavailable reference is refused and nothing is written', () => {
    it.each([
      ['a missing inventory item', IDS.missing],
      ['an inventory item of another tenant', IDS.itemB],
    ])('refuses %s on POST', async (_label, itemId) => {
      actAs(companyActorA())
      const before = await childState()
      const response = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the stock location of another branch that the work order consumes', async () => {
      await moveWorkOrderToWarehouse(IDS.workOrderA1, IDS.warehouseA2)
      actAs(branchActorA())
      const before = await childState()
      const response = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
    })

    it.each([
      ['a part of another work order of this tenant', PART_ON_A2],
      ['a part of another tenant', PART_ON_B1],
      ['a part that does not exist', IDS.missing],
    ])('refuses %s on PUT and DELETE', async (_label, partId) => {
      await seedPart(PART_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.itemA)
      await seedPart(PART_ON_A2, IDS.workOrderA2, IDS.tenantA, IDS.itemA)
      await seedPart(PART_ON_B1, IDS.workOrderB, IDS.tenantB, IDS.itemB)
      actAs(companyActorA())
      const before = await childState()

      const updated = await readRaw(
        await updatePart(
          childRequest('PUT', partsUrl(IDS.workOrderA1), { partId, quantity: 2, unitPrice: '12.000' }),
          childContext(IDS.workOrderA1),
        ),
      )
      expect(updated.status).toBe(400)
      expect(updated.body).toBe(EXPECTED_LEGACY_BODY)

      const removed = await readRaw(
        await deletePart(
          childRequest('DELETE', partsUrl(IDS.workOrderA1) + '?partId=' + partId),
          childContext(IDS.workOrderA1),
        ),
      )
      expect(removed.status).toBe(400)
      expect(removed.body).toBe(EXPECTED_LEGACY_BODY)

      expect(await childState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a part of a work order outside the scope of the actor', async () => {
      await seedPart(PART_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.itemA)
      await seedPart(PART_ON_A2, IDS.workOrderA2, IDS.tenantA, IDS.itemA)
      actAs(branchActorA())
      const before = await childState()
      const response = await updatePart(
        childRequest('PUT', partsUrl(IDS.workOrderA1), { partId: PART_ON_A2, quantity: 2, unitPrice: '10.000' }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
    })

    it('refuses a quantity increase that consumes an item which is no longer available', async () => {
      await seedPart(PART_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.itemB)
      actAs(companyActorA())
      const before = await childState()
      const response = await updatePart(
        childRequest('PUT', partsUrl(IDS.workOrderA1), { partId: PART_ON_A1, quantity: 5, unitPrice: '10.000' }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
    })

    it('permits an unrelated edit of a line whose stored item is no longer available', async () => {
      await seedPart(PART_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.itemB)
      actAs(companyActorA())
      const response = await updatePart(
        childRequest('PUT', partsUrl(IDS.workOrderA1), { partId: PART_ON_A1, quantity: 1, unitPrice: '11.000' }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)
    })

    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)(
      'answers the same body for a missing, a foreign and an out-of-scope reference in the %s representation',
      async (mode, body) => {
        await moveWorkOrderToWarehouse(IDS.workOrderA1, IDS.warehouseA2)
        actAs(branchActorA())

        const missing = await readRaw(
          await addPart(
            childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.missing, quantity: 1 }, mode),
            childContext(IDS.workOrderA1),
          ),
        )
        const foreign = await readRaw(
          await addPart(
            childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemB, quantity: 1 }, mode),
            childContext(IDS.workOrderA1),
          ),
        )
        const outOfScope = await readRaw(
          await addPart(
            childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }, mode),
            childContext(IDS.workOrderA1),
          ),
        )

        expect(missing.status).toBe(400)
        expect(missing.body).toBe(body)
        expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
        expect(withoutRequestId(outOfScope.body)).toBe(withoutRequestId(missing.body))
        expect(variesByContract(missing.vary)).toBe(true)
        expect(variesByContract(foreign.vary)).toBe(true)
        expect(sameHeaders(missing, foreign)).toBe(true)
        expect(variesByContract(outOfScope.vary)).toBe(true)
        expect(expectedBody(mode)).toBe(body)
      },
    )
  })

  describe('services: authorized behavior is preserved', () => {
    it('adds a service with an authorized service type and technician', async () => {
      actAs(companyActorA())
      const response = await addService(
        childRequest('POST', servicesUrl(IDS.workOrderA1), {
          serviceTypeId: IDS.serviceTypeA,
          description: 'Alignment',
          hours: 2,
          rate: 15,
          technicianId: IDS.otherUserA,
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const stored = await withoutTenant((tx) =>
        tx.query.workOrderServices.findFirst({
          where: (table, { eq: equals }) => equals(table.workOrderId, IDS.workOrderA1),
        }),
      )
      expect(stored?.serviceTypeId).toBe(IDS.serviceTypeA)
      expect(stored?.technicianId).toBe(IDS.otherUserA)
    })

    it('stores no technician when none is supplied', async () => {
      actAs(companyActorA())
      const response = await addService(
        childRequest('POST', servicesUrl(IDS.workOrderA1), { serviceTypeId: IDS.serviceTypeA, hours: 1, rate: 10 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const stored = await withoutTenant((tx) =>
        tx.query.workOrderServices.findFirst({
          where: (table, { eq: equals }) => equals(table.workOrderId, IDS.workOrderA1),
        }),
      )
      expect(stored?.technicianId).toBeNull()
    })

    it('assigns a technician to a service line', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA)
      actAs(companyActorA())

      const assigned = await updateService(
        childRequest('PUT', servicesUrl(IDS.workOrderA1), {
          serviceId: SERVICE_ON_A1,
          hours: 1,
          rate: 10,
          technicianId: IDS.otherUserA,
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(assigned)).toBe(200)
      expect(await technicianOf(SERVICE_ON_A1)).toBe(IDS.otherUserA)
    })

    it('keeps the stored technician when the supplied value is omitted, empty or null', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.otherUserA)
      actAs(companyActorA())

      // An empty string is the omission of the schema and an explicit null is
      // stripped before the schema parses: neither of them clears the line, so
      // the stored technician is never consumed by this request.
      const bodies: Array<Record<string, unknown>> = [
        { serviceId: SERVICE_ON_A1, hours: 2, rate: 10 },
        { serviceId: SERVICE_ON_A1, hours: 3, rate: 10, technicianId: '' },
        { serviceId: SERVICE_ON_A1, hours: 4, rate: 10, technicianId: null },
      ]
      for (const body of bodies) {
        const response = await updateService(
          childRequest('PUT', servicesUrl(IDS.workOrderA1), body),
          childContext(IDS.workOrderA1),
        )
        expect(await statusOf(response)).toBe(200)
        expect(await technicianOf(SERVICE_ON_A1)).toBe(IDS.otherUserA)
      }
    })

    it('deletes a service of the work order', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA)
      actAs(companyActorA())
      const response = await deleteService(
        childRequest('DELETE', servicesUrl(IDS.workOrderA1) + '?serviceId=' + SERVICE_ON_A1),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const remaining = await withoutTenant((tx) =>
        tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
      )
      expect(remaining).toHaveLength(0)
    })
  })

  describe('R1-06 sweep: a line the handler writes is locked for update at its first read', () => {
    it('takes FOR UPDATE on the part line it merges, updates and deletes', async () => {
      actAs(companyActorA())
      await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const stored = await withoutTenant((tx) =>
        tx.query.workOrderParts.findFirst({
          where: (table, { eq: equals }) => equals(table.workOrderId, IDS.workOrderA1),
        }),
      )
      const partId = stored?.id
      if (!partId) throw new Error('The part was not stored')

      recordStatements()
      recordedStatements = []
      const merged = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 2 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(merged)).toBe(200)
      expectLockedForUpdate('work_order_parts')

      recordStatements()
      recordedStatements = []
      const updated = await updatePart(
        childRequest('PUT', partsUrl(IDS.workOrderA1), { partId, quantity: 3, unitPrice: '12.000' }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(updated)).toBe(200)
      expectLockedForUpdate('work_order_parts')

      recordStatements()
      recordedStatements = []
      const removed = await deletePart(
        childRequest('DELETE', partsUrl(IDS.workOrderA1) + '?partId=' + partId),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(removed)).toBe(200)
      expectLockedForUpdate('work_order_parts')
    })

    it('takes FOR UPDATE on the service line it updates and deletes', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA)
      actAs(companyActorA())

      recordStatements()
      recordedStatements = []
      const assigned = await updateService(
        childRequest('PUT', servicesUrl(IDS.workOrderA1), {
          serviceId: SERVICE_ON_A1,
          hours: 1,
          rate: 10,
          technicianId: IDS.otherUserA,
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(assigned)).toBe(200)
      expectLockedForUpdate('work_order_services')

      recordStatements()
      recordedStatements = []
      const removed = await deleteService(
        childRequest('DELETE', servicesUrl(IDS.workOrderA1) + '?serviceId=' + SERVICE_ON_A1),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(removed)).toBe(200)
      expectLockedForUpdate('work_order_services')
    })
  })

  describe('services: an unavailable reference is refused and nothing is written', () => {
    const unavailableServiceInputs: Array<[string, Record<string, unknown>]> = [
      ['a missing service type', { serviceTypeId: IDS.missing }],
      ['a service type of another tenant', { serviceTypeId: IDS.serviceTypeB }],
      ['a missing technician', { technicianId: IDS.missing }],
      ['a technician of another tenant', { technicianId: IDS.ownerB }],
    ]

    it.each(unavailableServiceInputs)('refuses %s on POST', async (_label, override) => {
      actAs(companyActorA())
      const before = await childState()
      const response = await addService(
        childRequest('POST', servicesUrl(IDS.workOrderA1), {
          serviceTypeId: IDS.serviceTypeA,
          hours: 1,
          rate: 10,
          ...override,
        }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
      expect(mockCheckWorkOrderAnomalies).not.toHaveBeenCalled()
    })

    it.each([
      ['a missing technician', IDS.missing],
      ['a technician of another tenant', IDS.ownerB],
    ])('refuses %s on PUT and keeps the stored technician', async (_label, technicianId) => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.otherUserA)
      actAs(companyActorA())
      const before = await childState()
      const response = await updateService(
        childRequest('PUT', servicesUrl(IDS.workOrderA1), {
          serviceId: SERVICE_ON_A1,
          hours: 2,
          rate: 10,
          technicianId,
        }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
      expect(await technicianOf(SERVICE_ON_A1)).toBe(IDS.otherUserA)
    })

    it.each([
      ['a service of another work order of this tenant', SERVICE_ON_A2],
      ['a service of another tenant', SERVICE_ON_B1],
      ['a service that does not exist', IDS.missing],
    ])('refuses %s on PUT and DELETE', async (_label, serviceId) => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA)
      await seedService(SERVICE_ON_A2, IDS.workOrderA2, IDS.tenantA)
      await seedService(SERVICE_ON_B1, IDS.workOrderB, IDS.tenantB)
      actAs(companyActorA())
      const before = await childState()

      const updated = await readRaw(
        await updateService(
          childRequest('PUT', servicesUrl(IDS.workOrderA1), { serviceId, hours: 2, rate: 10 }),
          childContext(IDS.workOrderA1),
        ),
      )
      expect(updated.status).toBe(400)
      expect(updated.body).toBe(EXPECTED_LEGACY_BODY)

      const removed = await readRaw(
        await deleteService(
          childRequest('DELETE', servicesUrl(IDS.workOrderA1) + '?serviceId=' + serviceId),
          childContext(IDS.workOrderA1),
        ),
      )
      expect(removed.status).toBe(400)
      expect(removed.body).toBe(EXPECTED_LEGACY_BODY)

      expect(await childState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a service of a work order outside the scope of the actor', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA)
      await seedService(SERVICE_ON_A2, IDS.workOrderA2, IDS.tenantA)
      actAs(branchActorA())
      const before = await childState()
      const response = await updateService(
        childRequest('PUT', servicesUrl(IDS.workOrderA1), { serviceId: SERVICE_ON_A2, hours: 2, rate: 10 }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await childState()).toEqual(before)
    })

    it('permits an unrelated edit of a line whose stored technician is no longer available', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA, IDS.ownerB)
      actAs(companyActorA())
      const response = await updateService(
        childRequest('PUT', servicesUrl(IDS.workOrderA1), { serviceId: SERVICE_ON_A1, hours: 3, rate: 10 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const stored = await withoutTenant((tx) =>
        tx.query.workOrderServices.findFirst({
          where: (table, { eq: equals }) => equals(table.id, SERVICE_ON_A1),
        }),
      )
      expect(Number(stored?.hours)).toBe(3)
    })

    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)(
      'answers the same body for every unavailable service reference in the %s representation',
      async (mode, body) => {
        actAs(companyActorA())

        const missingType = await readRaw(
          await addService(
            childRequest('POST', servicesUrl(IDS.workOrderA1), { serviceTypeId: IDS.missing, hours: 1, rate: 10 }, mode),
            childContext(IDS.workOrderA1),
          ),
        )
        const foreignType = await readRaw(
          await addService(
            childRequest('POST', servicesUrl(IDS.workOrderA1), { serviceTypeId: IDS.serviceTypeB, hours: 1, rate: 10 }, mode),
            childContext(IDS.workOrderA1),
          ),
        )
        const foreignTechnician = await readRaw(
          await addService(
            childRequest(
              'POST',
              servicesUrl(IDS.workOrderA1),
              { serviceTypeId: IDS.serviceTypeA, hours: 1, rate: 10, technicianId: IDS.ownerB },
              mode,
            ),
            childContext(IDS.workOrderA1),
          ),
        )

        expect(missingType.status).toBe(400)
        expect(missingType.body).toBe(body)
        expect(withoutRequestId(foreignType.body)).toBe(withoutRequestId(missingType.body))
        expect(withoutRequestId(foreignTechnician.body)).toBe(withoutRequestId(missingType.body))
        expect(variesByContract(missingType.vary)).toBe(true)
        expect(variesByContract(foreignType.vary)).toBe(true)
        expect(sameHeaders(missingType, foreignType)).toBe(true)
        expect(variesByContract(foreignTechnician.vary)).toBe(true)
        expect(expectedBody(mode)).toBe(body)
      },
    )
  })

  describe('scope and existing operation rules are preserved', () => {
    it('keeps the tenant-wide master data available to a branch actor', async () => {
      actAs(branchActorA())
      const service = await addService(
        childRequest('POST', servicesUrl(IDS.workOrderA1), {
          serviceTypeId: IDS.serviceTypeA,
          hours: 1,
          rate: 10,
          technicianId: IDS.otherUserA,
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(service)).toBe(200)

      const part = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(part)).toBe(200)
    })

    it('lets an activity actor use the item and the service type of its activity branches', async () => {
      actAs(activityActorA())
      const part = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(part)).toBe(200)

      const service = await addService(
        childRequest('POST', servicesUrl(IDS.workOrderA1), { serviceTypeId: IDS.serviceTypeA, hours: 1, rate: 10 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(service)).toBe(200)
    })

    it('refuses every write of an actor without a grant', async () => {
      actAs(emptyActorA())
      const before = await childState()
      const response = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      // The scope loader hides a row of a branch outside the scope, and a
      // hidden row is answered as a row that does not exist.
      expect(raw.status).toBe(404)
      expect(await childState()).toEqual(before)
    })

    it('answers 401 when the request has no session', async () => {
      mockAuthWithCompany.mockResolvedValue(null)
      const response = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(401)
    })

    it('keeps the operation-level 403 of an actor without the permission', async () => {
      actAs(
        sessionOf({
          userId: IDS.emptyUserA,
          tenantId: IDS.tenantA,
          role: 'cashier',
          name: 'Alpha Cashier',
          slug: 'alpha-garage',
        }),
      )
      const response = await addService(
        childRequest('POST', servicesUrl(IDS.workOrderA1), { serviceTypeId: IDS.serviceTypeA, hours: 1, rate: 10 }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(403)
    })

    it('keeps the optimistic locking conflict of a service update', async () => {
      await seedService(SERVICE_ON_A1, IDS.workOrderA1, IDS.tenantA)
      actAs(companyActorA())
      const response = await updateService(
        childRequest('PUT', servicesUrl(IDS.workOrderA1), {
          serviceId: SERVICE_ON_A1,
          hours: 2,
          rate: 10,
          expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(409)
    })

    it('keeps the status rule of a work order that cannot be modified', async () => {
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set({ status: 'invoiced' }).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      actAs(companyActorA())
      const response = await addPart(
        childRequest('POST', partsUrl(IDS.workOrderA1), { itemId: IDS.itemA, quantity: 1 }),
        childContext(IDS.workOrderA1),
      )
      const raw = await readRaw(response)
      expect(raw.status).toBe(400)
      expect(raw.body).toContain('Cannot modify invoiced or cancelled work orders')
    })
  })

  describe('invoice: authorized behavior is preserved (T032, T042)', () => {
    it('invoices a work order with authorized references', async () => {
      await prepareInvoiceableWorkOrder()
      const response = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1))
      expect(await statusOf(response)).toBe(200)

      const state = await invoiceState()
      expect(state.sales).toBe(1)
      expect(state.saleItems).toBe(2)
      expect(state.stockMovements).toBe(1)
      expect(state.status).toBe('invoiced')
      expect(Number(state.stock)).toBe(98)
    })

    it('takes FOR UPDATE on the customer whose balance it changes at its first read', async () => {
      await prepareInvoiceableWorkOrder()
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.customers)
          .set({ balance: '100.000' })
          .where(eq(schema.customers.id, IDS.customerA))
      })
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const response = await createInvoice(
        childRequest('POST', invoiceUrl(IDS.workOrderA1), {
          paymentMethod: 'card',
          paidAmount: 0,
          creditAmount: 5,
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const customerReads = recordedStatements.filter((text) => /"customers"/.test(text))
      expect(customerReads.length).toBeGreaterThan(0)
      expect(customerReads.some((text) => /\bfor share\b/.test(text))).toBe(false)
      expect(customerReads[0]).toMatch(/\bfor update\b/)
    })

    it('stores the reference of a card payment as text', async () => {
      await prepareInvoiceableWorkOrder()
      const response = await createInvoice(
        childRequest('POST', invoiceUrl(IDS.workOrderA1), {
          paymentMethod: 'card',
          paidAmount: 10,
          reference: 'REF-123',
        }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(response)).toBe(200)

      const payment = await withoutTenant((tx) =>
        tx.query.payments.findFirst({ columns: { method: true, reference: true } }),
      )
      expect(payment?.method).toBe('card')
      expect(payment?.reference).toBe('REF-123')
    })

    it('keeps the domain rule of a work order without a line', async () => {
      actAs(companyActorA())
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )
      expect(raw.status).toBe(400)
      expect(raw.body).toContain('at least one service or part')
      expect((await invoiceState()).sales).toBe(0)
    })

    it('keeps the hierarchy conflict of a stock location on another branch', async () => {
      await prepareInvoiceableWorkOrder()
      await moveWorkOrderToWarehouse(IDS.workOrderA1, IDS.warehouseA2)
      actAs(companyActorA())
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )
      expect(raw.status).toBe(409)
      expect((await invoiceState()).sales).toBe(0)
    })

    it('keeps the optimistic locking conflict of an invoice', async () => {
      await prepareInvoiceableWorkOrder()
      const raw = await readRaw(
        await createInvoice(
          childRequest('POST', invoiceUrl(IDS.workOrderA1), { expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }),
          childContext(IDS.workOrderA1),
        ),
      )
      expect(raw.status).toBe(409)
      expect((await invoiceState()).sales).toBe(0)
    })

    it('refuses a second invoice of the same work order', async () => {
      await prepareInvoiceableWorkOrder()
      const first = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1))
      expect(await statusOf(first)).toBe(200)

      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )
      expect(raw.status).toBe(400)
      expect(raw.body).toContain("Work order cannot be invoiced in 'invoiced' status")
    })

    it('answers 401 when the request has no session', async () => {
      mockAuthWithCompany.mockResolvedValue(null)
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )
      expect(raw.status).toBe(401)
    })

    it('keeps the operation-level 403 of an actor without the permission', async () => {
      actAs(
        sessionOf({
          userId: IDS.emptyUserA,
          tenantId: IDS.tenantA,
          role: 'cashier',
          name: 'Alpha Cashier',
          slug: 'alpha-garage',
        }),
      )
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )
      expect(raw.status).toBe(403)
    })
  })

  describe('invoice: an unavailable consumed reference is refused before any effect (T042)', () => {
    const storedOverrides: Array<[string, Partial<typeof schema.workOrders.$inferInsert>]> = [
      ['a customer of another tenant', { customerId: IDS.customerB }],
      ['a cost center of another tenant', { costCenterId: IDS.costCenterB }],
      ['a stock location of another tenant', { warehouseId: IDS.warehouseB1 }],
    ]

    it.each(storedOverrides)('refuses %s of the stored work order', async (_label, override) => {
      await prepareInvoiceableWorkOrder()
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set(override).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      mockLogAndBroadcast.mockClear()
      const before = await invoiceState()
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await invoiceState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a service type of another tenant that a line consumes', async () => {
      await prepareInvoiceableWorkOrder()
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrderServices)
          .set({ serviceTypeId: IDS.serviceTypeB })
          .where(eq(schema.workOrderServices.workOrderId, IDS.workOrderA1))
      })
      mockLogAndBroadcast.mockClear()
      const before = await invoiceState()
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await invoiceState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an inventory item of another tenant that a line consumes', async () => {
      await prepareInvoiceableWorkOrder()
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrderParts)
          .set({ itemId: IDS.itemB })
          .where(eq(schema.workOrderParts.workOrderId, IDS.workOrderA1))
      })
      mockLogAndBroadcast.mockClear()
      const before = await invoiceState()
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await invoiceState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a stock location outside the scope of the actor', async () => {
      await prepareInvoiceableWorkOrder()
      await moveWorkOrderToWarehouse(IDS.workOrderA1, IDS.warehouseA2)
      actAs(branchActorA())
      mockLogAndBroadcast.mockClear()
      const before = await invoiceState()
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await invoiceState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('leaves a linked appointment the actor cannot see untouched', async () => {
      await prepareInvoiceableWorkOrder()
      await seedLinkedAppointment(LINKED_APPOINTMENT, IDS.workOrderA1, IDS.branchA2)
      actAs(branchActorA())
      const raw = await readRaw(
        await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1)),
      )

      // The branch policy of the appointments table hides the row from this
      // actor, so the invoice consumes no appointment: nothing of it is read
      // and nothing of it is written.
      expect(raw.status).toBe(200)
      const appointment = await withoutTenant((tx) =>
        tx.query.appointments.findFirst({
          where: (table, { eq: equals }) => equals(table.id, LINKED_APPOINTMENT),
          columns: { status: true },
        }),
      )
      expect(appointment?.status).toBe('scheduled')
      expect((await invoiceState()).sales).toBe(1)
    })

    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)(
      'answers the same body for every unavailable consumed reference in the %s representation',
      async (mode, body) => {
        const run = async (
          override: Partial<typeof schema.workOrders.$inferInsert>,
          actor: { user: Record<string, unknown> },
        ): Promise<RawResponse> => {
          await fixture.reseed()
          await prepareInvoiceableWorkOrder()
          await withoutTenant(async (tx) => {
            await tx.update(schema.workOrders).set(override).where(eq(schema.workOrders.id, IDS.workOrderA1))
          })
          actAs(actor)
          return readRaw(
            await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}, mode), childContext(IDS.workOrderA1)),
          )
        }

        // A stored reference cannot name a row that does not exist: the foreign
        // key of the column refuses it, so the missing case of a consumed
        // reference is not constructible here. The equivalence is proven between
        // a foreign reference and a reference outside the scope of the actor.
        const foreignCustomer = await run({ customerId: IDS.customerB }, companyActorA())
        const foreignCostCenter = await run({ costCenterId: IDS.costCenterB }, companyActorA())
        const outOfScope = await run({ warehouseId: IDS.warehouseA2 }, branchActorA())

        expect(foreignCustomer.status).toBe(400)
        expect(foreignCustomer.body).toBe(body)
        expect(withoutRequestId(foreignCostCenter.body)).toBe(withoutRequestId(foreignCustomer.body))
        expect(withoutRequestId(outOfScope.body)).toBe(withoutRequestId(foreignCustomer.body))
        expect(variesByContract(foreignCustomer.vary)).toBe(true)
        expect(variesByContract(foreignCostCenter.vary)).toBe(true)
        expect(variesByContract(outOfScope.vary)).toBe(true)
        expect(expectedBody(mode)).toBe(body)
      },
    )
  })

  describe('CB-R2-02: the cancellation releases the lines of an estimate of another work order', () => {
    // Review round 2, finding CB-R2-02: an estimate that was converted in
    // two parts keeps the first work order, while the lines of the second
    // part point at the second one. The cancellation of the second work
    // order releases those lines, and the parent estimate is locked before
    // its lines.
    it('clears the converted work order of the lines and locks the estimate before them', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.workOrders).values({
          id: WORK_ORDER_TO_CANCEL,
          tenantId: IDS.tenantA,
          orderNo: 'WO-CANCEL-R2',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          branchId: IDS.branchA1,
          status: 'draft',
          createdBy: IDS.ownerA,
        })
        await tx.insert(schema.insuranceEstimates).values({
          id: ESTIMATE_SPLIT,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-SPLIT-R2',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          status: 'approved',
          revisionNumber: 1,
          createdBy: IDS.ownerA,
          workOrderId: IDS.workOrderA2,
          workOrderIds: [],
          holdStock: false,
        })
        await tx.insert(schema.insuranceEstimateItems).values({
          id: LINE_SPLIT,
          tenantId: IDS.tenantA,
          estimateId: ESTIMATE_SPLIT,
          itemType: 'part',
          itemId: IDS.itemA,
          partName: 'Alpha Shock Absorber',
          quantity: '2.000',
          unitPrice: '45.000',
          originalAmount: '90.000',
          approvedAmount: '90.000',
          status: 'approved',
          convertedToWorkOrderId: WORK_ORDER_TO_CANCEL,
          sortOrder: 0,
        })
      })
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []

      const [request, context] = updateRequest(WORK_ORDER_TO_CANCEL, { status: 'cancelled' })
      const response = await updateWorkOrder(request, context)
      expect(await statusOf(response)).toBe(200)

      // The line does not point at a work order that does not exist any more.
      const rows = await withoutTenant(async (tx) =>
        tx
          .select({ convertedToWorkOrderId: schema.insuranceEstimateItems.convertedToWorkOrderId })
          .from(schema.insuranceEstimateItems)
          .where(eq(schema.insuranceEstimateItems.id, LINE_SPLIT)),
      )
      expect(rows[0]?.convertedToWorkOrderId).toBeNull()

      // The parent estimate is locked before its lines: two writers of the
      // same estimate never meet on the two locks in the opposite order.
      const estimateLock = recordedStatements.findIndex(
        (text) => text.includes('from "insurance_estimates"') && /\bfor update\b/.test(text),
      )
      const itemLock = recordedStatements.findIndex(
        (text) => text.includes('from "insurance_estimate_items"') && /\bfor update\b/.test(text),
      )
      expect(estimateLock).toBeGreaterThanOrEqual(0)
      expect(itemLock).toBeGreaterThanOrEqual(0)
      expect(estimateLock).toBeLessThan(itemLock)
    })
  })

  describe('transitions and cancellation: consumed references are validated (T043)', () => {
    it('cancels an invoiced work order, voids its sale and restores its stock', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(
        childRequest('POST', invoiceUrl(IDS.workOrderA1), { paymentMethod: 'card', paidAmount: 10, reference: 'REF-1' }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(invoiced)).toBe(200)

      const [request, context] = updateRequest(IDS.workOrderA1, {
        status: 'cancelled',
        cancellationReason: 'Customer left',
      })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)

      const state = await documentState()
      expect(state.saleStatus).toBe('void')
      expect(state.paymentVoidedAt).not.toBeNull()
      expect(Number(state.stock)).toBe(100)
    })

    it('takes FOR UPDATE on the sale, its payments and its customer before it writes them', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(
        childRequest('POST', invoiceUrl(IDS.workOrderA1), { paymentMethod: 'card', paidAmount: 10, reference: 'REF-1' }),
        childContext(IDS.workOrderA1),
      )
      expect(await statusOf(invoiced)).toBe(200)

      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const [request, context] = updateRequest(IDS.workOrderA1, {
        status: 'cancelled',
        cancellationReason: 'Customer left',
      })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)

      // No row the cancellation writes may be read under the weaker share lock
      // first: the final lock is taken at the first read of the row.
      expectSomeLockedForUpdate('sales')
      expectLockedForUpdate('payments')
      expectLockedForUpdate('customers')
    })

    it('notifies with the identifiers of the current tenant on a completion', async () => {
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set({ status: 'in_progress' }).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'completed' })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)

      const payloads = JSON.stringify(mockTriggerNotification.mock.calls)
      expect(payloads).toContain(IDS.customerA)
      expect(payloads).toContain(IDS.vehicleA)
      expect(payloads).not.toContain(IDS.customerB)
      expect(payloads).not.toContain(IDS.vehicleB)
    })

    it.each([
      ['a customer', { customerId: IDS.customerB }],
      ['a vehicle', { vehicleId: IDS.vehicleB }],
    ])('refuses a completion that would notify %s which is no longer available', async (_label, override) => {
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrders)
          .set({ status: 'in_progress', ...override })
          .where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'completed' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
      const stored = await withoutTenant((tx) =>
        tx.query.workOrders.findFirst({
          where: (table, { eq: equals }) => equals(table.id, IDS.workOrderA1),
          columns: { status: true },
        }),
      )
      expect(stored?.status).toBe('in_progress')
    })

    it('permits an unrelated edit of a work order whose stored customer is no longer available', async () => {
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set({ customerId: IDS.customerB }).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { customerComplaint: 'Squeaking brakes' })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
    })

    it('copies the previous assignee into the assignment history', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, {
        assignedTo: IDS.otherUserA,
        assignmentReason: 'Shift change',
      })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(200)

      const history = await withoutTenant((tx) =>
        tx
          .select({
            assignedTo: schema.workOrderAssignmentHistory.assignedTo,
            previousAssignedTo: schema.workOrderAssignmentHistory.previousAssignedTo,
            reason: schema.workOrderAssignmentHistory.reason,
          })
          .from(schema.workOrderAssignmentHistory),
      )
      expect(history).toHaveLength(1)
      expect(history[0].assignedTo).toBe(IDS.otherUserA)
      expect(history[0].previousAssignedTo).toBeNull()
      expect(history[0].reason).toBe('Shift change')
    })

    it('refuses an assignment whose previous assignee is no longer available', async () => {
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set({ assignedTo: IDS.ownerB }).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { assignedTo: IDS.otherUserA })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      const history = await withoutTenant((tx) =>
        tx.select({ id: schema.workOrderAssignmentHistory.id }).from(schema.workOrderAssignmentHistory),
      )
      expect(history).toHaveLength(0)
    })

    it('refuses a cancellation whose stored invoice is missing', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1))
      expect(await statusOf(invoiced)).toBe(200)
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set({ saleId: IDS.missing }).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      const before = await documentState()
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'cancelled' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await documentState()).toEqual(before)
    })

    it('refuses a cancellation with no stored link and no invoice before it locks a row (LOCK-WO-CANCEL-NOLINK)', async () => {
      // An invoiced work order whose stored link is empty and whose
      // branch-filtered pre-read finds no invoice at all: the fixture seeds no
      // invoice, so the resolver answers WORK_ORDER_ORIGINAL_NOT_FOUND.
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrders)
          .set({ status: 'invoiced', saleId: null })
          .where(eq(schema.workOrders.id, IDS.workOrderA1))
      })

      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      // The body names a customer, so on the old order the validator locked
      // that customer before the resolver refused the request.
      const [request, context] = updateRequest(IDS.workOrderA1, {
        status: 'cancelled',
        customerId: IDS.customerA,
        cancellationReason: 'Customer left',
      })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(409)
      const body = (await response.json()) as { code?: string }
      expect(body.code).toBe('WORK_ORDER_ORIGINAL_NOT_FOUND')

      // The refusal is given BEFORE assertReferencesAvailable takes a row
      // lock: no statement of the request locks a customer, a sale or a user.
      expect(recordedStatements.some((text) => /from "customers"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "sales"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "users"[\s\S]*for update/.test(text))).toBe(false)
    })

    it('answers the conflict of a stale update before the refusal of an unlinked cancellation', async () => {
      // The refusal of an unlinked cancellation comes after the checks that
      // take no lock, so the optimistic locking keeps the answer it had before
      // that refusal existed.
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrders)
          .set({ status: 'invoiced', saleId: null, updatedAt: new Date() })
          .where(eq(schema.workOrders.id, IDS.workOrderA1))
      })

      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      // A fixed instant of the past, like the other optimistic locking cases of
      // this suite: `work_orders.updated_at` is a timestamp without time zone,
      // so an instant taken from the clock of the test is not a reliable
      // comparison against the value the database returns.
      const [request, context] = updateRequest(IDS.workOrderA1, {
        status: 'cancelled',
        customerId: IDS.customerA,
        cancellationReason: 'Customer left',
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(409)
      const body = (await response.json()) as { code?: string }
      expect(body.code).toBe('CONFLICT')

      expect(recordedStatements.some((text) => /from "customers"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "sales"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "users"[\s\S]*for update/.test(text))).toBe(false)
    })

    it('answers the rule of the stock location before the refusal of an unlinked cancellation', async () => {
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrders)
          .set({ status: 'invoiced', saleId: null, updatedAt: new Date() })
          .where(eq(schema.workOrders.id, IDS.workOrderA1))
      })

      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      // The work order is not a draft, so the change of its stock location is
      // refused by the rule of the route, before the refusal of the unlinked
      // cancellation.
      const [request, context] = updateRequest(IDS.workOrderA1, {
        status: 'cancelled',
        customerId: IDS.customerA,
        warehouseId: IDS.warehouseA2,
        cancellationReason: 'Customer left',
      })
      const response = await updateWorkOrder(request, context)
      expect(response.status).toBe(400)
      const body = (await response.json()) as { error?: string }
      expect(body.error).toContain('Cannot change warehouse after work order is confirmed')

      expect(recordedStatements.some((text) => /from "customers"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "sales"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "users"[\s\S]*for update/.test(text))).toBe(false)
    })

    it('answers an unavailable supplied reference before the refusal of an unlinked cancellation', async () => {
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrders)
          .set({ status: 'invoiced', saleId: null, updatedAt: new Date() })
          .where(eq(schema.workOrders.id, IDS.workOrderA1))
      })

      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      // The customer of the body belongs to another tenant: the availability
      // check answers before the refusal of the unlinked cancellation, and it
      // takes no row lock to do so.
      const [request, context] = updateRequest(IDS.workOrderA1, {
        status: 'cancelled',
        customerId: IDS.customerB,
        cancellationReason: 'Customer left',
      })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(recordedStatements.some((text) => /from "customers"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "sales"[\s\S]*for update/.test(text))).toBe(false)
      expect(recordedStatements.some((text) => /from "users"[\s\S]*for update/.test(text))).toBe(false)
    })

    it('refuses a cancellation whose stored invoice belongs to another tenant', async () => {
      const foreignSale = await prepareForeignInvoice()
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1))
      expect(await statusOf(invoiced)).toBe(200)
      await withoutTenant(async (tx) => {
        await tx.update(schema.workOrders).set({ saleId: foreignSale }).where(eq(schema.workOrders.id, IDS.workOrderA1))
      })
      const before = await documentState()
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'cancelled' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await documentState()).toEqual(before)
    })

    it('leaves a linked appointment the actor cannot see untouched', async () => {
      await seedLinkedAppointment(LINKED_APPOINTMENT, IDS.workOrderA1, IDS.branchA2)
      actAs(branchActorA())
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'cancelled' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      // The branch policy of the appointments table hides the row from this
      // actor, so the cancellation consumes no appointment and its link stays.
      expect(raw.status).toBe(200)
      expect((await documentState()).appointmentLink).toBe(IDS.workOrderA1)
    })

    it('refuses a cancellation that consumes a linked estimate outside the scope of the actor', async () => {
      await seedLinkedEstimate(
        LINKED_ESTIMATE,
        LINKED_ESTIMATE_LINE,
        IDS.workOrderA1,
        IDS.warehouseA2,
      )
      actAs(branchActorA())
      const before = await documentState()
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'cancelled' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await documentState()).toEqual(before)
    })

    it('refuses a cancellation that would restore stock into a location outside the scope', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1))
      expect(await statusOf(invoiced)).toBe(200)
      await moveWorkOrderToWarehouse(IDS.workOrderA1, IDS.warehouseA2)
      actAs(branchActorA())
      const before = await documentState()
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'cancelled' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await documentState()).toEqual(before)
    })

    it('refuses a cancellation that consumes a part item which is no longer available', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(childRequest('POST', invoiceUrl(IDS.workOrderA1), {}), childContext(IDS.workOrderA1))
      expect(await statusOf(invoiced)).toBe(200)
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.workOrderParts)
          .set({ itemId: IDS.itemB })
          .where(eq(schema.workOrderParts.workOrderId, IDS.workOrderA1))
      })
      actAs(companyActorA())
      const before = await documentState()
      const [request, context] = updateRequest(IDS.workOrderA1, { status: 'cancelled' })
      const raw = await readRaw(await updateWorkOrder(request, context))

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await documentState()).toEqual(before)
    })
  })

  describe('delete: the cleanup is constrained to the authorized work order (T044)', () => {
    it('deletes a draft work order and clears its authorized links', async () => {
      const workOrderId = await seedDeletableWorkOrder()
      await seedLinkedAppointment(LINKED_APPOINTMENT, workOrderId, IDS.branchA1)
      await seedLinkedEstimate(
        LINKED_ESTIMATE,
        LINKED_ESTIMATE_LINE,
        workOrderId,
        IDS.warehouseA1,
      )
      actAs(companyActorA())
      const raw = await readRaw(
        await deleteWorkOrder(childRequest('DELETE', workOrderUrl(workOrderId)), childContext(workOrderId)),
      )
      expect(raw.status).toBe(200)

      const state = await documentState()
      expect(state.workOrders).toBe(3)
      expect(state.appointmentLink).toBeNull()
      expect(state.estimateLink).toBeNull()
      expect(state.convertedLine).toBeNull()
    })

    it('takes FOR UPDATE on the appointments, the estimates and the lines it clears', async () => {
      const workOrderId = await seedDeletableWorkOrder()
      await seedLinkedAppointment(LINKED_APPOINTMENT, workOrderId, IDS.branchA1)
      await seedLinkedEstimate(LINKED_ESTIMATE, LINKED_ESTIMATE_LINE, workOrderId, IDS.warehouseA1)
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const raw = await readRaw(
        await deleteWorkOrder(childRequest('DELETE', workOrderUrl(workOrderId)), childContext(workOrderId)),
      )
      expect(raw.status).toBe(200)

      expectLockedForUpdate('appointments')
      expectSomeLockedForUpdate('insurance_estimates')
      expectLockedForUpdate('insurance_estimate_items')
    })

    it('leaves a linked appointment the actor cannot see untouched', async () => {
      const workOrderId = await seedDeletableWorkOrder()
      await seedLinkedAppointment(LINKED_APPOINTMENT, workOrderId, IDS.branchA2)
      actAs(branchActorA())
      const before = await documentState()
      const raw = await readRaw(
        await deleteWorkOrder(childRequest('DELETE', workOrderUrl(workOrderId)), childContext(workOrderId)),
      )

      // The branch policy of the appointments table hides the row from this
      // actor, so the cleanup cannot clear its link and the foreign key of the
      // appointment then refuses the delete of the work order. That is the
      // existing behavior of the route; this slice writes nothing outside the
      // scope of the actor.
      expect(raw.status).toBe(500)
      expect(await documentState()).toEqual(before)
      expect(mockDeleteFilesByDocument).not.toHaveBeenCalled()
    })

    it('refuses a deletion that consumes a linked estimate outside the scope of the actor', async () => {
      const workOrderId = await seedDeletableWorkOrder()
      await seedLinkedEstimate(
        LINKED_ESTIMATE,
        LINKED_ESTIMATE_LINE,
        workOrderId,
        IDS.warehouseA2,
      )
      actAs(branchActorA())
      const before = await documentState()
      const raw = await readRaw(
        await deleteWorkOrder(childRequest('DELETE', workOrderUrl(workOrderId)), childContext(workOrderId)),
      )

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await documentState()).toEqual(before)
      expect(mockDeleteFilesByDocument).not.toHaveBeenCalled()
    })

    it('keeps the 404 of a work order the actor cannot see', async () => {
      actAs(emptyActorA())
      const raw = await readRaw(
        await deleteWorkOrder(childRequest('DELETE', workOrderUrl(IDS.workOrderA1)), childContext(IDS.workOrderA1)),
      )
      expect(raw.status).toBe(404)
    })
  })

  describe('a confirmed mismatch between a vehicle and a customer of this tenant (T033)', () => {
    it('keeps the mismatch answer of a vehicle and a customer of this tenant', async () => {
      await seedSecondCustomerOfTenantA()
      actAs(companyActorA())
      const before = await businessState()
      const raw = await readRaw(
        await createWorkOrder(createRequest(authorizedCreate({ customerId: IDS.customerA, vehicleId: VEHICLE_A_SECOND }))),
      )

      // The owner of the vehicle is a customer of this tenant, so the
      // confirmation behavior of the route answers as it always did.
      expect(raw.status).toBe(409)
      const body = JSON.parse(raw.body) as { error?: string; vehicleOwnerId?: string }
      expect(body.error).toBe('CUSTOMER_VEHICLE_MISMATCH')
      expect(body.vehicleOwnerId).toBe(CUSTOMER_A_SECOND)
      expect(await businessState()).toEqual(before)
    })

    it('keeps a mismatch the client acknowledged', async () => {
      await seedSecondCustomerOfTenantA()
      actAs(companyActorA())
      const response = await createWorkOrder(
        createRequest(
          authorizedCreate({
            customerId: IDS.customerA,
            vehicleId: VEHICLE_A_SECOND,
            confirmCustomerMismatch: true,
          }),
        ),
      )
      expect(response.status).toBe(200)
    })
  })
})
