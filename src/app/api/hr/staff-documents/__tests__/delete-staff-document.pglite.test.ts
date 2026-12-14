/** @jest-environment node */

/**
 * Station 4.13, T059/T060: the removal of a document of the staff file and the
 * replacement of a revision.
 *
 * The suite runs the real handlers on a migrated PGlite database:
 *
 *   - the removal needs an explicit confirmation;
 *   - it removes the CURRENT revision and nothing else;
 *   - it answers 204 and no body;
 *   - the stored file of the company is removed AFTER the commit;
 *   - the removal of the file of a member of the staff who left the company
 *     stays available;
 *   - a repeated removal never decrements the storage twice;
 *   - a replacement removes the file of the revision it replaces, after the
 *     commit, and keeps the new bytes.
 */

import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { pdfBytes } from '@/test-utils/file-fixtures'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const TENANT_A = '11111111-1111-4111-8111-111111114615'
const TENANT_B = '22222222-2222-4222-8222-222222224615'
const ACCOUNT_OWNER_A = '33333333-3333-4333-8333-333333334615'
const ACCOUNT_MANAGER_A = '33333333-3333-4333-8333-333333334635'
const ACCOUNT_SCOPED_A = '33333333-3333-4333-8333-333333334645'
const OWNER_A = '44444444-4444-4444-8444-444444444615'
const MANAGER_A = '55555555-5555-4555-8555-555555555615'
const SCOPED_A = '55555555-5555-4555-8555-555555555645'
const STAFF_A = '66666666-6666-4666-8666-666666666615'
const STAFF_INACTIVE_A = '66666666-6666-4666-8666-666666666625'
const STAFF_B = '66666666-6666-4666-8666-666666666635'

const DELETE_ROUTE = '@/app/api/hr/staff-documents/[userId]/[documentId]/route'
const UPLOAD_ROUTE = '@/app/api/hr/staff-documents/[userId]/upload/route'

let pglite: PGliteType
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

jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async () => ({
    deleted: true,
    kept: false,
    referenceCount: 0,
  })),
}))

jest.mock('@/lib/staff-documents/storage', () => {
  const actual = jest.requireActual('@/lib/staff-documents/storage')
  return {
    ...actual,
    storeStaffDocumentObject: jest.fn(async () => 'private/staff-documents/stored'),
    readStaffDocumentObject: jest.fn(async () => null),
    removeStaffDocumentObject: jest.fn(async () => true),
  }
})

type RouteParams = { userId: string; documentId?: string }

type RouteHandler = (
  request: NextRequest,
  context?: { params: Promise<RouteParams> },
) => Promise<Response>

async function callRoute(
  specifier: string,
  handler: string,
  request: NextRequest,
  params?: RouteParams,
): Promise<Response> {
  const routeModule = (await import(specifier)) as unknown as Record<string, unknown>
  const exported = routeModule[handler]
  if (typeof exported !== 'function') {
    throw new Error('The route ' + specifier + ' exports no ' + handler)
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

function sessionOf(
  userId: string,
  tenantId: string,
  accountId: string | null,
  mode: 'company' | 'scoped' = 'company',
) {
  return {
    user: {
      id: userId,
      accountId,
      email: 'actor@salon4615.test',
      name: 'Actor',
      role: 'owner',
      tenantId,
      tenantSlug: 'salon-4615',
      tenantName: 'Salon 4615',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode,
    },
  }
}

function deleteRequest(path: string, body: unknown): NextRequest {
  return new NextRequest('http://localhost' + path, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function filePart(name: string, type: string, bytes: Uint8Array<ArrayBuffer>): File {
  return new File([bytes], name, { type })
}

async function fileDocument(userId: string, expiresOn = '2027-12-13'): Promise<string> {
  const form = new FormData()
  form.set('documentType', 'residence_permit')
  form.set('expiresOn', expiresOn)
  form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

  const response = await callRoute(
    UPLOAD_ROUTE,
    'POST',
    new NextRequest('http://localhost/api/hr/staff-documents/' + userId + '/upload', {
      method: 'POST',
      body: form,
    }),
    { userId },
  )

  const body = await response.json()
  if (!body.document) {
    throw new Error('The document was not filed: ' + response.status + ' ' + JSON.stringify(body))
  }
  return body.document.id as string
}

async function rows<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const result = await pglite.query(text, values)
  return result.rows as unknown as T[]
}

// Every test starts from an empty file: the slot of a type of document
// holds ONE current revision, and a test that files a document would refuse
// the filing of the next one.
beforeEach(async () => {
  await pglite.exec('DELETE FROM public.staff_documents')
  await pglite.exec(
    "DELETE FROM public.file_audit_logs WHERE tenant_id IN ('" + TENANT_A + "', '" + TENANT_B + "')",
  )
  await pglite.exec("DELETE FROM public.files WHERE tenant_id = '" + TENANT_B + "'")
  await pglite.exec(
    "DELETE FROM public.file_versions WHERE tenant_id = '" + TENANT_B + "'",
  )
  await pglite.exec(
    "DELETE FROM public.files WHERE tenant_id = '" + TENANT_A + "' AND attached_to_type = 'staff_document'",
  )
})

describe('the removal of a document of the staff file (station 4.13, T059)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    ;(globalThis as never as { __pglitePool: unknown }).__pglitePool = pgliteAsPool(pglite)

    await pglite.exec(
      'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone)' +
        " VALUES ('" + TENANT_A + "', 'Salon A', 'salon-a-4615', 'a@salon4615.test', 'salon', 'KWD', 'Asia/Kuwait')," +
        " ('" + TENANT_B + "', 'Salon B', 'salon-b-4615', 'b@salon4615.test', 'salon', 'KWD', 'Asia/Kuwait')",
    )
    await pglite.exec(
      'INSERT INTO public.accounts (id, email, password_hash, full_name)' +
        " VALUES ('" + ACCOUNT_OWNER_A + "', 'owner-a@salon4615.test', 'h', 'Owner A')," +
        " ('" + ACCOUNT_MANAGER_A + "', 'manager-a@salon4615.test', 'h', 'Manager A')," +
        " ('" + ACCOUNT_SCOPED_A + "', 'scoped-a@salon4615.test', 'h', 'Scoped A')",
    )
    await pglite.exec(
      'INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)' +
        " VALUES ('" + OWNER_A + "', '" + TENANT_A + "', '" + ACCOUNT_OWNER_A + "', 'owner-a@salon4615.test', 'h', 'Owner A', 'owner', 'company', true)," +
        " ('" + MANAGER_A + "', '" + TENANT_A + "', '" + ACCOUNT_MANAGER_A + "', 'manager-a@salon4615.test', 'h', 'Manager A', 'manager', 'company', true)," +
        " ('" + SCOPED_A + "', '" + TENANT_A + "', '" + ACCOUNT_SCOPED_A + "', 'scoped-a@salon4615.test', 'h', 'Scoped A', 'hr_manager', 'scoped', true)," +
        " ('" + STAFF_A + "', '" + TENANT_A + "', NULL, 'staff-a@salon4615.test', 'h', 'Staff A', 'technician', 'company', true)," +
        " ('" + STAFF_INACTIVE_A + "', '" + TENANT_A + "', NULL, 'gone-a@salon4615.test', 'h', 'Inactive A', 'technician', 'company', false)," +
        " ('" + STAFF_B + "', '" + TENANT_B + "', NULL, 'staff-b@salon4615.test', 'h', 'Staff B', 'technician', 'company', true)",
    )
    await pglite.exec(
      'INSERT INTO public.account_tenants (id, tenant_id, account_id, role, is_owner, is_active)' +
        " VALUES (gen_random_uuid(), '" + TENANT_A + "', '" + ACCOUNT_OWNER_A + "', 'owner', true, true)," +
        " (gen_random_uuid(), '" + TENANT_A + "', '" + ACCOUNT_MANAGER_A + "', 'manager', false, true)," +
        " (gen_random_uuid(), '" + TENANT_A + "', '" + ACCOUNT_SCOPED_A + "', 'hr_manager', false, true)",
    )
  }, 300_000)

  beforeEach(() => {
    jest.clearAllMocks()
    currentSession = sessionOf(OWNER_A, TENANT_A, ACCOUNT_OWNER_A)
  })

  it('refuses a removal without the explicit confirmation', async () => {
    const documentId = await fileDocument(STAFF_A)

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, {}),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('DELETE_CONFIRMATION_REQUIRED')

    const documents = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_documents',
    )
    expect(documents[0].count).toBe(1)
  })

  it('refuses a body that carries a field the station does not know', async () => {
    const documentId = await fileDocument(STAFF_A)

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, {
        confirm: true,
        objectKey: 'private/staff-documents/whatever',
      }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('VALIDATION_ERROR')
  })

  it('removes the current revision and answers no content', async () => {
    const documentId = await fileDocument(STAFF_A)

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(204)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toBe('')

    const documents = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_documents',
    )
    expect(documents[0].count).toBe(0)

    const traces = await rows<{ action: string; details: { documentId?: string } }>(
      "SELECT action, details FROM public.file_audit_logs WHERE action = 'staff_document_deleted'",
    )
    expect(traces).toHaveLength(1)
    expect(traces[0].details.documentId).toBe(documentId)
  })

  it('removes the stored file of the company after the commit, through the shared lifecycle', async () => {
    const documentId = await fileDocument(STAFF_A)

    await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    // The object of the revision is a private object of the reserved
    // namespace: the platform removes it through the private path of the key.
    expect(deleteObjectIfUnreferenced).toHaveBeenCalledWith(
      TENANT_A,
      '/storage/private/staff-documents/' + TENANT_A + '/' + documentId + '.pdf',
      'salon-4615',
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )
  })

  it('releases the file row that is associated with the revision, and removes its object after the commit', async () => {
    const documentId = await fileDocument(STAFF_A)

    const fileId = '77777777-7777-4777-8777-777777774615'
    const fileUrl = '/storage/private/salon-a-4615/ab/permit.pdf'
    await pglite.exec(
      'INSERT INTO public.files (id, tenant_id, file_name, file_url, file_size, file_type, uploaded_by, attached_to_type, attached_to_id)' +
        " VALUES ('" + fileId + "', '" + TENANT_A + "', 'permit.pdf', '" + fileUrl +
        "', 12, 'application/pdf', '" + OWNER_A + "', 'staff_document', '" + documentId + "')",
    )

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(204)

    // The row of the general files is gone with the revision.
    const files = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.files WHERE id = $1',
      [fileId],
    )
    expect(files[0].count).toBe(0)

    // The object of the row is removed after the commit, by the platform.
    expect(deleteObjectIfUnreferenced).toHaveBeenCalledWith(
      TENANT_A,
      fileUrl,
      'salon-4615',
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )
  })

  it('answers not found for a revision that does not exist', async () => {
    const unknown = '11111111-1111-4111-8111-111111111111'

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + unknown, { confirm: true }),
      { userId: STAFF_A, documentId: unknown },
    )

    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.code).toBe('DOCUMENT_NOT_FOUND')
  })

  it('answers not found for a revision of another company', async () => {
    const documentId = await fileDocument(STAFF_A)

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_B + '/' + documentId, { confirm: true }),
      { userId: STAFF_B, documentId },
    )

    expect(response.status).toBe(404)
  })

  it('never decrements the storage twice for the same revision', async () => {
    const documentId = await fileDocument(STAFF_A)

    await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    const usage = await rows<{ file_storage_bytes: number }>(
      'SELECT file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1',
      [TENANT_A],
    )
    const after = Number(usage[0]?.file_storage_bytes ?? 0)

    const second = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(second.status).toBe(404)

    const again = await rows<{ file_storage_bytes: number }>(
      'SELECT file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1',
      [TENANT_A],
    )
    expect(Number(again[0]?.file_storage_bytes ?? 0)).toBe(after)
  })

  it('removes the file of a member of the staff who left the company', async () => {
    // The document is filed while the person is still in the company, and the
    // person leaves afterwards: the removal stays available.
    const documentId = await fileDocument(STAFF_A)

    await pglite.exec(
      "UPDATE public.users SET is_active = false WHERE id = '" + STAFF_A + "'",
    )

    try {
      const response = await callRoute(
        DELETE_ROUTE,
        'DELETE',
        deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
        { userId: STAFF_A, documentId },
      )

      expect(response.status).toBe(204)
    } finally {
      await pglite.exec(
        "UPDATE public.users SET is_active = true WHERE id = '" + STAFF_A + "'",
      )
    }
  })

  it('refuses the removal when a row of another company points at the file of the revision', async () => {
    const documentId = await fileDocument(STAFF_A)

    const found = await rows<{ object_key: string }>(
      'SELECT object_key FROM public.staff_documents WHERE id = $1',
      [documentId],
    )

    // A row of the general files of the company is associated with the
    // revision, and a version of ANOTHER company points at that row: the
    // shared guard of the platform refuses the release, and the whole
    // removal is rolled back with it.
    const fileId = '77777777-7777-4777-8777-777777784615'
    await pglite.exec(
      'INSERT INTO public.files (id, tenant_id, file_name, file_url, file_size, file_type, uploaded_by, attached_to_type, attached_to_id)' +
        " VALUES ('" + fileId + "', '" + TENANT_A + "', 'permit.pdf', '" +
        found[0].object_key + "', 12, 'application/pdf', '" + OWNER_A +
        "', 'staff_document', '" + documentId + "')",
    )
    await pglite.exec(
      'INSERT INTO public.file_versions (id, tenant_id, file_id, version_number, file_url, file_size)' +
        " VALUES ('77777777-7777-4777-8777-777777794615', '" + TENANT_B + "', '" + fileId +
        "', 1, '" + found[0].object_key + "', 12)",
    )

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.code).toBe('FOREIGN_FILE_DEPENDENCIES')

    // The revision, its bytes and its charge are exactly as they were.
    const documents = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.staff_documents',
    )
    expect(documents[0].count).toBe(1)

    // The row of the general files is still there: the release was refused
    // before the first row was removed.
    const files = await rows<{ count: number }>(
      'SELECT count(*)::int AS count FROM public.files WHERE id = $1',
      [fileId],
    )
    expect(files[0].count).toBe(1)

    const usage = await rows<{ file_storage_bytes: number }>(
      'SELECT file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1',
      [TENANT_A],
    )
    expect(Number(usage[0]?.file_storage_bytes ?? 0)).toBeGreaterThan(0)

    // Nothing was removed from the bucket: the refusal happened before the
    // commit of the transaction.
    expect(deleteObjectIfUnreferenced).not.toHaveBeenCalled()
  })

  it('refuses a person who does not hold the permission of the station', async () => {
    const documentId = await fileDocument(STAFF_A)
    currentSession = sessionOf(MANAGER_A, TENANT_A, ACCOUNT_MANAGER_A)

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.code).toBe('PERMISSION_NOT_HELD')
  })

  it('refuses a person who is limited to some branches', async () => {
    const documentId = await fileDocument(STAFF_A)
    currentSession = sessionOf(SCOPED_A, TENANT_A, ACCOUNT_SCOPED_A, 'scoped')

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.reason).toBe('COMPANY_SCOPE_REQUIRED')
  })

  it('answers unauthorized without a session', async () => {
    const documentId = await fileDocument(STAFF_A)
    currentSession = null

    const response = await callRoute(
      DELETE_ROUTE,
      'DELETE',
      deleteRequest('/api/hr/staff-documents/' + STAFF_A + '/' + documentId, { confirm: true }),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(401)
  })
})

describe('the replacement of a revision of the staff file (station 4.13, T060)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    currentSession = sessionOf(OWNER_A, TENANT_A, ACCOUNT_OWNER_A)
  })

  it('removes the file of the revision it replaces, after the commit', async () => {
    const documentId = await fileDocument(STAFF_A)

    const found = await rows<{ object_key: string }>(
      'SELECT object_key FROM public.staff_documents WHERE id = $1',
      [documentId],
    )

    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2027-12-13')
    form.set('expectedDocumentId', documentId)
    form.set('confirmReplacement', 'true')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      new NextRequest('http://localhost/api/hr/staff-documents/' + STAFF_A + '/upload', {
        method: 'POST',
        body: form,
      }),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.operation).toBe('replaced')
    expect(body.document.id).not.toBe(documentId)

    // The file of the revision that was replaced is removed, and only it.
    expect(deleteObjectIfUnreferenced).toHaveBeenCalledWith(
      TENANT_A,
      '/storage/private/' + found[0].object_key.slice('private/'.length),
      'salon-4615',
      'staff_documents.release',
      { allowReservedKeySpace: true },
    )

    const documents = await rows<{ id: string; object_key: string }>(
      'SELECT id, object_key FROM public.staff_documents',
    )
    expect(documents).toHaveLength(1)
    expect(documents[0].id).toBe(body.document.id)
    expect(documents[0].object_key).not.toBe(found[0].object_key)
  })

  it('writes the trace of the replacement with the revision it replaces', async () => {
    const documentId = await fileDocument(STAFF_A)

    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2027-12-13')
    form.set('expectedDocumentId', documentId)
    form.set('confirmReplacement', 'true')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    await callRoute(
      UPLOAD_ROUTE,
      'POST',
      new NextRequest('http://localhost/api/hr/staff-documents/' + STAFF_A + '/upload', {
        method: 'POST',
        body: form,
      }),
      { userId: STAFF_A },
    )

    const traces = await rows<{ action: string; details: Record<string, string> }>(
      "SELECT action, details FROM public.file_audit_logs WHERE action = 'staff_document_replaced'",
    )
    expect(traces).toHaveLength(1)
    expect(traces[0].details.previousDocumentId).toBe(documentId)
    expect(traces[0].details.documentId).not.toBe(documentId)
  })
})
