/** @jest-environment node */

/**
 * Station 4.13, T086: the shared lifecycle of the platform and the reserved
 * namespace of the staff file.
 *
 * The platform removes an object only when a scan of the company proved that
 * no row names its key any more, and it removes it only when the key names
 * the company of the request. The reserved namespace of the staff file has
 * to answer both rules:
 *
 *   - the key of the namespace carries the identifier of the company, and the
 *     ownership of the key is decided BEFORE the removal;
 *   - a document of the staff file names its object in the staff_documents
 *     table, and the scan reads that table too;
 *   - a locator of the namespace is confidential, and it never reaches a log
 *     line.
 */

import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { deleteFromR2 } from '@/lib/files/r2'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  getTenantPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  closeSharedPool: jest.fn(),
}))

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

const TENANT = '11111111-1111-4111-8111-111111114620'
const USER = '22222222-2222-4222-8222-222222224620'
const DOCUMENT = '33333333-3333-4333-8333-333333334620'
const SLUG = 'salon-4620'

let pglite: PGliteType

const objectKey = () => `private/staff-documents/${TENANT}/${DOCUMENT}.pdf`
const locator = () => `/storage/private/staff-documents/${TENANT}/${DOCUMENT}.pdf`

describe('the shared lifecycle and the reserved namespace of the staff file (station 4.13, T086)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    ;(globalThis as never as { __pglitePool: unknown }).__pglitePool = pgliteAsPool(pglite)

    await pglite.exec(
      'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone)' +
        " VALUES ('" + TENANT + "', 'Salon 4620', '" + SLUG + "', 'a@salon4620.test', 'salon', 'KWD', 'Asia/Kuwait')",
    )
    await pglite.exec(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role)' +
        " VALUES ('" + USER + "', '" + TENANT + "', 'staff@salon4620.test', 'h', 'Staff', 'technician')",
    )
  }, 300_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    await pglite.exec("DELETE FROM public.staff_documents WHERE tenant_id = '" + TENANT + "'")
  })

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('keeps the object of a document that is still there', async () => {
    await pglite.exec(
      'INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)' +
        " VALUES ('" + DOCUMENT + "', '" + TENANT + "', '" + USER + "', 'residence_permit', '2027-01-12', '" +
        objectKey() + "', 'application/pdf', 'pdf', 4096, '" + USER + "')",
    )

    const outcome = await deleteObjectIfUnreferenced(
      TENANT,
      locator(),
      SLUG,
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )

    expect(outcome.deleted).toBe(false)
    expect(outcome.kept).toBe(true)
    expect(outcome.referenceCount).toBe(1)
    expect(deleteFromR2).not.toHaveBeenCalled()
  })

  it('removes the object of a document that is gone', async () => {
    await pglite.exec(
      'INSERT INTO public.staff_documents (id, tenant_id, user_id, document_type, expires_on, object_key, mime_type, extension, file_size, uploaded_by)' +
        " VALUES ('" + DOCUMENT + "', '" + TENANT + "', '" + USER + "', 'residence_permit', '2027-01-12', '" +
        objectKey() + "', 'application/pdf', 'pdf', 4096, '" + USER + "')",
    )
    await pglite.exec("DELETE FROM public.staff_documents WHERE id = '" + DOCUMENT + "'")

    const outcome = await deleteObjectIfUnreferenced(
      TENANT,
      locator(),
      SLUG,
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )

    expect(outcome.deleted).toBe(true)
    expect(outcome.kept).toBe(false)
    expect(deleteFromR2).toHaveBeenCalledWith(objectKey())
  })

  it('never removes the object of the company of another request', async () => {
    const outcome = await deleteObjectIfUnreferenced(
      '99999999-9999-4999-8999-999999999999',
      locator(),
      SLUG,
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )

    expect(outcome.deleted).toBe(false)
    expect(outcome.kept).toBe(true)
    expect(deleteFromR2).not.toHaveBeenCalled()
  })

  it('never writes a locator of the namespace in a diagnostic', async () => {
    const errors: string[] = []
    const spy = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map((value) => String(value)).join(' '))
    })
    // The reason of the failure carries the path of the object: the redaction
    // covers EVERY field of the entry, not only the url and the key.
    ;(deleteFromR2 as jest.Mock).mockRejectedValueOnce(
      new Error('the bucket refused the removal of ' + objectKey()),
    )

    try {
      await deleteObjectIfUnreferenced(TENANT, locator(), SLUG, 'staff_documents.release', {
        allowReservedKeySpace: true,
      })
    } finally {
      spy.mockRestore()
    }

    const line = errors.find((entry) => entry.includes('storage.object.delete_failed'))
    expect(line).toBeDefined()

    const entry = JSON.parse(line as string) as Record<string, unknown>
    for (const [, value] of Object.entries(entry)) {
      if (typeof value !== 'string') continue
      expect(value).not.toContain(objectKey())
      expect(value).not.toContain(DOCUMENT)
    }
    expect(line).toContain('[staff-document]')
  })
})
