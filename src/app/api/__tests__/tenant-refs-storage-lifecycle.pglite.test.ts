/** @jest-environment node */

/**
 * Two-tenant acceptance evidence of spec 007, slice 1, for the lifecycle of a
 * stored object (review round 1, findings R1-02, R1-03 and R1-10).
 *
 * The suite runs on migrated PGlite storage through the real tenant
 * transaction and the real scope loader. The object storage is mocked, so
 * nothing leaves the process and every stored object can be counted.
 *
 *   - R1-02: an object is removed only AFTER the transaction that released it
 *     committed, and only when a scan of the whole tenant proved that no row
 *     names its key any more.
 *   - R1-03: the candidate of a de-duplication is inside the scope of the
 *     person and in the branch of the target; a hidden match stores a new
 *     copy and is never a refusal.
 *   - R1-10: every new write owns its key, and a compensating removal that
 *     failed is written down.
 */

import { NextRequest } from 'next/server'
import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  companyActorB,
  branchActorA,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import { sql } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { isRowInScope, scopeOf } from '@/lib/branches/scope'
import { pngBytes } from '@/test-utils/file-fixtures'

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
// refused operation and a rolled back transaction leave no object behind.
const mockObjectStore = new Map<string, Buffer>()

/** The removals of the bucket, with the moment they happened. */
const objectRemovals: Array<{ key: string; committed: boolean }> = []

/** Whether the bucket accepts a removal. */
let deleteSucceeds = true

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
    objectRemovals.push({
      key,
      committed: recordedStatements.some((text) => /^\s*commit\b/i.test(text)),
    })
    if (!deleteSucceeds) return false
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

import { authWithCompany } from '@/lib/auth'
import { withoutTenant, withTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { computeFileHash, storeFile } from '@/lib/files'
import { findReusableObject } from '@/lib/files/dedup-candidate'
import {
  POST as uploadPhoto,
  DELETE as deletePhoto,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { DELETE as deleteInspection } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import { DELETE as deleteWorkOrder } from '@/app/api/work-orders/[id]/route'
import {
  POST as uploadAttachment,
  DELETE as deleteAttachment,
} from '@/app/api/insurance-estimates/[id]/attachments/route'
import { DELETE as deleteEstimate } from '@/app/api/insurance-estimates/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The statements the database received, to read the moment of a removal. */
let recordedStatements: string[] = []

let recording = false

function recordStatements(): void {
  if (recording) return
  recording = true
  const target = fixture.pglite as unknown as { query: (...args: unknown[]) => Promise<unknown> }
  const original = target.query.bind(target)
  target.query = (...args: unknown[]) => {
    recordedStatements.push(String(args[0]))
    return original(...args)
  }
}

// The rows the suite writes next to the seeded ones.
const PHOTO_A = '0a000000-0000-4000-8000-0000000003f1'
const PHOTO_LEGACY = '0a000000-0000-4000-8000-0000000003f2'
const FILE_A = '0a000000-0000-4000-8000-0000000003f3'
const FILE_OTHER = '0a000000-0000-4000-8000-0000000003f4'
const FILE_A1 = '0a000000-0000-4000-8000-0000000003f5'
const FILE_A2 = '0a000000-0000-4000-8000-0000000003f6'
const ATTACHMENT_A = '0a000000-0000-4000-8000-0000000003f7'
const ESTIMATE_A2 = '0a000000-0000-4000-8000-0000000003f8'
const DRAFT_ESTIMATE = '0a000000-0000-4000-8000-0000000003f9'
const DRAFT_ESTIMATE_ATTACHMENT = '0a000000-0000-4000-8000-0000000003fa'
const WORK_ORDER_CLEAN = '0a000000-0000-4000-8000-0000000003fb'
const FILE_A2_REF = '0a000000-0000-4000-8000-0000000003fc'
const FILE_B_REF = '0b000000-0000-4000-8000-0000000003fd'

/** The key of the object the suite shares between two rows. */
const SHARED_KEY = 'alpha-garage/aa/shared-photo.png'
const SHARED_URL = 'https://r2.test/' + SHARED_KEY

/** The bytes every upload of the suite carries. */
const UPLOAD_HASH = computeFileHash(Buffer.from(pngBytes()))

function actAs(actor: { user: Record<string, unknown> } | null): void {
  mockAuthWithCompany.mockResolvedValue(actor)
}

/**
 * Forgets the statements of the seeding.
 *
 * The seeding runs in its own transaction, and that transaction commits: the
 * recording has to start at the operation under test, or the commit of the
 * seeding would pass for the commit of the operation.
 */
function clearRecording(): void {
  recordedStatements = []
}

/**
 * Waits for the pending work of the request.
 *
 * A handler that removes the objects of a deleted document may answer before
 * the removal is over, so the state of the bucket is read after the answer.
 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50))
}

function photoRequest(url: string): NextRequest {
  const form = new FormData()
  form.append('file', new File([pngBytes()], 'photo.png', { type: 'image/png' }))
  return new NextRequest(url, { method: 'POST', body: form })
}

function queryRequest(url: string, method: string): NextRequest {
  return new NextRequest(url, { method })
}

function pairParams(workOrderId: string, inspectionId: string): {
  params: Promise<{ id: string; inspectionId: string }>
} {
  return { params: Promise.resolve({ id: workOrderId, inspectionId }) }
}

function idParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

/** The rows of the files table, as plain objects. */
async function fileRows(): Promise<Array<Record<string, unknown>>> {
  return withoutTenant(async (tx) => tx.select().from(schema.files))
}

/** The rows of the inspection photos, as plain objects. */
async function photoRows(): Promise<Array<Record<string, unknown>>> {
  return withoutTenant(async (tx) => tx.select().from(schema.inspectionPhotos))
}

/**
 * A row of the tenant that names the shared key with OTHER bytes, so the
 * hash of the row is no hint at all: only the key itself tells that the
 * object is still in use.
 */
async function seedFileNamingTheSharedKey(
  id: string,
  options: {
    attachedToType?: string
    attachedToId?: string
    branchId?: string | null
    contentHash?: string
  } = {},
): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id,
      tenantId: IDS.tenantA,
      fileName: 'other.png',
      fileUrl: SHARED_URL,
      fileSize: 68,
      fileType: 'image/png',
      contentHash: options.contentHash ?? 'b'.repeat(64),
      isPrivate: false,
      attachedToType: options.attachedToType ?? 'estimate',
      attachedToId: options.attachedToId ?? IDS.estimateA,
      branchId: options.branchId ?? IDS.branchA1,
    })
  })
  mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
}

/** A photo of the inspection A with a row of the files table of its own. */
async function seedPhotoWithFile(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id: FILE_A,
      tenantId: IDS.tenantA,
      fileName: 'photo-a.png',
      fileUrl: SHARED_URL,
      fileSize: 68,
      fileType: 'image/png',
      contentHash: 'a'.repeat(64),
      isPrivate: false,
      attachedToType: 'inspection',
      attachedToId: IDS.inspectionA,
      branchId: IDS.branchA1,
    })
    await tx.insert(schema.inspectionPhotos).values({
      id: PHOTO_A,
      tenantId: IDS.tenantA,
      inspectionId: IDS.inspectionA,
      photoUrl: SHARED_URL,
      fileId: FILE_A,
    })
  })
  mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
}

/** A photo of the inspection A written before the unified files table. */
async function seedLegacyPhoto(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.inspectionPhotos).values({
      id: PHOTO_LEGACY,
      tenantId: IDS.tenantA,
      inspectionId: IDS.inspectionA,
      photoUrl: SHARED_URL,
      fileId: null,
    })
  })
  mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
}

/** An estimate of the second branch of tenant A. */
async function seedEstimateA2(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id: ESTIMATE_A2,
      tenantId: IDS.tenantA,
      estimateNo: 'EST-A2',
      estimateType: 'insurance',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId: IDS.warehouseA2,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
  })
}

/**
 * A row of the files table of the SECOND BRANCH of the tenant, naming the
 * shared key. The branch is outside the scope of a person of the branch A1,
 * so the person cannot act in it.
 */
async function seedFileOfBranchA2NamingTheSharedKey(id: string): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id,
      tenantId: IDS.tenantA,
      fileName: 'other-branch.png',
      fileUrl: SHARED_URL,
      fileSize: 68,
      fileType: 'image/png',
      contentHash: 'd'.repeat(64),
      isPrivate: false,
      attachedToType: 'inspection',
      attachedToId: IDS.inspectionA2,
      branchId: IDS.branchA2,
    })
  })
  mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
}

/**
 * A row of the files table of the OTHER tenant, naming the same key. The
 * bucket of a company is its own, so a row of another company never keeps an
 * object of this one.
 */
async function seedFileOfTenantBNamingTheSharedKey(id: string): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id,
      tenantId: IDS.tenantB,
      fileName: 'other-tenant.png',
      fileUrl: SHARED_URL,
      fileSize: 68,
      fileType: 'image/png',
      contentHash: 'e'.repeat(64),
      isPrivate: false,
      attachedToType: 'work-order',
      attachedToId: IDS.workOrderB,
      branchId: IDS.branchB1,
    })
  })
  mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
}

/** A row of the files table that stores the bytes of the upload. */
async function seedDedupSource(
  id: string,
  options: { attachedToType: string; attachedToId: string; branchId: string | null; key: string },
): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id,
      tenantId: IDS.tenantA,
      fileName: 'source.png',
      fileUrl: 'https://r2.test/' + options.key,
      fileSize: 68,
      fileType: 'image/png',
      contentHash: UPLOAD_HASH,
      isPrivate: false,
      attachedToType: options.attachedToType,
      attachedToId: options.attachedToId,
      branchId: options.branchId,
    })
  })
  mockObjectStore.set(options.key, Buffer.from(pngBytes()))
}

/** A draft estimate of the first branch, with a legacy attachment row. */
async function seedDraftEstimateWithAttachment(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id: DRAFT_ESTIMATE,
      tenantId: IDS.tenantA,
      estimateNo: 'EST-DRAFT',
      estimateType: 'insurance',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId: IDS.warehouseA1,
      status: 'draft',
      createdBy: IDS.ownerA,
    })
    await tx.insert(schema.insuranceEstimateAttachments).values({
      id: DRAFT_ESTIMATE_ATTACHMENT,
      tenantId: IDS.tenantA,
      estimateId: DRAFT_ESTIMATE,
      fileName: 'attachment.png',
      fileType: 'image/png',
      fileSize: 68,
      filePath: SHARED_URL,
      fileHash: 'a'.repeat(64),
    })
  })
  mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
}

describe('spec 007 slice 1: the lifecycle of a stored object', () => {
  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    fixture = await createTenantReferenceFixture()
    testPool = fixture.pool
    __resetAppRoleCheckForTests()
    recordStatements()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (fixture) await fixture.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    recordedStatements = []
    objectRemovals.length = 0
    mockObjectStore.clear()
    deleteSucceeds = true
    await fixture.reseed()
  })

  describe('R1-02: the object is removed after the commit and only when nothing names it', () => {
    it('keeps the object of a photo when another row of the tenant names its key', async () => {
      await seedPhotoWithFile()
      await seedFileNamingTheSharedKey(FILE_OTHER)
      actAs(companyActorA())

      const response = await deletePhoto(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      // The row of the photo is gone, the row of the other document stays.
      const rows = await fileRows()
      expect(rows.some((row) => row.id === FILE_A)).toBe(false)
      expect(rows.some((row) => row.id === FILE_OTHER)).toBe(true)
      // The object stays: a row of the tenant still names its key.
      expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
    })

    it('removes the object of a photo only after the transaction committed', async () => {
      await seedPhotoWithFile()
      actAs(companyActorA())
      clearRecording()

      const response = await deletePhoto(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      expect(mockObjectStore.has(SHARED_KEY)).toBe(false)
      expect(objectRemovals).toHaveLength(1)
      expect(objectRemovals[0].key).toBe(SHARED_KEY)
      // The removal happened after the commit of the transaction that
      // released the rows.
      expect(objectRemovals[0].committed).toBe(true)
    })

    it('keeps the object of a legacy photo when another row names its key', async () => {
      await seedLegacyPhoto()
      await seedFileNamingTheSharedKey(FILE_OTHER)
      actAs(companyActorA())

      const response = await deletePhoto(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_LEGACY}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      expect(await photoRows()).toHaveLength(0)
      expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
    })

    it('releases the object of the photos of a deleted inspection', async () => {
      await seedPhotoWithFile()
      actAs(companyActorA())
      clearRecording()

      const response = await deleteInspection(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      const rows = await fileRows()
      expect(rows.some((row) => row.id === FILE_A)).toBe(false)
      expect(mockObjectStore.has(SHARED_KEY)).toBe(false)
      expect(objectRemovals[0]?.committed).toBe(true)
    })

    describe('R4V-01/02: a file row another company depends on is never removed', () => {
      const VERSION_OF_B = '0b000000-0000-4000-8000-0000000004b1'

      async function seedVersionOfBOn(fileId: string): Promise<void> {
        await withoutTenant(async (tx) => {
          await tx.execute(sql`
            INSERT INTO file_versions (id, tenant_id, file_id, version_number, file_url)
            VALUES (${VERSION_OF_B}::uuid, ${IDS.tenantB}::uuid, ${fileId}::uuid, 1, 'https://example.test/beta-version.png')
          `)
        })
      }

      async function versionOfBExists(): Promise<boolean> {
        const result = await withoutTenant(async (tx) =>
          tx.execute(sql`SELECT 1 FROM file_versions WHERE id = ${VERSION_OF_B}::uuid`),
        )
        return result.rows.length === 1
      }

      it('refuses the removal of a photo and changes nothing (R4V-02)', async () => {
        await seedPhotoWithFile()
        await seedVersionOfBOn(FILE_A)
        actAs(companyActorA())

        const response = await deletePhoto(
          queryRequest(
            `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
            'DELETE',
          ),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        )

        expect(response.status).toBe(409)
        expect((await photoRows()).some((row) => row.id === PHOTO_A)).toBe(true)
        expect((await fileRows()).some((row) => row.id === FILE_A)).toBe(true)
        expect(await versionOfBExists()).toBe(true)
        expect(objectRemovals).toHaveLength(0)
      })

      it('refuses the removal of an inspection and changes nothing (R4V-01)', async () => {
        await seedPhotoWithFile()
        await seedVersionOfBOn(FILE_A)
        actAs(companyActorA())

        const response = await deleteInspection(
          queryRequest(
            `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}`,
            'DELETE',
          ),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        )

        expect(response.status).toBe(409)
        expect((await photoRows()).some((row) => row.id === PHOTO_A)).toBe(true)
        expect((await fileRows()).some((row) => row.id === FILE_A)).toBe(true)
        expect(await versionOfBExists()).toBe(true)
        expect(objectRemovals).toHaveLength(0)
      })

      it('refuses the removal of a work order whose own file another company depends on (R4V-01)', async () => {
        await withoutTenant(async (tx) => {
          await tx.insert(schema.workOrders).values({
            id: WORK_ORDER_CLEAN,
            tenantId: IDS.tenantA,
            orderNo: 'WO-CLEAN',
            customerId: IDS.customerA,
            vehicleId: IDS.vehicleA,
            warehouseId: IDS.warehouseA1,
            branchId: IDS.branchA1,
            status: 'draft',
            createdBy: IDS.ownerA,
          })
          await tx.insert(schema.files).values({
            id: FILE_A,
            tenantId: IDS.tenantA,
            fileName: 'document.png',
            fileUrl: SHARED_URL,
            fileSize: 68,
            fileType: 'image/png',
            contentHash: 'a'.repeat(64),
            isPrivate: false,
            attachedToType: 'work-order',
            attachedToId: WORK_ORDER_CLEAN,
            branchId: IDS.branchA1,
          })
        })
        await seedVersionOfBOn(FILE_A)
        actAs(companyActorA())

        const response = await deleteWorkOrder(
          queryRequest(`http://localhost/api/work-orders/${WORK_ORDER_CLEAN}`, 'DELETE'),
          idParams(WORK_ORDER_CLEAN),
        )
        await settle()

        expect(response.status).toBe(409)
        expect((await fileRows()).some((row) => row.id === FILE_A)).toBe(true)
        expect(await versionOfBExists()).toBe(true)
        expect(objectRemovals).toHaveLength(0)
      })
    })

    it('keeps the object of a deleted work order when another row names its key', async () => {
      // A work order without an inspection: the inspection of a work order
      // holds the work order with a foreign key, so the order itself is
      // never removed while it has one.
      await withoutTenant(async (tx) => {
        await tx.insert(schema.workOrders).values({
          id: WORK_ORDER_CLEAN,
          tenantId: IDS.tenantA,
          orderNo: 'WO-CLEAN',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          branchId: IDS.branchA1,
          status: 'draft',
          createdBy: IDS.ownerA,
        })
        await tx.insert(schema.files).values({
          id: FILE_A,
          tenantId: IDS.tenantA,
          fileName: 'document.png',
          fileUrl: SHARED_URL,
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: false,
          attachedToType: 'work-order',
          attachedToId: WORK_ORDER_CLEAN,
          branchId: IDS.branchA1,
        })
      })
      await seedFileNamingTheSharedKey(FILE_OTHER)
      mockObjectStore.set(SHARED_KEY, Buffer.from(pngBytes()))
      actAs(companyActorA())

      const response = await deleteWorkOrder(
        queryRequest(`http://localhost/api/work-orders/${WORK_ORDER_CLEAN}`, 'DELETE'),
        idParams(WORK_ORDER_CLEAN),
      )
      await settle()

      expect(response.status).toBe(200)
      expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
    })

    it('keeps the object of a deleted attachment when another row names its key', async () => {
      await seedFileNamingTheSharedKey(ATTACHMENT_A, {
        attachedToType: 'estimate',
        attachedToId: IDS.estimateA,
        branchId: IDS.branchA1,
        contentHash: 'a'.repeat(64),
      })
      await seedFileNamingTheSharedKey(FILE_OTHER)
      actAs(companyActorA())

      const response = await deleteAttachment(
        queryRequest(
          `http://localhost/api/insurance-estimates/${IDS.estimateA}/attachments?attachmentId=${ATTACHMENT_A}`,
          'DELETE',
        ),
        idParams(IDS.estimateA),
      )

      expect(response.status).toBe(200)
      const rows = await fileRows()
      expect(rows.some((row) => row.id === ATTACHMENT_A)).toBe(false)
      expect(rows.some((row) => row.id === FILE_OTHER)).toBe(true)
      // The object stays: a row of the tenant still names its key, even
      // though it holds other bytes.
      expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
    })

    it('keeps the object of a deleted estimate attachment when another row names its key', async () => {
      await seedDraftEstimateWithAttachment()
      await seedFileNamingTheSharedKey(FILE_OTHER)
      actAs(companyActorA())

      const response = await deleteEstimate(
        queryRequest(`http://localhost/api/insurance-estimates/${DRAFT_ESTIMATE}`, 'DELETE'),
        idParams(DRAFT_ESTIMATE),
      )

      expect(response.status).toBe(200)
      expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
    })
  })

  describe('the storage-key re-scan: the tenant is wide, the answer is thin', () => {
    it('keeps the object of a photo when a row of a branch the person cannot see names its key', async () => {
      // The person is scoped to the branch A1. The row that names the key
      // belongs to the branch A2 of the same company: a branch the person
      // cannot act in.
      await seedPhotoWithFile()
      await seedFileOfBranchA2NamingTheSharedKey(FILE_A2_REF)
      const actor = branchActorA()
      actAs(actor)
      clearRecording()

      const response = await deletePhoto(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      // The branch of the row is outside the scope of the person: the person
      // may act in the branch A1 only.
      expect(scopeOf(actor)).toEqual({ mode: 'scoped', branchIds: [IDS.branchA1] })
      expect(isRowInScope(scopeOf(actor), { branchId: IDS.branchA2 })).toBe(false)

      // The object stays: a row of the tenant names its key, and the re-scan
      // reads every branch of the tenant.
      expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
      expect(objectRemovals).toHaveLength(0)

      // The row of the other branch is untouched.
      const rows = await fileRows()
      const other = rows.find((row) => row.id === FILE_A2_REF)
      expect(other).toBeDefined()
      expect(other?.branchId).toBe(IDS.branchA2)

      // The answer of the request says nothing about that row: no id, no
      // table, no count.
      const body = await response.json()
      expect(body.success).toBe(true)
      const serialized = JSON.stringify(body)
      expect(serialized).not.toContain(FILE_A2_REF)
      expect(serialized).not.toContain('files')
      expect(serialized).not.toContain(IDS.branchA2)
      expect(Object.keys(body).filter((key) => /reference|count/i.test(key))).toEqual([])
    })

    it('deletes the object when only a row of another tenant names its key', async () => {
      // The row of the other tenant names the same key. It has no say: no
      // row of the tenant of the person names the key any more.
      await seedPhotoWithFile()
      await seedFileOfTenantBNamingTheSharedKey(FILE_B_REF)
      const actor = branchActorA()
      actAs(actor)
      clearRecording()

      const response = await deletePhoto(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      // The object goes: the only row that named the key was of another
      // tenant.
      expect(mockObjectStore.has(SHARED_KEY)).toBe(false)
      expect(objectRemovals).toHaveLength(1)
      expect(objectRemovals[0].key).toBe(SHARED_KEY)
      expect(objectRemovals[0].committed).toBe(true)

      // The row of the other tenant is untouched: it still names its key.
      const rows = await fileRows()
      const other = rows.find((row) => row.id === FILE_B_REF)
      expect(other).toBeDefined()
      expect(other?.tenantId).toBe(IDS.tenantB)
      expect(other?.fileUrl).toBe(SHARED_URL)

      // Nothing about the other tenant leaks into the answer.
      const body = await response.json()
      expect(body.success).toBe(true)
      const serialized = JSON.stringify(body)
      expect(serialized).not.toContain(FILE_B_REF)
      expect(serialized).not.toContain(IDS.tenantB)
      expect(serialized).not.toContain(IDS.branchB1)
      expect(serialized).not.toContain('beta-garage')
      expect(Object.keys(body).filter((key) => /reference|count/i.test(key))).toEqual([])
    })
  })

  describe('R1-03: the candidate of a de-duplication', () => {
    it('stores its own copy when the source of the bytes is of another branch', async () => {
      await seedEstimateA2()
      await seedDedupSource(FILE_A2, {
        attachedToType: 'estimate',
        attachedToId: ESTIMATE_A2,
        branchId: IDS.branchA2,
        key: 'alpha-garage/bb/source-a2.png',
      })
      actAs(branchActorA())

      const response = await uploadAttachment(
        photoRequest(`http://localhost/api/insurance-estimates/${IDS.estimateA}/attachments`),
        idParams(IDS.estimateA),
      )

      // A hidden match is not a refusal: the upload stores its own copy and
      // the answer discloses nothing of the other branch.
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.linkedFrom).toBeUndefined()
      expect(JSON.stringify(body)).not.toContain('EST-A2')

      const rows = await fileRows()
      const uploaded = rows.filter((row) => row.id !== FILE_A2)
      expect(uploaded).toHaveLength(1)
      expect(mockObjectStore.size).toBe(2)
    })

    it('stores its own copy when the source of the bytes is of another branch (photo)', async () => {
      await seedDedupSource(FILE_A2, {
        attachedToType: 'inspection',
        attachedToId: IDS.inspectionA2,
        branchId: IDS.branchA2,
        key: 'alpha-garage/bb/source-a2.png',
      })
      actAs(branchActorA())

      const response = await uploadPhoto(
        photoRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos`,
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      const rows = await fileRows()
      const uploaded = rows.filter((row) => row.id !== FILE_A2)
      expect(uploaded).toHaveLength(1)
      // The new row names its own object, not the object of the other branch.
      expect(uploaded[0].fileUrl).not.toBe('https://r2.test/alpha-garage/bb/source-a2.png')
      expect(mockObjectStore.size).toBe(2)
    })

    it('records the source of a reused object', async () => {
      await seedDedupSource(FILE_A1, {
        attachedToType: 'inspection',
        attachedToId: IDS.inspectionA,
        branchId: IDS.branchA1,
        key: 'alpha-garage/aa/source-a1.png',
      })
      actAs(branchActorA())

      const response = await uploadPhoto(
        photoRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos`,
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      const rows = await fileRows()
      const uploaded = rows.filter((row) => row.id !== FILE_A1)
      expect(uploaded).toHaveLength(1)
      // The row records the source of the object it reuses and the scope of
      // that source.
      expect(uploaded[0].linkedFromFileId).toBe(FILE_A1)
      expect(uploaded[0].linkSourceBranchId).toBe(IDS.branchA1)
      // The bytes are stored once.
      expect(mockObjectStore.size).toBe(1)
    })

    it('stores its own copy when the source of the bytes is of another branch than the target', async () => {
      await seedEstimateA2()
      await seedDedupSource(FILE_A1, {
        attachedToType: 'estimate',
        attachedToId: IDS.estimateA,
        branchId: IDS.branchA1,
        key: 'alpha-garage/aa/source-a1.png',
      })
      actAs(companyActorA())

      const response = await uploadAttachment(
        photoRequest(`http://localhost/api/insurance-estimates/${ESTIMATE_A2}/attachments`),
        idParams(ESTIMATE_A2),
      )

      expect(response.status).toBe(200)
      const rows = await fileRows()
      const uploaded = rows.filter((row) => row.id !== FILE_A1)
      expect(uploaded).toHaveLength(1)
      // The reuse would have widened the scope of the source: the copy of the
      // bytes is stored instead.
      expect(uploaded[0].fileUrl).not.toBe('https://r2.test/alpha-garage/aa/source-a1.png')
      expect(mockObjectStore.size).toBe(2)
    })
  })

  describe('R2-01: the ownership of the key before the removal', () => {
    // Review round 2 (CX-R2-01): the bucket of the objects is shared by every
    // company, and the key of an object names the company that wrote it. A
    // row that points at the object of another company never removes it, and
    // a row of another company that points at the object of the caller never
    // removes it either.
    it('keeps the object of another company when the row of the caller names it', async () => {
      const betaKey = 'beta-garage/bb/belonging-to-beta.png'
      const betaUrl = 'https://r2.test/' + betaKey
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_A,
          tenantId: IDS.tenantA,
          fileName: 'photo-a.png',
          fileUrl: betaUrl,
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'a'.repeat(64),
          isPrivate: false,
          attachedToType: 'inspection',
          attachedToId: IDS.inspectionA,
          branchId: IDS.branchA1,
        })
        await tx.insert(schema.inspectionPhotos).values({
          id: PHOTO_A,
          tenantId: IDS.tenantA,
          inspectionId: IDS.inspectionA,
          photoUrl: betaUrl,
          fileId: FILE_A,
        })
        // The row of the other company that owns the object.
        await tx.insert(schema.files).values({
          id: FILE_B_REF,
          tenantId: IDS.tenantB,
          fileName: 'belonging-to-beta.png',
          fileUrl: betaUrl,
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'b'.repeat(64),
          isPrivate: false,
          attachedToType: 'work-order',
          attachedToId: IDS.workOrderB,
          branchId: IDS.branchB1,
        })
      })
      mockObjectStore.set(betaKey, Buffer.from(pngBytes()))
      actAs(companyActorA())

      const response = await deletePhoto(
        queryRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
          'DELETE',
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      // The row of the caller is gone.
      expect((await fileRows()).some((row) => row.id === FILE_A)).toBe(false)
      // The object of the other company stays in the bucket.
      expect(mockObjectStore.has(betaKey)).toBe(true)
      expect(objectRemovals).toHaveLength(0)
      // The row of the other company is untouched.
      const other = (await fileRows()).find((row) => row.id === FILE_B_REF)
      expect(other?.tenantId).toBe(IDS.tenantB)
      expect(other?.fileUrl).toBe(betaUrl)
    })

    it('keeps the object of the caller when the row of another company names it', async () => {
      const alphaKey = 'alpha-garage/aa/belonging-to-alpha.png'
      const alphaUrl = 'https://r2.test/' + alphaKey
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_B_REF,
          tenantId: IDS.tenantB,
          fileName: 'other-company.png',
          fileUrl: alphaUrl,
          fileSize: 68,
          fileType: 'image/png',
          contentHash: 'e'.repeat(64),
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: IDS.estimateB,
          branchId: IDS.branchB1,
        })
      })
      mockObjectStore.set(alphaKey, Buffer.from(pngBytes()))
      actAs(companyActorB())

      const response = await deleteAttachment(
        queryRequest(
          `http://localhost/api/insurance-estimates/${IDS.estimateB}/attachments?attachmentId=${FILE_B_REF}`,
          'DELETE',
        ),
        idParams(IDS.estimateB),
      )

      expect(response.status).toBe(200)
      expect((await fileRows()).some((row) => row.id === FILE_B_REF)).toBe(false)
      // The object of the other company stays in the bucket.
      expect(mockObjectStore.has(alphaKey)).toBe(true)
      expect(objectRemovals).toHaveLength(0)
    })
  })

  describe('R2-06: the re-scan that fails after the commit', () => {
    it('keeps the object, writes the retry down and answers the delete', async () => {
      await seedPhotoWithFile()
      actAs(companyActorA())
      clearRecording()
      const errors: string[] = []
      const spy = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        errors.push(args.map((arg) => String(arg)).join(' '))
      })
      try {
        // The re-scan reads the rows of the tenant in seven tables. One of
        // them cannot be read any more: the removal cannot be decided, the
        // object stays, and the removal is written down as a task.
        await withoutTenant(async (tx) => {
          await tx.execute(sql`REVOKE SELECT ON file_versions FROM app_user`)
        })

        const response = await deletePhoto(
          queryRequest(
            `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos?photoId=${PHOTO_A}`,
            'DELETE',
          ),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        )

        // The rows are gone: the answer of the request is the answer of the
        // delete that committed, never a 500.
        expect(response.status).toBe(200)
        expect((await fileRows()).some((row) => row.id === FILE_A)).toBe(false)
        expect((await photoRows()).some((row) => row.id === PHOTO_A)).toBe(false)
        // The object stays: nobody could prove that no row names it.
        expect(mockObjectStore.has(SHARED_KEY)).toBe(true)
        expect(objectRemovals).toHaveLength(0)

        const lines = errors
          .map((line) => {
            try {
              return JSON.parse(line) as Record<string, unknown>
            } catch {
              return null
            }
          })
          .filter((line): line is Record<string, unknown> => line !== null)
        const skipped = lines.find((line) => line.event === 'storage.object.delete_skipped')
        expect(skipped).toBeDefined()
        expect(skipped?.retryable).toBe(true)
      } finally {
        spy.mockRestore()
        await withoutTenant(async (tx) => {
          await tx.execute(sql`GRANT SELECT ON file_versions TO app_user`)
        })
      }
    })
  })

  describe('R2-02: the source of a de-duplication is locked', () => {
    // Review round 2 (CX-R2-02): the row of the source is locked, and the
    // hash, the key and the scope are read again from the locked row. A
    // source that is gone is not a candidate any more: the bytes are stored
    // again, and the upload never points at an object that the removal of
    // the last reference has already taken away.
    it('stores its own copy when the source of the bytes is gone', async () => {
      const actor = companyActorA()
      const reusable = await withTenant(actor as never, (db) =>
        findReusableObject(
          db,
          actor,
          [
            {
              id: '0a000000-0000-4000-8000-0000000003fe',
              fileUrl: 'https://r2.test/alpha-garage/aa/gone.png',
              contentHash: UPLOAD_HASH,
              isPrivate: false,
              attachedToType: 'inspection',
              attachedToId: IDS.inspectionA,
              branchId: IDS.branchA1,
              linkedFromFileId: null,
              linkSourceBranchId: null,
            },
          ],
          false,
          IDS.branchA1,
          IDS.tenantA,
        ),
      )

      expect(reusable).toBeNull()
    })

    it('takes FOR SHARE on the row of the source before it reads it', async () => {
      await seedDedupSource(FILE_A1, {
        attachedToType: 'inspection',
        attachedToId: IDS.inspectionA,
        branchId: IDS.branchA1,
        key: 'alpha-garage/aa/source-a1.png',
      })
      actAs(branchActorA())
      clearRecording()

      const response = await uploadPhoto(
        photoRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos`,
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(200)
      const sourceReads = recordedStatements.filter((text) => text.includes('from "files"'))
      expect(sourceReads.some((text) => /\bfor share\b/.test(text))).toBe(true)
    })
  })

  describe('R2-04: the estimate of an upload is locked before its scope is decided', () => {
    // Review round 2 (CX-R2-04): the estimate the upload writes on and the
    // stock location that decides its branch are locked before the scope is
    // decided, and the locked values are the ones the request uses.
    it('takes FOR UPDATE on the estimate and FOR SHARE on its stock location', async () => {
      actAs(companyActorA())
      clearRecording()

      const response = await uploadAttachment(
        photoRequest(`http://localhost/api/insurance-estimates/${IDS.estimateA}/attachments`),
        idParams(IDS.estimateA),
      )

      expect(response.status).toBe(200)
      const estimateReads = recordedStatements.filter((text) => text.includes('from "insurance_estimates"'))
      expect(estimateReads.some((text) => /\bfor update\b/.test(text))).toBe(true)
      const warehouseReads = recordedStatements.filter((text) => text.includes('from "warehouses"'))
      expect(warehouseReads.some((text) => /\bfor share\b/.test(text))).toBe(true)
    })
  })

  describe('R1-03: the answer of a duplicate discloses nothing of another branch', () => {
    // Review round 1 (R1-03): the answer of the duplicate carries the
    // identity of the row only when that row is inside the scope of the
    // person. A row that stayed in another branch discloses nothing.
    it('answers the duplicate without the identity of the row of the other branch', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.files).values({
          id: FILE_A2,
          tenantId: IDS.tenantA,
          fileName: 'linked.png',
          fileUrl: 'https://r2.test/alpha-garage/bb/linked.png',
          fileSize: 68,
          fileType: 'image/png',
          contentHash: UPLOAD_HASH,
          isPrivate: false,
          attachedToType: 'estimate',
          attachedToId: IDS.estimateA,
          branchId: IDS.branchA2,
          linkedFromFileId: '0a000000-0000-4000-8000-0000000003ff',
          linkSourceBranchId: IDS.branchA2,
        })
      })
      actAs(branchActorA())

      const response = await uploadAttachment(
        photoRequest(`http://localhost/api/insurance-estimates/${IDS.estimateA}/attachments`),
        idParams(IDS.estimateA),
      )

      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body.duplicate).toBe(true)
      expect(body.existingAttachment).toBeUndefined()
      expect(JSON.stringify(body)).not.toContain(FILE_A2)
    })
  })

  describe('R1-10: the key of a new write', () => {
    it('writes every new object under its own key', async () => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(1700000000000)
      try {
        const first = await storeFile(Buffer.from(pngBytes()), 'photo.png', {
          tenantSlug: 'alpha-garage',
          isPrivate: false,
        })
        const second = await storeFile(Buffer.from(pngBytes()), 'photo.png', {
          tenantSlug: 'alpha-garage',
          isPrivate: false,
        })
        expect(first.fileUrl).not.toBe(second.fileUrl)
      } finally {
        clock.mockRestore()
      }
    })

    it('writes two objects for two uploads of the same bytes in two branches', async () => {
      await seedEstimateA2()
      actAs(companyActorA())

      const first = await uploadAttachment(
        photoRequest(`http://localhost/api/insurance-estimates/${IDS.estimateA}/attachments`),
        idParams(IDS.estimateA),
      )
      const second = await uploadAttachment(
        photoRequest(`http://localhost/api/insurance-estimates/${ESTIMATE_A2}/attachments`),
        idParams(ESTIMATE_A2),
      )

      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      const rows = await fileRows()
      const uploaded = rows.map((row) => row.fileUrl as string)
      expect(new Set(uploaded).size).toBe(2)
      expect(mockObjectStore.size).toBe(2)
    })

    it('writes down a compensating removal that failed', async () => {
      deleteSucceeds = false
      const errors: string[] = []
      const spy = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        errors.push(args.map((arg) => String(arg)).join(' '))
      })
      try {
        mockLogAndBroadcast.mockImplementationOnce(() => {
          throw new Error('forced failure after the upload')
        })
        actAs(companyActorA())

        const response = await uploadPhoto(
          photoRequest(
            `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos`,
          ),
          pairParams(IDS.workOrderA1, IDS.inspectionA),
        )

        expect(response.status).toBe(500)
        const lines = errors
          .map((line) => {
            try {
              return JSON.parse(line) as Record<string, unknown>
            } catch {
              return null
            }
          })
          .filter((line): line is Record<string, unknown> => line !== null)
        const failure = lines.find((line) => line.event === 'storage.object.delete_failed')
        expect(failure).toBeDefined()
        expect(String(failure?.url)).toContain('alpha-garage')
      } finally {
        spy.mockRestore()
      }
    })

    it('removes only the object this request wrote when the transaction fails', async () => {
      await seedDedupSource(FILE_A2, {
        attachedToType: 'inspection',
        attachedToId: IDS.inspectionA2,
        branchId: IDS.branchA2,
        key: 'alpha-garage/bb/source-a2.png',
      })
      mockLogAndBroadcast.mockImplementationOnce(() => {
        throw new Error('forced failure after the upload')
      })
      actAs(branchActorA())

      const response = await uploadPhoto(
        photoRequest(
          `http://localhost/api/work-orders/${IDS.workOrderA1}/inspections/${IDS.inspectionA}/photos`,
        ),
        pairParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response.status).toBe(500)
      // The object of the other branch is untouched, and the object of this
      // request is gone.
      expect(mockObjectStore.has('alpha-garage/bb/source-a2.png')).toBe(true)
      const own = [...mockObjectStore.keys()].filter((key) => key !== 'alpha-garage/bb/source-a2.png')
      expect(own).toEqual([])
      // The compensating removal removed exactly one object, and it was not
      // the object of the other branch.
      expect(objectRemovals).toHaveLength(1)
      expect(objectRemovals[0].key).not.toBe('alpha-garage/bb/source-a2.png')
    })
  })
})
