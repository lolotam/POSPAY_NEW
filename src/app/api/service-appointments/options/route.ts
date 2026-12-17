import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingOptionsQuerySchema } from '@/lib/validation/schemas/service-appointments'
import { bookingRouteError, bookingFailure, parseBookingQuery } from '@/lib/appointments/booking/http'
import { readBookingOptions } from '@/lib/appointments/booking/read'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const query = parseBookingQuery(request, bookingOptionsQuerySchema)
  if (!query.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    return await withTenant(session, tx => readBookingOptions(tx, session, scopeOf(session), query.data))
  } catch (error) {
    return bookingRouteError(error)
  }
}
