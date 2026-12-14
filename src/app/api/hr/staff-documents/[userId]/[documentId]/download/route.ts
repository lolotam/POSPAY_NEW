import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import {
  STAFF_DOCUMENT_NO_STORE_HEADERS,
  guardStaffDocumentsRequest,
  staffDocumentScopeResponse,
  staffDocumentUnauthorizedResponse,
} from '@/lib/staff-documents/access'
import {
  StaffDocumentError,
  readStaffDocumentForDownload,
} from '@/lib/staff-documents/documents'
import { privateStorageUnavailableResponse } from '@/lib/files/private-storage-http'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/hr/staff-documents/{userId}/{documentId}/download
 *
 * The protected retrieval of one document of the file (station 4.13,
 * contracts/download-staff-document.md).
 *
 * The handler never redirects to the storage, never builds a public URL and
 * never hands out a reusable credential: it answers the bytes itself, with
 * the name the station generates, and only after the trace of the download
 * is committed.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ userId: string; documentId: string }> },
) {
  try {
    const { userId, documentId } = await context.params

    if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(documentId)) {
      return NextResponse.json(
        { error: 'The identifier of the document is not valid.', code: 'VALIDATION_ERROR' },
        { status: 400, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
      )
    }

    const result = await withAuthTenant(async (session, db) => {
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
        throw error
      }

      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return guard.response

      return readStaffDocumentForDownload(db, {
        tenantId: session.user.tenantId,
        actorUserId: session.user.id,
        userId,
        documentId,
      })
    })

    if (!result) return staffDocumentUnauthorizedResponse()
    if (result instanceof NextResponse) return result

    return new Response(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'Content-Disposition': `attachment; filename="${result.fileName}"`,
        'Content-Length': String(result.buffer.length),
        'Cache-Control': STAFF_DOCUMENT_NO_STORE_HEADERS['Cache-Control'],
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    if (error instanceof StaffDocumentError) {
      return NextResponse.json(
        { error: 'The document is not available.', code: error.code },
        { status: error.status, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
      )
    }

    // The private bucket is not configured: a 503, never a fallback.
    if (privateStorageUnavailableResponse(error)) {
      return NextResponse.json(
        { error: 'The document is not available.', code: 'STORAGE_UNAVAILABLE' },
        { status: 503, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
      )
    }

    console.error('Error downloading the staff document:', error)
    return NextResponse.json(
      { error: 'The document is not available.', code: 'INTERNAL_ERROR' },
      { status: 500, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
    )
  }
}