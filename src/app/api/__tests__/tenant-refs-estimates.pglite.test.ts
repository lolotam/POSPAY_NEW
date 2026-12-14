/** @jest-environment node */

/**
 * WSR-012 regression and acceptance evidence of spec 007, slice 1, for the
 * insurance estimate routes.
 *
 * The suite runs against two tenants on migrated PGlite storage, through the
 * real tenant transaction and the real scope loader. Every refusal is
 * compared on the raw bytes of the body, and every refusal has to leave the
 * business data, the document counters and the notifications untouched.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  branchActorA,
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
  invalidateStorageCache: jest.fn(),
}))

// The objects of the bucket of the test. Every stored object is counted, so a
// refused operation and a rolled-back transaction leave no object behind.
jest.mock('@/lib/files/r2', () => {
  const objects = new Map<string, Buffer>()
  return {
    // The private bucket is configured in this test (PR #230): its guards pass.
    assertPrivateStorageForUrls: jest.fn(),
    assertPrivateStorageConfigured: jest.fn(),
    isPrivateKey: jest.requireActual('@/lib/files/r2').isPrivateKey,
    normalizeObjectKey: jest.requireActual('@/lib/files/r2').normalizeObjectKey,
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

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import * as schema from '@/lib/db/schema'
import { POST as createEstimate } from '@/app/api/insurance-estimates/route'
import { PUT as updateEstimate, DELETE as deleteEstimate } from '@/app/api/insurance-estimates/[id]/route'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import {
  POST as addEstimateItem,
  PUT as updateEstimateItem,
  DELETE as deleteEstimateItem,
} from '@/app/api/insurance-estimates/[id]/items/route'
import { POST as applyTemplate } from '@/app/api/insurance-estimates/[id]/apply-template/route'
import {
  POST as uploadAttachment,
  DELETE as deleteAttachment,
} from '@/app/api/insurance-estimates/[id]/attachments/route'
import { POST as linkAttachments } from '@/app/api/insurance-estimates/[id]/attachments/link/route'
import { POST as submitEstimate } from '@/app/api/insurance-estimates/[id]/submit/route'
import { PUT as reviewEstimate } from '@/app/api/insurance-estimates/[id]/review/route'
import { POST as reviseEstimate } from '@/app/api/insurance-estimates/[id]/revise/route'
import * as r2Module from '@/lib/files/r2'
import { computeFileHash } from '@/lib/files'
import { pngBytes } from '@/test-utils/file-fixtures'

/** The objects of the bucket of the test, created by the mock of the bucket. */
const mockObjectStore = (r2Module as unknown as { __objects: Map<string, Buffer> }).__objects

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
 * The identifiers this suite adds to the shared fixture.
 *
 * The shared fixture file is never touched: the second insurance company of
 * tenant A, the draft estimates and the estimates that carry an unavailable
 * stored reference are seeded here, inside this file.
 */
const LOCAL = {
  /** A second insurance company of tenant A. */
  insuranceCompanyA2: '0a000000-0000-4000-8000-0000000001c1',
  /** An assessor of tenant A that belongs to the second insurance company. */
  assessorA2: '0a000000-0000-4000-8000-0000000001c2',
  /** A draft estimate of tenant A in the warehouse of branch A1. */
  draftEstimate: '0a000000-0000-4000-8000-0000000001c3',
  /** A draft estimate of tenant A in the warehouse of branch A2. */
  draftEstimateA2: '0a000000-0000-4000-8000-0000000001c4',
  /** A draft estimate of tenant A that is under review. */
  reviewEstimate: '0a000000-0000-4000-8000-0000000001c5',
  /** A second approved estimate of tenant A, with its own line. */
  otherEstimate: '0a000000-0000-4000-8000-0000000001c6',
  otherEstimateLine: '0a000000-0000-4000-8000-0000000001c7',
  /** An approved estimate whose customer belongs to tenant B. */
  estimateForeignCustomer: '0a000000-0000-4000-8000-0000000001c8',
  estimateForeignCustomerLine: '0a000000-0000-4000-8000-0000000001c9',
  /** An approved estimate that links a work order of tenant B. */
  estimateForeignWorkOrder: '0a000000-0000-4000-8000-0000000001ca',
  estimateForeignWorkOrderLine: '0a000000-0000-4000-8000-0000000001cb',
  /** An approved estimate whose work order list holds a work order of tenant B. */
  estimateForeignWorkOrderIds: '0a000000-0000-4000-8000-0000000001cc',
  estimateForeignWorkOrderIdsLine: '0a000000-0000-4000-8000-0000000001cd',
  /** An approved estimate with a line that points at a work order of tenant B. */
  estimateForeignLineLink: '0a000000-0000-4000-8000-0000000001ce',
  estimateForeignLineLinkLine: '0a000000-0000-4000-8000-0000000001cf',
  estimateForeignLineLinkOtherLine: '0a000000-0000-4000-8000-0000000001d0',
  /** An approved estimate with a line whose inventory item belongs to tenant B. */
  estimateForeignItem: '0a000000-0000-4000-8000-0000000001d1',
  estimateForeignItemLine: '0a000000-0000-4000-8000-0000000001d2',
  /** An approved estimate with a line whose service type belongs to tenant B. */
  estimateForeignService: '0a000000-0000-4000-8000-0000000001d3',
  estimateForeignServiceLine: '0a000000-0000-4000-8000-0000000001d4',
  /** A second line of the approved estimate of the shared fixture. */
  secondLineOfEstimateA: '0a000000-0000-4000-8000-0000000001d5',
} as const

function actAs(actor: { user: Record<string, unknown> }): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor.user.id)
}

function createRequest(body: Record<string, unknown>, mode: ContractMode = 'absent'): NextRequest {
  return new NextRequest('http://localhost/api/insurance-estimates', {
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
    new NextRequest(`http://localhost/api/insurance-estimates/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  ]
}

function deleteRequest(
  id: string,
  mode: ContractMode = 'absent',
): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest(`http://localhost/api/insurance-estimates/${id}`, {
      method: 'DELETE',
      headers: contractHeaders(mode),
    }),
    { params: Promise.resolve({ id }) },
  ]
}

function convertRequest(
  id: string,
  body: Record<string, unknown>,
  mode: ContractMode = 'absent',
): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest(`http://localhost/api/insurance-estimates/${id}/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  ]
}

/** A create body whose every reference belongs to tenant A. */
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
      { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
    ],
    ...overrides,
  }
}

/**
 * The generic refusal of the contract: HTTP 400, the body of the negotiated
 * representation, the contract header in `Vary`, and nothing that names the
 * unavailable record.
 */
function expectGenericRefusal(raw: RawResponse, mode: ContractMode, forbidden: string[] = []): void {
  expect(raw.status).toBe(400)
  expect(raw.body).toBe(expectedBody(mode))
  expect(variesByContract(raw.vary)).toBe(true)

  for (const value of forbidden) {
    expect(raw.body).not.toContain(value)
  }

  const parsed = JSON.parse(raw.body) as Record<string, unknown>
  expect(Object.keys(parsed).sort()).toEqual(mode === 'v1' ? ['error', 'issue'] : ['error'])
  expect(parsed.fieldIssues).toBeUndefined()
  expect(parsed.details).toBeUndefined()
  expect(parsed.params).toBeUndefined()
  expect(parsed.code).toBeUndefined()
  expect(parsed.reason).toBeUndefined()
  if (mode === 'v1') {
    expect(parsed.issue).toEqual({ code: 'VALIDATION_FAILED' })
  }
}

interface BusinessState {
  estimates: number
  estimateItems: number
  workOrders: number
  workOrderParts: number
  workOrderServices: number
  stockMovements: number
  counters: number
  warehouseStock: Array<{ id: string; currentStock: string }>
}

/** Everything a refused estimate operation has to leave untouched. */
async function businessState(): Promise<BusinessState> {
  return withoutTenant(async (tx) => {
    const [
      estimates,
      estimateItems,
      workOrders,
      workOrderParts,
      workOrderServices,
      stockMovements,
      counters,
      warehouseStock,
    ] = await Promise.all([
      tx.select({ id: schema.insuranceEstimates.id }).from(schema.insuranceEstimates),
      tx.select({ id: schema.insuranceEstimateItems.id }).from(schema.insuranceEstimateItems),
      tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
      tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts),
      tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
      tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements),
      // document_counters carries a composite key and no id column.
      tx.select({ series: schema.documentCounters.series }).from(schema.documentCounters),
      tx
        .select({ id: schema.warehouseStock.id, currentStock: schema.warehouseStock.currentStock })
        .from(schema.warehouseStock),
    ])

    return {
      estimates: estimates.length,
      estimateItems: estimateItems.length,
      workOrders: workOrders.length,
      workOrderParts: workOrderParts.length,
      workOrderServices: workOrderServices.length,
      stockMovements: stockMovements.length,
      counters: counters.length,
      warehouseStock: warehouseStock.map((row) => ({
        id: row.id,
        currentStock: String(row.currentStock),
      })),
    }
  })
}

/** The stored row of an estimate, read without the tenant scope. */
async function readEstimate(id: string) {
  return withoutTenant((tx) =>
    tx.query.insuranceEstimates.findFirst({
      where: (table, { eq: equals }) => equals(table.id, id),
    }),
  )
}

/** The conversion links of the lines of an estimate. */
async function readEstimateLinks(estimateId: string) {
  return withoutTenant((tx) =>
    tx
      .select({
        id: schema.insuranceEstimateItems.id,
        convertedToWorkOrderId: schema.insuranceEstimateItems.convertedToWorkOrderId,
      })
      .from(schema.insuranceEstimateItems)
      .where(eq(schema.insuranceEstimateItems.estimateId, estimateId)),
  )
}

interface EstimateSeed {
  id: string
  estimateNo: string
  status?: 'draft' | 'submitted' | 'under_review' | 'approved' | 'partially_approved' | 'rejected'
  customerId?: string | null
  vehicleId?: string | null
  warehouseId?: string | null
  insuranceCompanyId?: string | null
  assessorId?: string | null
  workOrderId?: string | null
  workOrderIds?: string[]
  holdStock?: boolean
}

/** Inserts an estimate of tenant A, with the references the case needs. */
async function seedEstimate(seed: EstimateSeed): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id: seed.id,
      tenantId: IDS.tenantA,
      estimateNo: seed.estimateNo,
      estimateType: 'insurance',
      customerId: seed.customerId === undefined ? IDS.customerA : seed.customerId,
      vehicleId: seed.vehicleId === undefined ? IDS.vehicleA : seed.vehicleId,
      warehouseId: seed.warehouseId === undefined ? IDS.warehouseA1 : seed.warehouseId,
      insuranceCompanyId:
        seed.insuranceCompanyId === undefined ? IDS.insuranceCompanyA : seed.insuranceCompanyId,
      assessorId: seed.assessorId === undefined ? IDS.assessorA : seed.assessorId,
      policyNumber: 'POL-ALPHA-001',
      claimNumber: `CLM-${seed.estimateNo}`,
      status: seed.status ?? 'approved',
      revisionNumber: 1,
      originalSubtotal: '90.000',
      originalTaxAmount: '0.000',
      originalTotal: '90.000',
      approvedSubtotal: '90.000',
      approvedTaxAmount: '0.000',
      approvedTotal: '90.000',
      createdBy: IDS.ownerA,
      workOrderId: seed.workOrderId === undefined ? null : seed.workOrderId,
      workOrderIds: seed.workOrderIds ?? [],
      holdStock: seed.holdStock ?? false,
    })
  })
}

interface LineSeed {
  id: string
  estimateId: string
  itemType: 'part' | 'service'
  itemId?: string | null
  serviceTypeId?: string | null
  quantity?: string | null
  unitPrice?: string | null
  hours?: string | null
  rate?: string | null
  status?: 'pending' | 'approved'
  convertedToWorkOrderId?: string | null
}

/** Inserts a line of an estimate of tenant A. */
async function seedEstimateLine(seed: LineSeed): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimateItems).values({
      id: seed.id,
      tenantId: IDS.tenantA,
      estimateId: seed.estimateId,
      itemType: seed.itemType,
      itemId: seed.itemId === undefined ? null : seed.itemId,
      serviceTypeId: seed.serviceTypeId === undefined ? null : seed.serviceTypeId,
      partName: seed.itemType === 'part' ? 'Alpha Shock Absorber' : null,
      description: seed.itemType === 'service' ? 'Alpha Alignment' : null,
      quantity: seed.quantity === undefined ? null : seed.quantity,
      unitPrice: seed.unitPrice === undefined ? null : seed.unitPrice,
      hours: seed.hours === undefined ? null : seed.hours,
      rate: seed.rate === undefined ? null : seed.rate,
      originalAmount: '90.000',
      approvedAmount: '90.000',
      status: seed.status ?? 'approved',
      convertedToWorkOrderId:
        seed.convertedToWorkOrderId === undefined ? null : seed.convertedToWorkOrderId,
      sortOrder: 0,
    })
  })
}

/** The master data this suite adds: a second insurance company of tenant A. */
async function seedLocalMasterData(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceCompanies).values({
      id: LOCAL.insuranceCompanyA2,
      tenantId: IDS.tenantA,
      name: 'Alpha Second Insurance',
      isActive: true,
    })
    await tx.insert(schema.insuranceAssessors).values({
      id: LOCAL.assessorA2,
      tenantId: IDS.tenantA,
      insuranceCompanyId: LOCAL.insuranceCompanyA2,
      name: 'Alpha Second Assessor',
      isActive: true,
    })
  })
}

describe('spec 007 slice 1: insurance estimates (WSR-012)', () => {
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
    await seedLocalMasterData()
  })

  describe('POST /api/insurance-estimates: authorized writes are preserved', () => {
    it('creates an estimate with authorized references and its line', async () => {
      actAs(companyActorA())
      const raw = await readRaw(await createEstimate(createRequest(authorizedEstimate())))
      expect(raw.status).toBe(200)

      const state = await businessState()
      expect(state.estimates).toBe(3) // two seeded estimates and the new one
      expect(state.estimateItems).toBe(3)
      expect(state.workOrders).toBe(3) // the seeded work orders are untouched
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('stores the authorized references of the new estimate', async () => {
      actAs(companyActorA())
      const raw = await readRaw(await createEstimate(createRequest(authorizedEstimate())))
      expect(raw.status).toBe(200)

      const body = JSON.parse(raw.body) as { id: string; estimateNo: string }
      const stored = await readEstimate(body.id)
      expect(stored?.customerId).toBe(IDS.customerA)
      expect(stored?.vehicleId).toBe(IDS.vehicleA)
      expect(stored?.warehouseId).toBe(IDS.warehouseA1)
      expect(stored?.insuranceCompanyId).toBe(IDS.insuranceCompanyA)
      expect(stored?.assessorId).toBe(IDS.assessorA)
      expect(stored?.claimNumber).toBe('CLM-ALPHA-001')
      expect(stored?.policyNumber).toBe('POL-ALPHA-001')
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('lets a branch actor use the warehouse of its own branch', async () => {
      actAs(branchActorA())
      const raw = await readRaw(await createEstimate(createRequest(authorizedEstimate())))
      expect(raw.status).toBe(200)
    })

    it('keeps a tenant-wide master available to a branch actor', async () => {
      actAs(branchActorA())
      const raw = await readRaw(
        await createEstimate(
          createRequest(authorizedEstimate({ insuranceCompanyId: IDS.insuranceCompanyA, assessorId: IDS.assessorA })),
        ),
      )
      expect(raw.status).toBe(200)
    })
  })

  describe('POST /api/insurance-estimates: an unavailable reference is refused', () => {
    it('refuses a foreign customer and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(createRequest(authorizedEstimate({ customerId: IDS.customerB })))
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.customerB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a customer that names no row and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(createRequest(authorizedEstimate({ customerId: IDS.missing })))
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a foreign vehicle and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(createRequest(authorizedEstimate({ vehicleId: IDS.vehicleB })))
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.vehicleB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a foreign warehouse and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(createRequest(authorizedEstimate({ warehouseId: IDS.warehouseB1 })))
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.warehouseB1])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a foreign insurance company and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(
        createRequest(authorizedEstimate({ insuranceCompanyId: IDS.insuranceCompanyB })),
      )
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.insuranceCompanyB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a foreign assessor and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(createRequest(authorizedEstimate({ assessorId: IDS.assessorB })))
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.assessorB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an assessor that belongs to another insurance company and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(
        createRequest(
          authorizedEstimate({
            insuranceCompanyId: LOCAL.insuranceCompanyA2,
            assessorId: IDS.assessorA,
          }),
        ),
      )
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.assessorA, LOCAL.insuranceCompanyA2])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a warehouse of another branch for a branch actor and writes nothing', async () => {
      actAs(branchActorA())
      const before = await businessState()
      const response = await createEstimate(createRequest(authorizedEstimate({ warehouseId: IDS.warehouseA2 })))
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.warehouseA2])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line whose inventory item belongs to another tenant and writes no line', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(
        createRequest(
          authorizedEstimate({
            items: [
              { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
              { itemType: 'part', itemId: IDS.itemB, partName: 'Beta Shock Absorber', quantity: 1, unitPrice: 40 },
            ],
          }),
        ),
      )
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line whose service type belongs to another tenant and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(
        createRequest(
          authorizedEstimate({
            items: [
              { itemType: 'service', serviceTypeId: IDS.serviceTypeB, hours: 1, rate: 50 },
            ],
          }),
        ),
      )
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('never lets a client acknowledgement waive tenant ownership', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const response = await createEstimate(
        createRequest(authorizedEstimate({ customerId: IDS.customerB, confirmCustomerMismatch: true })),
      )
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.customerB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/insurance-estimates: the refusal is the same in every representation', () => {
    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)('answers the same body for both in the %s representation', async (mode, body) => {
      actAs(companyActorA())

      const missing = await readRaw(
        await createEstimate(createRequest(authorizedEstimate({ customerId: IDS.missing }), mode)),
      )
      const foreign = await readRaw(
        await createEstimate(createRequest(authorizedEstimate({ customerId: IDS.customerB }), mode)),
      )

      expect(missing.status).toBe(400)
      expect(missing.body).toBe(body)
      expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
      expect(variesByContract(missing.vary)).toBe(true)
      expect(variesByContract(foreign.vary)).toBe(true)
      expect(sameHeaders(missing, foreign)).toBe(true)
      expect(expectedBody(mode)).toBe(body)
    })
  })

  describe('PUT /api/insurance-estimates/[id]: authorized writes are preserved', () => {
    beforeEach(async () => {
      await seedEstimate({
        id: LOCAL.draftEstimate,
        estimateNo: 'EST-SEED-DRAFT',
        status: 'draft',
      })
    })

    it('updates the fields of an estimate of the current tenant', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(LOCAL.draftEstimate, {
        incidentDescription: 'Bumper replaced after the collision.',
        odometerIn: 12100,
      })
      const raw = await readRaw(await updateEstimate(request, context))
      expect(raw.status).toBe(200)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.incidentDescription).toBe('Bumper replaced after the collision.')
      expect(stored?.odometerIn).toBe(12100)
    })

    it('accepts a free-text claim number and policy number', async () => {
      actAs(companyActorA())
      const [request, context] = updateRequest(LOCAL.draftEstimate, {
        claimNumber: 'CLM-ALPHA-2026-0001',
        policyNumber: 'POL-ALPHA-2026-0001',
      })
      const raw = await readRaw(await updateEstimate(request, context))
      expect(raw.status).toBe(200)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.claimNumber).toBe('CLM-ALPHA-2026-0001')
      expect(stored?.policyNumber).toBe('POL-ALPHA-2026-0001')
    })

    it('lets a company actor change an estimate of another branch', async () => {
      await seedEstimate({
        id: LOCAL.draftEstimateA2,
        estimateNo: 'EST-SEED-DRAFT-A2',
        status: 'draft',
        warehouseId: IDS.warehouseA2,
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(LOCAL.draftEstimateA2, {
        incidentDescription: 'Bumper replaced in branch A2.',
      })
      const raw = await readRaw(await updateEstimate(request, context))
      expect(raw.status).toBe(200)
    })

    it('keeps the scope of the stored warehouse for a branch actor', async () => {
      await seedEstimate({
        id: LOCAL.draftEstimateA2,
        estimateNo: 'EST-SEED-DRAFT-A2',
        status: 'draft',
        warehouseId: IDS.warehouseA2,
      })
      actAs(branchActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimateA2, {
        incidentDescription: 'Bumper replaced in branch A2.',
      })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      // The operation itself is outside the branch of the actor: the established
      // refusal of the scope stays, it is not a refusal of a supplied reference.
      expect(raw.status).toBe(403)
      expect(raw.body).toContain('BRANCH_OUT_OF_SCOPE')
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('R1-11: the update tells an omitted field from a cleared field', () => {
    // Review round 1, finding R1-11: the explicit null reaches the schema,
    // so a field the request omits and a field the request clears are two
    // different things. And the company that the save ignores is not
    // checked at all: a request that cannot change the company is never
    // refused because of it.
    it('clears the assessor when the request sends an explicit null', async () => {
      await seedEstimate({
        id: LOCAL.draftEstimate,
        estimateNo: 'EST-SEED-DRAFT',
        status: 'draft',
        insuranceCompanyId: IDS.insuranceCompanyA,
        assessorId: IDS.assessorA,
      })
      actAs(companyActorA())

      const [request, context] = updateRequest(LOCAL.draftEstimate, { assessorId: null })
      const raw = await readRaw(await updateEstimate(request, context))

      expect(raw.status).toBe(200)
      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.assessorId).toBeNull()
    })

    it('does not check the company that the save of a submitted estimate ignores', async () => {
      await seedEstimate({
        id: LOCAL.reviewEstimate,
        estimateNo: 'EST-SEED-REVIEW',
        status: 'submitted',
        insuranceCompanyId: IDS.insuranceCompanyA,
      })
      actAs(companyActorA())

      const [request, context] = updateRequest(LOCAL.reviewEstimate, {
        insuranceCompanyId: IDS.insuranceCompanyB,
        incidentDescription: 'The bumper was replaced.',
      })
      const raw = await readRaw(await updateEstimate(request, context))

      // The company of another company cannot be stored, and the save of a
      // submitted estimate ignores it: the request is not refused because of
      // a value it cannot use.
      expect(raw.status).toBe(200)
      const stored = await readEstimate(LOCAL.reviewEstimate)
      expect(stored?.insuranceCompanyId).toBe(IDS.insuranceCompanyA)
      expect(stored?.incidentDescription).toBe('The bumper was replaced.')
    })
  })

  describe('PUT /api/insurance-estimates/[id]: an unavailable reference is refused', () => {
    beforeEach(async () => {
      await seedEstimate({
        id: LOCAL.draftEstimate,
        estimateNo: 'EST-SEED-DRAFT',
        status: 'draft',
      })
    })

    it('refuses a foreign customer and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimate, { customerId: IDS.customerB })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.customerB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.customerId).toBe(IDS.customerA)
    })

    it('refuses a customer that names no row and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimate, { customerId: IDS.missing })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await businessState()).toEqual(before)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.customerId).toBe(IDS.customerA)
    })

    it('refuses a foreign vehicle and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimate, { vehicleId: IDS.vehicleB })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.vehicleB])
      expect(await businessState()).toEqual(before)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.vehicleId).toBe(IDS.vehicleA)
    })

    it('refuses a foreign insurance company and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimate, {
        insuranceCompanyId: IDS.insuranceCompanyB,
      })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.insuranceCompanyB])
      expect(await businessState()).toEqual(before)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.insuranceCompanyId).toBe(IDS.insuranceCompanyA)
    })

    it('refuses a foreign assessor and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimate, { assessorId: IDS.assessorB })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.assessorB])
      expect(await businessState()).toEqual(before)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.assessorId).toBe(IDS.assessorA)
    })

    it('refuses an assessor that belongs to another insurance company and keeps the stored relationship', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = updateRequest(LOCAL.draftEstimate, {
        insuranceCompanyId: LOCAL.insuranceCompanyA2,
        assessorId: IDS.assessorA,
      })
      const response = await updateEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.assessorA, LOCAL.insuranceCompanyA2])
      expect(await businessState()).toEqual(before)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored?.insuranceCompanyId).toBe(IDS.insuranceCompanyA)
      expect(stored?.assessorId).toBe(IDS.assessorA)
    })

    it('answers a missing and a foreign reference the same way in every representation', async () => {
      for (const mode of ['absent', 'v1', 'unsupported'] as const) {
        actAs(companyActorA())
        const missing = await readRaw(
          await updateEstimate(...updateRequest(LOCAL.draftEstimate, { customerId: IDS.missing }, mode)),
        )
        const foreign = await readRaw(
          await updateEstimate(...updateRequest(LOCAL.draftEstimate, { customerId: IDS.customerB }, mode)),
        )

        expect(missing.status).toBe(400)
        expect(missing.body).toBe(expectedBody(mode))
        expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
        expect(variesByContract(missing.vary)).toBe(true)
        expect(variesByContract(foreign.vary)).toBe(true)
        expect(sameHeaders(missing, foreign)).toBe(true)
      }
    })
  })

  describe('DELETE /api/insurance-estimates/[id]', () => {
    beforeEach(async () => {
      await seedEstimate({
        id: LOCAL.draftEstimate,
        estimateNo: 'EST-SEED-DRAFT',
        status: 'draft',
      })
    })

    it('deletes a draft estimate of the current tenant and its lines', async () => {
      actAs(companyActorA())
      const [request, context] = deleteRequest(LOCAL.draftEstimate)
      const raw = await readRaw(await deleteEstimate(request, context))
      expect(raw.status).toBe(200)

      const stored = await readEstimate(LOCAL.draftEstimate)
      expect(stored).toBeUndefined()
      expect(await readEstimateLinks(LOCAL.draftEstimate)).toEqual([])
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('CX-R2-04: removes the file rows of the attachments of the estimate with it', async () => {
      const fileId = '0a000000-0000-4000-8000-0000000004a1'
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: fileId,
          tenantId: IDS.tenantA,
          fileName: 'late-upload.png',
          fileUrl: 'https://r2.test/alpha-garage/aa/late-upload.png',
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'c'.repeat(64),
          isPrivate: false,
          isFolder: false,
          attachedToType: 'estimate',
          attachedToId: LOCAL.draftEstimate,
          category: 'damage',
          uploadedBy: IDS.ownerA,
        })
      })
      actAs(companyActorA())
      const [request, context] = deleteRequest(LOCAL.draftEstimate)
      const raw = await readRaw(await deleteEstimate(request, context))
      expect(raw.status).toBe(200)

      const left = await withoutTenant(async (tx) =>
        tx.select({ id: schema.files.id }).from(schema.files).where(eq(schema.files.id, fileId)),
      )
      expect(left).toEqual([])
    })

    it('refuses a branch person when a file of the estimate stayed in another branch, and deletes nothing', async () => {
      const fileId = '0a000000-0000-4000-8000-0000000004a2'
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: fileId,
          tenantId: IDS.tenantA,
          fileName: 'other-branch.png',
          fileUrl: 'https://r2.test/alpha-garage/aa/other-branch.png',
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'd'.repeat(64),
          isPrivate: false,
          isFolder: false,
          attachedToType: 'estimate',
          attachedToId: LOCAL.draftEstimate,
          // A linked row keeps the branch of its source after the stock
          // location of the estimate moved.
          branchId: IDS.branchA2,
          linkSourceBranchId: IDS.branchA2,
          category: 'damage',
          uploadedBy: IDS.ownerA,
        })
      })
      actAs(branchActorA())
      const [request, context] = deleteRequest(LOCAL.draftEstimate)
      const raw = await readRaw(await deleteEstimate(request, context))
      expect(raw.status).toBe(403)

      expect(await readEstimate(LOCAL.draftEstimate)).toBeDefined()
      const left = await withoutTenant(async (tx) =>
        tx.select({ id: schema.files.id }).from(schema.files).where(eq(schema.files.id, fileId)),
      )
      expect(left).toHaveLength(1)
    })

    it('answers an estimate of another tenant like an estimate that does not exist and deletes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = deleteRequest(IDS.estimateB)
      const response = await deleteEstimate(request, context)
      const raw = await readRaw(response)

      expect(raw.status).toBe(404)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const stored = await readEstimate(IDS.estimateB)
      expect(stored).toBeDefined()
    })
  })

  describe('POST /api/insurance-estimates/[id]/convert: authorized conversions are preserved', () => {
    it('converts an approved estimate into a work order', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(IDS.estimateA, {})
      const raw = await readRaw(await convertEstimate(request, context))
      expect(raw.status).toBe(200)

      const body = JSON.parse(raw.body) as { success: boolean; workOrder: { id: string } }
      expect(body.success).toBe(true)

      const state = await businessState()
      expect(state.workOrders).toBe(before.workOrders + 1)
      expect(state.workOrderParts).toBe(before.workOrderParts + 1)
      expect(state.counters).toBe(before.counters + 1)

      const stored = await readEstimate(IDS.estimateA)
      expect(stored?.status).toBe('work_order_created')
      expect(stored?.workOrderId).toBe(body.workOrder.id)
      expect(stored?.workOrderIds).toEqual([body.workOrder.id])

      const links = await readEstimateLinks(IDS.estimateA)
      expect(links).toEqual([
        { id: IDS.estimateLineA, convertedToWorkOrderId: body.workOrder.id },
      ])
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(2)
    })

    it('answers the stock of an authorized estimate for checkOnly and writes nothing', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(IDS.estimateA, { checkOnly: true })
      const raw = await readRaw(await convertEstimate(request, context))
      expect(raw.status).toBe(200)

      const body = JSON.parse(raw.body) as { checkOnly: boolean; canConvert: boolean }
      expect(body.checkOnly).toBe(true)
      expect(body.canConvert).toBe(true)

      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('applies a skip decision whose identifier is written in another case', async () => {
      actAs(companyActorA())
      const [request, context] = convertRequest(IDS.estimateA, {
        itemAdjustments: [{ itemId: IDS.estimateLineA.toUpperCase(), action: 'skip' }],
      })
      const raw = await readRaw(await convertEstimate(request, context))

      // The only line of this estimate is skipped, so the route answers its own
      // refusal instead of converting the line it was told to skip.
      expect(raw.status).toBe(400)
      expect(raw.body).toContain('No items could be converted')

      const line = await readLine(IDS.estimateLineA)
      expect(line?.convertedToWorkOrderId).toBeNull()
      expect(line?.conversionSkippedReason).toContain('Skipped by user')
    })

    it('skips only the line whose identifier is written in another case', async () => {
      actAs(companyActorA())
      await seedEstimateLine({
        id: LOCAL.secondLineOfEstimateA,
        estimateId: IDS.estimateA,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '1.000',
        unitPrice: '45.000',
        status: 'approved',
      })
      const [request, context] = convertRequest(IDS.estimateA, {
        itemAdjustments: [{ itemId: IDS.estimateLineA.toUpperCase(), action: 'skip' }],
      })
      const raw = await readRaw(await convertEstimate(request, context))
      expect(raw.status).toBe(200)

      const body = JSON.parse(raw.body) as {
        converted: { parts: number }
        skipped: { byUser: number }
        workOrder: { id: string }
      }
      expect(body.converted.parts).toBe(1)
      expect(body.skipped.byUser).toBe(1)

      const links = await readEstimateLinks(IDS.estimateA)
      expect(links).toHaveLength(2)
      expect(links).toEqual(
        expect.arrayContaining([
          { id: IDS.estimateLineA, convertedToWorkOrderId: null },
          { id: LOCAL.secondLineOfEstimateA, convertedToWorkOrderId: body.workOrder.id },
        ]),
      )
    })

    it('applies a partial decision whose identifier is written in another case', async () => {
      actAs(companyActorA())
      const [request, context] = convertRequest(IDS.estimateA, {
        itemAdjustments: [{ itemId: IDS.estimateLineA.toUpperCase(), action: 'partial', quantity: 1 }],
      })
      const raw = await readRaw(await convertEstimate(request, context))
      expect(raw.status).toBe(200)

      const body = JSON.parse(raw.body) as {
        converted: { parts: number; partialParts: number }
        workOrder: { parts: Array<{ quantity: string }> } | null
      }
      expect(body.converted.parts).toBe(1)
      expect(body.converted.partialParts).toBe(1)
      expect(Number(body.workOrder?.parts[0]?.quantity)).toBe(1)
    })

    it('never takes FOR SHARE on an inventory item it locks for update', async () => {
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const [request, context] = convertRequest(IDS.estimateA, {})
      const raw = await readRaw(await convertEstimate(request, context))
      expect(raw.status).toBe(200)

      const itemReads = recordedStatements.filter((text) => /"items"/.test(text))
      expect(itemReads.length).toBeGreaterThan(0)
      expect(itemReads.some((text) => /\bfor share\b/.test(text))).toBe(false)
      expect(itemReads.some((text) => /\bfor update\b/.test(text))).toBe(true)
    })
  })

  describe('POST /api/insurance-estimates/[id]/convert: an unavailable reference is refused', () => {
    it('refuses an adjustment that names no line of the estimate and creates no work order', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(IDS.estimateA, {
        itemAdjustments: [{ itemId: IDS.missing, action: 'convert' }],
      })
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an adjustment that names a line of another tenant and creates no work order', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(IDS.estimateA, {
        itemAdjustments: [{ itemId: IDS.estimateLineB, action: 'convert' }],
      })
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an adjustment that names a line of another estimate and creates no work order', async () => {
      await seedEstimate({
        id: LOCAL.otherEstimate,
        estimateNo: 'EST-SEED-OTHER',
        status: 'approved',
      })
      await seedEstimateLine({
        id: LOCAL.otherEstimateLine,
        estimateId: LOCAL.otherEstimate,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '1.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(IDS.estimateA, {
        itemAdjustments: [{ itemId: LOCAL.otherEstimateLine, action: 'convert' }],
      })
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [LOCAL.otherEstimateLine])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose customer belongs to another tenant and creates no work order', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignCustomer,
        estimateNo: 'EST-SEED-FOREIGN-CUSTOMER',
        status: 'approved',
        customerId: IDS.customerB,
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignCustomerLine,
        estimateId: LOCAL.estimateForeignCustomer,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignCustomer, {})
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.customerB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate that links a work order of another tenant and creates no work order', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignWorkOrder,
        estimateNo: 'EST-SEED-FOREIGN-WORK-ORDER',
        status: 'approved',
        workOrderId: IDS.workOrderB,
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignWorkOrderLine,
        estimateId: LOCAL.estimateForeignWorkOrder,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignWorkOrder, {})
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.workOrderB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const stored = await readEstimate(LOCAL.estimateForeignWorkOrder)
      expect(stored?.workOrderId).toBe(IDS.workOrderB)
      expect(stored?.workOrderIds).toEqual([])
      expect(stored?.status).toBe('approved')
    })

    it('refuses an estimate whose work order list holds a work order of another tenant', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignWorkOrderIds,
        estimateNo: 'EST-SEED-FOREIGN-WORK-ORDER-IDS',
        status: 'approved',
        workOrderIds: [IDS.workOrderB],
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignWorkOrderIdsLine,
        estimateId: LOCAL.estimateForeignWorkOrderIds,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignWorkOrderIds, {})
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.workOrderB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const stored = await readEstimate(LOCAL.estimateForeignWorkOrderIds)
      expect(stored?.workOrderIds).toEqual([IDS.workOrderB])
      expect(stored?.status).toBe('approved')
    })

    it('refuses a line that points at a work order of another tenant and creates no work order', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignLineLink,
        estimateNo: 'EST-SEED-FOREIGN-LINE-LINK',
        status: 'approved',
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignLineLinkLine,
        estimateId: LOCAL.estimateForeignLineLink,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
        convertedToWorkOrderId: IDS.workOrderB,
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignLineLinkOtherLine,
        estimateId: LOCAL.estimateForeignLineLink,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '1.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignLineLink, {})
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.workOrderB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()

      const links = await readEstimateLinks(LOCAL.estimateForeignLineLink)
      expect(links.map((line) => line.convertedToWorkOrderId)).toEqual([IDS.workOrderB, null])
    })

    it('refuses a line whose inventory item belongs to another tenant and creates no work order', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignItem,
        estimateNo: 'EST-SEED-FOREIGN-ITEM',
        status: 'approved',
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignItemLine,
        estimateId: LOCAL.estimateForeignItem,
        itemType: 'part',
        itemId: IDS.itemB,
        quantity: '2.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignItem, {})
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line whose service type belongs to another tenant and creates no work order', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignService,
        estimateNo: 'EST-SEED-FOREIGN-SERVICE',
        status: 'approved',
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignServiceLine,
        estimateId: LOCAL.estimateForeignService,
        itemType: 'service',
        serviceTypeId: IDS.serviceTypeB,
        hours: '1.00',
        rate: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignService, {})
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an unavailable adjustment for checkOnly and discloses no stock', async () => {
      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(IDS.estimateA, {
        checkOnly: true,
        itemAdjustments: [{ itemId: IDS.estimateLineB, action: 'convert' }],
      })
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineB])
      expect(raw.body).not.toContain('stockInfo')
      expect(raw.body).not.toContain('availableStock')
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate that links a work order of another tenant for checkOnly and discloses no stock', async () => {
      await seedEstimate({
        id: LOCAL.estimateForeignWorkOrder,
        estimateNo: 'EST-SEED-FOREIGN-WORK-ORDER',
        status: 'approved',
        workOrderId: IDS.workOrderB,
      })
      await seedEstimateLine({
        id: LOCAL.estimateForeignWorkOrderLine,
        estimateId: LOCAL.estimateForeignWorkOrder,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })

      actAs(companyActorA())
      const before = await businessState()
      const [request, context] = convertRequest(LOCAL.estimateForeignWorkOrder, { checkOnly: true })
      const response = await convertEstimate(request, context)
      const raw = await readRaw(response)

      expectGenericRefusal(raw, 'absent', [IDS.workOrderB])
      expect(raw.body).not.toContain('stockInfo')
      expect(raw.body).not.toContain('availableStock')
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('answers a missing and a foreign reference the same way in every representation', async () => {
      for (const mode of ['absent', 'v1', 'unsupported'] as const) {
        actAs(companyActorA())
        const missing = await readRaw(
          await convertEstimate(
            ...convertRequest(
              IDS.estimateA,
              { itemAdjustments: [{ itemId: IDS.missing, action: 'convert' }] },
              mode,
            ),
          ),
        )
        const foreign = await readRaw(
          await convertEstimate(
            ...convertRequest(
              IDS.estimateA,
              { itemAdjustments: [{ itemId: IDS.estimateLineB, action: 'convert' }] },
              mode,
            ),
          ),
        )

        expect(missing.status).toBe(400)
        expect(missing.body).toBe(expectedBody(mode))
        expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
        expect(variesByContract(missing.vary)).toBe(true)
        expect(variesByContract(foreign.vary)).toBe(true)
        expect(sameHeaders(missing, foreign)).toBe(true)
      }
    })
  })

  describe('SC-009: a refused estimate operation produces no notification', () => {
    it('creates no notification for a refused save carrying a foreign customer', async () => {
      await seedEstimate({
        id: LOCAL.reviewEstimate,
        estimateNo: 'EST-SEED-REVIEW',
        status: 'under_review',
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(LOCAL.reviewEstimate, {
        customerId: IDS.customerB,
        status: 'approved',
      })
      const raw = await readRaw(await updateEstimate(request, context))

      expect(raw.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('creates no notification for a refused create carrying a foreign vehicle', async () => {
      actAs(companyActorA())
      const raw = await readRaw(
        await createEstimate(createRequest(authorizedEstimate({ vehicleId: IDS.vehicleB }))),
      )
      expect(raw.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('notifies with the identifiers of the current tenant only on a valid save', async () => {
      await seedEstimate({
        id: LOCAL.reviewEstimate,
        estimateNo: 'EST-SEED-REVIEW',
        status: 'under_review',
      })
      actAs(companyActorA())
      const [request, context] = updateRequest(LOCAL.reviewEstimate, { status: 'approved' })
      const raw = await readRaw(await updateEstimate(request, context))
      expect(raw.status).toBe(200)

      const payloads = JSON.stringify(mockTriggerNotification.mock.calls)
      expect(payloads).not.toContain(IDS.customerB)
      expect(payloads).not.toContain(IDS.vehicleB)
      expect(payloads).not.toContain(IDS.assessorB)
    })
  })

  // ---------------------------------------------------------------------------
  // The remaining estimate routes: lines, templates, attachments, submission,
  // review and revision (T029, T052 to T058).
  // ---------------------------------------------------------------------------

  const FAMILY = {
    draft: '0a000000-0000-4000-8000-000000000401',
    draftLineOne: '0a000000-0000-4000-8000-000000000402',
    draftLineTwo: '0a000000-0000-4000-8000-000000000403',
    submitted: '0a000000-0000-4000-8000-000000000404',
    submittedLine: '0a000000-0000-4000-8000-000000000405',
    rejected: '0a000000-0000-4000-8000-000000000406',
    rejectedLine: '0a000000-0000-4000-8000-000000000407',
    reviewed: '0a000000-0000-4000-8000-000000000408',
    reviewedLinePending: '0a000000-0000-4000-8000-000000000409',
    reviewedLineApproved: '0a000000-0000-4000-8000-00000000040a',
    templateAuthorized: '0a000000-0000-4000-8000-000000000410',
    templateForeignItem: '0a000000-0000-4000-8000-000000000411',
    templateForeignService: '0a000000-0000-4000-8000-000000000412',
    templateMixed: '0a000000-0000-4000-8000-000000000413',
    templateInactive: '0a000000-0000-4000-8000-000000000414',
    fileOnDraft: '0a000000-0000-4000-8000-000000000420',
    fileOnOtherEstimate: '0a000000-0000-4000-8000-000000000421',
    fileOnBranchA2: '0a000000-0000-4000-8000-000000000422',
    fileForeign: '0a000000-0000-4000-8000-000000000423',
    fileNoParent: '0a000000-0000-4000-8000-000000000424',
  } as const

  /** The hash of the bytes every upload of this suite carries. */
  const UPLOAD_HASH = computeFileHash(Buffer.from(pngBytes()))

  interface FamilySeed {
    estimate: string
    line: string
    status?: 'draft' | 'submitted' | 'approved' | 'rejected'
    warehouseId?: string
    lineStatus?: 'pending' | 'approved'
    itemId?: string | null
    serviceTypeId?: string | null
    convertedToWorkOrderId?: string | null
  }

  /** Inserts an estimate of tenant A with one line, the way the routes read it. */
  async function seedPair(seed: FamilySeed): Promise<void> {
    await seedEstimate({
      id: seed.estimate,
      estimateNo: 'EST-FAM-' + seed.estimate.slice(-4),
      status: seed.status ?? 'draft',
      warehouseId: seed.warehouseId,
    })
    await seedEstimateLine({
      id: seed.line,
      estimateId: seed.estimate,
      itemType: seed.serviceTypeId ? 'service' : 'part',
      itemId: seed.serviceTypeId ? null : seed.itemId === undefined ? IDS.itemA : seed.itemId,
      serviceTypeId: seed.serviceTypeId ?? null,
      quantity: '2.000',
      unitPrice: '45.000',
      hours: '1.00',
      rate: '45.000',
      status: seed.lineStatus ?? 'pending',
      convertedToWorkOrderId: seed.convertedToWorkOrderId ?? null,
    })
  }

  /** Points one reference column of a seeded estimate at another row. */
  async function pointEstimateAt(
    id: string,
    column: 'customerId' | 'vehicleId' | 'warehouseId' | 'insuranceCompanyId',
    value: string,
  ): Promise<void> {
    await withoutTenant(async (tx) => {
      const values: Record<string, string> = {}
      values[column] = value
      await tx
        .update(schema.insuranceEstimates)
        .set(values as Partial<typeof schema.insuranceEstimates.$inferInsert>)
        .where(eq(schema.insuranceEstimates.id, id))
    })
  }

  /** Points one reference column of a seeded line at another row. */
  async function pointLineAt(
    id: string,
    column: 'itemId' | 'serviceTypeId' | 'convertedToWorkOrderId',
    value: string,
  ): Promise<void> {
    await withoutTenant(async (tx) => {
      const values: Record<string, string> = {}
      values[column] = value
      await tx
        .update(schema.insuranceEstimateItems)
        .set(values as Partial<typeof schema.insuranceEstimateItems.$inferInsert>)
        .where(eq(schema.insuranceEstimateItems.id, id))
    })
  }

  /** Inserts an estimate template of tenant A. */
  async function seedTemplate(id: string, items: unknown[], isActive = true): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.estimateTemplates).values({
        id,
        tenantId: IDS.tenantA,
        name: 'Family Template ' + id.slice(-4),
        itemsTemplate: items,
        isActive,
        createdBy: IDS.ownerA,
      })
    })
  }

  interface FileSeed {
    id: string
    attachedToId: string | null
    attachedToType?: string | null
    branchId?: string | null
    contentHash: string
    fileUrl: string
    tenantId?: string
    uploadedBy?: string
    isPrivate?: boolean
  }

  /** Inserts a row of the unified files table. */
  async function seedFile(seed: FileSeed): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.files).values({
        id: seed.id,
        tenantId: seed.tenantId ?? IDS.tenantA,
        fileName: 'seed.png',
        fileUrl: seed.fileUrl,
        fileSize: 68,
        fileType: 'image/png',
        contentHash: seed.contentHash,
        isPrivate: seed.isPrivate ?? false,
        isFolder: false,
        attachedToType: seed.attachedToType === undefined ? 'estimate' : seed.attachedToType,
        attachedToId: seed.attachedToId,
        branchId: seed.branchId ?? null,
        category: 'damage',
        description: 'Seeded attachment',
        uploadedBy: seed.uploadedBy ?? IDS.ownerA,
      })
    })
  }

  /** The stored line of an estimate, read without the tenant scope. */
  async function readLine(id: string) {
    return withoutTenant((tx) =>
      tx.query.insuranceEstimateItems.findFirst({
        where: (table, { eq: equals }) => equals(table.id, id),
      }),
    )
  }

  /** The revisions of an estimate, read without the tenant scope. */
  async function readRevisions(estimateId: string) {
    return withoutTenant((tx) =>
      tx
        .select({
          id: schema.insuranceEstimateRevisions.id,
          revisionNumber: schema.insuranceEstimateRevisions.revisionNumber,
          changeReason: schema.insuranceEstimateRevisions.changeReason,
        })
        .from(schema.insuranceEstimateRevisions)
        .where(eq(schema.insuranceEstimateRevisions.estimateId, estimateId)),
    )
  }

  interface FamilyState {
    estimates: Array<{
      id: string
      status: string
      revisionNumber: number
      originalTotal: string
      approvedTotal: string
    }>
    lines: Array<{
      id: string
      estimateId: string
      itemId: string | null
      serviceTypeId: string | null
      status: string
      quantity: string | null
      approvedAmount: string | null
      convertedToWorkOrderId: string | null
    }>
    files: Array<{
      id: string
      attachedToId: string | null
      contentHash: string | null
      branchId: string | null
      linkSourceBranchId: string | null
      linkedFromFileId: string | null
      isPrivate: boolean
      fileUrl: string
    }>
    revisions: number
    objects: string[]
  }

  /** Everything a refused operation of the remaining routes has to leave untouched. */
  async function familyState(): Promise<FamilyState> {
    return withoutTenant(async (tx) => {
      const [estimates, lines, files, revisions] = await Promise.all([
        tx
          .select({
            id: schema.insuranceEstimates.id,
            status: schema.insuranceEstimates.status,
            revisionNumber: schema.insuranceEstimates.revisionNumber,
            originalTotal: schema.insuranceEstimates.originalTotal,
            approvedTotal: schema.insuranceEstimates.approvedTotal,
          })
          .from(schema.insuranceEstimates),
        tx
          .select({
            id: schema.insuranceEstimateItems.id,
            estimateId: schema.insuranceEstimateItems.estimateId,
            itemId: schema.insuranceEstimateItems.itemId,
            serviceTypeId: schema.insuranceEstimateItems.serviceTypeId,
            status: schema.insuranceEstimateItems.status,
            quantity: schema.insuranceEstimateItems.quantity,
            approvedAmount: schema.insuranceEstimateItems.approvedAmount,
            convertedToWorkOrderId: schema.insuranceEstimateItems.convertedToWorkOrderId,
          })
          .from(schema.insuranceEstimateItems),
        tx
          .select({
            id: schema.files.id,
            attachedToId: schema.files.attachedToId,
            contentHash: schema.files.contentHash,
            branchId: schema.files.branchId,
            linkSourceBranchId: schema.files.linkSourceBranchId,
            linkedFromFileId: schema.files.linkedFromFileId,
            isPrivate: schema.files.isPrivate,
            fileUrl: schema.files.fileUrl,
          })
          .from(schema.files),
        tx.select({ id: schema.insuranceEstimateRevisions.id }).from(schema.insuranceEstimateRevisions),
      ])

      const byId = <T extends { id: string }>(rows: T[]): T[] =>
        [...rows].sort((a, b) => a.id.localeCompare(b.id))

      return {
        estimates: byId(estimates).map((row) => ({
          id: row.id,
          status: row.status,
          revisionNumber: row.revisionNumber,
          originalTotal: String(row.originalTotal),
          approvedTotal: String(row.approvedTotal),
        })),
        lines: byId(lines).map((row) => ({
          id: row.id,
          estimateId: row.estimateId,
          itemId: row.itemId,
          serviceTypeId: row.serviceTypeId,
          status: row.status,
          quantity: row.quantity === null ? null : String(row.quantity),
          approvedAmount: row.approvedAmount === null ? null : String(row.approvedAmount),
          convertedToWorkOrderId: row.convertedToWorkOrderId,
        })),
        files: byId(files),
        revisions: revisions.length,
        objects: [...mockObjectStore.keys()].sort(),
      }
    })
  }

  /**
   * Reads the answer of a handler that may let the database answer instead.
   *
   * Before the shared validator is integrated, the foreign key of an
   * unavailable reference reaches the caller as a thrown error; the synthetic
   * 500 keeps the comparison on the response contract.
   */
  async function rawOf(run: () => Promise<Response | undefined>): Promise<RawResponse> {
    try {
      return await readRaw(await run())
    } catch (error) {
      return { status: 500, body: JSON.stringify({ thrown: String(error) }), headers: {}, vary: null }
    }
  }

  function estimateUrl(id: string, suffix = ''): string {
    return 'http://localhost/api/insurance-estimates/' + id + suffix
  }

  function idParams(id: string): { params: Promise<{ id: string }> } {
    return { params: Promise.resolve({ id }) }
  }

  function jsonRequest(url: string, method: string, body: unknown, mode: ContractMode = 'absent'): NextRequest {
    return new NextRequest(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
      body: JSON.stringify(body),
    })
  }

  function queryRequest(url: string, method: string, mode: ContractMode = 'absent'): NextRequest {
    return new NextRequest(url, { method, headers: contractHeaders(mode) })
  }

  function uploadRequest(url: string, mode: ContractMode = 'absent'): NextRequest {
    const form = new FormData()
    form.append('file', new File([pngBytes()], 'photo.png', { type: 'image/png' }))
    form.append('category', 'damage')
    return new NextRequest(url, { method: 'POST', headers: contractHeaders(mode), body: form })
  }

  function postItem(estimateId: string, body: Record<string, unknown>, mode: ContractMode = 'absent') {
    return () =>
      addEstimateItem(
        jsonRequest(estimateUrl(estimateId, '/items'), 'POST', body, mode),
        idParams(estimateId),
      )
  }

  function putItem(estimateId: string, body: Record<string, unknown>, mode: ContractMode = 'absent') {
    return () =>
      updateEstimateItem(
        jsonRequest(estimateUrl(estimateId, '/items'), 'PUT', body, mode),
        idParams(estimateId),
      )
  }

  function deleteItem(estimateId: string, lineId: string, mode: ContractMode = 'absent') {
    return () =>
      deleteEstimateItem(
        queryRequest(estimateUrl(estimateId, '/items?itemId=' + lineId), 'DELETE', mode),
        idParams(estimateId),
      )
  }

  function postTemplate(estimateId: string, templateId: string, mode: ContractMode = 'absent') {
    return () =>
      applyTemplate(
        jsonRequest(estimateUrl(estimateId, '/apply-template'), 'POST', { templateId }, mode),
        idParams(estimateId),
      )
  }

  function postUpload(estimateId: string, mode: ContractMode = 'absent') {
    return () => uploadAttachment(uploadRequest(estimateUrl(estimateId, '/attachments'), mode), idParams(estimateId))
  }

  function deleteUpload(estimateId: string, attachmentId: string, mode: ContractMode = 'absent') {
    return () =>
      deleteAttachment(
        queryRequest(estimateUrl(estimateId, '/attachments?attachmentId=' + attachmentId), 'DELETE', mode),
        idParams(estimateId),
      )
  }

  function postLink(estimateId: string, attachmentIds: string[], mode: ContractMode = 'absent') {
    return () =>
      linkAttachments(
        jsonRequest(estimateUrl(estimateId, '/attachments/link'), 'POST', { attachmentIds }, mode),
        idParams(estimateId),
      )
  }

  function postSubmit(estimateId: string, mode: ContractMode = 'absent') {
    return () => submitEstimate(queryRequest(estimateUrl(estimateId, '/submit'), 'POST', mode), idParams(estimateId))
  }

  function putReview(estimateId: string, body: Record<string, unknown>, mode: ContractMode = 'absent') {
    return () =>
      reviewEstimate(jsonRequest(estimateUrl(estimateId, '/review'), 'PUT', body, mode), idParams(estimateId))
  }

  function postRevise(estimateId: string, body: Record<string, unknown> = {}, mode: ContractMode = 'absent') {
    return () =>
      reviseEstimate(jsonRequest(estimateUrl(estimateId, '/revise'), 'POST', body, mode), idParams(estimateId))
  }

  /** A part line body whose every reference belongs to tenant A. */
  function partLine(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      itemType: 'part',
      itemId: IDS.itemA,
      partName: 'Alpha Shock Absorber',
      quantity: '2',
      unitPrice: '50',
      ...overrides,
    }
  }

  /** A service line body whose every reference belongs to tenant A. */
  function serviceLine(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      itemType: 'service',
      serviceTypeId: IDS.serviceTypeA,
      description: 'Alpha Alignment',
      hours: '1',
      rate: '50',
      ...overrides,
    }
  }

  describe('POST /api/insurance-estimates/[id]/items: the supplied line references', () => {
    it('adds an authorized part line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postItem(FAMILY.draft, partLine()))

      expect(raw.status).toBe(200)
      const after = await familyState()
      expect(after.lines.length).toBe(before.lines.length + 1)
      expect(after.revisions).toBe(before.revisions)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('adds an authorized service line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postItem(FAMILY.draft, serviceLine()))

      expect(raw.status).toBe(200)
      const after = await familyState()
      expect(after.lines.length).toBe(before.lines.length + 1)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses an inventory item of another tenant and writes no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postItem(FAMILY.draft, partLine({ itemId: IDS.itemB, partName: 'Beta Shock Absorber' })))

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an inventory item that names no row and writes no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postItem(FAMILY.draft, partLine({ itemId: IDS.missing })))

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a service type of another tenant and writes no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postItem(FAMILY.draft, serviceLine({ serviceTypeId: IDS.serviceTypeB })))

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line of an estimate whose stock location belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne, warehouseId: IDS.warehouseB1 })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postItem(FAMILY.draft, partLine()))

      expectGenericRefusal(raw, 'absent', [IDS.warehouseB1])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('answers a missing and a foreign inventory item the same way in every representation', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      for (const mode of ['absent', 'v1', 'unsupported'] as const) {
        actAs(companyActorA())
        const missing = await rawOf(postItem(FAMILY.draft, partLine({ itemId: IDS.missing }), mode))
        const foreign = await rawOf(postItem(FAMILY.draft, partLine({ itemId: IDS.itemB }), mode))

        expect(missing.status).toBe(400)
        expect(missing.body).toBe(expectedBody(mode))
        expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
        expect(variesByContract(missing.vary)).toBe(true)
        expect(variesByContract(foreign.vary)).toBe(true)
        expect(sameHeaders(missing, foreign)).toBe(true)
      }
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postItem(IDS.missing, partLine()))
      expect(raw.status).toBe(404)
    })
  })

  describe('PUT /api/insurance-estimates/[id]/items: the line and its consumed references', () => {
    it('updates an authorized line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: FAMILY.draftLineOne, quantity: '3', unitPrice: '60' }),
      )

      expect(raw.status).toBe(200)
      const line = await readLine(FAMILY.draftLineOne)
      expect(Number(line?.quantity)).toBe(3)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses a line that belongs to another estimate', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: IDS.estimateLineA, quantity: '3', unitPrice: '60' }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineA])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line of another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: IDS.estimateLineB, quantity: '3', unitPrice: '60' }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line id that names no row', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(putItem(FAMILY.draft, { itemId: IDS.missing, quantity: '3', unitPrice: '60' }))

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line whose converted work order belongs to another tenant', async () => {
      await seedPair({
        estimate: FAMILY.draft,
        line: FAMILY.draftLineOne,
        convertedToWorkOrderId: IDS.workOrderB,
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: FAMILY.draftLineOne, quantity: '3', unitPrice: '60' }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.workOrderB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps CONVERTED_ITEM for a linked work order of the same tenant', async () => {
      await seedPair({
        estimate: FAMILY.draft,
        line: FAMILY.draftLineOne,
        convertedToWorkOrderId: IDS.workOrderA1,
      })
      actAs(companyActorA())
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: FAMILY.draftLineOne, quantity: '3', unitPrice: '60' }),
      )

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({ code: 'CONVERTED_ITEM' })
    })

    it('refuses a line whose stored inventory item belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await pointLineAt(FAMILY.draftLineOne, 'itemId', IDS.itemB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: FAMILY.draftLineOne, quantity: '3', unitPrice: '60' }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line of an estimate whose stock location belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne, warehouseId: IDS.warehouseB1 })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putItem(FAMILY.draft, { itemId: FAMILY.draftLineOne, quantity: '3', unitPrice: '60' }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.warehouseB1])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(putItem(IDS.missing, { itemId: FAMILY.draftLineOne, quantity: '3' }))
      expect(raw.status).toBe(404)
    })
  })

  describe('DELETE /api/insurance-estimates/[id]/items: the line and its consumed references', () => {
    it('removes an authorized line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      actAs(companyActorA())
      const raw = await rawOf(deleteItem(FAMILY.draft, FAMILY.draftLineOne))

      expect(raw.status).toBe(200)
      expect(await readLine(FAMILY.draftLineOne)).toBeUndefined()
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses a line that belongs to another estimate', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteItem(FAMILY.draft, IDS.estimateLineA))

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineA])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line id that names no row', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteItem(FAMILY.draft, IDS.missing))

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line whose converted work order belongs to another tenant', async () => {
      await seedPair({
        estimate: FAMILY.draft,
        line: FAMILY.draftLineOne,
        convertedToWorkOrderId: IDS.workOrderB,
      })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteItem(FAMILY.draft, FAMILY.draftLineOne))

      expectGenericRefusal(raw, 'absent', [IDS.workOrderB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps CONVERTED_ITEM for a linked work order of the same tenant', async () => {
      await seedPair({
        estimate: FAMILY.draft,
        line: FAMILY.draftLineOne,
        convertedToWorkOrderId: IDS.workOrderA1,
      })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      actAs(companyActorA())
      const raw = await rawOf(deleteItem(FAMILY.draft, FAMILY.draftLineOne))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({ code: 'CONVERTED_ITEM' })
    })

    it('refuses a line whose stored inventory item belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      await pointLineAt(FAMILY.draftLineOne, 'itemId', IDS.itemB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteItem(FAMILY.draft, FAMILY.draftLineOne))

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the last-item rule', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const raw = await rawOf(deleteItem(FAMILY.draft, FAMILY.draftLineOne))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({
        error: 'Cannot delete the last item. Estimates must have at least one item.',
      })
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(deleteItem(IDS.missing, FAMILY.draftLineOne))
      expect(raw.status).toBe(404)
    })
  })

  describe('POST /api/insurance-estimates/[id]/apply-template: the template and its expansion', () => {
    it('applies an authorized template', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedTemplate(FAMILY.templateAuthorized, [
        { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
        { itemType: 'service', serviceTypeId: IDS.serviceTypeA, description: 'Alpha Alignment', hours: 1, rate: 50 },
      ])
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postTemplate(FAMILY.draft, FAMILY.templateAuthorized))

      expect(raw.status).toBe(200)
      expect(JSON.parse(raw.body)).toMatchObject({ success: true, itemsAdded: 2 })
      const after = await familyState()
      expect(after.lines.length).toBe(before.lines.length + 2)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses a template of another tenant and inserts no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postTemplate(FAMILY.draft, IDS.estimateTemplateB))

      expectGenericRefusal(raw, 'absent', [IDS.estimateTemplateB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a template id that names no row and inserts no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postTemplate(FAMILY.draft, IDS.missing))

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a copied inventory item of another tenant and inserts no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedTemplate(FAMILY.templateForeignItem, [
        { itemType: 'part', itemId: IDS.itemB, partName: 'Beta Shock Absorber', quantity: 2, unitPrice: 45 },
      ])
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postTemplate(FAMILY.draft, FAMILY.templateForeignItem))

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a copied service type of another tenant and inserts no line', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedTemplate(FAMILY.templateForeignService, [
        { itemType: 'service', serviceTypeId: IDS.serviceTypeB, description: 'Beta Alignment', hours: 1, rate: 50 },
      ])
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postTemplate(FAMILY.draft, FAMILY.templateForeignService))

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses the complete expansion before the first insertion', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedTemplate(FAMILY.templateMixed, [
        { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
        { itemType: 'part', itemId: IDS.itemB, partName: 'Beta Shock Absorber', quantity: 2, unitPrice: 45 },
      ])
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postTemplate(FAMILY.draft, FAMILY.templateMixed))

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the 404 of an inactive template', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedTemplate(
        FAMILY.templateInactive,
        [{ itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 }],
        false,
      )
      actAs(companyActorA())
      const raw = await rawOf(postTemplate(FAMILY.draft, FAMILY.templateInactive))

      expect(raw.status).toBe(404)
      expect(JSON.parse(raw.body)).toMatchObject({ error: 'Template not found' })
    })

    it('keeps the 400 of an estimate that is not a draft', async () => {
      await seedTemplate(FAMILY.templateAuthorized, [
        { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
      ])
      actAs(companyActorA())
      const raw = await rawOf(postTemplate(IDS.estimateA, FAMILY.templateAuthorized))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({ error: 'Can only apply templates to draft estimates' })
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      await seedTemplate(FAMILY.templateAuthorized, [
        { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
      ])
      actAs(companyActorA())
      const raw = await rawOf(postTemplate(IDS.missing, FAMILY.templateAuthorized))
      expect(raw.status).toBe(404)
    })
  })

  describe('POST /api/insurance-estimates/[id]/attachments: the consumed deduplication relationships', () => {
    it('uploads an authorized attachment and stores one object', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postUpload(FAMILY.draft))

      expect(raw.status).toBe(200)
      const after = await familyState()
      expect(after.files.length).toBe(before.files.length + 1)
      expect(after.objects.length).toBe(before.objects.length + 1)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses an estimate whose stock location belongs to another tenant and stores nothing', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne, warehouseId: IDS.warehouseB1 })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postUpload(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.warehouseB1])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('stores its own copy when the deduplication source is of another branch', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimate({
        id: LOCAL.draftEstimateA2,
        estimateNo: 'EST-FAM-A2',
        status: 'draft',
        warehouseId: IDS.warehouseA2,
      })
      await seedFile({
        id: FAMILY.fileOnBranchA2,
        attachedToId: LOCAL.draftEstimateA2,
        branchId: IDS.branchA2,
        contentHash: UPLOAD_HASH,
        fileUrl: 'https://r2.test/alpha-garage/dd/seed-a2.png',
      })
      mockObjectStore.set('alpha-garage/dd/seed-a2.png', Buffer.from(pngBytes()))
      actAs(branchActorA())
      const before = await familyState()
      const raw = await rawOf(postUpload(FAMILY.draft))

      // Spec 007, review round 1, finding R1-03: a hidden match is not a
      // refusal. The upload stores its own copy of the bytes, and the answer
      // discloses nothing of the branch the source stayed in.
      expect(raw.status).toBe(200)
      const body = JSON.parse(raw.body) as Record<string, unknown>
      expect(body.linkedFrom).toBeUndefined()
      expect(raw.body).not.toContain('EST-FAM-A2')

      const after = await familyState()
      expect(after.files.length).toBe(before.files.length + 1)
      expect(after.objects.length).toBe(before.objects.length + 1)
      // The new row names its own object, not the object of the other branch.
      const uploaded = after.files.find(
        (row) => row.id !== FAMILY.fileOnBranchA2 && row.attachedToId === FAMILY.draft,
      )
      expect(uploaded?.fileUrl).not.toBe('https://r2.test/alpha-garage/dd/seed-a2.png')
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('stores no object and no row when the transaction fails after the upload', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      mockLogAndBroadcast.mockImplementationOnce(() => {
        throw new Error('broadcast failed')
      })
      const raw = await rawOf(postUpload(FAMILY.draft))

      expect(raw.status).toBe(500)
      expect(JSON.parse(raw.body)).toMatchObject({ error: 'Failed to upload attachment' })
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('keeps the 409 of a file that is already attached to the estimate', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedFile({
        id: FAMILY.fileOnDraft,
        attachedToId: FAMILY.draft,
        branchId: IDS.branchA1,
        contentHash: UPLOAD_HASH,
        fileUrl: 'https://r2.test/alpha-garage/dd/seed-draft.png',
      })
      actAs(companyActorA())
      const raw = await rawOf(postUpload(FAMILY.draft))

      expect(raw.status).toBe(409)
      expect(JSON.parse(raw.body)).toMatchObject({ duplicate: true })
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postUpload(IDS.missing))
      expect(raw.status).toBe(404)
    })
  })

  describe('DELETE /api/insurance-estimates/[id]/attachments: the removed attachment', () => {
    it('removes an authorized attachment and its object', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedFile({
        id: FAMILY.fileOnDraft,
        attachedToId: FAMILY.draft,
        branchId: IDS.branchA1,
        contentHash: 'b'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/bb/seed-draft.png',
      })
      mockObjectStore.set('alpha-garage/bb/seed-draft.png', Buffer.from(pngBytes()))
      actAs(companyActorA())
      const raw = await rawOf(deleteUpload(FAMILY.draft, FAMILY.fileOnDraft))

      expect(raw.status).toBe(200)
      const after = await familyState()
      expect(after.files.some((row) => row.id === FAMILY.fileOnDraft)).toBe(false)
      expect(after.objects).toEqual([])
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses an attachment that belongs to another estimate', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimate({ id: LOCAL.otherEstimate, estimateNo: 'EST-FAM-OTHER', status: 'approved' })
      await seedFile({
        id: FAMILY.fileOnOtherEstimate,
        attachedToId: LOCAL.otherEstimate,
        branchId: IDS.branchA1,
        contentHash: 'c'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/cc/seed-other.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteUpload(FAMILY.draft, FAMILY.fileOnOtherEstimate))

      expectGenericRefusal(raw, 'absent', [FAMILY.fileOnOtherEstimate])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an attachment of another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedFile({
        id: FAMILY.fileForeign,
        tenantId: IDS.tenantB,
        uploadedBy: IDS.ownerB,
        attachedToId: IDS.estimateB,
        branchId: IDS.branchB1,
        contentHash: 'd'.repeat(64),
        fileUrl: 'https://r2.test/beta-garage/dd/seed-b.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteUpload(FAMILY.draft, FAMILY.fileForeign))

      expectGenericRefusal(raw, 'absent', [FAMILY.fileForeign])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an attachment id that names no row', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(deleteUpload(FAMILY.draft, IDS.missing))

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      await seedFile({
        id: FAMILY.fileOnDraft,
        attachedToId: FAMILY.draft,
        branchId: IDS.branchA1,
        contentHash: 'b'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/bb/seed-draft.png',
      })
      actAs(companyActorA())
      const raw = await rawOf(deleteUpload(IDS.missing, FAMILY.fileOnDraft))
      expect(raw.status).toBe(404)
    })
  })

  describe('POST /api/insurance-estimates/[id]/attachments/link: every supplied source', () => {
    it('links an authorized source and keeps its scope marks', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimate({ id: LOCAL.otherEstimate, estimateNo: 'EST-FAM-OTHER', status: 'approved' })
      await seedFile({
        id: FAMILY.fileOnOtherEstimate,
        attachedToId: LOCAL.otherEstimate,
        branchId: IDS.branchA1,
        contentHash: 'c'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/cc/seed-other.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postLink(FAMILY.draft, [FAMILY.fileOnOtherEstimate]))

      expect(raw.status).toBe(200)
      expect(JSON.parse(raw.body)).toMatchObject({ linked: 1 })
      const after = await familyState()
      expect(after.files.length).toBe(before.files.length + 1)
      const copy = after.files.find((row) => row.linkedFromFileId === FAMILY.fileOnOtherEstimate)
      expect(copy).toMatchObject({
        branchId: IDS.branchA1,
        linkSourceBranchId: IDS.branchA1,
        isPrivate: false,
      })
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('counts one source once whatever the case of its identifier', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimate({ id: LOCAL.otherEstimate, estimateNo: 'EST-FAM-OTHER', status: 'approved' })
      await seedFile({
        id: FAMILY.fileOnOtherEstimate,
        attachedToId: LOCAL.otherEstimate,
        branchId: IDS.branchA1,
        contentHash: 'c'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/cc/seed-other.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        postLink(FAMILY.draft, [FAMILY.fileOnOtherEstimate, FAMILY.fileOnOtherEstimate.toUpperCase()]),
      )

      expect(raw.status).toBe(200)
      expect(JSON.parse(raw.body)).toMatchObject({ linked: 1 })
      expect((await familyState()).files.length).toBe(before.files.length + 1)
    })

    it('refuses a source of another tenant and copies nothing', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedFile({
        id: FAMILY.fileForeign,
        tenantId: IDS.tenantB,
        uploadedBy: IDS.ownerB,
        attachedToId: IDS.estimateB,
        branchId: IDS.branchB1,
        contentHash: 'd'.repeat(64),
        fileUrl: 'https://r2.test/beta-garage/dd/seed-b.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postLink(FAMILY.draft, [FAMILY.fileForeign]))

      expectGenericRefusal(raw, 'absent', [FAMILY.fileForeign])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a source id that names no row and copies nothing', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postLink(FAMILY.draft, [IDS.missing]))

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a mixed list before copying anything', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimate({ id: LOCAL.otherEstimate, estimateNo: 'EST-FAM-OTHER', status: 'approved' })
      await seedFile({
        id: FAMILY.fileOnOtherEstimate,
        attachedToId: LOCAL.otherEstimate,
        branchId: IDS.branchA1,
        contentHash: 'c'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/cc/seed-other.png',
      })
      await seedFile({
        id: FAMILY.fileForeign,
        tenantId: IDS.tenantB,
        uploadedBy: IDS.ownerB,
        attachedToId: IDS.estimateB,
        branchId: IDS.branchB1,
        contentHash: 'd'.repeat(64),
        fileUrl: 'https://r2.test/beta-garage/dd/seed-b.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postLink(FAMILY.draft, [FAMILY.fileOnOtherEstimate, FAMILY.fileForeign]))

      expectGenericRefusal(raw, 'absent', [FAMILY.fileForeign])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a source that would widen the scope of the target', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimate({
        id: LOCAL.draftEstimateA2,
        estimateNo: 'EST-FAM-A2',
        status: 'draft',
        warehouseId: IDS.warehouseA2,
      })
      await seedFile({
        id: FAMILY.fileOnBranchA2,
        attachedToId: LOCAL.draftEstimateA2,
        branchId: IDS.branchA2,
        contentHash: 'e'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/ee/seed-a2.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postLink(FAMILY.draft, [FAMILY.fileOnBranchA2]))

      expectGenericRefusal(raw, 'absent', [FAMILY.fileOnBranchA2])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a source that has no parent document', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedFile({
        id: FAMILY.fileNoParent,
        attachedToId: null,
        attachedToType: null,
        contentHash: 'f'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/ff/seed-none.png',
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postLink(FAMILY.draft, [FAMILY.fileNoParent]))

      expectGenericRefusal(raw, 'absent', [FAMILY.fileNoParent])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postLink(IDS.missing, [FAMILY.fileOnOtherEstimate]))
      expect(raw.status).toBe(404)
    })
  })

  describe('POST /api/insurance-estimates/[id]/submit: the snapshot references', () => {
    it('submits an authorized draft and creates one revision', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expect(raw.status).toBe(200)
      const after = await familyState()
      expect(after.revisions).toBe(before.revisions + 1)
      const stored = after.estimates.find((row) => row.id === FAMILY.draft)
      expect(stored?.status).toBe('submitted')
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses an estimate whose customer belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await pointEstimateAt(FAMILY.draft, 'customerId', IDS.customerB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.customerB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose vehicle belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await pointEstimateAt(FAMILY.draft, 'vehicleId', IDS.vehicleB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.vehicleB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose insurance company belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await pointEstimateAt(FAMILY.draft, 'insuranceCompanyId', IDS.insuranceCompanyB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.insuranceCompanyB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose stock location belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne, warehouseId: IDS.warehouseB1 })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.warehouseB1])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a snapshot line whose inventory item belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await pointLineAt(FAMILY.draftLineOne, 'itemId', IDS.itemB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a snapshot line whose service type belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne, serviceTypeId: IDS.serviceTypeB })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the 400 of an estimate that is not a draft', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postSubmit(IDS.estimateA))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({ error: 'Can only submit draft estimates' })
    })

    it('keeps the 400 of an estimate without a line', async () => {
      await seedEstimate({ id: FAMILY.draft, estimateNo: 'EST-FAM-EMPTY', status: 'draft' })
      actAs(companyActorA())
      const raw = await rawOf(postSubmit(FAMILY.draft))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({ error: 'Estimate must have at least one item to submit' })
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postSubmit(IDS.missing))
      expect(raw.status).toBe(404)
    })
  })

  describe('PUT /api/insurance-estimates/[id]/review: the reviewed lines', () => {
    it('records an authorized review', async () => {
      await seedPair({ estimate: FAMILY.submitted, line: FAMILY.submittedLine, status: 'submitted' })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putReview(FAMILY.submitted, {
          status: 'approved',
          items: [{ id: FAMILY.submittedLine, status: 'approved' }],
        }),
      )

      expect(raw.status).toBe(200)
      const after = await familyState()
      const stored = after.estimates.find((row) => row.id === FAMILY.submitted)
      expect(stored?.status).toBe('approved')
      const line = after.lines.find((row) => row.id === FAMILY.submittedLine)
      expect(line?.status).toBe('approved')
      expect(after.revisions).toBe(before.revisions)
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses a line that belongs to another estimate and changes nothing', async () => {
      await seedPair({ estimate: FAMILY.submitted, line: FAMILY.submittedLine, status: 'submitted' })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putReview(FAMILY.submitted, { status: 'approved', items: [{ id: IDS.estimateLineA, status: 'approved' }] }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineA])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line of another tenant and changes nothing', async () => {
      await seedPair({ estimate: FAMILY.submitted, line: FAMILY.submittedLine, status: 'submitted' })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putReview(FAMILY.submitted, { status: 'approved', items: [{ id: IDS.estimateLineB, status: 'approved' }] }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.estimateLineB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a line id that names no row and changes nothing', async () => {
      await seedPair({ estimate: FAMILY.submitted, line: FAMILY.submittedLine, status: 'submitted' })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putReview(FAMILY.submitted, { status: 'approved', items: [{ id: IDS.missing, status: 'approved' }] }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.missing])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a consumed inventory item of another tenant and changes nothing', async () => {
      await seedPair({ estimate: FAMILY.submitted, line: FAMILY.submittedLine, status: 'submitted' })
      await pointLineAt(FAMILY.submittedLine, 'itemId', IDS.itemB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putReview(FAMILY.submitted, {
          status: 'approved',
          items: [{ id: FAMILY.submittedLine, status: 'approved' }],
        }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a consumed service type of another tenant and changes nothing', async () => {
      await seedPair({
        estimate: FAMILY.submitted,
        line: FAMILY.submittedLine,
        status: 'submitted',
        serviceTypeId: IDS.serviceTypeB,
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        putReview(FAMILY.submitted, {
          status: 'approved',
          items: [{ id: FAMILY.submittedLine, status: 'approved' }],
        }),
      )

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the restriction on lines that are not editable', async () => {
      await seedEstimate({ id: FAMILY.reviewed, estimateNo: 'EST-FAM-0408', status: 'approved' })
      await seedEstimateLine({
        id: FAMILY.reviewedLinePending,
        estimateId: FAMILY.reviewed,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
        status: 'pending',
      })
      await seedEstimateLine({
        id: FAMILY.reviewedLineApproved,
        estimateId: FAMILY.reviewed,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
        status: 'approved',
      })
      actAs(companyActorA())
      const raw = await rawOf(
        putReview(FAMILY.reviewed, { items: [{ id: FAMILY.reviewedLineApproved, status: 'approved' }] }),
      )

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({
        error: 'Can only update pending, re-inspection, or price adjusted items',
      })
    })

    it('keeps the restriction on the review state', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      const raw = await rawOf(putReview(FAMILY.draft, { status: 'approved' }))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({ error: 'Can only review submitted or under review estimates' })
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(putReview(IDS.missing, { status: 'approved' }))
      expect(raw.status).toBe(404)
    })
  })

  describe('POST /api/insurance-estimates/[id]/revise: the snapshot references', () => {
    it('revises an authorized rejected estimate and keeps changeReason as text', async () => {
      await seedPair({ estimate: FAMILY.rejected, line: FAMILY.rejectedLine, status: 'rejected' })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(
        postRevise(FAMILY.rejected, { changeReason: 'Parts repriced after the second inspection' }),
      )

      expect(raw.status).toBe(200)
      const after = await familyState()
      expect(after.revisions).toBe(before.revisions + 1)
      const stored = after.estimates.find((row) => row.id === FAMILY.rejected)
      expect(stored?.status).toBe('draft')
      expect(stored?.revisionNumber).toBe(2)
      const revisions = await readRevisions(FAMILY.rejected)
      expect(revisions.map((row) => row.changeReason)).toEqual(['Parts repriced after the second inspection'])
      expect(mockLogAndBroadcast).toHaveBeenCalledTimes(1)
    })

    it('refuses an estimate whose customer belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.rejected, line: FAMILY.rejectedLine, status: 'rejected' })
      await pointEstimateAt(FAMILY.rejected, 'customerId', IDS.customerB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expectGenericRefusal(raw, 'absent', [IDS.customerB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose vehicle belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.rejected, line: FAMILY.rejectedLine, status: 'rejected' })
      await pointEstimateAt(FAMILY.rejected, 'vehicleId', IDS.vehicleB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expectGenericRefusal(raw, 'absent', [IDS.vehicleB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose insurance company belongs to another tenant and creates no revision', async () => {
      await seedPair({ estimate: FAMILY.rejected, line: FAMILY.rejectedLine, status: 'rejected' })
      await pointEstimateAt(FAMILY.rejected, 'insuranceCompanyId', IDS.insuranceCompanyB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expectGenericRefusal(raw, 'absent', [IDS.insuranceCompanyB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an estimate whose stock location belongs to another tenant and creates no revision', async () => {
      await seedPair({
        estimate: FAMILY.rejected,
        line: FAMILY.rejectedLine,
        status: 'rejected',
        warehouseId: IDS.warehouseB1,
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expectGenericRefusal(raw, 'absent', [IDS.warehouseB1])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a snapshot line whose inventory item belongs to another tenant', async () => {
      await seedPair({ estimate: FAMILY.rejected, line: FAMILY.rejectedLine, status: 'rejected' })
      await pointLineAt(FAMILY.rejectedLine, 'itemId', IDS.itemB)
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expectGenericRefusal(raw, 'absent', [IDS.itemB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a snapshot line whose service type belongs to another tenant', async () => {
      await seedPair({
        estimate: FAMILY.rejected,
        line: FAMILY.rejectedLine,
        status: 'rejected',
        serviceTypeId: IDS.serviceTypeB,
      })
      actAs(companyActorA())
      const before = await familyState()
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expectGenericRefusal(raw, 'absent', [IDS.serviceTypeB])
      expect(await familyState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('keeps the 400 of an estimate that cannot be revised', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postRevise(IDS.estimateA, { changeReason: 'Parts repriced' }))

      expect(raw.status).toBe(400)
      expect(JSON.parse(raw.body)).toMatchObject({
        error: 'Can only revise rejected or partially approved estimates',
      })
    })

    it('keeps the 404 of an estimate that does not exist', async () => {
      actAs(companyActorA())
      const raw = await rawOf(postRevise(IDS.missing, { changeReason: 'Parts repriced' }))
      expect(raw.status).toBe(404)
    })
  })

  describe('R1-06 sweep: a row the handler writes is locked for update at its first read', () => {
    it('takes FOR UPDATE on the line it edits and on the estimate whose totals it recalculates', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const raw = await rawOf(putItem(FAMILY.draft, { itemId: FAMILY.draftLineOne, quantity: '3', unitPrice: '60' }))

      expect(raw.status).toBe(200)
      expectLockedForUpdate('insurance_estimate_items')
      expectSomeLockedForUpdate('insurance_estimates')
    })

    it('takes FOR UPDATE on the line it removes and on the estimate whose totals it recalculates', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedEstimateLine({
        id: FAMILY.draftLineTwo,
        estimateId: FAMILY.draft,
        itemType: 'part',
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
      })
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const raw = await rawOf(deleteItem(FAMILY.draft, FAMILY.draftLineOne))

      expect(raw.status).toBe(200)
      expectLockedForUpdate('insurance_estimate_items')
      expectSomeLockedForUpdate('insurance_estimates')
    })

    it('takes FOR UPDATE on the attachment it removes', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedFile({
        id: FAMILY.fileOnDraft,
        attachedToId: FAMILY.draft,
        branchId: IDS.branchA1,
        contentHash: 'b'.repeat(64),
        fileUrl: 'https://r2.test/alpha-garage/bb/seed-draft.png',
      })
      mockObjectStore.set('alpha-garage/bb/seed-draft.png', Buffer.from(pngBytes()))
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const raw = await rawOf(deleteUpload(FAMILY.draft, FAMILY.fileOnDraft))

      expect(raw.status).toBe(200)
      expectLockedForUpdate('files')
    })

    it('takes FOR UPDATE on the estimate a template application and a submission write', async () => {
      await seedPair({ estimate: FAMILY.draft, line: FAMILY.draftLineOne })
      await seedTemplate(FAMILY.templateAuthorized, [
        { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
      ])
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const applied = await rawOf(postTemplate(FAMILY.draft, FAMILY.templateAuthorized))

      expect(applied.status).toBe(200)
      expectLockedForUpdate('insurance_estimates')

      recordStatements()
      recordedStatements = []
      const submitted = await rawOf(postSubmit(FAMILY.draft))

      expect(submitted.status).toBe(200)
      expectLockedForUpdate('insurance_estimates')
    })

    it('takes FOR UPDATE on the estimate and the lines a revision resets', async () => {
      await seedPair({ estimate: FAMILY.rejected, line: FAMILY.rejectedLine, status: 'rejected' })
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const raw = await rawOf(postRevise(FAMILY.rejected, { changeReason: 'Parts repriced' }))

      expect(raw.status).toBe(200)
      expectLockedForUpdate('insurance_estimate_items')
      expectSomeLockedForUpdate('insurance_estimates')
    })

    it('takes FOR UPDATE on the lines a review writes', async () => {
      await seedPair({ estimate: FAMILY.submitted, line: FAMILY.submittedLine, status: 'submitted' })
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []
      const raw = await rawOf(
        putReview(FAMILY.submitted, {
          status: 'approved',
          items: [{ id: FAMILY.submittedLine, status: 'approved' }],
        }),
      )

      expect(raw.status).toBe(200)
      expectLockedForUpdate('insurance_estimate_items')
    })
  })
})
