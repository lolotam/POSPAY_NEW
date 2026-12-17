import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingRouteError, bookingSuccess } from '@/lib/appointments/booking/http'
import { hasBookingNavigation } from '@/lib/appointments/booking/read'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  if (new URL(request.url).searchParams.size) return bookingFailure('INVALID_INPUT', 400)
  try {
    const canOpenServiceAppointments = await withTenant(session, tx => hasBookingNavigation(tx, session, scopeOf(session)))
    return bookingSuccess({ canOpenServiceAppointments })
  } catch (error) {
    return bookingRouteError(error)
  }
}
