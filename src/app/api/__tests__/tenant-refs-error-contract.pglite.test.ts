/** @jest-environment node */

/**
 * The public refusal contract of spec 007, slice 1, across the four families of
 * the slice: work orders, inspections, insurance estimates and appointments
 * (T031, T066).
 *
 * The routes under test are the integrated ones, so this suite is the
 * consolidation evidence of the contract; the failing-first evidence of every
 * family lives in the suite of that family.
 *
 * What this suite asserts:
 *
 *   - one unavailable relationship of every family (missing, foreign, wrong
 *     parent, and the branch-scoped A2 reference where the family has one) is
 *     answered with HTTP 400 and the same raw bytes in each of the three
 *     negotiations of the error contract;
 *   - the refusal names no record, no owner, no branch and no constraint, and a
 *     refused operation writes nothing and reaches no external effect;
 *   - the answers that existed before the validator are still the answers of
 *     their own situation: 401 without a session, the operation-level 403, the
 *     primary-resource 404, the hierarchy conflict 409 and the parser answers
 *     of a malformed body;
 *   - the primary inspection pair keeps its 404, while the path inspection of a
 *     child route is a relationship and is refused with the generic 400;
 *   - every slice 1 write handler calls the dedicated mapper, and only from a
 *     catch block.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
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
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/files/r2', () => {
  const objects = new Map<string, Buffer>()
  return {
    __objects: objects,
    uploadToR2: jest.fn(async (key: string, buffer: Buffer) => {
      objects.set(key, buffer)
      return 'https://r2.test/' + key
    }),
    deleteFromR2: jest.fn(async (key: string) => {
      objects.delete(key)
      return true
    }),
    getFromR2: jest.fn(async () => null),
    existsInR2: jest.fn(async (key: string) => objects.has(key)),
    listByPrefix: jest.fn(async () => []),
    deleteManyFromR2: jest.fn(async () => 0),
    cdnUrl: jest.fn((key: string) => 'https://r2.test/' + key),
    keyFromUrl: jest.fn((url: string) => {
      if (url.startsWith('https://r2.test/')) return url.slice('https://r2.test/'.length)
      if (url.startsWith('/storage/private/')) return 'private/' + url.slice('/storage/private/'.length)
      return null
    }),
    isR2PublicUrlConfigured: jest.fn(() => true),
  }
})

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
  deleteInspectionPhotoFiles: jest.fn(async () => ({ deleted: 0, errors: [] })),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import {
  deleteFilesByDocument,
  deleteInspectionPhotoFiles,
  deleteWorkOrderInspectionFiles,
} from '@/lib/utils/file-cleanup'
import * as schema from '@/lib/db/schema'
import * as r2Module from '@/lib/files/r2'
import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { PUT as updateWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as addPart } from '@/app/api/work-orders/[id]/parts/route'
import {
  PUT as updateInspection,
  DELETE as deleteInspection,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import { POST as upsertResponses } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route'
import { POST as createEstimate } from '@/app/api/insurance-estimates/route'
import {
  PUT as updateEstimateItem,
  DELETE as deleteEstimateItem,
} from '@/app/api/insurance-estimates/[id]/items/route'
import { POST as createAppointment } from '@/app/api/appointments/route'
import { PUT as updateAppointment } from '@/app/api/appointments/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockTriggerNotification = triggerNotification as jest.Mock
const mockDeleteFilesByDocument = deleteFilesByDocument as jest.Mock
const mockDeleteInspectionPhotoFiles = deleteInspectionPhotoFiles as jest.Mock
const mockDeleteWorkOrderInspectionFiles = deleteWorkOrderInspectionFiles as jest.Mock
const mockUploadToR2 = r2Module.uploadToR2 as unknown as jest.Mock

/** The objects of the bucket of the test, created by the mock of the bucket. */
const mockObjectStore = (r2Module as unknown as { __objects: Map<string, Buffer> }).__objects

const originalAppRole = process.env.DATABASE_APP_ROLE

const WORK_ORDERS_URL = 'http://localhost/api/work-orders'
const ESTIMATES_URL = 'http://localhost/api/insurance-estimates'
const APPOINTMENTS_URL = 'http://localhost/api/appointments'

/**
 * The rows this suite adds to the shared fixture: a draft estimate of tenant A
 * with its own line, and a second draft estimate with a line of its own, so a
 * line of another estimate of the same tenant is available as a wrong parent.
 */
const LOCAL = {
  draftEstimate: '0a000000-0000-4000-8000-0000000003a1',
  draftLine: '0a000000-0000-4000-8000-0000000003a2',
  otherEstimate: '0a000000-0000-4000-8000-0000000003a3',
  otherLine: '0a000000-0000-4000-8000-0000000003a4',
} as const

/** The three negotiations of the contract, with the body each one promises. */
const MODES: Array<[ContractMode, string]> = [
  ['absent', EXPECTED_LEGACY_BODY],
  ['v1', EXPECTED_V1_BODY],
  ['unsupported', EXPECTED_LEGACY_BODY],
]

/** The 22 write-capable handlers of slice 1 (acceptance inventory, section 2). */
const SLICE_ONE_HANDLERS = [
  'src/app/api/work-orders/route.ts',
  'src/app/api/work-orders/[id]/route.ts',
  'src/app/api/work-orders/[id]/parts/route.ts',
  'src/app/api/work-orders/[id]/services/route.ts',
  'src/app/api/work-orders/[id]/invoice/route.ts',
  'src/app/api/work-orders/[id]/inspections/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts',
  'src/app/api/insurance-estimates/route.ts',
  'src/app/api/insurance-estimates/[id]/route.ts',
  'src/app/api/insurance-estimates/[id]/items/route.ts',
  'src/app/api/insurance-estimates/[id]/apply-template/route.ts',
  'src/app/api/insurance-estimates/[id]/attachments/route.ts',
  'src/app/api/insurance-estimates/[id]/attachments/link/route.ts',
  'src/app/api/insurance-estimates/[id]/submit/route.ts',
  'src/app/api/insurance-estimates/[id]/review/route.ts',
  'src/app/api/insurance-estimates/[id]/revise/route.ts',
  'src/app/api/insurance-estimates/[id]/convert/route.ts',
  'src/app/api/appointments/route.ts',
  'src/app/api/appointments/[id]/route.ts',
]

function actAs(actor: { user: Record<string, unknown> } | null): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor ? actor.user.id : null)
}

/** A person of tenant A whose role holds no work-order permission. */
function actorWithoutWorkOrderPermission(): { user: Record<string, unknown> } {
  return sessionOf({
    userId: IDS.emptyUserA,
    tenantId: IDS.tenantA,
    role: 'report_user',
    name: 'Alpha Reporter',
    slug: 'alpha-garage',
  })
}

/** A person of tenant A whose role holds no insurance-estimate permission. */
function actorWithoutEstimatePermission(): { user: Record<string, unknown> } {
  return sessionOf({
    userId: IDS.otherUserA,
    tenantId: IDS.tenantA,
    role: 'technician',
    name: 'Alpha Technician',
    slug: 'alpha-garage',
  })
}

/** A date far enough ahead for the scheduling rules of the appointment route. */
function futureDate(daysAhead = 30): string {
  const date = new Date()
  date.setDate(date.getDate() + daysAhead)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return date.getFullYear() + '-' + month + '-' + day
}

function jsonRequest(
  url: string,
  method: string,
  body: unknown,
  mode: ContractMode = 'absent',
  extra: Record<string, string> = {},
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...contractHeaders(mode), ...extra },
    body: JSON.stringify(body),
  })
}

function queryRequest(
  url: string,
  method: string,
  mode: ContractMode = 'absent',
  extra: Record<string, string> = {},
): NextRequest {
  return new NextRequest(url, { method, headers: { ...contractHeaders(mode), ...extra } })
}

function workOrderUrl(id: string, suffix = ''): string {
  return WORK_ORDERS_URL + '/' + id + suffix
}

function inspectionUrl(workOrderId: string, inspectionId: string, suffix = ''): string {
  return WORK_ORDERS_URL + '/' + workOrderId + '/inspections/' + inspectionId + suffix
}

function estimateUrl(id: string, suffix = ''): string {
  return ESTIMATES_URL + '/' + id + suffix
}

function appointmentUrl(id: string): string {
  return APPOINTMENTS_URL + '/' + id
}

function orderParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

function pairParams(
  workOrderId: string,
  inspectionId: string,
): { params: Promise<{ id: string; inspectionId: string }> } {
  return { params: Promise.resolve({ id: workOrderId, inspectionId }) }
}

/** A work-order create whose every reference belongs to tenant A. */
function authorizedWorkOrder(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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

/** An estimate create whose every reference belongs to tenant A. */
function authorizedEstimate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    estimateType: 'insurance',
    customerId: IDS.customerA,
    vehicleId: IDS.vehicleA,
    warehouseId: IDS.warehouseA1,
    insuranceCompanyId: IDS.insuranceCompanyA,
    assessorId: IDS.assessorA,
    policyNumber: 'POL-ALPHA-001',
    claimNumber: 'CLM-ALPHA-001',
    incidentDate: '2020-06-01',
    incidentDescription: 'Rear-end collision at a traffic light.',
    odometerIn: 12000,
    items: [
      {
        itemType: 'part',
        itemId: IDS.itemA,
        partName: 'Alpha Shock Absorber',
        quantity: 2,
        unitPrice: 45,
      },
    ],
    ...overrides,
  }
}

/** An appointment create whose every reference belongs to tenant A. */
function authorizedAppointment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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

/**
 * Reads the answer of a handler that may let the database answer instead.
 *
 * A thrown error becomes a synthetic 500, so the comparison stays on the
 * response contract and a handler that throws can never pass as a refusal.
 */
async function rawOf(run: () => Promise<Response | undefined>): Promise<RawResponse> {
  try {
    return await readRaw(await run())
  } catch (error) {
    return { status: 500, body: JSON.stringify({ thrown: String(error) }), headers: {}, vary: null }
  }
}

/**
 * The foreign rows the refusals name really exist.
 *
 * The equivalence of a missing reference and a foreign reference only proves
 * something when the foreign identifier names a row of another company: two
 * identifiers that name no row would be refused for the same reason whatever
 * the validator does, and the comparison would prove nothing.
 */
async function expectForeignRowsExist(): Promise<void> {
  const rows = await withoutTenant(async (tx) => {
    const [customers, vehicles, warehouses, items, workOrders, appointments, estimates] = await Promise.all([
      tx
        .select({ id: schema.customers.id, tenantId: schema.customers.tenantId })
        .from(schema.customers)
        .where(eq(schema.customers.id, IDS.customerB)),
      tx
        .select({ id: schema.vehicles.id, tenantId: schema.vehicles.tenantId })
        .from(schema.vehicles)
        .where(eq(schema.vehicles.id, IDS.vehicleB)),
      tx
        .select({ id: schema.warehouses.id, tenantId: schema.warehouses.tenantId })
        .from(schema.warehouses)
        .where(eq(schema.warehouses.id, IDS.warehouseB1)),
      tx
        .select({ id: schema.items.id, tenantId: schema.items.tenantId })
        .from(schema.items)
        .where(eq(schema.items.id, IDS.itemB)),
      tx
        .select({ id: schema.workOrders.id, tenantId: schema.workOrders.tenantId })
        .from(schema.workOrders)
        .where(eq(schema.workOrders.id, IDS.workOrderB)),
      tx
        .select({ id: schema.appointments.id, tenantId: schema.appointments.tenantId })
        .from(schema.appointments)
        .where(eq(schema.appointments.id, IDS.appointmentB)),
      tx
        .select({ id: schema.insuranceEstimates.id, tenantId: schema.insuranceEstimates.tenantId })
        .from(schema.insuranceEstimates)
        .where(eq(schema.insuranceEstimates.id, IDS.estimateB)),
    ])
    return { customers, vehicles, warehouses, items, workOrders, appointments, estimates }
  })

  expect(rows.customers).toEqual([{ id: IDS.customerB, tenantId: IDS.tenantB }])
  expect(rows.vehicles).toEqual([{ id: IDS.vehicleB, tenantId: IDS.tenantB }])
  expect(rows.warehouses).toEqual([{ id: IDS.warehouseB1, tenantId: IDS.tenantB }])
  expect(rows.items).toEqual([{ id: IDS.itemB, tenantId: IDS.tenantB }])
  expect(rows.workOrders).toEqual([{ id: IDS.workOrderB, tenantId: IDS.tenantB }])
  expect(rows.appointments).toEqual([{ id: IDS.appointmentB, tenantId: IDS.tenantB }])
  expect(rows.estimates).toEqual([{ id: IDS.estimateB, tenantId: IDS.tenantB }])
}

/**
 * The generic refusal of the contract: HTTP 400, the body of the negotiated
 * representation, the contract header in Vary, and nothing that names the
 * unavailable record.
 */
function expectGenericRefusal(raw: RawResponse, mode: ContractMode, forbidden: string[] = []): void {
  expect({ status: raw.status, body: raw.body }).toEqual({ status: 400, body: expectedBody(mode) })
  expect(variesByContract(raw.vary)).toBe(true)

  for (const value of forbidden) {
    expect(raw.body).not.toContain(value)
  }

  const parsed = JSON.parse(raw.body) as Record<string, unknown>
  expect(Object.keys(parsed).sort()).toEqual(mode === 'v1' ? ['error', 'issue'] : ['error'])
  expect(parsed.details).toBeUndefined()
  expect(parsed.fieldIssues).toBeUndefined()
  expect(parsed.params).toBeUndefined()
  expect(parsed.code).toBeUndefined()
  expect(parsed.reason).toBeUndefined()
  if (mode === 'v1') {
    expect(parsed.issue).toEqual({ code: 'VALIDATION_FAILED' })
  }
}

interface Snapshot {
  workOrders: number
  workOrderParts: number
  workOrderServices: number
  inspections: number
  responses: number
  estimates: number
  estimateItems: number
  appointments: number
  sales: number
  stockMovements: number
  counters: number
  files: number
}

/** Everything a refused operation of this suite has to leave untouched. */
async function snapshot(): Promise<Snapshot> {
  return withoutTenant(async (tx) => {
    const [
      workOrders,
      workOrderParts,
      workOrderServices,
      inspections,
      responses,
      estimates,
      estimateItems,
      appointments,
      sales,
      stockMovements,
      counters,
      files,
    ] = await Promise.all([
      tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
      tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts),
      tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
      tx.select({ id: schema.vehicleInspections.id }).from(schema.vehicleInspections),
      tx.select({ id: schema.inspectionResponses.id }).from(schema.inspectionResponses),
      tx.select({ id: schema.insuranceEstimates.id }).from(schema.insuranceEstimates),
      tx.select({ id: schema.insuranceEstimateItems.id }).from(schema.insuranceEstimateItems),
      tx.select({ id: schema.appointments.id }).from(schema.appointments),
      tx.select({ id: schema.sales.id }).from(schema.sales),
      tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements),
      // document_counters carries a composite key and no id column.
      tx.select({ series: schema.documentCounters.series }).from(schema.documentCounters),
      tx.select({ id: schema.files.id }).from(schema.files),
    ])

    return {
      workOrders: workOrders.length,
      workOrderParts: workOrderParts.length,
      workOrderServices: workOrderServices.length,
      inspections: inspections.length,
      responses: responses.length,
      estimates: estimates.length,
      estimateItems: estimateItems.length,
      appointments: appointments.length,
      sales: sales.length,
      stockMovements: stockMovements.length,
      counters: counters.length,
      files: files.length,
    }
  })
}

/** No external effect of a refused operation: no broadcast, no notification, no object. */
function expectNoExternalEffects(): void {
  expect(mockLogAndBroadcast).not.toHaveBeenCalled()
  expect(mockTriggerNotification).not.toHaveBeenCalled()
  expect(mockUploadToR2).not.toHaveBeenCalled()
  expect(mockDeleteFilesByDocument).not.toHaveBeenCalled()
  expect(mockDeleteInspectionPhotoFiles).not.toHaveBeenCalled()
  expect(mockDeleteWorkOrderInspectionFiles).not.toHaveBeenCalled()
  expect(mockObjectStore.size).toBe(0)
}

/** The two draft estimates of tenant A, each with a line of its own. */
async function seedEstimatePair(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values([
      {
        id: LOCAL.draftEstimate,
        tenantId: IDS.tenantA,
        estimateNo: 'EST-EC-DRAFT',
        estimateType: 'insurance',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        insuranceCompanyId: IDS.insuranceCompanyA,
        assessorId: IDS.assessorA,
        policyNumber: 'POL-ALPHA-001',
        claimNumber: 'CLM-EC-DRAFT',
        status: 'draft',
        revisionNumber: 1,
        originalSubtotal: '90.000',
        originalTaxAmount: '0.000',
        originalTotal: '90.000',
        approvedSubtotal: '90.000',
        approvedTaxAmount: '0.000',
        approvedTotal: '90.000',
        createdBy: IDS.ownerA,
        workOrderId: null,
        workOrderIds: [],
        holdStock: false,
      },
      {
        id: LOCAL.otherEstimate,
        tenantId: IDS.tenantA,
        estimateNo: 'EST-EC-OTHER',
        estimateType: 'insurance',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        insuranceCompanyId: IDS.insuranceCompanyA,
        assessorId: IDS.assessorA,
        policyNumber: 'POL-ALPHA-001',
        claimNumber: 'CLM-EC-OTHER',
        status: 'draft',
        revisionNumber: 1,
        originalSubtotal: '90.000',
        originalTaxAmount: '0.000',
        originalTotal: '90.000',
        approvedSubtotal: '90.000',
        approvedTaxAmount: '0.000',
        approvedTotal: '90.000',
        createdBy: IDS.ownerA,
        workOrderId: null,
        workOrderIds: [],
        holdStock: false,
      },
    ])

    await tx.insert(schema.insuranceEstimateItems).values([
      {
        id: LOCAL.draftLine,
        tenantId: IDS.tenantA,
        estimateId: LOCAL.draftEstimate,
        itemType: 'part',
        itemId: IDS.itemA,
        serviceTypeId: null,
        partName: 'Alpha Shock Absorber',
        description: null,
        quantity: '2.000',
        unitPrice: '45.000',
        hours: null,
        rate: null,
        originalAmount: '90.000',
        approvedAmount: '90.000',
        status: 'pending',
        convertedToWorkOrderId: null,
        sortOrder: 0,
      },
      {
        id: LOCAL.otherLine,
        tenantId: IDS.tenantA,
        estimateId: LOCAL.otherEstimate,
        itemType: 'part',
        itemId: IDS.itemA,
        serviceTypeId: null,
        partName: 'Alpha Shock Absorber',
        description: null,
        quantity: '2.000',
        unitPrice: '45.000',
        hours: null,
        rate: null,
        originalAmount: '90.000',
        approvedAmount: '90.000',
        status: 'pending',
        convertedToWorkOrderId: null,
        sortOrder: 0,
      },
    ])
  })
}

interface Refusal {
  /** The actor of the request, so the effective scope is the one of the case. */
  actor: () => { user: Record<string, unknown> }
  run: (mode: ContractMode) => Promise<RawResponse>
  /** Values that must never appear in the answer. */
  forbidden: string[]
}

function postPart(itemId: string, mode: ContractMode): Promise<RawResponse> {
  return rawOf(() =>
    addPart(
      jsonRequest(workOrderUrl(IDS.workOrderA1, '/parts'), 'POST', { itemId, quantity: 2 }, mode),
      orderParams(IDS.workOrderA1),
    ),
  )
}

function postResponse(
  inspectionId: string,
  checklistItemId: string,
  mode: ContractMode,
): Promise<RawResponse> {
  return rawOf(() =>
    upsertResponses(
      jsonRequest(inspectionUrl(IDS.workOrderA1, inspectionId, '/responses'), 'POST', {
        checklistItemId,
        response: 'ok',
      }, mode),
      pairParams(IDS.workOrderA1, inspectionId),
    ),
  )
}

function editEstimateLine(lineId: string, mode: ContractMode): Promise<RawResponse> {
  return rawOf(() =>
    updateEstimateItem(
      jsonRequest(estimateUrl(LOCAL.draftEstimate, '/items'), 'PUT', {
        itemId: lineId,
        quantity: '3',
        unitPrice: '60',
      }, mode),
      orderParams(LOCAL.draftEstimate),
    ),
  )
}

function removeEstimateLine(lineId: string, mode: ContractMode): Promise<RawResponse> {
  return rawOf(() =>
    deleteEstimateItem(
      queryRequest(estimateUrl(LOCAL.draftEstimate, '/items?itemId=' + lineId), 'DELETE', mode),
      orderParams(LOCAL.draftEstimate),
    ),
  )
}

function postAppointment(overrides: Record<string, unknown>, mode: ContractMode): Promise<RawResponse> {
  return rawOf(() => createAppointment(jsonRequest(APPOINTMENTS_URL, 'POST', authorizedAppointment(overrides), mode)))
}

function putAppointmentLink(workOrderId: string, mode: ContractMode): Promise<RawResponse> {
  return rawOf(() =>
    updateAppointment(
      jsonRequest(appointmentUrl(IDS.appointmentA), 'PUT', { workOrderId }, mode),
      orderParams(IDS.appointmentA),
    ),
  )
}

/**
 * One unavailable relationship per situation, in every family of the slice.
 *
 * The A2 cases are the ones where the family has a branch-dependent supplied
 * relationship: the warehouse of a work order and of an estimate, and the work
 * order an appointment is linked to.
 */
const REFUSALS: Array<[string, Refusal]> = [
  [
    'work orders: a customer that does not exist',
    {
      actor: companyActorA,
      run: (mode) =>
        rawOf(() =>
          createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder({ customerId: IDS.missing }), mode)),
        ),
      forbidden: [IDS.missing],
    },
  ],
  [
    'work orders: a customer of another tenant',
    {
      actor: companyActorA,
      run: (mode) =>
        rawOf(() =>
          createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder({ customerId: IDS.customerB }), mode)),
        ),
      forbidden: [IDS.customerB, IDS.tenantB],
    },
  ],
  [
    'work orders: a vehicle of another tenant',
    {
      actor: companyActorA,
      run: (mode) =>
        rawOf(() =>
          createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder({ vehicleId: IDS.vehicleB }), mode)),
        ),
      forbidden: [IDS.vehicleB, IDS.tenantB],
    },
  ],
  [
    'work orders: a warehouse of another tenant',
    {
      actor: companyActorA,
      run: (mode) =>
        rawOf(() =>
          createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder({ warehouseId: IDS.warehouseB1 }), mode)),
        ),
      forbidden: [IDS.warehouseB1, IDS.tenantB],
    },
  ],
  [
    'work orders: a warehouse of the branch A2 for an actor of A1',
    {
      actor: branchActorA,
      run: (mode) =>
        rawOf(() =>
          createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder({ warehouseId: IDS.warehouseA2 }), mode)),
        ),
      forbidden: [IDS.warehouseA2, IDS.branchA2],
    },
  ],
  [
    'work orders: a part that does not exist on a child route',
    {
      actor: companyActorA,
      run: (mode) => postPart(IDS.missing, mode),
      forbidden: [IDS.missing],
    },
  ],
  [
    'work orders: a part of another tenant on a child route',
    {
      actor: companyActorA,
      run: (mode) => postPart(IDS.itemB, mode),
      forbidden: [IDS.itemB, IDS.tenantB],
    },
  ],
  [
    'inspections: a checklist item that does not exist',
    {
      actor: companyActorA,
      run: (mode) => postResponse(IDS.inspectionA, IDS.missing, mode),
      forbidden: [IDS.missing],
    },
  ],
  [
    'inspections: a checklist item of another tenant',
    {
      actor: companyActorA,
      run: (mode) => postResponse(IDS.inspectionA, IDS.checklistItemB, mode),
      forbidden: [IDS.checklistItemB, IDS.tenantB],
    },
  ],
  [
    'inspections: a checklist item of another template of the same tenant',
    {
      actor: companyActorA,
      run: (mode) => postResponse(IDS.inspectionA, IDS.checklistItemSystem, mode),
      forbidden: [IDS.checklistItemSystem, IDS.templateSystem],
    },
  ],
  [
    'inspections: a path inspection that does not exist on a child route',
    {
      actor: companyActorA,
      run: (mode) => postResponse(IDS.missing, IDS.checklistItemA, mode),
      forbidden: [IDS.missing],
    },
  ],
  [
    'inspections: a path inspection of another work order on a child route',
    {
      actor: companyActorA,
      run: (mode) => postResponse(IDS.inspectionA2, IDS.checklistItemA, mode),
      forbidden: [IDS.inspectionA2, IDS.workOrderA2],
    },
  ],
  [
    'estimates: a line that does not exist',
    {
      actor: companyActorA,
      run: (mode) => editEstimateLine(IDS.missing, mode),
      forbidden: [IDS.missing],
    },
  ],
  [
    'estimates: a line of another tenant',
    {
      actor: companyActorA,
      run: (mode) => editEstimateLine(IDS.estimateLineB, mode),
      forbidden: [IDS.estimateLineB, IDS.tenantB],
    },
  ],
  [
    'estimates: a line of another estimate of the same tenant',
    {
      actor: companyActorA,
      run: (mode) => editEstimateLine(LOCAL.otherLine, mode),
      forbidden: [LOCAL.otherLine, LOCAL.otherEstimate],
    },
  ],
  [
    'estimates: a line of another estimate of the same tenant on delete',
    {
      actor: companyActorA,
      run: (mode) => removeEstimateLine(IDS.estimateLineA, mode),
      forbidden: [IDS.estimateLineA, IDS.estimateA],
    },
  ],
  [
    'estimates: a warehouse of the branch A2 for an actor of A1',
    {
      actor: branchActorA,
      run: (mode) =>
        rawOf(() =>
          createEstimate(jsonRequest(ESTIMATES_URL, 'POST', authorizedEstimate({ warehouseId: IDS.warehouseA2 }), mode)),
        ),
      forbidden: [IDS.warehouseA2, IDS.branchA2],
    },
  ],
  [
    'appointments: a customer that does not exist',
    {
      actor: companyActorA,
      run: (mode) => postAppointment({ customerId: IDS.missing }, mode),
      forbidden: [IDS.missing],
    },
  ],
  [
    'appointments: a customer of another tenant',
    {
      actor: companyActorA,
      run: (mode) => postAppointment({ customerId: IDS.customerB }, mode),
      forbidden: [IDS.customerB, IDS.tenantB],
    },
  ],
  [
    'appointments: a vehicle of another tenant',
    {
      actor: companyActorA,
      run: (mode) => postAppointment({ vehicleId: IDS.vehicleB }, mode),
      forbidden: [IDS.vehicleB, IDS.tenantB],
    },
  ],
  [
    'appointments: a service type of another tenant',
    {
      actor: companyActorA,
      run: (mode) => postAppointment({ serviceTypeId: IDS.serviceTypeB }, mode),
      forbidden: [IDS.serviceTypeB, IDS.tenantB],
    },
  ],
  [
    'appointments: a work order that does not exist on update',
    {
      actor: companyActorA,
      run: (mode) => putAppointmentLink(IDS.missing, mode),
      forbidden: [IDS.missing],
    },
  ],
  [
    'appointments: a work order of another tenant on update',
    {
      actor: companyActorA,
      run: (mode) => putAppointmentLink(IDS.workOrderB, mode),
      forbidden: [IDS.workOrderB, IDS.tenantB],
    },
  ],
  [
    'appointments: a work order of the branch A2 for an actor of A1',
    {
      actor: branchActorA,
      run: (mode) => putAppointmentLink(IDS.workOrderA2, mode),
      forbidden: [IDS.workOrderA2, IDS.branchA2],
    },
  ],
]

/**
 * The two entry points of the shared validator: the void form that only
 * refuses, and the form that answers the rows it locked. A handler calls one
 * of them inside its transaction, never from a rejection handler.
 */
const VALIDATOR_ENTRY_POINTS = ['assertReferencesAvailable(', 'lockReferences(']

/**
 * The bodies of the rejection handlers of a source file: every catch clause and
 * every `.catch(...)` callback of a promise, by matching braces from the
 * opening brace of the handler.
 */
function catchBodies(source: string): string[] {
  const bodies: string[] = []
  const patterns = [
    /catch\s*(?:\([^)]*\))?\s*\{/g,
    /\.catch\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?:=>)?\s*\{/g,
  ]

  for (const pattern of patterns) {
    let match = pattern.exec(source)
    while (match) {
      const start = match.index + match[0].length - 1
      let depth = 0
      let index = start
      for (; index < source.length; index += 1) {
        const character = source[index]
        if (character === '{') depth += 1
        else if (character === '}') {
          depth -= 1
          if (depth === 0) break
        }
      }
      bodies.push(source.slice(start, index + 1))
      match = pattern.exec(source)
    }
  }

  return bodies
}

describe('spec 007 slice 1: the public refusal contract across the families', () => {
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
    mockObjectStore.clear()
    process.env.DATABASE_APP_ROLE = 'app_user'
    await fixture.reseed()
    await seedEstimatePair()
  })

  describe('an unavailable relationship is refused the same way in every family', () => {
    for (const [title, refusal] of REFUSALS) {
      it(title, async () => {
        actAs(refusal.actor())
        const before = await snapshot()

        for (const [mode] of MODES) {
          const raw = await refusal.run(mode)
          expectGenericRefusal(raw, mode, refusal.forbidden)
          expect(await snapshot()).toEqual(before)
          expectNoExternalEffects()
        }
      })
    }
  })

  describe('the refusal is byte-identical across the families', () => {
    it.each(MODES)('every family answers the same bytes in the %s representation', async (mode, body) => {
      const seen = new Map<string, string>()
      const headers = new Map<string, string>()

      await expectForeignRowsExist()

      for (const [title, refusal] of REFUSALS) {
        actAs(refusal.actor())
        const raw = await refusal.run(mode)
        expect(raw.status).toBe(400)
        seen.set(title, withoutRequestId(raw.body))
        headers.set(title, JSON.stringify(raw.headers))
      }

      expect(seen.size).toBe(REFUSALS.length)
      for (const [title, value] of seen) {
        expect({ title, value }).toEqual({ title, value: body })
      }
      expect(new Set(seen.values()).size).toBe(1)

      // Every header counts, not only `Vary`: a header that names the owner,
      // the branch or the tenant of an unavailable record would disclose it,
      // and the comparison of the bodies alone would never see it.
      expect(new Set(headers.values()).size).toBe(1)
      expectNoExternalEffects()
    })
  })

  describe('an authorized request of every family is never answered with the generic refusal', () => {
    it('creates a work order, answers a checklist item, edits a line and books an appointment', async () => {
      actAs(companyActorA())

      const workOrder = await rawOf(() =>
        createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder())),
      )
      expect(workOrder.status).toBe(200)
      expect(workOrder.body).not.toBe(EXPECTED_LEGACY_BODY)

      const response = await rawOf(() =>
        upsertResponses(
          jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
            checklistItemId: IDS.checklistItemA,
            response: 'ok',
          }),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        ),
      )
      expect(response.status).toBe(200)

      const line = await rawOf(() =>
        updateEstimateItem(
          jsonRequest(estimateUrl(LOCAL.draftEstimate, '/items'), 'PUT', {
            itemId: LOCAL.draftLine,
            quantity: '3',
            unitPrice: '60',
          }),
          orderParams(LOCAL.draftEstimate),
        ),
      )
      expect(line.status).toBe(200)

      const appointment = await rawOf(() =>
        createAppointment(jsonRequest(APPOINTMENTS_URL, 'POST', authorizedAppointment())),
      )
      expect(appointment.status).toBe(200)
    })
  })

  describe('the answers that existed before the validator are preserved', () => {
    it('answers 401 without a session in every family', async () => {
      actAs(null)
      const before = await snapshot()

      const answers = [
        await rawOf(() => createWorkOrder(jsonRequest(WORK_ORDERS_URL, 'POST', authorizedWorkOrder()))),
        await rawOf(() =>
          addPart(
            jsonRequest(workOrderUrl(IDS.workOrderA1, '/parts'), 'POST', { itemId: IDS.itemA, quantity: 2 }),
            orderParams(IDS.workOrderA1),
          ),
        ),
        await rawOf(() =>
          upsertResponses(
            jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
              checklistItemId: IDS.checklistItemA,
              response: 'ok',
            }),
            pairParams(IDS.workOrderA1, IDS.inspectionA),
          ),
        ),
        await rawOf(() => createEstimate(jsonRequest(ESTIMATES_URL, 'POST', authorizedEstimate()))),
        await rawOf(() =>
          updateEstimateItem(
            jsonRequest(estimateUrl(LOCAL.draftEstimate, '/items'), 'PUT', {
              itemId: LOCAL.draftLine,
              quantity: '3',
              unitPrice: '60',
            }),
            orderParams(LOCAL.draftEstimate),
          ),
        ),
        await rawOf(() => createAppointment(jsonRequest(APPOINTMENTS_URL, 'POST', authorizedAppointment()))),
        await rawOf(() =>
          updateAppointment(
            jsonRequest(appointmentUrl(IDS.appointmentA), 'PUT', { notes: 'x' }),
            orderParams(IDS.appointmentA),
          ),
        ),
      ]

      for (const answer of answers) {
        expect(answer.status).toBe(401)
        expect(answer.body).not.toBe(EXPECTED_LEGACY_BODY)
      }
      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })

    it('answers the operation-level 403 of an actor without the permission', async () => {
      const before = await snapshot()

      actAs(actorWithoutWorkOrderPermission())
      const workOrder = await rawOf(() =>
        updateWorkOrder(
          jsonRequest(workOrderUrl(IDS.workOrderA1), 'PUT', { priority: 'high' }),
          orderParams(IDS.workOrderA1),
        ),
      )
      expect(workOrder.status).toBe(403)
      expect(workOrder.body).toBe('{"error":"Insufficient permissions"}')

      actAs(actorWithoutEstimatePermission())
      const estimate = await rawOf(() =>
        updateEstimateItem(
          jsonRequest(estimateUrl(LOCAL.draftEstimate, '/items'), 'PUT', {
            itemId: LOCAL.draftLine,
            quantity: '3',
            unitPrice: '60',
          }),
          orderParams(LOCAL.draftEstimate),
        ),
      )
      expect(estimate.status).toBe(403)
      expect(estimate.body).toBe('{"error":"Insufficient permissions"}')

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })

    it('answers the primary-resource 404 of a document that does not exist', async () => {
      actAs(companyActorA())
      const before = await snapshot()

      const workOrder = await rawOf(() =>
        updateWorkOrder(
          jsonRequest(workOrderUrl(IDS.missing), 'PUT', { priority: 'high' }),
          orderParams(IDS.missing),
        ),
      )
      expect(workOrder.status).toBe(404)
      expect(workOrder.body).not.toBe(EXPECTED_LEGACY_BODY)

      const estimate = await rawOf(() =>
        updateEstimateItem(
          jsonRequest(estimateUrl(IDS.missing, '/items'), 'PUT', {
            itemId: LOCAL.draftLine,
            quantity: '3',
            unitPrice: '60',
          }),
          orderParams(IDS.missing),
        ),
      )
      expect(estimate.status).toBe(404)
      expect(estimate.body).not.toBe(EXPECTED_LEGACY_BODY)

      const appointment = await rawOf(() =>
        updateAppointment(
          jsonRequest(appointmentUrl(IDS.missing), 'PUT', { notes: 'x' }),
          orderParams(IDS.missing),
        ),
      )
      expect(appointment.status).toBe(404)
      expect(appointment.body).not.toBe(EXPECTED_LEGACY_BODY)

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })

    it('keeps the hierarchy conflict of two authorized branch stamps at 409', async () => {
      actAs(companyActorA())
      const before = await snapshot()

      const raw = await rawOf(() =>
        updateAppointment(
          jsonRequest(appointmentUrl(IDS.appointmentA), 'PUT', { workOrderId: IDS.workOrderA2 }),
          orderParams(IDS.appointmentA),
        ),
      )
      expect(raw.status).toBe(409)
      expect(raw.body).not.toBe(EXPECTED_LEGACY_BODY)
      const parsed = JSON.parse(raw.body) as Record<string, unknown>
      expect(typeof parsed.reason).toBe('string')
      expect(parsed.issue).toBeUndefined()

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })

    it('keeps the parser answer of a malformed identifier', async () => {
      actAs(companyActorA())
      const before = await snapshot()

      const raw = await rawOf(() =>
        createWorkOrder(
          jsonRequest(WORK_ORDERS_URL, 'POST', {
            ...authorizedWorkOrder(),
            customerId: 'not-a-uuid',
          }),
        ),
      )
      expect(raw.status).toBe(400)
      expect(raw.body).not.toBe(EXPECTED_LEGACY_BODY)
      const parsed = JSON.parse(raw.body) as Record<string, unknown>
      expect(parsed.error).toBe('Validation failed')
      expect(Array.isArray(parsed.details)).toBe(true)

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })

    it('keeps the parser answer of a body that is not JSON', async () => {
      actAs(companyActorA())
      const before = await snapshot()

      const request = new NextRequest(WORK_ORDERS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      })
      const raw = await rawOf(() => createWorkOrder(request))

      expect(raw.status).toBe(400)
      expect(raw.body).not.toBe(EXPECTED_LEGACY_BODY)
      expect((JSON.parse(raw.body) as Record<string, unknown>).error).toBe('Invalid JSON in request body')

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })
  })

  describe('the inspection pair is a primary lookup, the path inspection of a child route is a relationship', () => {
    it('answers 404 for the pair on PUT and the generic refusal for the same id on a child route', async () => {
      actAs(companyActorA())
      const before = await snapshot()

      const pair = await rawOf(() =>
        updateInspection(
          jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA2), 'PUT', { notes: 'x' }),
          pairParams(IDS.workOrderA1, IDS.inspectionA2),
        ),
      )
      expect(pair.status).toBe(404)
      expect(pair.body).not.toBe(EXPECTED_LEGACY_BODY)

      const nested = await postResponse(IDS.inspectionA2, IDS.checklistItemA, 'absent')
      expectGenericRefusal(nested, 'absent', [IDS.inspectionA2])

      const removed = await rawOf(() =>
        deleteInspection(
          queryRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA2), 'DELETE'),
          pairParams(IDS.workOrderA1, IDS.inspectionA2),
        ),
      )
      expect(removed.status).toBe(404)
      expect(removed.body).not.toBe(EXPECTED_LEGACY_BODY)

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })

    it('answers 404 for a pair that does not exist and the generic refusal for the same id on a child route', async () => {
      actAs(companyActorA())
      const before = await snapshot()

      const pair = await rawOf(() =>
        updateInspection(
          jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.missing), 'PUT', { notes: 'x' }),
          pairParams(IDS.workOrderA1, IDS.missing),
        ),
      )
      expect(pair.status).toBe(404)
      expect(pair.body).not.toBe(EXPECTED_LEGACY_BODY)

      const nested = await postResponse(IDS.missing, IDS.checklistItemA, 'v1')
      expectGenericRefusal(nested, 'v1', [IDS.missing])

      expect(await snapshot()).toEqual(before)
      expectNoExternalEffects()
    })
  })

  describe('the refusal is the same for every locale', () => {
    it.each(['ar', 'en', 'ar-KW'])('answers the same bytes for Accept-Language %s', async (language) => {
      actAs(companyActorA())
      const raw = await rawOf(() =>
        createWorkOrder(
          jsonRequest(
            WORK_ORDERS_URL,
            'POST',
            authorizedWorkOrder({ customerId: IDS.customerB }),
            'absent',
            { 'Accept-Language': language },
          ),
        ),
      )
      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expectNoExternalEffects()
    })

    it('carries the catalogue code the client resolves, and no localized text', async () => {
      actAs(companyActorA())
      const raw = await rawOf(() =>
        createWorkOrder(
          jsonRequest(
            WORK_ORDERS_URL,
            'POST',
            authorizedWorkOrder({ customerId: IDS.customerB }),
            'v1',
            { 'Accept-Language': 'ar' },
          ),
        ),
      )
      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_V1_BODY)
      expectNoExternalEffects()
    })
  })

  describe('the dedicated mapper answers only after the transaction rejects', () => {
    it('every slice 1 write handler imports the shared validator and its mapper', () => {
      for (const handler of SLICE_ONE_HANDLERS) {
        const source = readFileSync(join(process.cwd(), handler), 'utf8')
        expect({ handler, imports: source.includes("from '@/lib/validation/tenant-references'") }).toEqual({
          handler,
          imports: true,
        })
        expect({
          handler,
          validator: VALIDATOR_ENTRY_POINTS.some((entry) => source.includes(entry)),
        }).toEqual({
          handler,
          validator: true,
        })
        expect({ handler, mapper: source.includes('referenceErrorResponse(') }).toEqual({
          handler,
          mapper: true,
        })
      }
    })

    it('the mapper is called with the request of the handler, from a catch block, before any other answer', () => {
      for (const handler of SLICE_ONE_HANDLERS) {
        const source = readFileSync(join(process.cwd(), handler), 'utf8')
        const calls = source.match(/referenceErrorResponse\(/g) ?? []
        const negotiated = source.match(/referenceErrorResponse\(\s*request\s*,/g) ?? []
        expect({ handler, calls: calls.length, negotiated: negotiated.length }).toEqual({
          handler,
          calls: calls.length,
          negotiated: calls.length,
        })

        const bodies = catchBodies(source)
        expect({ handler, catches: bodies.filter((body) => body.includes('referenceErrorResponse(')).length }).toEqual({
          handler,
          catches: calls.length,
        })

        for (const body of bodies) {
          expect({
            handler,
            validatorInCatch: VALIDATOR_ENTRY_POINTS.some((entry) => body.includes(entry)),
          }).toEqual({
            handler,
            validatorInCatch: false,
          })
        }

        for (const body of bodies.filter((value) => value.includes('referenceErrorResponse('))) {
          const mapperAt = body.indexOf('referenceErrorResponse(')
          const others = ['NextResponse.json(', 'hierarchyErrorResponse(', 'errorResponse(']
            .map((needle) => body.indexOf(needle))
            .filter((at) => at !== -1)
          if (others.length > 0) {
            expect({ handler, first: mapperAt < Math.min(...others) }).toEqual({ handler, first: true })
          }
        }
      }
    })
  })
})
