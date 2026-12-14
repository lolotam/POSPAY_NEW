import { NextRequest, NextResponse } from 'next/server'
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
  locateStaffDocument,
  removeStaffDocument,
} from '@/lib/staff-documents/documents'
import {
  FOREIGN_FILE_DEPENDENCIES,
  releaseStaffDocumentObjects,
} from '@/lib/staff-documents/release'
import {
  staffDocumentDeleteBodySchema,
  staffDocumentDeleteSchema,
} from '@/lib/validation/schemas/staff-documents'
import { validateBody } from '@/lib/validation/helpers'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { assertPrivateStorageConfigured } from '@/lib/files/r2'

function privateStorageReady(): boolean {
  try {
    assertPrivateStorageConfigured()
    return true
  } catch {
    return false
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The fields the body of a removal knows. */
const ALLOWED_BODY_FIELDS = new Set(['confirm'])

/**
 * The answer of a refusal of the station, with its stable code.
 */
function refusal(status: number, code: string, message: string) {
  return NextResponse.json(
    { error: message, code },
    { status, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
  )
}

/**
 * DELETE /api/hr/staff-documents/{userId}/{documentId}
 *
 * The removal of the current revision of a document of the staff file
 * (station 4.13, contracts/delete-staff-document.md).
 *
 * The order of the handler is the order of the contract: the request is
 * validated BEFORE any protected work, the revision is looked up with the
 * company and the member of the staff TOGETHER, the revision is locked and
 * checked again before anything is removed, and the stored file of the
 * company is released only AFTER the commit.
 *
 * The removal stays available for a member of the staff who left the company:
 * the permission of the station decides, not the state of the person.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ userId: string; documentId: string }> },
) {
  try {
    const { userId, documentId } = await context.params

    if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(documentId)) {
      return refusal(
        400,
        'VALIDATION_ERROR',
        'The identifier of the member of the staff or of the document is not valid.',
      )
    }

    // The scope of the company and the permission of the station are decided
    // BEFORE the body of the request is read: a person who may not act never
    // makes the server read a body.
    const authorized = await withAuthTenant(async (session, db) => {
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
        throw error
      }

      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return guard.response

      return { tenantId: session.user.tenantId, tenantSlug: session.user.tenantSlug }
    })

    if (!authorized) return staffDocumentUnauthorizedResponse()
    if (authorized instanceof NextResponse) return authorized

    // The body carries the confirmation of the person and nothing else. A
    // field that the station does not know is a refusal, never a field that
    // is ignored.
    const parsed = await validateBody(request, staffDocumentDeleteBodySchema)

    if (!parsed.success) {
      return refusal(400, 'VALIDATION_ERROR', 'The request is not valid.')
    }

    const body = parsed.data as Record<string, unknown>

    const unknownField = Object.keys(body).find((key) => !ALLOWED_BODY_FIELDS.has(key))
    if (unknownField) {
      return refusal(
        400,
        'VALIDATION_ERROR',
        'The body carries a field the station does not know.',
      )
    }

    const confirmation = staffDocumentDeleteSchema.safeParse({ confirm: body.confirm })
    if (!confirmation.success) {
      return refusal(
        400,
        'DELETE_CONFIRMATION_REQUIRED',
        'The removal needs an explicit confirmation.',
      )
    }

    // The first lookup: the company, the member of the staff and the revision
    // are read together. A revision of another company, a revision of another
    // member of the staff and a revision that does not exist are the same
    // answer, and none of them is found.
    const located = await withAuthTenant(async (session, db) => {
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
        throw error
      }

      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return guard.response

      const found = await locateStaffDocument(
        db,
        session.user.tenantId,
        userId,
        documentId,
      )

      if (!found) {
        return NextResponse.json(
          { error: 'The document was not found.', code: 'DOCUMENT_NOT_FOUND' },
          { status: 404, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
        )
      }

      return found
    })

    if (!located) return staffDocumentUnauthorizedResponse()
    if (located instanceof NextResponse) return located

    // The stored file of a staff document lives in the private bucket. It can
    // be released only while that bucket is configured: the request is
    // refused (503) BEFORE the revision is removed, so no row goes while its
    // file stays behind.
    if (!privateStorageReady()) {
      return NextResponse.json(
        { error: 'The document is not available.', code: 'STORAGE_UNAVAILABLE' },
        { status: 503, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
      )
    }

    // The mutation: the revision is locked, checked again, and removed with
    // its reminders, its inbox records and its charge, in ONE transaction.
    const removed = await withAuthTenantTransaction(async (session, tx) => {
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
        throw error
      }

      const guard = await guardStaffDocumentsRequest(tx, session)
      if (!guard.ok) return guard.response

      return removeStaffDocument(tx, {
        tenantId: session.user.tenantId,
        actorUserId: session.user.id,
        userId,
        documentId,
        documentType: located.documentType,
        authorizeFiles: staffDocumentReleaseAuthorizer(tx, session),
      })
    })

    if (!removed) return staffDocumentUnauthorizedResponse()
    if (removed instanceof NextResponse) return removed

    // Everything below happens AFTER the commit: the stored file of the
    // company is released through the single seam of the station, and the
    // inboxes of the accounts that were told about the revision are refreshed.
    await releaseStaffDocumentObjects({
      tenantId: authorized.tenantId,
      tenantSlug: authorized.tenantSlug,
      objectKey: removed.objectKey,
      locators: removed.releasedLocators,
    })

    // Station 4.13, P2-11: every account is told about the inbox records it
    // received, and about no other.
    for (const pair of removed.removedNotifications) {
      broadcastAccountChange(pair.accountId, 'account-notification', 'deleted', pair.notificationId)
    }

    return new NextResponse(null, {
      status: 204,
      headers: STAFF_DOCUMENT_NO_STORE_HEADERS,
    })
  } catch (error) {
    if (error instanceof StaffDocumentError) {
      return refusal(error.status, error.code, error.message)
    }

    // The refusal of the screen of the company: the person is limited to some
    // branches, and the station is a company screen.
    if (error instanceof BranchScopeError) {
      return staffDocumentScopeResponse()
    }

    // The refusal of the guarded release: the transaction is rolled back, the
    // revision, its bytes, its reminders and its charge stay exactly as they
    // were, and the answer carries no detail about the dependency.
    if (error instanceof Error && error.message === FOREIGN_FILE_DEPENDENCIES) {
      return refusal(
        409,
        FOREIGN_FILE_DEPENDENCIES,
        'The document is still used somewhere else.',
      )
    }

    console.error('Error removing the staff document:', error)
    return refusal(500, 'INTERNAL_ERROR', 'The document could not be removed.')
  }
}
