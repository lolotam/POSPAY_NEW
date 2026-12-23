/** @jest-environment node */

/**
 * Station 4.13, T020: the three first routes of the staff file.
 *
 * The suite runs the real handlers on a migrated PGlite database, with the
 * real session of the request and the real scope of the person:
 *
 *   - the selection answers the members of the staff and nothing else;
 *   - the file answers one slot per type of document;
 *   - the upload files a document, replaces a revision and refuses every
 *     invalid shape;
 *   - the refusals of the shared contract come before any protected work.
 */

import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { htmlBytes, jpegBytes, pdfBytes } from '@/test-utils/file-fixtures'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const TENANT_A = '11111111-1111-4111-8111-111111114614'
const TENANT_B = '22222222-2222-4222-8222-222222224614'
const TENANT_C = '33333333-3333-4333-8333-333333334614'
const ACCOUNT_OWNER_A = '44444444-4444-4444-8444-444444444614'
const ACCOUNT_OWNER_B = '44444444-4444-4444-8444-444444444624'
const ACCOUNT_MANAGER_A = '44444444-4444-4444-8444-444444444634'
const ACCOUNT_SCOPED_A = '44444444-4444-4444-8444-444444444644'
const ACCOUNT_OWNER_C = '44444444-4444-4444-8444-444444444654'
const OWNER_A = '55555555-5555-4555-8555-555555555614'
const OWNER_B = '55555555-5555-4555-8555-555555555624'
const OWNER_C = '55555555-5555-4555-8555-555555555654'
const MANAGER_A = '66666666-6666-4666-8666-666666666614'
const SCOPED_A = '77777777-7777-4777-8777-777777777614'
const STAFF_A = '88888888-8888-4888-8888-888888888614'
const STAFF_INACTIVE_A = '99999999-9999-4999-8999-999999999614'
const UNKNOWN_USER = '99999999-9999-4999-8999-999999999999'
const STAFF_B = '99999999-9999-4999-8999-999999999624'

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

// The lifecycle of the platform is mocked: the suite checks that the
// release of the object of a filing goes through the check of the references.
jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async () => ({
    deleted: false,
    kept: true,
    referenceCount: 1,
  })),
}))

// Station 4.13, P2-3: the advisory locks of the station are observed through
// the catalog of the database. The mock prefix is the one that the hoisting
// of jest.mock() allows outside of the factory.
const mockCountAdvisoryLocks = async (): Promise<number> => {
  const state = globalThis as never as { __pglite?: PGliteType }
  if (!state.__pglite) return 0
  const rows = await state.__pglite.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory'",
  )
  return Number(rows.rows[0]?.count ?? 0)
}

jest.mock('@/lib/staff-documents/storage', () => {
  const actual = jest.requireActual('@/lib/staff-documents/storage')
  return {
    ...actual,
    storeStaffDocumentObject: jest.fn(async () => {
      // The observation is taken while the bytes are stored: no lock of the
      // station may be held at that moment.
      const state = globalThis as never as { __staffStorageLockObservations?: number[] }
      state.__staffStorageLockObservations?.push(await mockCountAdvisoryLocks())
      return 'private/staff-documents/stored'
    }),
    readStaffDocumentObject: jest.fn(async () => null),
    removeStaffDocumentObject: jest.fn(async () => true),
  }
})


jest.mock('@/lib/staff-documents/documents', () => {
  const actual = jest.requireActual('@/lib/staff-documents/documents')
  return {
    ...actual,
    fileStaffDocument: jest.fn(async (db: unknown, filing: unknown) => {
      const result = await actual.fileStaffDocument(db, filing)
      // The observation is taken inside the transaction of the filing: the
      // advisory locks of the station are held until its commit.
      const state = globalThis as never as { __staffLockObservations?: number[] }
      state.__staffLockObservations?.push(await mockCountAdvisoryLocks())
      return result
    }),
  }
})

import {
  readStaffDocumentObject,
  removeStaffDocumentObject,
  staffDocumentInternalLocator,
  staffDocumentObjectKey,
  storeStaffDocumentObject,
} from '@/lib/staff-documents/storage'
import { fileStaffDocument, StaffDocumentError } from '@/lib/staff-documents/documents'
import {
  STAFF_DOCUMENT_REMINDER_MESSAGE_KEY,
  STAFF_DOCUMENT_REMINDER_TITLE_KEY,
} from '@/lib/staff-documents/notification-copy'
import { STAFF_DOCUMENT_NOTIFICATION_TYPE } from '@/lib/staff-documents/types'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'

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
    throw new Error(`The route ${specifier} exports no ${handler}`)
  }
  const call = exported as RouteHandler
  return params ? call(request, { params: Promise.resolve(params) }) : call(request)
}

const LIST_ROUTE = '@/app/api/hr/staff-documents/route'
const FILE_ROUTE = '@/app/api/hr/staff-documents/[userId]/route'
const UPLOAD_ROUTE = '@/app/api/hr/staff-documents/[userId]/upload/route'

function sessionOf(
  userId: string,
  tenantId: string,
  accountId: string | null,
  businessType = 'salon',
) {
  return {
    user: {
      id: userId,
      accountId,
      email: 'actor@salon4614.test',
      name: 'Actor',
      role: 'owner',
      tenantId,
      tenantSlug: 'salon-4614',
      tenantName: 'Salon 4614',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function getRequest(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: 'GET' })
}

function uploadRequest(
  path: string,
  form: FormData,
): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: 'POST', body: form })
}

function filePart(name: string, type: string, bytes: Uint8Array<ArrayBuffer>): File {
  return new File([bytes], name, { type })
}

describe('the routes of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    // Station 4.13, P2-3 (decision of the platform lead, 2026-12-14): the
    // connections of the pool are counted, so the suite proves that an upload
    // never holds more than one of them: a lock that is held across a call to
    // the network holds a connection, and the transaction of the filing waits
    // for a connection of its own.
    const base = pgliteAsPool(pglite)
    const poolState = { checkedOut: 0, maxCheckedOut: 0 }
    const state = globalThis as never as {
      __pglitePool: unknown
      __pglite: PGliteType
      __poolState: typeof poolState
    }
    state.__pglite = pglite
    state.__poolState = poolState
    state.__pglitePool = {
      connect: async () => {
        poolState.checkedOut += 1
        poolState.maxCheckedOut = Math.max(poolState.maxCheckedOut, poolState.checkedOut)
        const client = await base.connect()
        return {
          query: client.query,
          release: () => {
            poolState.checkedOut -= 1
            client.release()
          },
        }
      },
    }

    await pglite.exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone)
       VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4614', 'a@salon4614.test', 'salon', 'KWD', 'Asia/Kuwait'),
              ('${TENANT_B}', 'Salon B', 'salon-b-4614', 'b@salon4614.test', 'salon', 'KWD', 'Asia/Kuwait'),
              ('${TENANT_C}', 'Shop C', 'shop-c-4614', 'c@salon4614.test', 'retail', 'KWD', 'Asia/Kuwait')`,
    )
    await pglite.exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_OWNER_A}', 'owner-a@salon4614.test', 'h', 'Owner A'),
              ('${ACCOUNT_OWNER_B}', 'owner-b@salon4614.test', 'h', 'Owner B'),
              ('${ACCOUNT_MANAGER_A}', 'manager-a@salon4614.test', 'h', 'Manager A'),
              ('${ACCOUNT_SCOPED_A}', 'scoped-a@salon4614.test', 'h', 'Scoped A'),
              ('${ACCOUNT_OWNER_C}', 'owner-c@salon4614.test', 'h', 'Owner C')`,
    )
    await pglite.exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${OWNER_A}', '${TENANT_A}', '${ACCOUNT_OWNER_A}', 'owner-a@salon4614.test', 'h', 'Owner A', 'owner', 'company', true),
              ('${OWNER_B}', '${TENANT_B}', '${ACCOUNT_OWNER_B}', 'owner-b@salon4614.test', 'h', 'Owner B', 'owner', 'company', true),
              ('${OWNER_C}', '${TENANT_C}', '${ACCOUNT_OWNER_C}', 'owner-c@salon4614.test', 'h', 'Owner C', 'owner', 'company', true),
              ('${MANAGER_A}', '${TENANT_A}', '${ACCOUNT_MANAGER_A}', 'manager-a@salon4614.test', 'h', 'Manager A', 'manager', 'company', true),
              ('${SCOPED_A}', '${TENANT_A}', '${ACCOUNT_SCOPED_A}', 'scoped-a@salon4614.test', 'h', 'Scoped A', 'hr_manager', 'scoped', true),
              ('${STAFF_A}', '${TENANT_A}', NULL, 'staff-a@salon4614.test', 'h', 'Staff A', 'technician', 'company', true),
              ('${STAFF_INACTIVE_A}', '${TENANT_A}', NULL, 'gone-a@salon4614.test', 'h', 'Inactive A', 'technician', 'company', false),
              ('${STAFF_B}', '${TENANT_B}', NULL, 'staff-b@salon4614.test', 'h', 'Staff B', 'technician', 'company', true)`,
    )
    // The membership of every account of the company: the fresh read of the
    // permission refuses an account whose access no longer exists.
    await pglite.exec(
      `INSERT INTO public.account_tenants (id, tenant_id, account_id, role, is_owner, is_active)
       VALUES (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_OWNER_A}', 'owner', true, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_MANAGER_A}', 'manager', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_SCOPED_A}', 'hr_manager', false, true),
              (gen_random_uuid(), '${TENANT_B}', '${ACCOUNT_OWNER_B}', 'owner', true, true),
              (gen_random_uuid(), '${TENANT_C}', '${ACCOUNT_OWNER_C}', 'owner', true, true)
       ON CONFLICT DO NOTHING`,
    )
  }, 300_000)

  beforeEach(() => {
    jest.clearAllMocks()
    currentSession = sessionOf(OWNER_A, TENANT_A, ACCOUNT_OWNER_A)
  })

  it('answers the selection of the staff of the company', async () => {
    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents'),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await response.json()
    expect(body.pagination).toEqual({ page: 1, pageSize: 25, total: 4, totalPages: 1 })
    expect(body.data.map((row: { userId: string }) => row.userId)).toEqual([
      MANAGER_A,
      OWNER_A,
      SCOPED_A,
      STAFF_A,
    ])
    expect(Object.keys(body.data[0]).sort()).toEqual(['fullName', 'isActive', 'userId'])
  })

  it('filters the selection by the search and by the state', async () => {
    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents?search=Staff&status=all'),
    )

    const body = await response.json()
    expect(body.data.map((row: { userId: string }) => row.userId)).toEqual([STAFF_A])
    expect(body.pagination.total).toBe(1)
  })

  it('refuses a query the station does not know', async () => {
    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents?tenantId=22222222-2222-4222-8222-222222224614'),
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('VALIDATION_ERROR')
  })

  it('refuses a request without a session', async () => {
    currentSession = null

    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents'),
    )

    expect(response.status).toBe(401)
    const body = await response.json()
    expect(body.code).toBe('UNAUTHORIZED')
  })

  it('refuses a person who is limited to some branches', async () => {
    currentSession = sessionOf(SCOPED_A, TENANT_A, ACCOUNT_SCOPED_A)

    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents'),
    )

    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.reason).toBe('COMPANY_SCOPE_REQUIRED')
  })

  it('refuses a person who does not hold the permission of the station', async () => {
    currentSession = sessionOf(MANAGER_A, TENANT_A, ACCOUNT_MANAGER_A)

    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents'),
    )

    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.code).toBe('PERMISSION_NOT_HELD')
  })

  it('refuses a company for which the station is not available', async () => {
    currentSession = sessionOf(OWNER_C, TENANT_C, ACCOUNT_OWNER_C, 'retail')

    const response = await callRoute(
      LIST_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents'),
    )

    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.code).toBe('FEATURE_UNAVAILABLE')
  })

  it('answers the file of a member of the staff with one slot per type', async () => {
    const response = await callRoute(
      FILE_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}`),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await response.json()
    expect(body.staff).toEqual({
      userId: STAFF_A,
      fullName: 'Staff A',
      isActive: true,
    })
    expect(body.documents.map((slot: { documentType: string }) => slot.documentType)).toEqual([
      'residence_permit',
      'health_certificate',
    ])
    expect(body.documents.every((slot: { status: string }) => slot.status === 'missing')).toBe(true)
    expect(body.asOfDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(body.timeZone).toBe('Asia/Kuwait')
  })

  it('answers the same answer for a member of the staff of another company', async () => {
    const response = await callRoute(
      FILE_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_B}`),
      { userId: STAFF_B },
    )

    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.code).toBe('STAFF_NOT_FOUND')
  })

  it('refuses an identifier that is not an identifier', async () => {
    const response = await callRoute(
      FILE_ROUTE,
      'GET',
      getRequest('/api/hr/staff-documents/not-an-identifier'),
      { userId: 'not-an-identifier' },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('VALIDATION_ERROR')
  })

  it('files a document through the private transport', async () => {
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const body = await response.json()
    expect(body.operation).toBe('created')
    expect(body.documentType).toBe('residence_permit')
    expect(body.status).toBe('valid')
    expect(body.document.mimeType).toBe('application/pdf')
    expect(body.document.fileSize).toBeGreaterThan(0)

    expect(storeStaffDocumentObject).toHaveBeenCalledTimes(1)
    const call = (storeStaffDocumentObject as jest.Mock).mock.calls[0]
    expect(call[0]).toBe(TENANT_A)
    expect(call[2]).toBe('pdf')
    expect(call[4]).toBe('application/pdf')
  })

  it('refuses a second filing in an occupied slot', async () => {
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2028-01-01')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.code).toBe('DOCUMENT_CONFLICT')
  })

  it('checks the references before it removes the object of a filing that never committed', async () => {
    // Station 4.13, P2-2: the result of the commit may be UNKNOWN, so the
    // object of the filing is released through the check of the references:
    // an object that a row of the company names stays in the bucket.
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2028-01-01')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    ;(deleteObjectIfUnreferenced as jest.Mock).mockClear()
    ;(removeStaffDocumentObject as jest.Mock).mockClear()

    // Station 4.13, P3-1: the conflict of an occupied slot is decided in the
    // early check, before the bytes are stored. The failure of the suite is
    // therefore raised inside the transaction, after the object was written.
    ;(fileStaffDocument as jest.Mock).mockImplementationOnce(async () => {
      throw new StaffDocumentError(
        'STORAGE_LIMIT',
        402,
        'The storage of the company is full.',
      )
    })

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${MANAGER_A}/upload`, form),
      { userId: MANAGER_A },
    )

    expect(response.status).toBe(402)

    // The release goes through the shared lifecycle, and the object is
    // never removed without the check of the references.
    expect(deleteObjectIfUnreferenced).toHaveBeenCalledTimes(1)
    const call = (deleteObjectIfUnreferenced as jest.Mock).mock.calls[0]
    expect(call[0]).toBe(TENANT_A)
    expect(call[1]).toContain('/storage/private/staff-documents/')
    expect(removeStaffDocumentObject).not.toHaveBeenCalled()
  })

  it('refuses a request that announces more bytes than the station reads', async () => {
    // Station 4.13, P2-12: the request announces a body that is larger
    // than the largest request of the station: it is refused before the
    // body is read, and no byte of it reaches the memory of the server.
    const request = new NextRequest(
      `http://localhost/api/hr/staff-documents/${STAFF_A}/upload`,
      {
        method: 'POST',
        headers: {
          'content-type': 'multipart/form-data; boundary=----station',
          'content-length': '999999999',
        },
      },
    )

    const response = await callRoute(UPLOAD_ROUTE, 'POST', request, { userId: STAFF_A })

    expect(response.status).toBe(413)
    const body = await response.json()
    expect(body.code).toBe('FILE_TOO_LARGE')
    expect(storeStaffDocumentObject).not.toHaveBeenCalled()
  })

  it('refuses a request whose body is larger than the bound of the station', async () => {
    // Station 4.13, P2-12: the body is read with a bound on the bytes that
    // are read. A request that announces NO length never brings more than
    // the bound into the memory of the server, and it is refused before
    // the form is parsed.
    const boundary = '----station-bound'
    const padding = 'x'.repeat(12 * 1024 * 1024)
    const payload = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="documentType"\r\n\r\n` +
        `residence_permit\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="expiresOn"\r\n\r\n` +
        `2028-01-01${padding}\r\n` +
        `--${boundary}--\r\n`,
    )

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(payload))
        controller.close()
      },
    })

    ;(storeStaffDocumentObject as jest.Mock).mockClear()

    const request = new NextRequest(
      `http://localhost/api/hr/staff-documents/${STAFF_A}/upload`,
      {
        method: 'POST',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        body: stream,
        duplex: 'half',
      } as unknown as ConstructorParameters<typeof NextRequest>[1],
    )

    const response = await callRoute(UPLOAD_ROUTE, 'POST', request, { userId: STAFF_A })

    expect(response.status).toBe(413)
    const body = await response.json()
    expect(body.code).toBe('FILE_TOO_LARGE')
    expect(storeStaffDocumentObject).not.toHaveBeenCalled()
  })

  it('refuses a request whose file part is a text field', async () => {
    // Station 4.13, P2-12: the part of the file is checked before it is
    // copied. A text field is not a file, and the station refuses it
    // instead of failing while it reads it.
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2028-01-01')
    form.set('file', 'this is not a file')

    ;(storeStaffDocumentObject as jest.Mock).mockClear()

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('VALIDATION_ERROR')
    expect(storeStaffDocumentObject).not.toHaveBeenCalled()
  })

  it('answers the member of the staff that does not exist before the quota of the company', async () => {
    // Station 4.13, P3-1: the company is full, and the request names a
    // member of the staff that does not exist: the answer is the member of
    // the staff, and not 402.
    await pglite.exec(
      `UPDATE public.tenants SET file_storage_cap_override_bytes = 1000 WHERE id = '${TENANT_A}'`,
    )
    await pglite.exec(
      `UPDATE public.tenant_usage SET file_storage_bytes = 999999999 WHERE tenant_id = '${TENANT_A}'`,
    )

    try {
      const form = new FormData()
      form.set('documentType', 'health_certificate')
      form.set('expiresOn', '2028-01-01')
      form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

      const response = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(`/api/hr/staff-documents/${UNKNOWN_USER}/upload`, form),
        { userId: UNKNOWN_USER },
      )

      expect(response.status).toBe(404)
      const body = await response.json()
      expect(body.code).toBe('STAFF_NOT_FOUND')
    } finally {
      await pglite.exec(
        `UPDATE public.tenants SET file_storage_cap_override_bytes = NULL WHERE id = '${TENANT_A}'`,
      )
      await pglite.exec(
        `UPDATE public.tenant_usage SET file_storage_bytes = 0 WHERE tenant_id = '${TENANT_A}'`,
      )
    }
  })

  it('replaces a revision when the expected revision and the confirmation are given', async () => {
    const current = await callRoute(
      FILE_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}`),
      { userId: STAFF_A },
    )
    const currentBody = await current.json()
    const documentId = currentBody.documents[0].document.id

    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2029-12-13')
    form.set('expectedDocumentId', documentId)
    form.set('confirmReplacement', 'true')
    form.set('file', filePart('permit.jpg', 'image/jpeg', jpegBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.operation).toBe('replaced')
    expect(body.document.id).not.toBe(documentId)
    expect(body.document.mimeType).toBe('image/jpeg')
  })

  it('refuses a replacement without its confirmation', async () => {
    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2029-12-13')
    form.set('expectedDocumentId', '11111111-1111-4111-8111-111111111111')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('REPLACEMENT_CONFIRMATION_REQUIRED')
  })

  it('refuses a type of document the station does not know', async () => {
    const form = new FormData()
    form.set('documentType', 'passport')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('INVALID_DOCUMENT_TYPE')
  })

  it('refuses a day of the expiry that is not a Gregorian date', async () => {
    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2027-02-30')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('INVALID_EXPIRY_DATE')
  })

  it('refuses an empty file', async () => {
    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('permit.pdf', 'application/pdf', new Uint8Array(0)))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('EMPTY_FILE')
  })

  it('refuses a content the station does not accept', async () => {
    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('page.html', 'text/html', htmlBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('INVALID_FILE_TYPE')
  })

  it('refuses a name that does not agree with the content', async () => {
    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('permit.txt', 'text/plain', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('FILE_TYPE_MISMATCH')
  })

  it('refuses a request that is not a multipart form', async () => {
    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      new NextRequest(`http://localhost/api/hr/staff-documents/${STAFF_A}/upload`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ documentType: 'residence_permit' }),
      }),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(415)
    const body = await response.json()
    expect(body.code).toBe('UNSUPPORTED_MEDIA_TYPE')
  })

  it('refuses a field the station does not know', async () => {
    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2027-12-13')
    form.set('tenantId', TENANT_B)
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('VALIDATION_ERROR')
  })

  it('refuses a member of the staff who is not active', async () => {
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_INACTIVE_A}/upload`, form),
      { userId: STAFF_INACTIVE_A },
    )

    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.code).toBe('STAFF_INACTIVE')
  })


  it('refuses a member of the staff of another company', async () => {
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2027-12-13')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_B}/upload`, form),
      { userId: STAFF_B },
    )

    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.code).toBe('STAFF_NOT_FOUND')
  })

  it('holds the lock of the key of the object until the filing is settled', async () => {
    // Station 4.13, P2-3: the object of the upload is written BEFORE the row
    // of the revision exists, and the sweep of the namespace removes the
    // objects that no row names. The lock of the key is therefore held by
    // the TRANSACTION of the filing, from its start to its commit: a lock
    // that is released before the commit let the sweep remove the object of
    // an upload that is still running.
    const state = globalThis as never as { __staffLockObservations?: number[] }
    state.__staffLockObservations = []

    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2030-01-01')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${MANAGER_A}/upload`, form),
      { userId: MANAGER_A },
    )

    expect(response.status).toBe(201)
    // The filing ran while the advisory locks of the station were held.
    expect(state.__staffLockObservations?.[0]).toBeGreaterThanOrEqual(1)
  })

  it('stores the bytes before any lock of the station is taken', async () => {
    // Station 4.13, P2-3 (decision of the platform lead, 2026-12-14): no
    // lock is held while the bytes are stored. A lock that is held across a
    // call to the network holds a connection of the pool for the time of that
    // call, and the transaction of the filing waits for a connection of its
    // own: the pool of the platform runs out, and the sweep of the storage
    // never runs.
    const state = globalThis as never as { __staffStorageLockObservations?: number[] }
    state.__staffStorageLockObservations = []

    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2030-01-01')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${MANAGER_A}/upload`, form),
      { userId: MANAGER_A },
    )

    expect(response.status).toBe(201)
    // No advisory lock of the station was held while the bytes were stored.
    expect(state.__staffStorageLockObservations).toEqual([0])
  })

  it('holds at most one connection of the pool while it runs', async () => {
    // Station 4.13, P2-3 (decision of the platform lead, 2026-12-14): the
    // upload never holds more than one connection of the pool: the lock of
    // the key of the object is taken inside the transaction of the filing,
    // and no lock is held across the call to the storage.
    const state = globalThis as never as {
      __poolState?: { checkedOut: number; maxCheckedOut: number }
    }
    if (state.__poolState) {
      state.__poolState.checkedOut = 0
      state.__poolState.maxCheckedOut = 0
    }

    const form = new FormData()
    form.set('documentType', 'health_certificate')
    form.set('expiresOn', '2030-01-01')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    const response = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )

    expect(response.status).toBe(201)
    expect(state.__poolState?.maxCheckedOut).toBe(1)
    expect(state.__poolState?.checkedOut).toBe(0)
  })

  it('answers the conflict of an occupied slot before the quota of the company', async () => {
    // Station 4.13, P3-1: the decision of the slot is the same in the early
    // check and in the locked transaction: a company that is full never
    // hides a conflict of the document behind a 402.
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', '2028-01-01')
    form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

    // The slot of the member of the staff is occupied: the filing fills it
    // when it is empty.
    const filling = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
      { userId: STAFF_A },
    )
    expect([201, 409]).toContain(filling.status)

    await pglite.exec(
      `UPDATE public.tenants SET file_storage_cap_override_bytes = 1000 WHERE id = '${TENANT_A}'`,
    )
    await pglite.exec(
      `UPDATE public.tenant_usage SET file_storage_bytes = 999999999 WHERE tenant_id = '${TENANT_A}'`,
    )

    try {
      const response = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(`/api/hr/staff-documents/${STAFF_A}/upload`, form),
        { userId: STAFF_A },
      )

      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body.code).toBe('DOCUMENT_CONFLICT')
    } finally {
      await pglite.exec(
        `UPDATE public.tenants SET file_storage_cap_override_bytes = NULL WHERE id = '${TENANT_A}'`,
      )
      await pglite.exec(
        `UPDATE public.tenant_usage SET file_storage_bytes = 0 WHERE tenant_id = '${TENANT_A}'`,
      )
    }
  })

  it('answers the conflict of a replacement whose revision is gone before the quota', async () => {
    // Station 4.13, P3-1: the revision that the request replaces may be
    // removed before the request arrives. The early check answers the same
    // conflict that the locked transaction answers, and the quota of the
    // company never hides it.
    const staff = '88888888-8888-4888-8888-888888888630'
    await pglite.exec(
      `INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${staff}', '${TENANT_A}', 'quota-staff@salon4614.test', 'h', 'Quota Staff', 'technician', 'company', true)`,
    )

    try {
      const form = new FormData()
      form.set('documentType', 'residence_permit')
      form.set('expiresOn', '2030-01-01')
      form.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

      const first = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(`/api/hr/staff-documents/${staff}/upload`, form),
        { userId: staff },
      )
      expect(first.status).toBe(201)
      const firstBody = await first.json()
      const documentId = firstBody.document.id

      // The revision disappears before the replacement is asked.
      await pglite.exec(`DELETE FROM public.staff_documents WHERE id = '${documentId}'`)

      await pglite.exec(
        `UPDATE public.tenants SET file_storage_cap_override_bytes = 1000 WHERE id = '${TENANT_A}'`,
      )
      await pglite.exec(
        `UPDATE public.tenant_usage SET file_storage_bytes = 999999999 WHERE tenant_id = '${TENANT_A}'`,
      )

      const replacement = new FormData()
      replacement.set('documentType', 'residence_permit')
      replacement.set('expiresOn', '2030-01-01')
      replacement.set('expectedDocumentId', documentId)
      replacement.set('confirmReplacement', 'true')
      replacement.set('file', filePart('permit.pdf', 'application/pdf', pdfBytes()))

      const response = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(`/api/hr/staff-documents/${staff}/upload`, replacement),
        { userId: staff },
      )

      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body.code).toBe('DOCUMENT_CONFLICT')
    } finally {
      await pglite.exec(`DELETE FROM public.staff_documents WHERE user_id = '${staff}'`)
      await pglite.exec(`DELETE FROM public.users WHERE id = '${staff}'`)
      await pglite.exec(
        `UPDATE public.tenants SET file_storage_cap_override_bytes = NULL WHERE id = '${TENANT_A}'`,
      )
      await pglite.exec(
        `UPDATE public.tenant_usage SET file_storage_bytes = 0 WHERE tenant_id = '${TENANT_A}'`,
      )
    }
  })

  it('answers a form that cannot be parsed with a validation error', async () => {
    // Station 4.13, P3-2: the failure of the parsing of the form is not the
    // failure of the size of the file: a malformed request is a 400.
    const boundary = '----station-broken'
    const payload = Buffer.from('this is not a multipart body at all')

    ;(storeStaffDocumentObject as jest.Mock).mockClear()

    const request = new NextRequest(
      `http://localhost/api/hr/staff-documents/${STAFF_A}/upload`,
      {
        method: 'POST',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        body: payload,
      },
    )

    const response = await callRoute(UPLOAD_ROUTE, 'POST', request, { userId: STAFF_A })

    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.code).toBe('VALIDATION_ERROR')
    expect(storeStaffDocumentObject).not.toHaveBeenCalled()
  })
})

describe('the download of a document of the staff file (station 4.13, T038)', () => {
  const DOWNLOAD_ROUTE = '@/app/api/hr/staff-documents/[userId]/[documentId]/download/route'
  const BYTES = Buffer.from('%PDF-1.7 station 4.13', 'ascii')

  /** The revision that is current for the member of the staff of the suite. */
  async function currentDocumentId(): Promise<string> {
    const response = await callRoute(
      FILE_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}`),
      { userId: STAFF_A },
    )
    const body = await response.json()
    if (!body.documents) {
      throw new Error('the file route answered ' + response.status + ' ' + JSON.stringify(body))
    }
    return body.documents[0].document.id as string
  }

  /** The traces of the downloads of the company. */
  async function downloadTraces(): Promise<Array<{ action: string; details: unknown }>> {
    const traces = await pglite.query(
      "SELECT action, details FROM public.file_audit_logs WHERE tenant_id = '" + TENANT_A +
        "' AND action = 'staff_document_downloaded' ORDER BY created_at, id",
    )
    return traces.rows as unknown as Array<{ action: string; details: unknown }>
  }

  beforeEach(async () => {
    jest.clearAllMocks()
    currentSession = sessionOf(OWNER_A, TENANT_A, ACCOUNT_OWNER_A)
    ;(readStaffDocumentObject as jest.Mock).mockResolvedValue({
      buffer: BYTES,
      contentType: 'application/pdf',
    })
  })

  it('answers the bytes of the document with the name the station generates', async () => {
    const documentId = await currentDocumentId()

    const response = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/${documentId}/download`),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="residence-permit.jpg"',
    )
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('content-length')).toBe(String(BYTES.length))
    expect(response.headers.get('location')).toBeNull()

    const body = Buffer.from(await response.arrayBuffer())
    expect(body.equals(BYTES)).toBe(true)
  })

  it('writes the trace of the download before it releases the bytes', async () => {
    const documentId = await currentDocumentId()
    const before = await downloadTraces()

    await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/${documentId}/download`),
      { userId: STAFF_A, documentId },
    )

    const traces = await downloadTraces()
    expect(traces).toHaveLength(before.length + 1)
    expect(traces[traces.length - 1].details).toEqual({ documentId })
  })

  it('refuses a revision that does not exist', async () => {
    const response = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/99999999-9999-4999-8999-999999999999/download`),
      { userId: STAFF_A, documentId: '99999999-9999-4999-8999-999999999999' },
    )

    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.code).toBe('DOCUMENT_NOT_FOUND')
  })

  it('refuses a revision of another company exactly like a revision that does not exist', async () => {
    const foreign = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_B}/99999999-9999-4999-8999-999999999999/download`),
      { userId: STAFF_B, documentId: '99999999-9999-4999-8999-999999999999' },
    )

    expect(foreign.status).toBe(404)
    expect((await foreign.json()).code).toBe('DOCUMENT_NOT_FOUND')
  })

  it('answers that the document is unavailable when the object is gone', async () => {
    ;(readStaffDocumentObject as jest.Mock).mockResolvedValue(null)
    const documentId = await currentDocumentId()

    const response = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/${documentId}/download`),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.code).toBe('DOCUMENT_UNAVAILABLE')
  })

  it('refuses a request without a session', async () => {
    const documentId = await currentDocumentId()
    currentSession = null

    const response = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/${documentId}/download`),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(401)
    expect((await response.json()).code).toBe('UNAUTHORIZED')
  })

  it('refuses a person who is limited to some branches', async () => {
    const documentId = await currentDocumentId()
    currentSession = sessionOf(SCOPED_A, TENANT_A, ACCOUNT_SCOPED_A)

    const response = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/${documentId}/download`),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(403)
    expect((await response.json()).reason).toBe('COMPANY_SCOPE_REQUIRED')
  })

  it('refuses a person who does not hold the permission of the station', async () => {
    const documentId = await currentDocumentId()
    currentSession = sessionOf(MANAGER_A, TENANT_A, ACCOUNT_MANAGER_A)

    const response = await callRoute(
      DOWNLOAD_ROUTE,
      'GET',
      getRequest(`/api/hr/staff-documents/${STAFF_A}/${documentId}/download`),
      { userId: STAFF_A, documentId },
    )

    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('PERMISSION_NOT_HELD')
  })
})

// The database of the suite closes after every describe of the file.
describe('010 AC19 renewal failure matrix under 010 SC-008 (station 4.13, T079)', () => {
  const STAFF_RENEW = '88888888-8888-4888-8888-888888888699'
  const ORIGINAL_EXPIRY = '2028-06-15'
  const SOON_EXPIRY = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)

  let originalDocId = ''
  let originalObjectKey = ''
  let originalFileSize = 0
  let originalReminderId = ''
  let originalNotificationId = ''
  let baselineStorageBytes = 0

  async function readRevisionSnapshot() {
    const docs = await pglite.query<{
      id: string
      expires_on: string
      object_key: string
      file_size: number
      mime_type: string
    }>(
      `SELECT id, expires_on::text AS expires_on, object_key, file_size, mime_type
         FROM public.staff_documents
        WHERE tenant_id = $1 AND user_id = $2 AND document_type = 'residence_permit'`,
      [TENANT_A, STAFF_RENEW],
    )
    const reminders = await pglite.query<{ id: string; notification_id: string }>(
      `SELECT id, notification_id FROM public.staff_document_reminders WHERE document_id = $1`,
      [originalDocId],
    )
    const notifications = await pglite.query<{
      id: string
      account_id: string
      type: string
      title: string
      message: string
      link: string | null
      is_read: boolean
      metadata: Record<string, unknown>
    }>(
      `SELECT id, account_id, type, title, message, link, is_read, metadata
         FROM public.account_notifications
        WHERE id = $1`,
      [originalNotificationId],
    )
    const usage = await pglite.query<{ file_storage_bytes: string }>(
      `SELECT file_storage_bytes::text AS file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1`,
      [TENANT_A],
    )
    return {
      doc: docs.rows[0] ?? null,
      reminderIds: reminders.rows.map((r) => r.id),
      notificationIds: reminders.rows.map((r) => r.notification_id),
      notifications: notifications.rows,
      storageBytes: Number(usage.rows[0]?.file_storage_bytes ?? 0),
    }
  }

  async function expectOriginalPreserved(expectedStorageBytes = baselineStorageBytes) {
    const snap = await readRevisionSnapshot()
    expect(snap.doc).toEqual({
      id: originalDocId,
      expires_on: ORIGINAL_EXPIRY,
      object_key: originalObjectKey,
      file_size: originalFileSize,
      mime_type: 'application/pdf',
    })
    expect(snap.reminderIds).toEqual([originalReminderId])
    expect(snap.notificationIds).toEqual([originalNotificationId])
    expect(snap.notifications).toEqual([
      {
        id: originalNotificationId,
        account_id: ACCOUNT_OWNER_A,
        type: STAFF_DOCUMENT_NOTIFICATION_TYPE,
        title: STAFF_DOCUMENT_REMINDER_TITLE_KEY,
        message: STAFF_DOCUMENT_REMINDER_MESSAGE_KEY,
        link: `/c/salon-a-4614/login?destination=staff-documents&company=${TENANT_A}`,
        is_read: false,
        metadata: { thresholdDays: '30' },
      },
    ])
    expect(snap.storageBytes).toBe(expectedStorageBytes)
  }

  function expectStagedOrphanCleaned() {
    expect(storeStaffDocumentObject).toHaveBeenCalledTimes(1)
    const [storedTenantId, revisionId, extension] = (
      storeStaffDocumentObject as jest.Mock
    ).mock.calls[0] as [string, string, string]
    expect(storedTenantId).toBe(TENANT_A)
    const stagedKey = staffDocumentObjectKey(storedTenantId, revisionId, extension)
    expect(stagedKey).not.toBe(originalObjectKey)

    expect(deleteObjectIfUnreferenced).toHaveBeenCalledTimes(1)
    const [deletedTenantId, deletedLocator, deletedSlug, deletedReason, deletedOptions] = (
      deleteObjectIfUnreferenced as jest.Mock
    ).mock.calls[0] as [string, string, string, string, { allowReservedKeySpace?: boolean }]
    expect(deletedTenantId).toBe(TENANT_A)
    expect(deletedLocator).toBe(staffDocumentInternalLocator(stagedKey))
    expect(deletedLocator).not.toBe(staffDocumentInternalLocator(originalObjectKey))
    expect(deletedSlug).toBe('')
    expect(deletedReason).toBe('staff_documents.staged')
    expect(deletedOptions).toEqual({ allowReservedKeySpace: true })
    expect(removeStaffDocumentObject).not.toHaveBeenCalled()
  }

  function replacementForm(
    file: File,
    expiresOn = '2029-12-31',
  ): FormData {
    const form = new FormData()
    form.set('documentType', 'residence_permit')
    form.set('expiresOn', expiresOn)
    form.set('expectedDocumentId', originalDocId)
    form.set('confirmReplacement', 'true')
    form.set('file', file)
    return form
  }

  beforeAll(async () => {
    await pglite.exec(
      `INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${STAFF_RENEW}', '${TENANT_A}', 'renew-matrix@salon4614.test', 'h', 'Renew Matrix', 'technician', 'company', true)`,
    )
    currentSession = sessionOf(OWNER_A, TENANT_A, ACCOUNT_OWNER_A)

    const initial = new FormData()
    initial.set('documentType', 'residence_permit')
    initial.set('expiresOn', ORIGINAL_EXPIRY)
    initial.set('file', filePart('original.pdf', 'application/pdf', pdfBytes()))

    const res = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(`/api/hr/staff-documents/${STAFF_RENEW}/upload`, initial),
      { userId: STAFF_RENEW },
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    originalDocId = body.document.id
    originalFileSize = body.document.fileSize

    const row = await pglite.query<{ object_key: string }>(
      `SELECT object_key FROM public.staff_documents WHERE id = $1`,
      [originalDocId],
    )
    originalObjectKey = row.rows[0].object_key

    const reminder = await pglite.transaction(async (tx) => {
      await tx.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_A])
      return tx.query<{ id: string; notification_id: string }>(
        `INSERT INTO public.staff_document_reminders
           (id, tenant_id, document_id, recipient_user_id, recipient_account_id, threshold_days, message_key, message_params)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, 30, 'staff.documents.expiryReminder', '{"thresholdDays":"30"}')
         RETURNING id, notification_id`,
        [TENANT_A, originalDocId, OWNER_A, ACCOUNT_OWNER_A],
      )
    })
    originalReminderId = reminder.rows[0].id
    originalNotificationId = reminder.rows[0].notification_id

    const usage = await pglite.query<{ file_storage_bytes: string }>(
      `SELECT file_storage_bytes::text AS file_storage_bytes FROM public.tenant_usage WHERE tenant_id = $1`,
      [TENANT_A],
    )
    baselineStorageBytes = Number(usage.rows[0]?.file_storage_bytes ?? 0)
  })

  afterAll(async () => {
    if (originalDocId) {
      await pglite.exec(
        `DELETE FROM public.account_notifications WHERE id IN (SELECT notification_id FROM public.staff_document_reminders WHERE document_id = '${originalDocId}')`,
      )
      await pglite.exec(`DELETE FROM public.staff_document_reminders WHERE document_id = '${originalDocId}'`)
      await pglite.exec(`DELETE FROM public.file_audit_logs WHERE details->>'documentId' = '${originalDocId}'`)
    }
    if (originalNotificationId) {
      await pglite.exec(`DELETE FROM public.account_notifications WHERE id = '${originalNotificationId}'`)
    }
    await pglite.exec(`DELETE FROM public.staff_documents WHERE user_id = '${STAFF_RENEW}'`)
    await pglite.exec(`DELETE FROM public.users WHERE id = '${STAFF_RENEW}'`)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    currentSession = sessionOf(OWNER_A, TENANT_A, ACCOUNT_OWNER_A)
  })

  it.each([
    ['INVALID_FILE_TYPE', filePart('bad.html', 'text/html', htmlBytes()), 400],
    ['FILE_TYPE_MISMATCH', filePart('bad.txt', 'text/plain', pdfBytes()), 400],
    ['EMPTY_FILE', filePart('empty.pdf', 'application/pdf', new Uint8Array(0)), 400],
  ] as const)(
    'preserves old revision when renewal fails with %s before storage upload',
    async (expectedCode, file, expectedStatus) => {
      const res = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(`/api/hr/staff-documents/${STAFF_RENEW}/upload`, replacementForm(file)),
        { userId: STAFF_RENEW },
      )

      expect(res.status).toBe(expectedStatus)
      expect((await res.json()).code).toBe(expectedCode)
      expect(storeStaffDocumentObject).not.toHaveBeenCalled()
      expect(deleteObjectIfUnreferenced).not.toHaveBeenCalled()
      await expectOriginalPreserved()
    },
  )

  it('preserves old revision when renewal exceeds the file size bound (FILE_TOO_LARGE)', async () => {
    const req = new NextRequest(
      `http://localhost/api/hr/staff-documents/${STAFF_RENEW}/upload`,
      {
        method: 'POST',
        headers: {
          'content-type': 'multipart/form-data; boundary=----renew-large',
          'content-length': '999999999',
        },
      },
    )

    const res = await callRoute(UPLOAD_ROUTE, 'POST', req, { userId: STAFF_RENEW })

    expect(res.status).toBe(413)
    expect((await res.json()).code).toBe('FILE_TOO_LARGE')
    expect(storeStaffDocumentObject).not.toHaveBeenCalled()
    await expectOriginalPreserved()
  })

  it('preserves old revision when renewal exceeds tenant storage quota (STORAGE_LIMIT)', async () => {
    await pglite.exec(
      `UPDATE public.tenants SET file_storage_cap_override_bytes = 10 WHERE id = '${TENANT_A}'`,
    )
    try {
      const res = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(
          `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
          replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes())),
        ),
        { userId: STAFF_RENEW },
      )

      expect(res.status).toBe(402)
      expect((await res.json()).code).toBe('STORAGE_LIMIT')
      expect(storeStaffDocumentObject).not.toHaveBeenCalled()
      await expectOriginalPreserved()
    } finally {
      await pglite.exec(
        `UPDATE public.tenants SET file_storage_cap_override_bytes = NULL WHERE id = '${TENANT_A}'`,
      )
    }
  })

  it('preserves old revision when private storage upload fails (STORAGE_UNAVAILABLE)', async () => {
    ;(storeStaffDocumentObject as jest.Mock).mockRejectedValueOnce(new Error('R2 down'))

    const res = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(
        `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
        replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes())),
      ),
      { userId: STAFF_RENEW },
    )

    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe('STORAGE_UNAVAILABLE')
    expect(deleteObjectIfUnreferenced).not.toHaveBeenCalled()
    await expectOriginalPreserved()
  })

  it('preserves old revision when actor lacks manageStaffDocuments permission', async () => {
    currentSession = sessionOf(MANAGER_A, TENANT_A, ACCOUNT_MANAGER_A)

    const res = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(
        `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
        replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes())),
      ),
      { userId: STAFF_RENEW },
    )

    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('PERMISSION_NOT_HELD')
    expect(storeStaffDocumentObject).not.toHaveBeenCalled()
    expect(deleteObjectIfUnreferenced).not.toHaveBeenCalled()
    expect(removeStaffDocumentObject).not.toHaveBeenCalled()
    await expectOriginalPreserved()
  })

  it('rolls back and cleans up the staged orphan on DB transaction failure', async () => {
    ;(fileStaffDocument as jest.Mock).mockRejectedValueOnce(new Error('simulated db failure'))

    const res = await callRoute(
      UPLOAD_ROUTE,
      'POST',
      uploadRequest(
        `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
        replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes())),
      ),
      { userId: STAFF_RENEW },
    )

    expect(res.status).toBe(500)
    expectStagedOrphanCleaned()
    await expectOriginalPreserved()
  })

  it('rolls back and cleans up the staged orphan on audit log write failure', async () => {
    await pglite.exec(`
      CREATE OR REPLACE FUNCTION public.fail_staff_doc_replace_audit()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = 'staff_document_replaced' THEN
          RAISE EXCEPTION 'simulated audit write failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      DROP TRIGGER IF EXISTS trg_fail_staff_doc_replace_audit ON public.file_audit_logs;
      CREATE TRIGGER trg_fail_staff_doc_replace_audit
      BEFORE INSERT ON public.file_audit_logs
      FOR EACH ROW EXECUTE FUNCTION public.fail_staff_doc_replace_audit();
    `)
    try {
      const res = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(
          `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
          replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes())),
        ),
        { userId: STAFF_RENEW },
      )

      expect(res.status).toBe(500)
      expectStagedOrphanCleaned()
      await expectOriginalPreserved()
    } finally {
      await pglite.exec(`
        DROP TRIGGER IF EXISTS trg_fail_staff_doc_replace_audit ON public.file_audit_logs;
        DROP FUNCTION IF EXISTS public.fail_staff_doc_replace_audit();
      `)
    }
  })

  it('rolls back and cleans up the staged orphan on immediate reminder publication failure', async () => {
    await pglite.exec(`
      CREATE OR REPLACE FUNCTION public.fail_staff_doc_reminder_insert()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'simulated reminder publication failure';
      END;
      $$;
      DROP TRIGGER IF EXISTS trg_fail_staff_doc_reminder_insert ON public.staff_document_reminders;
      CREATE TRIGGER trg_fail_staff_doc_reminder_insert
      BEFORE INSERT ON public.staff_document_reminders
      FOR EACH ROW EXECUTE FUNCTION public.fail_staff_doc_reminder_insert();
    `)
    try {
      const res = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(
          `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
          replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes()), SOON_EXPIRY),
        ),
        { userId: STAFF_RENEW },
      )

      expect(res.status).toBe(500)
      expectStagedOrphanCleaned()
      await expectOriginalPreserved()
    } finally {
      await pglite.exec(`
        DROP TRIGGER IF EXISTS trg_fail_staff_doc_reminder_insert ON public.staff_document_reminders;
        DROP FUNCTION IF EXISTS public.fail_staff_doc_reminder_insert();
      `)
    }
  })

  it('rolls back and cleans up the staged orphan on FOREIGN_FILE_DEPENDENCIES refusal', async () => {
    const fileId = '77777777-7777-4777-8777-777777784699'
    const versionId = '77777777-7777-4777-8777-777777794699'
    try {
      await pglite.query(
        `INSERT INTO public.files (id, tenant_id, file_name, file_url, file_size, file_type, uploaded_by, attached_to_type, attached_to_id)
         VALUES ($1, $2, 'original.pdf', $3, 12, 'application/pdf', $4, 'staff_document', $5)`,
        [fileId, TENANT_A, originalObjectKey, OWNER_A, originalDocId],
      )
      await pglite.query(
        `INSERT INTO public.file_versions (id, tenant_id, file_id, version_number, file_url, file_size)
         VALUES ($1, $2, $3, 1, $4, 12)`,
        [versionId, TENANT_B, fileId, originalObjectKey],
      )
      const res = await callRoute(
        UPLOAD_ROUTE,
        'POST',
        uploadRequest(
          `/api/hr/staff-documents/${STAFF_RENEW}/upload`,
          replacementForm(filePart('new.jpg', 'image/jpeg', jpegBytes())),
        ),
        { userId: STAFF_RENEW },
      )

      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('FOREIGN_FILE_DEPENDENCIES')
      const files = await pglite.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM public.files WHERE id = $1`,
        [fileId],
      )
      expect(files.rows[0].count).toBe(1)
      expectStagedOrphanCleaned()
      await expectOriginalPreserved(baselineStorageBytes + 12)
    } finally {
      await pglite.exec(`DELETE FROM public.file_versions WHERE id = '${versionId}'`)
      await pglite.exec(`DELETE FROM public.files WHERE id = '${fileId}'`)
    }
  })
})

afterAll(async () => {
  if (pglite) await pglite.close()
})
