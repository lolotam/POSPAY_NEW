import { refundMutationRoute } from '@/lib/appointments/deposits/refund-http'
import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { bookingFailure, bookingRouteError } from '@/lib/appointments/booking/http'
import { readRefundDestination } from '@/lib/appointments/deposits/refunds'
import { withTenant } from '@/lib/db'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

export const POST = refundMutationRoute('selectRefund')

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; refundId: string }> }) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const { id, refundId } = await params
  const appointment = bookingResourceIdSchema.safeParse(id)
  const refund = bookingResourceIdSchema.safeParse(refundId)
  if (!appointment.success || !refund.success) return bookingFailure('NOT_FOUND', 404)
  try {
    return await withTenant(session, tx => readRefundDestination(tx, session, scopeOf(session), appointment.data, refund.data))
  } catch (error) {
    return bookingRouteError(error)
  }
}
