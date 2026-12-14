/** @jest-environment node */

/**
 * Station 4.13, T022 and P2-1: the reconciliation of the objects of the staff
 * file.
 *
 * The reconciliation compares the objects of the reserved namespace with the
 * rows that reference them, and it removes ONLY the object that belongs to
 * the company, that no row references any more and that is old enough to be a
 * leftover of an interrupted upload.
 *
 * The suite runs the REAL removal path of the platform: the scan of the
 * references reads the database, and only the storage of the bucket is
 * mocked. A mock of the scan would prove nothing: a mock that answers
 * "not referenced" removes a live object.
 *
 * The rules of data-model.md section 9:
 *
 *   - an object of an interrupted upload is removed once it is old enough;
 *   - an object that a row still references is preserved;
 *   - an object that is young is preserved, whatever its state;
 *   - an object that belongs to nobody, or to another company, is preserved;
 *   - an object whose lock is busy is preserved and stays eligible;
 *   - the scan reads bounded pages of 500 objects and returns the
 *     continuation of the provider;
 *   - a storage failure is counted and never stops the scan.
 */

import { and, eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { deleteFromR2 } from '@/lib/files/r2'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  invalidateStorageCache: jest.fn(),
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => undefined),
}))

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  getTenantPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  closeSharedPool: jest.fn(),
}))

// Only the storage of the bucket is mocked: the scan of the references is the
// real one, with the real database.
jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(),
  putPrivateObjectToR2: jest.fn(async () => undefined),
  getFromR2: jest.fn(async () => null),
  deleteFromR2: jest.fn(async () => true),
  listObjectPage: jest.fn(async () => ({ objects: [], nextContinuationToken: null })),
  keyFromUrl: jest.fn((url: string) =>
    url.startsWith('/storage/private/')
      ? 'private/' + url.slice('/storage/private/'.length)
      : null,
  ),
}))

import {
  MAX_OBJECTS_PER_PAGE,
  reconcileStaffDocumentObjects,
  staffObjectOwner,
  type CleanupDependencies,
  type StaffObjectCandidate,
} from '@/lib/staff-documents/cleanup'
import { staffDocumentInternalLocator } from '@/lib/staff-documents/storage'
import {
  inTenantTransaction,
  seedStaffFixture,
  type StaffFixtureIds,
} from '@/lib/staff-documents/test-support/tenant-transaction'

const ids: StaffFixtureIds = {
  tenantA: '11111111-1111-4111-8111-111111114631',
  tenantB: '22222222-2222-4222-8222-222222224631',
  ownerA: '44444444-4444-4444-8444-444444444631',
  ownerB: '44444444-4444-4444-8444-444444444633',
  staffA: '55555555-5555-4555-8555-555555555631',
  staffB: '55555555-5555-4555-8555-555555555633',
  accountOwnerA: '33333333-3333-4333-8333-333333334631',
}

const NOW = new Date('2026-12-13T08:00:00.000Z')
const OLD = new Date(NOW.getTime() - 48 * 60 * 60 * 1000)
const YOUNG = new Date(NOW.getTime() - 60 * 60 * 1000)

const DOC_A = '66666666-6666-4666-8666-666666666631'
const DOC_C = '88888888-8888-4888-8888-888888888631'
const FILE_A = '99999999-9999-4999-8999-999999999631'
const DOC_B = '77777777-7777-4777-8777-777777777631'

let pglite: PGliteType

function objectsOf(...candidates: StaffObjectCandidate[]) {
  return candidates
}

/**
 * The dependencies of the reconciliation: the provider of the objects is a
 * fake, the removal is the REAL path of the platform.
 */
function dependenciesOf(options: {
  objects: StaffObjectCandidate[]
  nextContinuationToken?: string | null
  busy?: string[]
  failing?: string[]
}): CleanupDependencies & { removed: string[]; listedTokens: (string | undefined)[] } {
  const removed: string[] = []
  const listedTokens: (string | undefined)[] = []

  return {
    removed,
    listedTokens,
    listObjects: async (continuationToken?: string) => {
      listedTokens.push(continuationToken)
      return {
        objects: options.objects,
        nextContinuationToken: options.nextContinuationToken ?? null,
      }
    },
    removeIfUnreferenced: async (key: string) => {
      if (options.failing?.includes(key)) throw new Error('the storage is not available')

      const owner = staffObjectOwner(key)
      if (!owner) return 'failed'

      const outcome = await deleteObjectIfUnreferenced(
        owner.tenantId,
        staffDocumentInternalLocator(key),
        '',
        'staff_documents.sweep',
        { allowReservedKeySpace: true },
      )

      if (outcome.deleted) {
        removed.push(key)
        return 'removed'
      }
      // Station 4.13, P2-8: a scan of the references that FAILED is not a
      // proof that the object is unreferenced: the object stays eligible for
      // the next sweep.
      if (outcome.failed) return 'failed'
      if (outcome.kept) return 'referenced'
      return 'failed'
    },
    withKeyLock: async <T,>(key: string, work: () => Promise<T>) => {
      if ((options.busy ?? []).includes(key)) return { locked: false }
      return { locked: true, value: await work() }
    },
  }
}

describe('the reconciliation of the objects of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    ;(globalThis as never as { __pglitePool: unknown }).__pglitePool = pgliteAsPool(pglite)

    await seedStaffFixture(pglite, ids)
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('removes the object of an interrupted upload once it is old enough', async () => {
    const key = `private/staff-documents/${ids.tenantA}/${DOC_A}.pdf`
    const dependencies = dependenciesOf({
      objects: objectsOf({ key, lastModified: OLD }),
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(result.removed).toBe(1)
    expect(result.scanned).toBe(1)
    expect(result.skipped).toBe(0)
    expect(result.failed).toBe(0)
    expect(dependencies.removed).toEqual([key])
    expect(deleteFromR2).toHaveBeenCalledWith(key)
  })

  it('preserves an object that a revision of the file still references', async () => {
    const key = `private/staff-documents/${ids.tenantA}/${DOC_A}.pdf`

    await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      tx.insert(schema.staffDocuments).values({
        id: DOC_A,
        tenantId: ids.tenantA,
        userId: ids.staffA,
        documentType: 'residence_permit',
        expiresOn: '2027-12-13',
        objectKey: key,
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        uploadedBy: ids.ownerA,
      }),
    )

    const dependencies = dependenciesOf({
      objects: objectsOf({ key, lastModified: OLD }),
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(result.removed).toBe(0)
    expect(result.skipped).toBe(1)
    expect(dependencies.removed).toEqual([])
    expect(deleteFromR2).not.toHaveBeenCalled()
  })

  it('preserves an object that a row of the general files still names', async () => {
    // Station 4.13, P2-1: the sweep uses the SHARED scan of the platform:
    // the object is named by a row of the general files of the company, and
    // that row keeps the object even though the revision of the file is
    // gone.
    const key = `private/staff-documents/${ids.tenantA}/${DOC_C}.pdf`

    await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      tx.insert(schema.files).values({
        id: FILE_A,
        tenantId: ids.tenantA,
        fileName: 'permit.pdf',
        fileUrl: staffDocumentInternalLocator(key),
        fileSize: 1024,
        fileType: 'application/pdf',
        uploadedBy: ids.ownerA,
        attachedToType: 'staff_document',
        attachedToId: DOC_C,
      }),
    )

    const dependencies = dependenciesOf({
      objects: objectsOf({ key, lastModified: OLD }),
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(result.removed).toBe(0)
    expect(result.skipped).toBe(1)
    expect(deleteFromR2).not.toHaveBeenCalled()
  })
  it('preserves an object that is too young to be a leftover', async () => {
    const key = `private/staff-documents/${ids.tenantA}/${DOC_B}.pdf`
    const dependencies = dependenciesOf({
      objects: objectsOf({ key, lastModified: YOUNG }),
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(result.removed).toBe(0)
    expect(result.skipped).toBe(1)
    expect(dependencies.removed).toEqual([])
  })

  it('preserves an object of no company and an object of another company', async () => {
    const foreign = `private/staff-documents/${ids.tenantB}/${DOC_B}.pdf`
    const malformed = 'private/staff-documents/not-a-company/document.pdf'
    const dependencies = dependenciesOf({
      objects: objectsOf(
        { key: foreign, lastModified: OLD },
        { key: malformed, lastModified: OLD },
      ),
    })

    const result = await reconcileStaffDocumentObjects(dependencies, {
      now: NOW,
      tenantId: ids.tenantA,
    })

    expect(result.removed).toBe(0)
    expect(result.skipped).toBe(2)
    expect(dependencies.removed).toEqual([])
  })

  it('preserves an object whose lock is busy and keeps it eligible', async () => {
    const key = `private/staff-documents/${ids.tenantA}/${DOC_A}.pdf`
    const dependencies = dependenciesOf({
      objects: objectsOf({ key, lastModified: OLD }),
      busy: [key],
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(result.removed).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.failed).toBe(0)
    expect(dependencies.removed).toEqual([])
  })

  it('reads a bounded page and returns the continuation of the provider', async () => {
    const dependencies = dependenciesOf({
      objects: objectsOf({ key: 'private/staff-documents/x/y.pdf', lastModified: OLD }),
      nextContinuationToken: 'page-2',
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(MAX_OBJECTS_PER_PAGE).toBe(500)
    expect(result.nextContinuationToken).toBe('page-2')
    expect(dependencies.listedTokens).toEqual([undefined])
  })

  it('counts a storage failure and goes on with the scan', async () => {
    const failing = `private/staff-documents/${ids.tenantA}/${DOC_A}.pdf`
    const working = `private/staff-documents/${ids.tenantA}/${DOC_B}.pdf`
    const dependencies = dependenciesOf({
      objects: objectsOf(
        { key: failing, lastModified: OLD },
        { key: working, lastModified: OLD },
      ),
      failing: [failing],
    })

    const result = await reconcileStaffDocumentObjects(dependencies, { now: NOW })

    expect(result.failed).toBe(1)
    expect(result.removed).toBe(1)
    expect(dependencies.removed).toEqual([working])
  })

  it('reads the reference of a revision of the company out of the database', async () => {
    const key = `private/staff-documents/${ids.tenantA}/${DOC_B}.pdf`

    await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      tx.insert(schema.staffDocuments).values({
        id: DOC_B,
        tenantId: ids.tenantA,
        userId: ids.staffA,
        documentType: 'health_certificate',
        expiresOn: '2027-12-13',
        objectKey: key,
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 1024,
        uploadedBy: ids.ownerA,
      }),
    )

    // The scan of the platform reads the row of the revision: the object is
    // still named, and it stays in the bucket.
    const rows = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      tx
        .select({ objectKey: schema.staffDocuments.objectKey })
        .from(schema.staffDocuments)
        .where(
          and(
            eq(schema.staffDocuments.tenantId, ids.tenantA),
            eq(schema.staffDocuments.objectKey, key),
          ),
        ),
    )
    expect(rows).toHaveLength(1)

    const outcome = await deleteObjectIfUnreferenced(
      ids.tenantA,
      staffDocumentInternalLocator(key),
      '',
      'staff_documents.sweep',
    )
    expect(outcome.deleted).toBe(false)
    expect(outcome.kept).toBe(true)
    expect(outcome.referenceCount).toBe(1)
  })
})
