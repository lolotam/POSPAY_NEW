import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingDetailQuerySchema, bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingRouteError, bookingFailure, parseBookingQuery } from '@/lib/appointments/booking/http'
import { readBookingDetail } from '@/lib/appointments/booking/read'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const target = bookingResourceIdSchema.safeParse((await params).id)
  const query = parseBookingQuery(request, bookingDetailQuerySchema)
  if (!target.success || !query.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    return await withTenant(session, tx => readBookingDetail(tx, session, scopeOf(session), target.data, query.data.cursor))
  } catch (error) {
    return bookingRouteError(error)
  }
}
