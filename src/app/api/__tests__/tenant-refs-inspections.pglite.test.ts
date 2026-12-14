/** @jest-environment node */

/**
 * Two-tenant acceptance evidence of spec 007, slice 1, for the inspection
 * writes: creation, editing, deletion, checklist responses, damage marks and
 * photos.
 *
 * The suite runs on migrated PGlite storage through the real tenant
 * transaction and the real scope loader. The object storage is mocked, so
 * nothing leaves the process and every stored object can be counted.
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
  variesByContract,
  withoutRequestId,
  type ContractMode,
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

// The objects of the bucket of the test. Every stored object is counted, so a
// refused operation and a rolled-back transaction leave no object behind.
const mockObjectStore = new Map<string, Buffer>()

jest.mock('@/lib/files/r2', () => ({
  // The private bucket is configured in this test (PR #230): its guards pass.
  assertPrivateStorageForUrls: jest.fn(),
  assertPrivateStorageConfigured: jest.fn(),
  isPrivateKey: jest.requireActual('@/lib/files/r2').isPrivateKey,
  normalizeObjectKey: jest.requireActual('@/lib/files/r2').normalizeObjectKey,
  uploadToR2: jest.fn(async (key: string, buffer: Buffer) => {
    mockObjectStore.set(key, buffer)
    return 'https://r2.test/' + key
  }),
  deleteFromR2: jest.fn(async (key: string) => {
    mockObjectStore.delete(key)
    return true
  }),
  getFromR2: jest.fn(async () => null),
  existsInR2: jest.fn(async (key: string) => mockObjectStore.has(key)),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async () => 0),
  cdnUrl: jest.fn((key: string) => 'https://r2.test/' + key),
  keyFromUrl: jest.fn((url: string) =>
    url.startsWith('https://r2.test/') ? url.slice('https://r2.test/'.length) : null,
  ),
  isR2PublicUrlConfigured: jest.fn(() => true),
}))

// The cleanup of the objects of a deleted inspection is an external effect of
// its own: a refused delete has to record zero calls.
jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteInspectionPhotoFiles: jest.fn(async () => ({ deleted: 0, errors: [] })),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { deleteInspectionPhotoFiles } from '@/lib/utils/file-cleanup'
import { uploadToR2 } from '@/lib/files/r2'
import { computeFileHash } from '@/lib/files'
import * as schema from '@/lib/db/schema'
import { pngBytes } from '@/test-utils/file-fixtures'
import { POST as createInspection } from '@/app/api/work-orders/[id]/inspections/route'
import {
  PUT as updateInspection,
  DELETE as deleteInspection,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import { POST as upsertResponses } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route'
import {
  POST as createDamageMark,
  PUT as updateDamageMark,
  DELETE as deleteDamageMark,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route'
import {
  POST as uploadPhoto,
  DELETE as deletePhoto,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockDeleteInspectionPhotoFiles = deleteInspectionPhotoFiles as jest.Mock
const mockUploadToR2 = uploadToR2 as jest.Mock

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

// The children of the inspections, and the second vehicle type of tenant A.
const INSPECTION_B = '0b000000-0000-4000-8000-0000000002c1'
const DAMAGE_MARK_A = '0a000000-0000-4000-8000-0000000002d1'
const DAMAGE_MARK_A2 = '0a000000-0000-4000-8000-0000000002d2'
const DAMAGE_MARK_B = '0b000000-0000-4000-8000-0000000002d3'
const RESPONSE_A = '0a000000-0000-4000-8000-0000000002e1'
const RESPONSE_B = '0b000000-0000-4000-8000-0000000002e2'
const PHOTO_A = '0a000000-0000-4000-8000-0000000002f1'
const PHOTO_A2 = '0a000000-0000-4000-8000-0000000002f2'
const FILE_A = '0a000000-0000-4000-8000-0000000002f3'
const FILE_A2 = '0a000000-0000-4000-8000-0000000002f4'
const OTHER_VEHICLE_TYPE_A = '0a000000-0000-4000-8000-0000000002b1'
const OTHER_DIAGRAM_VIEW_A = '0a000000-0000-4000-8000-0000000002b2'
const DEDUP_KEY = 'alpha-garage/dd/dedup.png'
const DEDUP_FILE = '0a000000-0000-4000-8000-0000000002f5'
const VEHICLE_SYSTEM_TYPE = '0a000000-0000-4000-8000-0000000003c1'
const WORK_ORDER_SYSTEM_TYPE = '0a000000-0000-4000-8000-0000000003c2'
/** A photo of the inspection of branch A1 whose file row stayed in branch A2. */
const PHOTO_OUT_OF_SCOPE = '0a000000-0000-4000-8000-0000000003d1'
const FILE_OUT_OF_SCOPE = '0a000000-0000-4000-8000-0000000003d2'

function actAs(actor: { user: Record<string, unknown> } | null): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor ? actor.user.id : null)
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

function photoRequest(url: string, fields: Record<string, string>, mode: ContractMode = 'absent'): NextRequest {
  const form = new FormData()
  form.append('file', new File([pngBytes()], 'photo.png', { type: 'image/png' }))
  for (const key of Object.keys(fields)) form.append(key, fields[key])
  return new NextRequest(url, { method: 'POST', headers: contractHeaders(mode), body: form })
}

function workOrderUrl(workOrderId: string, suffix = ''): string {
  return 'http://localhost/api/work-orders/' + workOrderId + suffix
}

function inspectionUrl(workOrderId: string, inspectionId: string, suffix = ''): string {
  return 'http://localhost/api/work-orders/' + workOrderId + '/inspections/' + inspectionId + suffix
}

function orderParams(workOrderId: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: workOrderId }) }
}

function pairParams(workOrderId: string, inspectionId: string): { params: Promise<{ id: string; inspectionId: string }> } {
  return { params: Promise.resolve({ id: workOrderId, inspectionId }) }
}

interface BusinessState {
  inspections: number
  responses: number
  marks: number
  photos: number
  files: number
}

async function businessState(): Promise<BusinessState> {
  return withoutTenant(async (tx) => {
    const [inspections, responses, marks, photos, files] = await Promise.all([
      tx.select({ id: schema.vehicleInspections.id }).from(schema.vehicleInspections),
      tx.select({ id: schema.inspectionResponses.id }).from(schema.inspectionResponses),
      tx.select({ id: schema.inspectionDamageMarks.id }).from(schema.inspectionDamageMarks),
      tx.select({ id: schema.inspectionPhotos.id }).from(schema.inspectionPhotos),
      tx.select({ id: schema.files.id }).from(schema.files),
    ])
    return {
      inspections: inspections.length,
      responses: responses.length,
      marks: marks.length,
      photos: photos.length,
      files: files.length,
    }
  })
}

/** The templates the inspections of the tenant carry, as plain strings. */
async function storedTemplates(): Promise<string> {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({ templateId: schema.vehicleInspections.templateId })
      .from(schema.vehicleInspections)
    return JSON.stringify(rows)
  })
}

/** The children of one inspection, as plain strings. */
async function storedChildren(inspectionId: string): Promise<string> {
  return withoutTenant(async (tx) => {
    const [responses, marks, photos] = await Promise.all([
      tx
        .select({ checklistItemId: schema.inspectionResponses.checklistItemId })
        .from(schema.inspectionResponses)
        .where(eq(schema.inspectionResponses.inspectionId, inspectionId)),
      tx
        .select({ diagramViewId: schema.inspectionDamageMarks.diagramViewId })
        .from(schema.inspectionDamageMarks)
        .where(eq(schema.inspectionDamageMarks.inspectionId, inspectionId)),
      tx
        .select({
          damageMarkId: schema.inspectionPhotos.damageMarkId,
          responseId: schema.inspectionPhotos.responseId,
        })
        .from(schema.inspectionPhotos)
        .where(eq(schema.inspectionPhotos.inspectionId, inspectionId)),
    ])
    return JSON.stringify({ responses, marks, photos })
  })
}

/** The children the suite needs on top of the seeded inspections. */
async function seedChildren(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.vehicleTypes).values({
      id: OTHER_VEHICLE_TYPE_A,
      tenantId: IDS.tenantA,
      name: 'Alpha Coupe',
      bodyType: 'coupe',
      isSystemDefault: false,
      isActive: true,
    })
    await tx.insert(schema.vehicleTypeDiagramViews).values({
      id: OTHER_DIAGRAM_VIEW_A,
      tenantId: IDS.tenantA,
      vehicleTypeId: OTHER_VEHICLE_TYPE_A,
      viewName: 'side',
      sortOrder: 0,
    })
    await tx.insert(schema.vehicleInspections).values({
      id: INSPECTION_B,
      tenantId: IDS.tenantB,
      workOrderId: IDS.workOrderB,
      vehicleId: IDS.vehicleB,
      templateId: IDS.templateB,
      status: 'draft',
    })
    await tx.insert(schema.inspectionDamageMarks).values([
      {
        id: DAMAGE_MARK_A,
        tenantId: IDS.tenantA,
        inspectionId: IDS.inspectionA,
        positionX: '10',
        positionY: '20',
        damageType: 'scratch',
        severity: 'minor',
        isPreExisting: false,
      },
      {
        id: DAMAGE_MARK_A2,
        tenantId: IDS.tenantA,
        inspectionId: IDS.inspectionA2,
        positionX: '10',
        positionY: '20',
        damageType: 'dent',
        severity: 'minor',
        isPreExisting: false,
      },
      {
        id: DAMAGE_MARK_B,
        tenantId: IDS.tenantB,
        inspectionId: INSPECTION_B,
        positionX: '10',
        positionY: '20',
        damageType: 'scratch',
        severity: 'minor',
        isPreExisting: false,
      },
    ])
    await tx.insert(schema.inspectionResponses).values([
      {
        id: RESPONSE_A,
        tenantId: IDS.tenantA,
        inspectionId: IDS.inspectionA,
        checklistItemId: IDS.checklistItemA,
        response: 'ok',
      },
      {
        id: RESPONSE_B,
        tenantId: IDS.tenantB,
        inspectionId: INSPECTION_B,
        checklistItemId: IDS.checklistItemB,
        response: 'ok',
      },
    ])
    await tx.insert(schema.files).values([
      {
        id: FILE_A,
        tenantId: IDS.tenantA,
        fileName: 'photo-a.png',
        fileUrl: 'https://r2.test/alpha-garage/aa/photo-a.png',
        fileSize: 68,
        fileType: 'image/png',
        contentHash: 'a'.repeat(64),
        isPrivate: false,
        attachedToType: 'inspection',
        attachedToId: IDS.inspectionA,
        branchId: IDS.branchA1,
      },
      {
        id: FILE_A2,
        tenantId: IDS.tenantA,
        fileName: 'photo-a2.png',
        fileUrl: 'https://r2.test/alpha-garage/aa/photo-a2.png',
        fileSize: 68,
        fileType: 'image/png',
        contentHash: 'b'.repeat(64),
        isPrivate: false,
        attachedToType: 'inspection',
        attachedToId: IDS.inspectionA2,
        branchId: IDS.branchA2,
      },
    ])
    await tx.insert(schema.inspectionPhotos).values([
      {
        id: PHOTO_A,
        tenantId: IDS.tenantA,
        inspectionId: IDS.inspectionA,
        photoUrl: 'https://r2.test/alpha-garage/aa/photo-a.png',
        caption: 'front',
        fileId: FILE_A,
      },
      {
        id: PHOTO_A2,
        tenantId: IDS.tenantA,
        inspectionId: IDS.inspectionA2,
        photoUrl: 'https://r2.test/alpha-garage/aa/photo-a2.png',
        caption: 'front',
        fileId: FILE_A2,
      },
    ])
  })
}

/** A row that already stores the bytes the suite uploads, with its object. */
async function seedDeduplicatedObject(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id: DEDUP_FILE,
      tenantId: IDS.tenantA,
      fileName: 'dedup.png',
      fileUrl: 'https://r2.test/' + DEDUP_KEY,
      fileSize: 68,
      fileType: 'image/png',
      contentHash: computeFileHash(Buffer.from(pngBytes())),
      isPrivate: false,
      attachedToType: 'inspection',
      attachedToId: IDS.inspectionA,
      branchId: IDS.branchA1,
    })
  })
  mockObjectStore.set(DEDUP_KEY, Buffer.from(pngBytes()))
}

/** A work order of tenant A whose vehicle carries the system vehicle type. */
async function seedSystemTypeWorkOrder(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.vehicles).values({
      id: VEHICLE_SYSTEM_TYPE,
      tenantId: IDS.tenantA,
      customerId: IDS.customerA,
      vehicleTypeId: IDS.vehicleTypeSystem,
      make: 'Toyota',
      model: 'Camry',
      year: 2022,
      licensePlate: 'ALPHA-SYS',
      vin: 'VIN-ALPHA-0009',
    })
    await tx.insert(schema.workOrders).values({
      id: WORK_ORDER_SYSTEM_TYPE,
      tenantId: IDS.tenantA,
      orderNo: 'WO-A-SYS',
      customerId: IDS.customerA,
      vehicleId: VEHICLE_SYSTEM_TYPE,
      warehouseId: IDS.warehouseA1,
      branchId: IDS.branchA1,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
  })
}

describe('spec 007 slice 1: inspection writes', () => {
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
    actAs(companyActorA())
  })

  describe('authorized behavior is preserved', () => {
    it('creates an inspection with an authorized template and copies its checklist', async () => {
      const before = await businessState()
      const response = await createInspection(
        jsonRequest(workOrderUrl(IDS.workOrderA1, '/inspections'), 'POST', {
          inspectionType: 'check_out',
          templateId: IDS.templateA,
        }),
        orderParams(IDS.workOrderA1),
      )
      expect(response.status).toBe(200)

      const after = await businessState()
      expect(after.inspections).toBe(before.inspections + 1)
      expect(after.responses).toBe(before.responses + 1)
      expect(await storedTemplates()).toContain(IDS.templateA)
    })

    it('creates an inspection with an authorized system template', async () => {
      // The system template belongs to the system vehicle type, so it applies
      // to a vehicle of that type only.
      await seedSystemTypeWorkOrder()
      const before = await businessState()
      const response = await createInspection(
        jsonRequest(workOrderUrl(WORK_ORDER_SYSTEM_TYPE, '/inspections'), 'POST', {
          inspectionType: 'check_out',
          templateId: IDS.templateSystem,
        }),
        orderParams(WORK_ORDER_SYSTEM_TYPE),
      )
      expect(response.status).toBe(200)
      expect((await businessState()).inspections).toBe(before.inspections + 1)
      expect(await storedTemplates()).toContain(IDS.templateSystem)
    })

    it('answers a checklist item of the template of the inspection', async () => {
      const before = await businessState()
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemA,
          response: 'ok',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(200)
      expect((await businessState()).responses).toBe(before.responses + 1)
      expect(await storedChildren(IDS.inspectionA)).toContain(IDS.checklistItemA)
    })

    it('adds a damage mark on the diagram view of the vehicle type of the inspection', async () => {
      const before = await businessState()
      const response = await createDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'POST', {
          diagramViewId: IDS.diagramViewA,
          positionX: 10,
          positionY: 20,
          damageType: 'scratch',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(200)
      expect((await businessState()).marks).toBe(before.marks + 1)
      expect(await storedChildren(IDS.inspectionA)).toContain(IDS.diagramViewA)
    })

    it('stores a photo of an inspection without a mark and without a response', async () => {
      const before = await businessState()
      const objectsBefore = mockObjectStore.size
      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos'), {}),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(200)

      const after = await businessState()
      expect(after.photos).toBe(before.photos + 1)
      expect(after.files).toBe(before.files + 1)
      expect(mockObjectStore.size).toBe(objectsBefore + 1)
    })

    it('updates and deletes a damage mark of the same inspection', async () => {
      await seedChildren()
      const updated = await updateDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'PUT', {
          markId: DAMAGE_MARK_A,
          description: 'deeper than it looks',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(updated.status).toBe(200)

      const deleted = await deleteDamageMark(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks') + '?markId=' + DAMAGE_MARK_A,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(deleted.status).toBe(200)
      expect(await storedChildren(IDS.inspectionA)).not.toContain(DAMAGE_MARK_A)
    })

    it('deletes a photo of the same inspection', async () => {
      await seedChildren()
      const response = await deletePhoto(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos') + '?photoId=' + PHOTO_A,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(200)
      expect(await storedChildren(IDS.inspectionA)).not.toContain(PHOTO_A)
    })

    it('updates and deletes an inspection of the work order of the path', async () => {
      const updated = await updateInspection(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA), 'PUT', { notes: 'checked in' }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(updated.status).toBe(200)

      const deleted = await deleteInspection(
        queryRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA), 'DELETE'),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(deleted.status).toBe(200)
      expect((await businessState()).inspections).toBe(1)
    })
  })

  describe('R1-06 sweep: a row the handler writes is locked for update at its first read', () => {
    it('takes FOR UPDATE on the inspection it updates and on the one it deletes', async () => {
      recordStatements()
      recordedStatements = []
      const updated = await updateInspection(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA), 'PUT', { notes: 'checked in' }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(updated.status).toBe(200)
      expectLockedForUpdate('vehicle_inspections')

      recordStatements()
      recordedStatements = []
      const deleted = await deleteInspection(
        queryRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA), 'DELETE'),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(deleted.status).toBe(200)
      expectLockedForUpdate('vehicle_inspections')
    })

    it('takes FOR UPDATE on the damage mark it updates and deletes, and on its inspection', async () => {
      await seedChildren()
      recordStatements()
      recordedStatements = []
      const updated = await updateDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'PUT', {
          markId: DAMAGE_MARK_A,
          description: 'deeper than it looks',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(updated.status).toBe(200)
      expectLockedForUpdate('inspection_damage_marks')
      expectSomeLockedForUpdate('vehicle_inspections')

      recordStatements()
      recordedStatements = []
      const deleted = await deleteDamageMark(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks') + '?markId=' + DAMAGE_MARK_A,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(deleted.status).toBe(200)
      expectLockedForUpdate('inspection_damage_marks')
      expectSomeLockedForUpdate('vehicle_inspections')
    })

    it('takes FOR UPDATE on the photo it deletes and on its inspection', async () => {
      await seedChildren()
      recordStatements()
      recordedStatements = []
      const response = await deletePhoto(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos') + '?photoId=' + PHOTO_A,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(200)
      expectLockedForUpdate('inspection_photos')
      expectSomeLockedForUpdate('vehicle_inspections')
    })

    it('takes FOR UPDATE on the inspection whose responses it writes', async () => {
      recordStatements()
      recordedStatements = []
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemA,
          response: 'ok',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(200)
      expectLockedForUpdate('vehicle_inspections')
    })
  })

  describe('the template of a new inspection is validated before anything is written', () => {
    it('refuses a template of another tenant and writes nothing', async () => {
      const before = await businessState()
      const response = await createInspection(
        jsonRequest(workOrderUrl(IDS.workOrderA1, '/inspections'), 'POST', {
          inspectionType: 'check_out',
          templateId: IDS.templateB,
        }),
        orderParams(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(await storedTemplates()).not.toContain(IDS.templateB)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a template that does not exist and writes nothing', async () => {
      const before = await businessState()
      const response = await createInspection(
        jsonRequest(workOrderUrl(IDS.workOrderA1, '/inspections'), 'POST', {
          inspectionType: 'check_out',
          templateId: IDS.missing,
        }),
        orderParams(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an explicit template of another vehicle type and writes nothing', async () => {
      // The vehicle of this work order is of the vehicle type of tenant A, and
      // the system template belongs to the system vehicle type.
      const before = await businessState()
      const response = await createInspection(
        jsonRequest(workOrderUrl(IDS.workOrderA1, '/inspections'), 'POST', {
          inspectionType: 'check_out',
          templateId: IDS.templateSystem,
        }),
        orderParams(IDS.workOrderA1),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(await storedTemplates()).not.toContain(IDS.templateSystem)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('the checklist item of a response belongs to the template of the inspection', () => {
    it('refuses an item of another tenant and writes no response', async () => {
      const before = await businessState()
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemB,
          response: 'ok',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(await storedChildren(IDS.inspectionA)).not.toContain(IDS.checklistItemB)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses an item of another template of the same tenant', async () => {
      const before = await businessState()
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemSystem,
          response: 'ok',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(await storedChildren(IDS.inspectionA)).not.toContain(IDS.checklistItemSystem)
    })

    it('refuses a batch whose last item is unavailable and writes no part of it', async () => {
      const before = await businessState()
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
          responses: [
            { checklistItemId: IDS.checklistItemA, response: 'ok' },
            { checklistItemId: IDS.checklistItemB, response: 'ok' },
          ],
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('the diagram view and the mark of a damage mark belong to the inspection', () => {
    it('refuses a diagram view of another tenant and writes no mark', async () => {
      const before = await businessState()
      const response = await createDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'POST', {
          diagramViewId: IDS.diagramViewB,
          positionX: 10,
          positionY: 20,
          damageType: 'scratch',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(await storedChildren(IDS.inspectionA)).not.toContain(IDS.diagramViewB)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a diagram view of another vehicle type of the same tenant', async () => {
      await seedChildren()
      const before = await businessState()
      const response = await createDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'POST', {
          diagramViewId: OTHER_DIAGRAM_VIEW_A,
          positionX: 10,
          positionY: 20,
          damageType: 'scratch',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses a mark of another inspection on update and writes nothing', async () => {
      await seedChildren()
      const before = await businessState()
      const response = await updateDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'PUT', {
          markId: DAMAGE_MARK_A2,
          description: 'moved',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a mark of another tenant on delete and deletes nothing', async () => {
      await seedChildren()
      const before = await businessState()
      const response = await deleteDamageMark(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks') + '?markId=' + DAMAGE_MARK_B,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a mark that does not exist on delete', async () => {
      await seedChildren()
      const before = await businessState()
      const response = await deleteDamageMark(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks') + '?markId=' + IDS.missing,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })
  })

  describe('the mark, the response and the photo of a photo belong to the inspection', () => {
    it('refuses a damage mark of another tenant and stores no object', async () => {
      await seedChildren()
      const before = await businessState()
      const objectsBefore = mockObjectStore.size
      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos'), {
          damageMarkId: DAMAGE_MARK_B,
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockObjectStore.size).toBe(objectsBefore)
      expect(mockUploadToR2).not.toHaveBeenCalled()
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })

    it('refuses a damage mark of another inspection of the same tenant', async () => {
      await seedChildren()
      const before = await businessState()
      const objectsBefore = mockObjectStore.size
      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos'), {
          damageMarkId: DAMAGE_MARK_A2,
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockObjectStore.size).toBe(objectsBefore)
    })

    it('refuses a response of another tenant and stores no object', async () => {
      await seedChildren()
      const before = await businessState()
      const objectsBefore = mockObjectStore.size
      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos'), {
          responseId: RESPONSE_B,
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockObjectStore.size).toBe(objectsBefore)
      expect(mockUploadToR2).not.toHaveBeenCalled()
    })

    it('refuses a photo of another inspection on delete and deletes no object', async () => {
      await seedChildren()
      const before = await businessState()
      const response = await deletePhoto(
        queryRequest(
          inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos') + '?photoId=' + PHOTO_A2,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    })
  })

  describe('the path inspection is a relationship under the primary work order', () => {
    it('refuses an inspection of another work order of the same tenant', async () => {
      const before = await businessState()
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA2, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemA,
          response: 'ok',
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA2),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses an inspection of another tenant on the damage marks', async () => {
      await seedChildren()
      const before = await businessState()
      const response = await createDamageMark(
        jsonRequest(inspectionUrl(IDS.workOrderA1, INSPECTION_B, '/damage-marks'), 'POST', {
          positionX: 10,
          positionY: 20,
          damageType: 'scratch',
        }),
        pairParams(IDS.workOrderA1, INSPECTION_B),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
    })

    it('refuses an inspection that does not exist on the photos', async () => {
      const before = await businessState()
      const objectsBefore = mockObjectStore.size
      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.missing, '/photos'), {}),
        pairParams(IDS.workOrderA1, IDS.missing),
      )
      const raw = await readRaw(response)

      expect(raw.status).toBe(400)
      expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
      expect(await businessState()).toEqual(before)
      expect(mockObjectStore.size).toBe(objectsBefore)
    })
  })

  describe('the existing responses of the operation are preserved', () => {
    it('answers 401 without a session', async () => {
      actAs(null)
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemA,
        }),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(401)
    })

    it('keeps the established hidden 404 of a work order outside the branch scope', async () => {
      actAs(branchActorA())
      const response = await upsertResponses(
        jsonRequest(inspectionUrl(IDS.workOrderA2, IDS.inspectionA2, '/responses'), 'POST', {
          checklistItemId: IDS.checklistItemA,
        }),
        pairParams(IDS.workOrderA2, IDS.inspectionA2),
      )
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Work order not found' })
    })

    it('answers 404 for a work order that does not exist', async () => {
      const response = await createInspection(
        jsonRequest(workOrderUrl(IDS.missing, '/inspections'), 'POST', { inspectionType: 'check_out' }),
        orderParams(IDS.missing),
      )
      expect(response.status).toBe(404)
    })

    it('answers 404 for an inspection pair that does not exist on PUT', async () => {
      const response = await updateInspection(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.missing), 'PUT', { notes: 'x' }),
        pairParams(IDS.workOrderA1, IDS.missing),
      )
      expect(response.status).toBe(404)
    })

    it('answers 404 for an inspection of another work order on PUT', async () => {
      const response = await updateInspection(
        jsonRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA2), 'PUT', { notes: 'x' }),
        pairParams(IDS.workOrderA1, IDS.inspectionA2),
      )
      expect(response.status).toBe(404)
    })

    it('answers 404 for an inspection of another work order on DELETE', async () => {
      const before = await businessState()
      const response = await deleteInspection(
        queryRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA2), 'DELETE'),
        pairParams(IDS.workOrderA1, IDS.inspectionA2),
      )
      expect(response.status).toBe(404)
      expect(await businessState()).toEqual(before)
      expect(mockDeleteInspectionPhotoFiles).not.toHaveBeenCalled()
    })

    it('answers the existing parser response for a delete without a mark', async () => {
      const response = await deleteDamageMark(
        queryRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/damage-marks'), 'DELETE'),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'Mark ID is required' })
    })
  })

  describe('a missing reference and a foreign reference are indistinguishable', () => {
    it.each([
      ['absent', EXPECTED_LEGACY_BODY],
      ['v1', EXPECTED_V1_BODY],
      ['unsupported', EXPECTED_LEGACY_BODY],
    ] as const)('answers the same body for both in the %s representation', async (mode, body) => {
      const url = inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/responses')
      const missing = await readRaw(
        await upsertResponses(
          jsonRequest(url, 'POST', { checklistItemId: IDS.missing, response: 'ok' }, mode),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        ),
      )
      const foreign = await readRaw(
        await upsertResponses(
          jsonRequest(url, 'POST', { checklistItemId: IDS.checklistItemB, response: 'ok' }, mode),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        ),
      )
      const wrongParent = await readRaw(
        await upsertResponses(
          jsonRequest(url, 'POST', { checklistItemId: IDS.checklistItemSystem, response: 'ok' }, mode),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        ),
      )

      expect(missing.status).toBe(400)
      expect(missing.body).toBe(body)
      expect(withoutRequestId(foreign.body)).toBe(withoutRequestId(missing.body))
      expect(withoutRequestId(wrongParent.body)).toBe(withoutRequestId(missing.body))
      expect(variesByContract(missing.vary)).toBe(true)
      expect(variesByContract(foreign.vary)).toBe(true)
      expect(expectedBody(mode)).toBe(body)
    })
  })

  describe('R1-08: the vehicle is locked before its type is read', () => {
    // Review round 1, finding R1-08: the type of the vehicle decides the
    // checklist that is copied. The vehicle is locked before that type is
    // read, so a concurrent change of the type cannot slip between the
    // read and the write of the inspection.
    it('takes FOR SHARE on the vehicle of the work order before it reads the type', async () => {
      actAs(companyActorA())
      recordStatements()
      recordedStatements = []

      const response = await createInspection(
        jsonRequest(workOrderUrl(IDS.workOrderA1, '/inspections'), 'POST', {
          inspectionType: 'check_out',
          templateId: IDS.templateA,
        }),
        orderParams(IDS.workOrderA1),
      )

      expect(response.status).toBe(200)

      // The vehicle of the work order is read by a statement of its own that
      // takes the share lock. The read of the work order does not carry the
      // vehicle with it any more, so the first read of the table of the
      // vehicles is that locked read.
      const firstVehicleRead = recordedStatements.findIndex((text) => text.includes('from "vehicles"'))
      const lockedVehicleRead = recordedStatements.findIndex(
        (text) => text.includes('from "vehicles"') && /\bfor share\b/.test(text),
      )
      expect(firstVehicleRead).toBeGreaterThanOrEqual(0)
      expect(lockedVehicleRead).toBe(firstVehicleRead)

      // The type is read after that lock, so a concurrent change of the type
      // cannot slip between the read of the type and the write.
      const typeRead = recordedStatements.findIndex((text) => text.includes('from "vehicle_types"'))
      expect(typeRead).toBeGreaterThan(lockedVehicleRead)
    })
  })

  describe('R1-02: the removal of an inspection checks the scope of every file row', () => {
    // Review round 1, finding R1-02: the removal of a single photo checks
    // the scope of the source of its file row. The removal of the whole
    // inspection checks it as well: a row that stayed in another branch is
    // never removed by this request.
    it('refuses the removal of the inspection when a file row stayed in another branch', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_OUT_OF_SCOPE,
          tenantId: IDS.tenantA,
          fileName: 'other-branch.png',
          fileUrl: 'https://r2.test/alpha-garage/bb/other-branch.png',
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'f'.repeat(64),
          isPrivate: false,
          attachedToType: 'inspection',
          attachedToId: IDS.inspectionA,
          branchId: IDS.branchA2,
        })
        await tx.insert(schema.inspectionPhotos).values({
          id: PHOTO_OUT_OF_SCOPE,
          tenantId: IDS.tenantA,
          inspectionId: IDS.inspectionA,
          photoUrl: 'https://r2.test/alpha-garage/bb/other-branch.png',
          fileId: FILE_OUT_OF_SCOPE,
        })
      })
      const before = await businessState()
      actAs(branchActorA())

      const response = await deleteInspection(
        queryRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA), 'DELETE'),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      // The scope of the source of the file row is outside the scope of the
      // person: the removal is refused and nothing is removed.
      expect(response.status).toBe(403)
      expect(await businessState()).toEqual(before)
    })
  })

  describe('the storage lifecycle of an upload', () => {
    it('deletes the object it stored when the transaction fails after the upload', async () => {
      const before = await businessState()
      const objectsBefore = mockObjectStore.size
      mockLogAndBroadcast.mockImplementationOnce(() => {
        throw new Error('forced failure after the upload')
      })

      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos'), {}),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(500)
      expect(await businessState()).toEqual(before)
      expect(mockUploadToR2).toHaveBeenCalledTimes(1)
      expect(mockObjectStore.size).toBe(objectsBefore)
    })

    it('never deletes an object another row already references', async () => {
      await seedDeduplicatedObject()
      const before = await businessState()
      mockLogAndBroadcast.mockImplementationOnce(() => {
        throw new Error('forced failure after the upload')
      })

      const response = await uploadPhoto(
        photoRequest(inspectionUrl(IDS.workOrderA1, IDS.inspectionA, '/photos'), {}),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(500)
      expect(await businessState()).toEqual(before)
      expect(mockUploadToR2).not.toHaveBeenCalled()
      expect(mockObjectStore.has(DEDUP_KEY)).toBe(true)
    })
  })
})
