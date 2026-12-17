import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingRouteError, bookingSuccess } from '@/lib/appointments/booking/http'
import { readBookingNavigation } from '@/lib/appointments/booking/read'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  if (new URL(request.url).searchParams.size) return bookingFailure('INVALID_INPUT', 400)
  try {
    const visible = await withTenant(session, tx => readBookingNavigation(tx, session, scopeOf(session)))
    return bookingSuccess({ canOpenServiceAppointments: visible.length > 0 })
  } catch (error) {
    return bookingRouteError(error)
  }
}
