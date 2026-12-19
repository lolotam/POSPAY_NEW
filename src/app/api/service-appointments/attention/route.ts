import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingWriteRouteError } from '@/lib/appointments/booking/http'
import { readNoShowAttention } from '@/lib/appointments/deposits/noshow'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const customer = new URL(request.url).searchParams.get('customerId')
  const parsed = customer ? bookingResourceIdSchema.safeParse(customer) : null
  if (parsed && !parsed.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    return await withTenant(session, tx => readNoShowAttention(tx, session, scopeOf(session), parsed?.data))
  } catch (error) {
    return bookingWriteRouteError(error)
  }
}
