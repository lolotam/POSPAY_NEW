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
import { loadStaffFile } from '@/lib/staff-documents/documents'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET /api/hr/staff-documents/{userId}
 *
 * The file of one member of the staff (station 4.13,
 * contracts/get-staff-documents.md).
 *
 * The answer carries one slot per type of document, and it never carries a
 * storage key, a private locator or a public URL.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> },
) {
  try {
    const { userId } = await context.params

    if (!UUID_PATTERN.test(userId)) {
      return NextResponse.json(
        { error: 'The identifier of the member of the staff is not valid.', code: 'VALIDATION_ERROR' },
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

      const file = await loadStaffFile(db, session.user.tenantId, userId, new Date())

      if (!file) {
        return NextResponse.json(
          { error: 'The member of the staff was not found.', code: 'STAFF_NOT_FOUND' },
          { status: 404, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
        )
      }

      return NextResponse.json(file, { headers: STAFF_DOCUMENT_NO_STORE_HEADERS })
    })

    if (!result) return staffDocumentUnauthorizedResponse()
    return result
  } catch (error) {
    console.error('Error reading the staff file:', error)
    return NextResponse.json(
      { error: 'The file of the member of the staff is not available.', code: 'INTERNAL_ERROR' },
      { status: 500, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
    )
  }
}
