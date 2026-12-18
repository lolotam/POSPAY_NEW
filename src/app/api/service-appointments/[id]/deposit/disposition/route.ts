import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, parseBookingWrite } from '@/lib/appointments/booking/http'
import { depositRouteError } from '@/lib/appointments/deposits/route-error'
import { disposeNoShow, noShowDispositionSchema } from '@/lib/appointments/deposits/noshow'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const target = bookingResourceIdSchema.safeParse((await params).id)
  if (!target.success) return bookingFailure('INVALID_INPUT', 400)
  const write = await parseBookingWrite(request, noShowDispositionSchema)
  if (write instanceof Response) return write
  try {
    return await withTenant(session, tx => disposeNoShow(tx, session, scopeOf(session), target.data, write.key, write.input))
  } catch (error) {
    return depositRouteError(error)
  }
}
