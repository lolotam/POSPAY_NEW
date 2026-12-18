import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { z } from 'zod'
import { bookingFailure, bookingRouteError, parseBookingQuery } from '@/lib/appointments/booking/http'
import { listDepositRefunds } from '@/lib/appointments/deposits/refunds'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

const query = z.strictObject({ branchId: bookingResourceIdSchema, appointmentId: bookingResourceIdSchema.optional() })

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const parsed = parseBookingQuery(request, query)
  if (!parsed.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    return await withTenant(session, tx => listDepositRefunds(tx, session, scopeOf(session), parsed.data.branchId, parsed.data.appointmentId))
  } catch (error) {
    return bookingRouteError(error)
  }
}
