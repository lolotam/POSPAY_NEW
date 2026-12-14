import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { validateSearchParams } from '@/lib/validation/helpers'
import { staffDocumentsListSchema } from '@/lib/validation/schemas/staff-documents'
import {
  STAFF_DOCUMENT_NO_STORE_HEADERS,
  guardStaffDocumentsRequest,
  staffDocumentScopeResponse,
  staffDocumentUnauthorizedResponse,
} from '@/lib/staff-documents/access'
import { listStaffMembers } from '@/lib/staff-documents/documents'

/**
 * GET /api/hr/staff-documents
 *
 * The selection of the members of the staff of the company (station 4.13,
 * contracts/list-staff.md).
 *
 * The handler is a screen of the company: it has no branch dimension, so it
 * is reserved for company-wide users, and the refusal of the scope comes
 * before any read.
 */
export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (error instanceof BranchScopeError) return staffDocumentScopeResponse()
        throw error
      }

      const guard = await guardStaffDocumentsRequest(db, session)
      if (!guard.ok) return guard.response

      const parsed = validateSearchParams(request, staffDocumentsListSchema)
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'The query of the selection is not valid.', code: 'VALIDATION_ERROR' },
          { status: 400, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
        )
      }

      const { search, status, page, pageSize } = parsed.data

      const selection = await listStaffMembers(db, session.user.tenantId, {
        search,
        status,
        page,
        pageSize,
      })

      return NextResponse.json(
        {
          data: selection.rows,
          pagination: {
            page,
            pageSize,
            total: selection.total,
            totalPages: Math.ceil(selection.total / pageSize),
          },
        },
        { headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
      )
    })

    if (!result) return staffDocumentUnauthorizedResponse()
    return result
  } catch (error) {
    console.error('Error listing the staff of the company:', error)
    return NextResponse.json(
      { error: 'The selection of the staff is not available.', code: 'INTERNAL_ERROR' },
      { status: 500, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
    )
  }
}
