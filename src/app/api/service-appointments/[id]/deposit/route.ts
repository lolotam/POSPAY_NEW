import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, parseBookingWrite } from '@/lib/appointments/booking/http'
import { depositRouteError } from '@/lib/appointments/deposits/route-error'
import { publishBooking } from '@/lib/appointments/booking/create'
import { agreeDeposit, depositTermsSchema, readDeposit } from '@/lib/appointments/deposits/collection'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, context: Context) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const id = bookingResourceIdSchema.safeParse((await context.params).id)
  if (!id.success) return bookingFailure('NOT_FOUND', 404)
  try {
    return await withTenant(session, tx => readDeposit(tx, session, scopeOf(session), id.data))
  } catch (error) {
    return depositRouteError(error)
  }
}

export async function PUT(request: Request, context: Context) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const id = bookingResourceIdSchema.safeParse((await context.params).id)
  if (!id.success) return bookingFailure('NOT_FOUND', 404)
  const write = await parseBookingWrite(request, depositTermsSchema)
  if (write instanceof Response) return write
  try {
    const response = await withTenant(session, tx => agreeDeposit(tx, session, scopeOf(session), id.data, write.key, write.input))
    if (response.ok && !response.headers.has('Idempotent-Replay')) {
      const deposit = await response.clone().json()
      if (deposit.branchId) publishBooking(session.user.tenantId, id.data, 'updated', [deposit.branchId])
    }
    return response
  } catch (error) {
    return depositRouteError(error)
  }
}
