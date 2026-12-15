/** @jest-environment node */

/**
 * Station 4.13, T039 and P3-6: the isolation of the staff file from the
 * general files of the product.
 *
 * A document of the staff file is NOT a row of the general files: it has
 * no file identity, no name and no thumbnail, and its bytes live under the
 * reserved namespace of the station.
 *
 * Station 4.13, P3-6: the suite runs the REAL path of the general files on
 * the database of the test, and only the storage of the bucket is mocked. A
 * mock of the path of the platform would prove nothing: the path could
 * answer "not referenced" and remove a live object.
 *
 * The suite proves two properties:
 *
 *   - the general path never SERVES the object of a document of the staff
 *     file: no bytes are streamed, and no public url of the CDN is handed
 *     out for it;
 *   - the general path never REMOVES that object: the row of the general
 *     files goes away and the object stays in the bucket, because the
 *     station removes the objects of its namespace alone, under the lock of
 *     the key.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { deleteFromR2, getFromR2 } from '@/lib/files/r2'
import { deleteStoredFile } from '@/lib/files/storage'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const CDN_URL = 'https://cdn.example.test'
const OBJECT_BYTES = 'staff-document-bytes'

let currentSession: unknown = null

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  getTenantPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(async () => currentSession),
  resolveUserId: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  invalidateStorageCache: jest.fn(),
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => undefined),
}))

// Only the storage of the bucket is mocked: the routes, the scan of the
// references and the database are the real ones.
jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(),
  putPrivateObjectToR2: jest.fn(async () => undefined),
  getFromR2: jest.fn(async () => ({
    buffer: Buffer.from('staff-document-bytes'),
    contentType: 'application/pdf',
  })),
  deleteFromR2: jest.fn(async () => true),
  assertPrivateStorageForUrls: jest.fn(),
  existsInR2: jest.fn(async () => true),
  listObjectPage: jest.fn(async () => ({ objects: [], nextContinuationToken: null })),
  cdnUrl: jest.fn((key: string) => 'https://cdn.example.test/' + key),
  keyFromUrl: jest.fn((url: string) => {
    if (url.startsWith('/storage/private/')) return 'private/' + url.slice('/storage/private/'.length)
    if (url.startsWith('https://cdn.example.test/')) return url.slice('https://cdn.example.test/'.length)
    if (url.startsWith('private/')) return url
    return null
  }),
}))

jest.mock('@/lib/files/audit', () => ({
  logFileAudit: jest.fn(),
  getRequestMeta: jest.fn(() => ({ ip: '127.0.0.1', userAgent: 'jest' })),
}))

import { fileStaffDocument } from '@/lib/staff-documents/documents'
import {
  isStaffDocumentKey,
  staffDocumentInternalLocator,
  staffDocumentKeyTenantId,
} from '@/lib/staff-documents/storage'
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
  accountOwnerA: '33333333-3333-4333-8333-333333334631',
}

const TENANT_SLUG = 'salon-a-4130'
const DOC = '66666666-6666-4666-8666-666666666631'
const DOC_REMOVED = '66666666-6666-4666-8666-666666666632'
const FILE_SERVED = '99999999-9999-4999-8999-999999999631'
const FILE_PUBLIC = '99999999-9999-4999-8999-999999999632'
const FILE_REMOVED = '99999999-9999-4999-8999-999999999633'
const FILE_LEGACY = '99999999-9999-4999-8999-999999999634'
const FILE_ATTACHMENT = '99999999-9999-4999-8999-999999999635'
const FILE_PUT = '99999999-9999-4999-8999-999999999636'
const FILE_DERIVED = '99999999-9999-4999-8999-999999999637'

const DOWNLOAD_ROUTE = '@/app/api/files/[id]/download/route'
const VIEW_ROUTE = '@/app/api/files/[id]/view/route'
const THUMBNAIL_ROUTE = '@/app/api/files/[id]/thumbnail/route'
const FILE_ROUTE = '@/app/api/files/[id]/route'
const ATTACHMENTS_ROUTE = '@/app/api/attachments/[fileId]/route'

type RouteHandler = (
  request: NextRequest,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response>

let pglite: PGliteType

function sessionOf(userId: string, tenantId: string) {
  return {
    user: {
      id: userId,
      accountId: ids.accountOwnerA,
      email: 'owner-a@salon4130.test',
      name: 'Owner A',
      role: 'owner',
      tenantId,
      tenantSlug: TENANT_SLUG,
      tenantName: 'Salon A',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function getRequest(): NextRequest {
  return new NextRequest('http://localhost/api/files/1', { method: 'GET' })
}

async function callRoute(
  specifier: string,
  handler: string,
  request: NextRequest,
  params?: Record<string, string>,
): Promise<Response> {
  const routeModule = (await import(specifier)) as unknown as Record<string, unknown>
  const exported = routeModule[handler]
  if (typeof exported !== 'function') {
    throw new Error(`The route ${specifier} exports no ${handler}`)
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

/**
 * A row of the GENERAL files of the company that names the object of a
 * document of the staff file.
 */
async function insertGeneralFile(options: {
  id: string
  url: string
  isPrivate?: boolean
  privateUrl?: string
}): Promise<void> {
  await pglite.exec(
    "INSERT INTO public.files (id, tenant_id, file_name, file_url, file_size, file_type," +
      " content_hash, is_private, uploaded_by, private_file_url) VALUES ('" +
      options.id +
      "', '" +
      ids.tenantA +
      "', 'permit.pdf', '" +
      options.url +
      "', 1024, 'application/pdf', 'hash-of-the-document', " +
      (options.isPrivate ? 'true' : 'false') +
      ", '" +
      ids.ownerA +
      "', '" +
      (options.privateUrl ?? '') +
      "')",
  )
}

describe('the isolation of the staff file from the general files (station 4.13)', () => {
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
    currentSession = sessionOf(ids.ownerA, ids.tenantA)
  })

  it('creates no row of the general files when a document is filed', async () => {
    const before = await pglite.query(
      "SELECT count(*)::int AS count FROM public.files WHERE tenant_id = '" + ids.tenantA + "'",
    )

    const filed = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      fileStaffDocument(tx, {
        tenantId: ids.tenantA,
        actorUserId: ids.ownerA,
        userId: ids.staffA,
        documentType: 'residence_permit',
        expiresOn: '2028-01-12',
        objectKey: '',
        mimeType: 'application/pdf',
        extension: 'pdf',
        fileSize: 4096,
        now: new Date('2026-12-13T08:00:00.000Z'),
      }),
    )

    const after = await pglite.query(
      "SELECT count(*)::int AS count FROM public.files WHERE tenant_id = '" + ids.tenantA + "'",
    )
    const beforeRows = before.rows as Array<{ count: number }>
    const afterRows = after.rows as Array<{ count: number }>
    expect(afterRows[0].count).toBe(beforeRows[0].count)

    const documents = await inTenantTransaction(pglite, ids.tenantA, (tx) =>
      tx
        .select({ objectKey: schema.staffDocuments.objectKey })
        .from(schema.staffDocuments)
        .where(eq(schema.staffDocuments.id, filed.document.id)),
    )

    expect(documents[0].objectKey).toBe(
      'private/staff-documents/' + ids.tenantA + '/' + filed.document.id + '.pdf',
    )
  })

  it('keeps the reserved namespace out of the reach of the general files', async () => {
    const key = 'private/staff-documents/' + ids.tenantA + '/11111111-1111-4111-8111-111111111111.pdf'

    expect(isStaffDocumentKey(key)).toBe(true)
    expect(staffDocumentKeyTenantId(key)).toBe(ids.tenantA)

    // A key of the general files never belongs to the reserved namespace.
    expect(isStaffDocumentKey('salon-a-4631/general/file.pdf')).toBe(false)
    expect(staffDocumentKeyTenantId('salon-a-4631/general/file.pdf')).toBeNull()
  })

  it('counts the bytes of the document alone against the company', async () => {
    const usage = await pglite.query(
      "SELECT file_storage_bytes::int AS bytes FROM public.tenant_usage WHERE tenant_id = '" +
        ids.tenantA +
        "'",
    )
    const usageRows = usage.rows as Array<{ bytes: number }>
    expect(usageRows[0].bytes).toBe(4096)
  })

  it('serves the private file of a legacy company whose business code is the folder of the staff file', async () => {
    // Station 4.13, P2-10: the namespace of the staff file is recognised by
    // its SHAPE and not by its prefix. A company whose business code is
    // 'staff-documents' (a company that exists before the station) keeps its
    // own private files under 'private/staff-documents/{subpath}/'. Those
    // files are the files of that company: the general path serves them, and
    // they are not objects of the staff file.
    const legacyKey = 'private/staff-documents/ab/report.pdf'

    // The key is not a key of the staff file.
    expect(isStaffDocumentKey(legacyKey)).toBe(false)
    expect(staffDocumentKeyTenantId(legacyKey)).toBeNull()

    await insertGeneralFile({
      id: FILE_LEGACY,
      url: staffDocumentInternalLocator(legacyKey),
      isPrivate: true,
    })

    const download = await callRoute(DOWNLOAD_ROUTE, 'GET', getRequest(), { id: FILE_LEGACY })
    expect(download.status).toBe(200)
    expect(await download.text()).toContain(OBJECT_BYTES)
  })

  it('never serves the object of a staff document through the general files path', async () => {
    const key = 'private/staff-documents/' + ids.tenantA + '/' + DOC + '.pdf'

    await insertGeneralFile({
      id: FILE_SERVED,
      url: staffDocumentInternalLocator(key),
      isPrivate: true,
    })
    await insertGeneralFile({
      id: FILE_PUBLIC,
      url: CDN_URL + '/' + key,
      isPrivate: false,
    })

    // The private row: the general path never streams the bytes of the
    // document of the staff file.
    const download = await callRoute(DOWNLOAD_ROUTE, 'GET', getRequest(), { id: FILE_SERVED })
    expect(download.status).toBe(404)
    expect(await download.text()).not.toContain(OBJECT_BYTES)

    const view = await callRoute(VIEW_ROUTE, 'GET', getRequest(), { id: FILE_SERVED })
    expect(view.status).toBe(404)
    expect(await view.text()).not.toContain(OBJECT_BYTES)

    const thumbnail = await callRoute(THUMBNAIL_ROUTE, 'GET', getRequest(), { id: FILE_SERVED })
    expect(thumbnail.status).toBe(404)
    expect(await thumbnail.text()).not.toContain(OBJECT_BYTES)

    // The public row: the general path never hands out a public url of the
    // CDN for the object of the document.
    const publicDownload = await callRoute(DOWNLOAD_ROUTE, 'GET', getRequest(), {
      id: FILE_PUBLIC,
    })
    expect(publicDownload.status).toBe(404)
    expect(publicDownload.headers.get('location')).toBeNull()

    // The bytes of the object were never read.
    expect(getFromR2).not.toHaveBeenCalled()
  })

  it('never removes the object of a staff document when the general path removes its row', async () => {
    const key = 'private/staff-documents/' + ids.tenantA + '/' + DOC_REMOVED + '.pdf'

    await insertGeneralFile({
      id: FILE_REMOVED,
      url: staffDocumentInternalLocator(key),
      isPrivate: true,
    })

    // The general path removes the row of the general files...
    // Capture the real broadcast in process so the HTTP fallback cannot outlive Jest.
    const previousProcessor = globalThis.__broadcastProcessor
    const onChange = jest.fn()
    globalThis.__broadcastProcessor = onChange
    try {
      const response = await callRoute(FILE_ROUTE, 'DELETE', getRequest(), { id: FILE_REMOVED })
      expect(response.status).toBe(200)
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
        tenantId: ids.tenantA, entityType: 'file', action: 'deleted', id: FILE_REMOVED,
      }))
    } finally {
      globalThis.__broadcastProcessor = previousProcessor
    }

    const rows = await pglite.query(
      "SELECT count(*)::int AS count FROM public.files WHERE id = '" + FILE_REMOVED + "'",
    )
    expect((rows.rows as Array<{ count: number }>)[0].count).toBe(0)

    // ...and the object of the staff file stays in the bucket. The shared
    // helper of the platform refuses it even when it is given the company of
    // the request: the station removes the objects of its namespace alone.
    const removed = await deleteStoredFile(
      staffDocumentInternalLocator(key),
      TENANT_SLUG,
      null,
      ids.tenantA,
    )
    expect(removed).toBe(false)
    expect(deleteFromR2).not.toHaveBeenCalled()

    // The station removes it, with its own permission.
    const outcome = await deleteObjectIfUnreferenced(
      ids.tenantA,
      staffDocumentInternalLocator(key),
      TENANT_SLUG,
      'staff_documents.sweep',
      { allowReservedKeySpace: true },
    )
    expect(outcome.deleted).toBe(true)
    expect(deleteFromR2).toHaveBeenCalledWith(key)
  })

  it('never serves the object of a staff document through the attachments path', async () => {
    // Station 4.13, P1-2: the general path of the attachments never serves
    // the bytes of the reserved space of the staff file, whatever the state
    // of the rollout of the private attachments is: the row points at the
    // object of the staff file, and the answer is the answer of a row that
    // does not exist.
    const key = 'private/staff-documents/' + ids.tenantA + '/' + DOC + '.pdf'

    await insertGeneralFile({
      id: FILE_ATTACHMENT,
      url: CDN_URL + '/' + key,
      isPrivate: true,
      privateUrl: staffDocumentInternalLocator(key),
    })

    const previous = process.env.ATTACHMENTS_PRIVATE
    try {
      for (const mode of ['off', 'on']) {
        if (mode === 'on') process.env.ATTACHMENTS_PRIVATE = 'true'
        else delete process.env.ATTACHMENTS_PRIVATE

        const response = await callRoute(ATTACHMENTS_ROUTE, 'GET', getRequest(), {
          fileId: FILE_ATTACHMENT,
        })

        expect(response.status).toBe(404)
        expect(await response.text()).not.toContain(OBJECT_BYTES)
      }
    } finally {
      if (previous === undefined) delete process.env.ATTACHMENTS_PRIVATE
      else process.env.ATTACHMENTS_PRIVATE = previous
    }

    // The bytes of the object were never read.
    expect(getFromR2).not.toHaveBeenCalled()
  })

  it('refuses to copy the object of a staff document to a public place', async () => {
    // Station 4.13, P1-2: the change of the privacy of a row copies the bytes
    // of the object to another place of the bucket. A row that names the
    // reserved space of the staff file is refused: the bytes of the staff
    // file never leave the namespace of the station.
    const key = 'private/staff-documents/' + ids.tenantA + '/' + DOC + '.pdf'

    await insertGeneralFile({
      id: FILE_PUT,
      url: staffDocumentInternalLocator(key),
      isPrivate: true,
    })

    const request = new NextRequest('http://localhost/api/files/' + FILE_PUT, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isPrivate: false }),
    })

    const response = await callRoute(FILE_ROUTE, 'PUT', request, { id: FILE_PUT })

    expect([400, 404]).toContain(response.status)
    expect(getFromR2).not.toHaveBeenCalled()
  })

  it('never serves a derived variant of a staff document through the thumbnail path', async () => {
    // Station 4.13, P1-2: a variant of the bytes of a document of the staff
    // file (a thumbnail of it) is not a key of the staff file, and it is
    // still the bytes of the staff file: the path that serves a variant
    // refuses the WHOLE reserved space.
    const derivedKey = 'private/staff-documents/' + ids.tenantA + '/' + DOC + '-thumb.jpg'

    await insertGeneralFile({
      id: FILE_DERIVED,
      url: staffDocumentInternalLocator(derivedKey),
      isPrivate: true,
    })

    const response = await callRoute(THUMBNAIL_ROUTE, 'GET', getRequest(), {
      id: FILE_DERIVED,
    })

    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain(OBJECT_BYTES)
    expect(getFromR2).not.toHaveBeenCalled()
  })
});

