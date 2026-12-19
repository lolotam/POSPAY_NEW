import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingFailure, parseBookingWrite } from '../booking/http'
import { depositRouteError } from './route-error'
import { mutateDepositRefund, refundConflict, refundConfirmation, refundReconciliation, refundSelection } from './refunds'

type Context = { params: Promise<{ id: string; refundId: string }> }

export function refundMutationRoute(action: 'selectRefund' | 'confirmRefund' | 'reconcileRefund') {
  return async (request: Request, { params }: Context) => {
    const session = await authWithCompany()
    if (!session) return bookingFailure('UNAUTHORIZED', 401)
    const resource = await params
    const id = bookingResourceIdSchema.safeParse(resource.id)
    const refund = bookingResourceIdSchema.safeParse(resource.refundId)
    if (!id.success || !refund.success) return bookingFailure('NOT_FOUND', 404)
    try {
      const result = await withTenant(session, async tx => {
        const scope = scopeOf(session)
        if (action === 'selectRefund') {
          const body = await parseBookingWrite(request, refundSelection)
          return body instanceof Response ? { response: body } : mutateDepositRefund(tx, session, scope, id.data, refund.data,
            body.key, { action, input: body.input })
        }
        if (action === 'confirmRefund') {
          const body = await parseBookingWrite(request, refundConfirmation)
          return body instanceof Response ? { response: body } : mutateDepositRefund(tx, session, scope, id.data, refund.data,
            body.key, { action, input: body.input })
        }
        const body = await parseBookingWrite(request, refundReconciliation)
        return body instanceof Response ? { response: body } : mutateDepositRefund(tx, session, scope, id.data, refund.data,
          body.key, { action, input: body.input })
      })
      if ('publish' in result) result.publish?.()
      return result.response
    } catch (error) {
      return refundConflict(error) ?? depositRouteError(error)
    }
  }
}
