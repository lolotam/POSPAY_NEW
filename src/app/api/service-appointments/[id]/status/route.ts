import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, parseBookingWrite } from '@/lib/appointments/booking/http'
import { depositRouteError } from '@/lib/appointments/deposits/route-error'
import { changeBooking } from '@/lib/appointments/booking/change'
import { publishBooking } from '@/lib/appointments/booking/create'
import { bookingResourceIdSchema, bookingStatusSchema } from '@/lib/validation/schemas/service-appointments'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const target = bookingResourceIdSchema.safeParse((await params).id)
  const write = await parseBookingWrite(request, bookingStatusSchema)
  if (write instanceof Response) return write
  if (!target.success) return bookingFailure('INVALID_INPUT', 400)
  const id = target.data
  try {
    const { response, branchIds } = await withTenant(session, tx => changeBooking(tx, session, scopeOf(session),
      id, write.key, { action: 'status', intent: write.input }))
    if (response.ok && branchIds && !response.headers.has('Idempotent-Replay')) {
      publishBooking(session.user.tenantId, id, 'updated', branchIds)
    }
    return response
  } catch (error) {
    // Station 4.11 (Carbon round 4, finding 7): the refusals of the writes of
    // the deposit are mapped by the shared helper: a conflict is a 409 and a
    // refusal of the accounts, of the input or of the policy is a 422. The
    // refusal of the database (P4012, P4017) is wrapped by the driver, and
    // the helper reads it through the chain of the causes.
    return depositRouteError(error)
  }
}
