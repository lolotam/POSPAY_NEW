import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingPreviewSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingRouteError, bookingFailure, checkBookingDate } from '@/lib/appointments/booking/http'
import { previewBooking } from '@/lib/appointments/booking/create'

export async function POST(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const input = bookingPreviewSchema.safeParse(await request.json().catch(() => null))
  if (!input.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    const failure = await checkBookingDate(session.user.tenantId, input.data.scheduledDate)
    if (failure) return failure
    return await withTenant(session, tx => previewBooking(tx, session, scopeOf(session), input.data))
  } catch (error) {
    return bookingRouteError(error)
  }
}
