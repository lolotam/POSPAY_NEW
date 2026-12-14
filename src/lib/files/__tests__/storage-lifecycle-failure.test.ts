/** @jest-environment node */

/**
 * Station 4.13, P2-8: the failure of the scan of the references is NOT a proof
 * that the object is unreferenced.
 *
 * The shared lifecycle of the platform removes an object when no row of the
 * company names its key. When the scan of the references FAILS, the scan
 * proves nothing: the object stays in the bucket, and the answer says that
 * the check has to be tried again.
 *
 * The suite drives the REAL lifecycle of the platform: only the database of
 * the scan is replaced by one that fails.
 */

jest.mock('@/lib/db/tenant-context', () => ({
  withTenant: jest.fn(async () => {
    throw new Error('the database is not available')
  }),
}))

jest.mock('@/lib/db/system-tenant', () => ({
  systemTenant: jest.fn((tenantId: string) => ({ tenantId })),
}))

jest.mock('@/lib/files/storage', () => ({
  deleteStoredFile: jest.fn(async () => true),
  storageKeyBelongsToTenant: jest.fn(() => true),
}))

jest.mock('@/lib/files/r2', () => ({
  keyFromUrl: jest.fn((url: string) => url.replace('/storage/private/', 'private/')),
}))

import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { deleteStoredFile } from '@/lib/files/storage'
import { reconcileStaffDocumentObjects } from '@/lib/staff-documents/cleanup'

const TENANT = '11111111-1111-4111-8111-111111111111'
const DOC = '22222222-2222-4222-8222-222222222222'
const KEY = `private/staff-documents/${TENANT}/${DOC}.pdf`

describe('the failure of the scan of the references (station 4.13, P2-8)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('never treats a failed scan as a proof that the object is unreferenced', async () => {
    const outcome = await deleteObjectIfUnreferenced(
      TENANT,
      `/storage/private/staff-documents/${TENANT}/${DOC}.pdf`,
      '',
      'staff_documents.sweep',
      { allowReservedKeySpace: true },
    )

    expect(outcome.deleted).toBe(false)
    expect(outcome.kept).toBe(true)
    expect(outcome.failed).toBe(true)
    expect(deleteStoredFile).not.toHaveBeenCalled()
  })

  it('counts the object whose check failed as work that is still waiting', async () => {
    // The transformation of the sweep is the one of the runtime of the
    // platform (src/lib/staff-documents/scheduler-runtime.ts).
    const removeIfUnreferenced = async (key: string) => {
      const outcome = await deleteObjectIfUnreferenced(
        TENANT,
        `/storage/private/${key.replace('private/', '')}`,
        '',
        'staff_documents.sweep',
        { allowReservedKeySpace: true },
      )
      if (outcome.deleted) return 'removed' as const
      if (outcome.failed) return 'failed' as const
      if (outcome.kept) return 'referenced' as const
      return 'failed' as const
    }

    const result = await reconcileStaffDocumentObjects(
      {
        listObjects: async () => ({
          objects: [{ key: KEY, lastModified: new Date('2026-12-01T00:00:00.000Z') }],
          nextContinuationToken: null,
        }),
        removeIfUnreferenced,
        withKeyLock: async <T,>(key: string, work: () => Promise<T>) => ({
          locked: true,
          value: await work(),
        }),
      },
      { now: new Date('2026-12-13T08:00:00.000Z'), minimumAgeMs: 0 },
    )

    expect(result.failed).toBe(1)
    expect(result.removed).toBe(0)
    expect(result.skipped).toBe(0)
    expect(deleteStoredFile).not.toHaveBeenCalled()
  })
})
