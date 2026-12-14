/**
 * Station 4.13, T086: the seam of the station with the shared lifecycle of the
 * platform (PR #167, spec 007 slice 1).
 *
 * The station owns ONE place that removes a stored file, and that place is
 * the seam of the platform:
 *
 *   - the rows of the general files that are associated with a revision are
 *     released INSIDE the transaction of the request, by the shared helper
 *     `releaseDocumentFiles`, which authorizes every row and refuses a
 *     dependency of another company with `FOREIGN_FILE_DEPENDENCIES`;
 *   - the objects are removed AFTER the commit, by the shared helper
 *     `deleteObjectIfUnreferenced`, which removes an object only when no row
 *     of the company names its key any more.
 *
 * The station never guards a file row on its own any more: a second guard is
 * a second answer to the same question, and the two answers drift.
 */

/** The bucket client is an ESM package; the locator is a pure string. */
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

jest.mock('@/lib/utils/file-cleanup', () => ({
  releaseDocumentFiles: jest.fn(async () => []),
}))

jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async () => ({
    deleted: true,
    kept: false,
    referenceCount: 0,
  })),
}))

import { releaseDocumentFiles } from '@/lib/utils/file-cleanup'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import {
  FOREIGN_FILE_DEPENDENCIES,
  STAFF_DOCUMENT_ATTACHMENT_TYPE,
  releaseStaffDocumentFiles,
  releaseStaffDocumentObjects,
} from '@/lib/staff-documents/release'
import type { ReleasableFileRow } from '@/lib/utils/file-cleanup'

const TENANT_A = '11111111-1111-4111-8111-111111114619'
const TENANT_B = '22222222-2222-4222-8222-222222224619'
const DOCUMENT_A = '33333333-3333-4333-8333-333333334619'
const OBJECT_KEY = `private/staff-documents/${TENANT_A}/${DOCUMENT_A}.pdf`

function fileRow(overrides: Partial<ReleasableFileRow> = {}): ReleasableFileRow {
  return {
    id: '44444444-4444-4444-8444-444444444619',
    tenantId: TENANT_A,
    fileUrl: '/storage/private/salon-a-4619/ab/permit.pdf',
    privateFileUrl: null,
    isFolder: false,
    attachedToType: STAFF_DOCUMENT_ATTACHMENT_TYPE,
    attachedToId: DOCUMENT_A,
    branchId: null,
    linkSourceBranchId: null,
    ...overrides,
  }
}

/** The authorizer the shared helper hands to its caller. */
function capturedAuthorizer(): (row: ReleasableFileRow) => Promise<void> {
  const calls = (releaseDocumentFiles as jest.Mock).mock.calls
  const last = calls[calls.length - 1]
  if (!last) throw new Error('The shared helper was never called.')
  return last[4]
}

describe('the seam of the staff file with the shared lifecycle (station 4.13, T086)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('releases the rows of the general files with the shared helper, inside the transaction', async () => {
    const tx = {} as never

    await releaseStaffDocumentFiles(tx, {
      tenantId: TENANT_A,
      documentId: DOCUMENT_A,
      objectKey: OBJECT_KEY,
    })

    expect(releaseDocumentFiles).toHaveBeenCalledTimes(1)
    const call = (releaseDocumentFiles as jest.Mock).mock.calls[0]
    expect(call[0]).toBe(tx)
    expect(call[1]).toBe(TENANT_A)
    expect(call[2]).toBe(STAFF_DOCUMENT_ATTACHMENT_TYPE)
    expect(call[3]).toBe(DOCUMENT_A)
    expect(typeof call[4]).toBe('function')
  })

  it('refuses a row that belongs to another company', async () => {
    await releaseStaffDocumentFiles({} as never, {
      tenantId: TENANT_A,
      documentId: DOCUMENT_A,
      objectKey: OBJECT_KEY,
    })

    await expect(capturedAuthorizer()(fileRow({ tenantId: TENANT_B }))).rejects.toThrow(
      FOREIGN_FILE_DEPENDENCIES,
    )
  })

  it('refuses a row that is not attached to the revision', async () => {
    await releaseStaffDocumentFiles({} as never, {
      tenantId: TENANT_A,
      documentId: DOCUMENT_A,
      objectKey: OBJECT_KEY,
    })

    await expect(
      capturedAuthorizer()(fileRow({ attachedToId: '55555555-5555-4555-8555-555555555619' })),
    ).rejects.toMatchObject({ code: 'DOCUMENT_CONFLICT', status: 409 })
  })

  it('asks the authorizer of the caller about every row', async () => {
    const authorize = jest.fn(async () => undefined)

    await releaseStaffDocumentFiles({} as never, {
      tenantId: TENANT_A,
      documentId: DOCUMENT_A,
      objectKey: OBJECT_KEY,
      authorize,
    })

    const row = fileRow()
    await capturedAuthorizer()(row)

    expect(authorize).toHaveBeenCalledTimes(1)
    expect(authorize).toHaveBeenCalledWith(row)
  })

  it('passes every released locator and the dedicated private locator to the platform', async () => {
    await releaseStaffDocumentObjects({
      tenantId: TENANT_A,
      tenantSlug: 'salon-a-4619',
      objectKey: OBJECT_KEY,
      locators: ['/storage/private/salon-a-4619/ab/permit.pdf'],
    })

    expect(deleteObjectIfUnreferenced).toHaveBeenCalledTimes(2)
    expect(deleteObjectIfUnreferenced).toHaveBeenCalledWith(
      TENANT_A,
      '/storage/private/salon-a-4619/ab/permit.pdf',
      'salon-a-4619',
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )
    // The dedicated object of the revision is a private object of the
    // reserved namespace: the platform removes it through the private path.
    expect(deleteObjectIfUnreferenced).toHaveBeenCalledWith(
      TENANT_A,
      `/storage/private/staff-documents/${TENANT_A}/${DOCUMENT_A}.pdf`,
      'salon-a-4619',
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )
  })

  it('never removes an object of a revision that is still there', async () => {
    await releaseStaffDocumentObjects({
      tenantId: TENANT_A,
      tenantSlug: 'salon-a-4619',
      objectKey: null,
      locators: [],
    })

    expect(deleteObjectIfUnreferenced).not.toHaveBeenCalled()
  })
})