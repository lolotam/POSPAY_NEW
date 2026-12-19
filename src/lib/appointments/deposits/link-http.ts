import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, parseBookingWrite } from '../booking/http'
import { depositRouteError } from './route-error'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { cancelDepositLinkSchema, controlDepositLink, createDepositLinkSchema, readDepositLink,
  sendDepositLinkSchema } from './payment-link'

type LinkParams = { params: Promise<{ id: string; attemptId?: string }> }

export function depositLinkRoute(action: 'read' | 'create' | 'cancel' | 'send') {
  return async (request: Request, { params }: LinkParams) => {
    const session = await authWithCompany()
    if (!session) return bookingFailure('UNAUTHORIZED', 401)
    const route = await params
    const id = bookingResourceIdSchema.safeParse(route.id)
    if (!id.success) return bookingFailure('NOT_FOUND', 404)
    try {
      if (action === 'read') return await withTenant(session, tx => readDepositLink(tx, session, scopeOf(session), id.data))
      if (action === 'create') {
        const write = await parseBookingWrite(request, createDepositLinkSchema)
        if (write instanceof Response) return write
        return await withTenant(session, tx => controlDepositLink(tx, session, scopeOf(session), id.data, write.key, {
          action, input: write.input,
        }))
      }
      const attemptId = bookingResourceIdSchema.safeParse(route.attemptId)
      if (!attemptId.success) return bookingFailure('NOT_FOUND', 404)
      if (action === 'cancel') {
        const write = await parseBookingWrite(request, cancelDepositLinkSchema)
        if (write instanceof Response) return write
        return await withTenant(session, tx => controlDepositLink(tx, session, scopeOf(session), id.data, write.key, {
          action, attemptId: attemptId.data, input: write.input,
        }))
      }
      const write = await parseBookingWrite(request, sendDepositLinkSchema)
      if (write instanceof Response) return write
      return await withTenant(session, tx => controlDepositLink(tx, session, scopeOf(session), id.data, write.key, {
        action, attemptId: attemptId.data, input: write.input,
      }))
    } catch (error) {
      return depositRouteError(error)
    }
  }
}
