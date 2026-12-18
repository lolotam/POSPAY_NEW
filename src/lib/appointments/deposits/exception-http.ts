import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingFailure, hasBookingConstraint, parseBookingWrite } from '../booking/http'
import { depositRouteError } from './route-error'
import { adjustmentRequest, approvalRequest, writeDepositException } from './exceptions'

type Context = { params: Promise<{ id: string }> }

export function depositExceptionRoute(issue: boolean) {
  return async (request: Request, { params }: Context) => {
    const session = await authWithCompany()
    if (!session) return bookingFailure('UNAUTHORIZED', 401)
    const id = bookingResourceIdSchema.safeParse((await params).id)
    if (!id.success) return bookingFailure('NOT_FOUND', 404)
    try {
      const result = await withTenant(session, async tx => {
        const scope = scopeOf(session)
        if (issue) {
          const write = await parseBookingWrite(request, approvalRequest)
          return write instanceof Response ? { response: write } : writeDepositException(tx, session, scope, id.data, write.key,
            { issue: true, input: write.input })
        }
        const write = await parseBookingWrite(request, adjustmentRequest)
        return write instanceof Response ? { response: write } : writeDepositException(tx, session, scope, id.data, write.key,
          { issue: false, input: write.input })
      })
      if ('notify' in result) result.notify?.()
      return result.response
    } catch (error) {
      if (hasBookingConstraint(error, '23505', ['service_deposit_event_approval_key'])) {
        return bookingFailure('DEPOSIT_APPROVAL_CHANGED', 409)
      }
      if (hasBookingConstraint(error, '23505', ['service_deposit_event_transfer_key'])) {
        return bookingFailure('DEPOSIT_TRANSFER_ALREADY_USED', 409)
      }
      return depositRouteError(error)
    }
  }
}
