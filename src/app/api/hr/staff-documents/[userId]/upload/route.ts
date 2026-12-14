import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { staffDocuments, users } from '@/lib/db/schema'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import {
  STAFF_DOCUMENT_NO_STORE_HEADERS,
  guardStaffDocumentsRequest,
  staffDocumentReleaseAuthorizer,
  staffDocumentScopeResponse,
  staffDocumentUnauthorizedResponse,
} from '@/lib/staff-documents/access'
import {
  StaffDocumentError,
  fileStaffDocument,
  readCurrentSlot,
  readQuota,
} from '@/lib/staff-documents/documents'
import { isValidGregorianDate } from '@/lib/staff-documents/expiry'
import {
  staffDocumentInternalLocator,
  staffDocumentObjectKey,
  storeStaffDocumentObject,
} from '@/lib/staff-documents/storage'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import {
  FOREIGN_FILE_DEPENDENCIES,
  releaseStaffDocumentObjects,
} from '@/lib/staff-documents/release'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import {
  STAFF_DOCUMENT_MAX_BYTES,
  STAFF_DOCUMENT_TYPES,
  type StaffDocumentTypeValue,
} from '@/lib/staff-documents/types'
import { validateStaffDocumentFile } from '@/lib/validation/schemas/staff-documents'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The largest number of bytes the request of the station reads.
 *
 * The bound is the size of the file and the envelope of the form.
 */
const MAX_REQUEST_BYTES = STAFF_DOCUMENT_MAX_BYTES + 1_048_576

/**
 * Reads the body of the request with a bound on the bytes that are read.
 *
 * Station 4.13, P2-12: a request without a content length never brings more
 * than the bound into the memory of the server.
 *
 * @param request - The request of the station
 */
/**
 * The request carries more bytes than the station accepts.
 *
 * Station 4.13, P3-2: the failure of the reading of the body and the
 * failure of the PARSING of the form are two different answers: the first
 * one is a 413, and the second one is a malformed request.
 */
class RequestTooLargeError extends Error {}

/**
 * The form of the request cannot be parsed.
 */
class MultipartParseError extends Error {}

async function readBoundedForm(request: NextRequest): Promise<FormData> {
  const body = request.body
  if (!body) return new FormData()

  const reader = body.getReader()
  const chunks: Buffer[] = []
  let total = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue

    total += value.byteLength
    if (total > MAX_REQUEST_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw new RequestTooLargeError(
        'the request is larger than the largest request of the station',
      )
    }

    chunks.push(Buffer.from(value))
  }

  const bounded = new Request(request.url, {
    method: 'POST',
    headers: { 'content-type': request.headers.get('content-type') ?? '' },
    body: Buffer.concat(chunks),
  })

  try {
    return await bounded.formData()
  } catch (error) {
    throw new MultipartParseError(
      error instanceof Error ? error.message : 'the form of the request cannot be read',
    )
  }
}

/**
 * Releases the object of a filing that never committed.
 *
 * Station 4.13, P2-2: the result of the commit may be UNKNOWN: the database
 * may have committed the transaction while the connection was lost. The
 * references of the company are read BEFORE the removal: an object that a
 * row names stays in the bucket, and the object of a revision that was
 * never written goes away. An object that cannot be checked stays for the
 * reconciliation of the background sweep.
 *
 * @param objectKey - The key of the staged object
 * @param tenantId - The company of the request
 */
async function releaseStagedObject(
  objectKey: string,
  tenantId: string | null,
): Promise<void> {
  if (!tenantId) return

  try {
    await deleteObjectIfUnreferenced(
      tenantId,
      staffDocumentInternalLocator(objectKey),
      '',
      'staff_documents.staged',
      // The station owns the reserved namespace: it removes the objects
      // of the namespace, and no other path does.
      { allowReservedKeySpace: true },
    )
  } catch {
    // The object stays for the reconciliation of the background sweep.
  }
}

/**
 * The storage of the object of the filing failed.
 *
 * The class is private to the route: it separates the failure of the
 * storage from the refusal of the filing, and the answer of the two is not
 * the same.
 */
class StaffDocumentStorageFailure extends Error {}

/** The fields the form of the station knows. */
const ALLOWED_FIELDS = new Set([
  'documentType',
  'expiresOn',
  'file',
  'expectedDocumentId',
  'confirmReplacement',
])

/** The answer of a refusal of the station, with its stable code. */
function refusal(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json(
    { error: message, code, ...(extra ?? {}) },
    { status, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
  )
}

/**
 * POST /api/hr/staff-documents/{userId}/upload
 *
 * The filing of a document, or its replacement (station 4.13,
 * contracts/upload-staff-document.md).
 *
 * The order of the handler is the order of the contract: the scope and the
 * permission are decided BEFORE the multipart content is parsed, the quota is
 * checked BEFORE the bytes are stored, and the transaction of the filing
 * rechecks everything it depends on.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> },
) {
  let stagedObjectKey: string | null = null
  let stagingTenantId: string | null = null

  try {
    const { userId } = await context.params

    if (!UUID_PATTERN.test(userId)) {
      return refusal(400, 'VALIDATION_ERROR', 'The identifier of the member of the staff is not valid.')
    }

    // The authorization comes before the multipart content is read: an
    // unauthorized person never makes the server read a body.
    //
    // Station 1.9b (the guard of the company screen): the refusal of the
    // scope of the company comes FIRST, before the shape of the request is
    // looked at. The answer of a person that is limited to some branches is
    // the same whatever the request carries, and the guard never reads a row
    // of the company.
    const authorized = await withAuthTenant(async (session, db) => {
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
        throw error
      }

      const contentType = request.headers.get('content-type') ?? ''
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        return refusal(415, 'UNSUPPORTED_MEDIA_TYPE', 'The request is not a multipart form.')
      }

      const declaredLength = Number(request.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > STAFF_DOCUMENT_MAX_BYTES + 1_048_576) {
        return refusal(413, 'FILE_TOO_LARGE', 'The file is larger than the largest file of the station.')
      }

      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return guard.response

      return {
        tenantId: session.user.tenantId,
        tenantSlug: session.user.tenantSlug,
        actorUserId: session.user.id,
      }
    })

    if (!authorized) return staffDocumentUnauthorizedResponse()
    if (authorized instanceof NextResponse) return authorized

    stagingTenantId = authorized.tenantId

    // Station 4.13, P2-12: the body is read with a bound on the bytes that
    // are read. A request without a content length never brings more than
    // the bound into the memory of the server.
    let form: FormData
    try {
      form = await readBoundedForm(request)
    } catch (error) {
      if (error instanceof RequestTooLargeError) {
        return refusal(
          413,
          'FILE_TOO_LARGE',
          'The file is larger than the largest file of the station.',
        )
      }
      // Station 4.13, P3-2: a form that cannot be parsed is a malformed
      // request, and not a file that is too large.
      return refusal(
        400,
        'VALIDATION_ERROR',
        'The form of the request could not be read.',
      )
    }

    for (const key of form.keys()) {
      if (!ALLOWED_FIELDS.has(key)) {
        return refusal(400, 'VALIDATION_ERROR', 'The form carries a field the station does not know.')
      }
    }

    for (const key of ['documentType', 'expiresOn', 'expectedDocumentId', 'confirmReplacement']) {
      if (form.getAll(key).length > 1) {
        return refusal(400, 'VALIDATION_ERROR', 'The form carries the same field twice.')
      }
    }

    const files = form.getAll('file')
    if (files.length !== 1) {
      return refusal(400, 'VALIDATION_ERROR', 'The request carries exactly one file.')
    }

    const documentType = form.get('documentType')
    if (typeof documentType !== 'string' || !STAFF_DOCUMENT_TYPES.includes(documentType as never)) {
      return refusal(400, 'INVALID_DOCUMENT_TYPE', 'The type of the document is not supported.')
    }

    const expiresOn = form.get('expiresOn')
    if (typeof expiresOn !== 'string' || !isValidGregorianDate(expiresOn)) {
      return refusal(400, 'INVALID_EXPIRY_DATE', 'The day of the expiry is not a Gregorian date.')
    }

    const expectedDocumentId = form.get('expectedDocumentId')
    const confirmReplacement = form.get('confirmReplacement')
    const isReplacement = expectedDocumentId !== null || confirmReplacement !== null

    if (isReplacement) {
      if (
        typeof expectedDocumentId !== 'string' ||
        !UUID_PATTERN.test(expectedDocumentId) ||
        confirmReplacement !== 'true'
      ) {
        return refusal(
          400,
          'REPLACEMENT_CONFIRMATION_REQUIRED',
          'A replacement needs the revision it replaces and its confirmation.',
        )
      }
    }

    const uploaded = files[0]

    // Station 4.13, P2-12: the part of the file is checked before it is
    // copied: a text field is not a file, and a file that is too large is
    // refused before its bytes are read into the memory of the server.
    if (typeof uploaded === 'string') {
      return refusal(400, 'VALIDATION_ERROR', 'The file is not a file.')
    }

    if (uploaded.size > STAFF_DOCUMENT_MAX_BYTES) {
      return refusal(
        413,
        'FILE_TOO_LARGE',
        'The file is larger than the largest file of the station.',
      )
    }

    const buffer = Buffer.from(await uploaded.arrayBuffer())

    const check = validateStaffDocumentFile({
      name: uploaded.name,
      type: uploaded.type,
      buffer,
    })

    if (!check.ok) {
      const status = check.code === 'FILE_TOO_LARGE' ? 413 : 400
      return refusal(status, check.code, check.error)
    }

    // Station 4.13, P3-1: the member of the staff and the revision that is
    // expected are decided BEFORE the quota and before the bytes are stored:
    // a company that is full answers the request of a member of the staff
    // that does not exist with the answer of the member of the staff, and
    // not with 402. The decision is taken again under the lock, inside the
    // transaction of the filing.
    const precheck = await withAuthTenant(async (session, db) => {
      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return guard.response

      const [member] = await db
        .select({ id: users.id, isActive: users.isActive })
        .from(users)
        .where(
          and(
            eq(users.tenantId, session.user.tenantId),
            eq(users.id, userId),
          ),
        )
        .limit(1)

      if (!member) {
        return refusal(404, 'STAFF_NOT_FOUND', 'The staff member was not found.')
      }

      if (!member.isActive) {
        return refusal(409, 'STAFF_INACTIVE', 'The staff member is not active.')
      }

      // Station 4.13, P3-1: the decision of the slot is the SAME in the early
      // check and in the locked transaction of the filing. A slot that is
      // occupied by another revision, and a replacement whose revision is
      // gone, are conflicts of the document: a company that is full never
      // hides a conflict of the document behind a 402.
      const [current] = await db
        .select({ id: staffDocuments.id })
        .from(staffDocuments)
        .where(
          and(
            eq(staffDocuments.tenantId, session.user.tenantId),
            eq(staffDocuments.userId, userId),
            eq(staffDocuments.documentType, documentType as never),
          ),
        )
        .limit(1)

      if (isReplacement) {
        if (!current || current.id !== expectedDocumentId) {
          return refusal(
            409,
            'DOCUMENT_CONFLICT',
            'The document was changed by somebody else.',
          )
        }
      } else if (current) {
        return refusal(
          409,
          'DOCUMENT_CONFLICT',
          'The slot of the file is already filled.',
        )
      }

      return { ok: true }
    })

    if (!precheck) return staffDocumentUnauthorizedResponse()
    if (precheck instanceof NextResponse) return precheck

    // The quota is checked before the bytes are stored: a company that does
    // not fit never keeps a byte of the document.
    const slotInfo = await withAuthTenant(async (session, db) => {
      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return null

      const [slot, quota] = await Promise.all([
        readCurrentSlot(
          db,
          session.user.tenantId,
          userId,
          documentType as StaffDocumentTypeValue,
        ),
        readQuota(db, session.user.tenantId),
      ])

      return { slot, quota }
    })

    if (!slotInfo) return staffDocumentUnauthorizedResponse()

    const projected =
      slotInfo.quota.used + check.size - (slotInfo.slot?.fileSize ?? 0)

    if (slotInfo.quota.cap !== null && projected > slotInfo.quota.cap) {
      return refusal(402, 'STORAGE_LIMIT', 'The storage of the company is full.', {
        quotaType: 'file',
      })
    }

    const revisionId = randomUUID()
    const objectKey = staffDocumentObjectKey(
      authorized.tenantId,
      revisionId,
      check.extension,
    )

    // The answer of the filing. The transaction runs inside the lock of the
    // key, so the holder is written by the callback of the lock.
    const outcome: {
      filed: Awaited<ReturnType<typeof fileStaffDocument>> | NextResponse | null
    } = { filed: null }

    try {
      // Station 4.13, P2-3 (decision of the platform lead, 2026-12-14): the
      // bytes are stored BEFORE any lock is taken, and NO lock is held while
      // they are stored.
      //
      // A lock that is held across a call to the network holds a connection
      // of the pool for the time of that call, and the transaction of the
      // filing waits for a connection of its own: the pool of the platform
      // runs out, the upload times out, and the sweep of the storage never
      // runs.
      //
      // The lock of the key of the object is taken INSIDE the transaction of
      // the filing (lockStaffDocumentObject in
      // src/lib/staff-documents/documents.ts), and it is released by the
      // commit of that transaction: the reconciliation of the namespace never
      // removes the object of an upload that is running.
      try {
        await storeStaffDocumentObject(
          authorized.tenantId,
          revisionId,
          check.extension,
          buffer,
          check.mimeType,
        )
      } catch (error) {
        console.error('Error storing the staff document:', error)
        throw new StaffDocumentStorageFailure()
      }

      stagedObjectKey = objectKey

      outcome.filed = await withAuthTenantTransaction(async (session, tx) => {
        try {
          requireCompanyScreen(scopeOf(session))
        } catch (error) {
          if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
          throw error
        }

        const guard = await guardStaffDocumentsRequest(tx, session)
        if (!guard.ok) return guard.response

        const result = await fileStaffDocument(tx, {
          tenantId: session.user.tenantId,
          actorUserId: session.user.id,
          userId,
          documentType: documentType as never,
          expiresOn,
          objectKey,
          revisionId,
          mimeType: check.mimeType,
          extension: check.extension,
          fileSize: check.size,
          expectedDocumentId: isReplacement ? (expectedDocumentId as string) : null,
          now: new Date(),
          clockNow: () => new Date(),
          authorizeFiles: staffDocumentReleaseAuthorizer(tx, session),
        })

        return result
      })
    } catch (error) {
      if (error instanceof StaffDocumentStorageFailure) {
        return refusal(
          503,
          'STORAGE_UNAVAILABLE',
          'The storage of the company is not available.',
        )
      }
      throw error
    }

    const filed = outcome.filed
    if (!filed) return staffDocumentUnauthorizedResponse()
    if (filed instanceof NextResponse) return filed

    stagedObjectKey = null

    // Everything below happens AFTER the commit: the stored file of the
    // revision that was replaced is released through the single seam of the
    // station, and the inboxes of the accounts that were told about the
    // revision are refreshed.
    await releaseStaffDocumentObjects({
      tenantId: authorized.tenantId,
      tenantSlug: authorized.tenantSlug,
      objectKey: filed.supersededObjectKey,
      locators: filed.supersededLocators,
    })

    // Station 4.13, P2-11: every account is told about the inbox records it
    // received, and about no other.
    for (const pair of filed.publishedNotifications) {
      broadcastAccountChange(pair.accountId, 'account-notification', 'created', pair.notificationId)
    }

    for (const pair of filed.removedNotifications) {
      broadcastAccountChange(pair.accountId, 'account-notification', 'deleted', pair.notificationId)
    }

    return NextResponse.json(
      {
        operation: filed.operation,
        documentType: documentType as string,
        status: filed.status,
        document: filed.document,
      },
      {
        status: filed.operation === 'created' ? 201 : 200,
        headers: STAFF_DOCUMENT_NO_STORE_HEADERS,
      },
    )
  } catch (error) {
    // The refusal of the screen of the company: the person is limited to some
    // branches, and the station is a company screen.
    if (error instanceof BranchScopeError) {
      return staffDocumentScopeResponse()
    }

    if (error instanceof StaffDocumentError) {
      if (stagedObjectKey) {
        await releaseStagedObject(stagedObjectKey, stagingTenantId)
      }
      return refusal(error.status, error.code, error.message)
    }

    // The refusal of the guarded release: the transaction is rolled back, the
    // revision that was replaced, its bytes, its reminders and its charge stay
    // exactly as they were, and the answer carries no detail about the
    // dependency.
    if (error instanceof Error && error.message === FOREIGN_FILE_DEPENDENCIES) {
      if (stagedObjectKey) {
        await releaseStagedObject(stagedObjectKey, stagingTenantId)
      }
      return refusal(
        409,
        FOREIGN_FILE_DEPENDENCIES,
        'The document is still used somewhere else.',
      )
    }

    if (stagedObjectKey) {
      await releaseStagedObject(stagedObjectKey, stagingTenantId)
    }

    console.error('Error filing the staff document:', error)
    return refusal(500, 'INTERNAL_ERROR', 'The document could not be filed.')
  }
}
