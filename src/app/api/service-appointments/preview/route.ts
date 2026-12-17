import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingPreviewSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingRouteError, bookingFailure, bookingInputFailure } from '@/lib/appointments/booking/http'
import { previewBooking } from '@/lib/appointments/booking/create'

export async function POST(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const input = bookingPreviewSchema.safeParse(await request.json().catch(() => null))
  if (!input.success) return bookingInputFailure(input.error)
  try {
    return await withTenant(session, tx => previewBooking(tx, session, scopeOf(session), input.data))
  } catch (error) {
    return bookingRouteError(error)
  }
}
