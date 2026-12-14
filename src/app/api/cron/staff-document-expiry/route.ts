import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { isValidCronAuthorization } from '@/lib/security/internal-secret'
import { runStaffDocumentExpirySweep } from '@/lib/staff-documents/scheduler'
import { createSchedulerPorts } from '@/lib/staff-documents/scheduler-runtime'

// POST /api/cron/staff-document-expiry
//
// The scheduled evaluation of the expiry of the staff file. The request is
// authenticated BEFORE any work, it carries no parameter and no body, and the
// answer carries counters only: no company, no person, no key and no secret.

/** The counters the answer carries. */
function countersOf(result: {
  tenantsEvaluated: number
  tenantsSkipped: number
  tenantsFailed: number
  documentsEvaluated: number
  batchesCommitted: number
  notificationsCreated: number
  duplicateClaimsSkipped: number
  objectsDeleted: number
  cleanupPending: number
  hasMore: boolean
}) {
  return {
    tenantsEvaluated: result.tenantsEvaluated,
    tenantsSkipped: result.tenantsSkipped,
    tenantsFailed: result.tenantsFailed,
    documentsEvaluated: result.documentsEvaluated,
    batchesCommitted: result.batchesCommitted,
    notificationsCreated: result.notificationsCreated,
    duplicateClaimsSkipped: result.duplicateClaimsSkipped,
    objectsDeleted: result.objectsDeleted,
    cleanupPending: result.cleanupPending,
    hasMore: result.hasMore,
  }
}

export async function POST(request: NextRequest) {
  // The authorization of the scheduler comes first: an ordinary session of a
  // company never reaches the database.
  if (!isValidCronAuthorization(request.headers.get('authorization'))) {
    return NextResponse.json({ success: false, code: 'UNAUTHORIZED' }, { status: 401 })
  }

  // The caller may not steer the run: no tenant, no recipient, no document, no
  // date, no cursor, no batch size and no option of execution.
  const { searchParams } = new URL(request.url)
  if (searchParams.toString() !== '') {
    return NextResponse.json({ success: false, code: 'VALIDATION_ERROR' }, { status: 400 })
  }

  const body = await request.text().catch(() => '')
  if (body.trim() !== '') {
    return NextResponse.json({ success: false, code: 'VALIDATION_ERROR' }, { status: 400 })
  }

  try {
    const result = await runStaffDocumentExpirySweep(createSchedulerPorts())
    const counters = countersOf(result)

    if (!result.success) {
      return NextResponse.json(
        { success: false, code: 'EVALUATION_INCOMPLETE', ...counters },
        { status: 503 },
      )
    }

    return NextResponse.json({ success: true, ...counters }, { status: 200 })
  } catch (error) {
    logError('api/cron/staff-document-expiry', error)
    return NextResponse.json({ success: false, code: 'INTERNAL_ERROR' }, { status: 500 })
  }
}
