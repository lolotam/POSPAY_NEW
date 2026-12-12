import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { getJob } from '@/lib/import-export/import-job-store'
import { validateParams } from '@/lib/validation/helpers'
import { errorResponse, varyHeaderOf } from '@/lib/errors/response'
import { isErrorContractEnabled } from '@/lib/errors/contract'
import { z } from 'zod'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const session = await authWithCompany()
  if (!session) {
    return errorResponse(
      request,
      { error: 'Unauthorized' },
      { status: 401, issue: { code: 'UNAUTHORIZED' } }
    )
  }

  const paramsParsed = validateParams(
    await params,
    z.object({ jobId: z.string().uuid() }),
    request,
  )
  if (!paramsParsed.success) return paramsParsed.response
    const { jobId } = paramsParsed.data
  const job = getJob(jobId)

  if (!job) {
    return errorResponse(
      request,
      { error: 'Job not found' },
      { status: 404, issue: { code: 'IMPORT_JOB_NOT_FOUND' } }
    )
  }

  // Only the job owner can poll
  if (job.userId !== session.user.id) {
    return errorResponse(
      request,
      { error: 'Forbidden' },
      { status: 403, issue: { code: 'FORBIDDEN' } }
    )
  }

  // The descriptor of the failure of the job (station 2.6g-rest) is a part
  // of the new representation only: the wizard asks for it with the header
  // of the contract, and a client of the old contract reads the body it
  // always read.
  const contracted = isErrorContractEnabled(request)

  return NextResponse.json({
    jobId: job.jobId,
    status: job.status,
    processed: job.processed,
    total: job.total,
    imported: job.imported,
    skipped: job.skipped,
    autoCreated: job.autoCreated,
    errors: job.errors.slice(0, 50),
    warnings: job.warnings.slice(0, 50),
    errorMessage: job.errorMessage,
    ...(contracted && job.issue ? { issue: job.issue } : {}),
  }, {
    // The two representations are kept apart for any cache that holds them.
    headers: { Vary: varyHeaderOf(null) },
  })
}
