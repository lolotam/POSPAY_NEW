import { refuse } from '@/lib/attendance/access'
import { scopeOf } from '@/lib/branches/scope'
import { attendanceResponse, failure, jsonBody } from '@/lib/attendance/http'
import { admitAttendance } from '@/lib/attendance/rate-limit'
import { changeSettings, readSettings } from '@/lib/attendance/settings'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { emptyRead, rotation, settingsSchema } from '@/lib/validation/schemas/attendance'

export async function GET(request: Request) {
  return attendanceResponse(async session => {
    if (!emptyRead(request)) return failure(refuse('INVALID_REQUEST', 400))
    return withTenantTransaction(session, tx => readSettings(tx, session, scopeOf(session)))
  })
}

export async function PUT(request: Request) {
  return attendanceResponse(async session => {
    const body = await jsonBody(request)
    const parsed = settingsSchema.safeParse(body)
    if (!parsed.success) {
      const invalid = body && typeof body === 'object' && 'rotationSeconds' in body && !rotation.safeParse(body.rotationSeconds).success
      return failure(refuse(invalid ? 'INVALID_ROTATION_SECONDS' : 'INVALID_REQUEST', 400))
    }
    const admission = await admitAttendance(session, 'attendance-settings')
    if (!admission.ok) return failure(admission)
    return withTenantTransaction(session, tx => changeSettings(tx, session, scopeOf(session), admission.actorId, parsed.data))
  })
}
