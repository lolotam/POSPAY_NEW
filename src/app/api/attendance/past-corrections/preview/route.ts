import { attendanceResponse, jsonBody } from '@/lib/attendance/http'
import { attendanceValidationFailure } from '@/lib/attendance/limit-response'
import { previewPastCorrection } from '@/lib/attendance/past-correction'
import { scopeOf } from '@/lib/branches/scope'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { pastPreviewSchema } from '@/lib/validation/schemas/attendance'

export async function POST(request: Request) {
  return attendanceResponse(async session => {
    const parsed = pastPreviewSchema.safeParse(await jsonBody(request))
    if (!parsed.success) return attendanceValidationFailure(request, parsed.error)
    return withTenantTransaction(session, tx => previewPastCorrection(tx, session, scopeOf(session), parsed.data))
  })
}
