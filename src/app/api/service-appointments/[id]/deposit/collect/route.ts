import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, parseBookingWrite } from '@/lib/appointments/booking/http'
import { depositRouteError } from '@/lib/appointments/deposits/route-error'
import { collectDeposit, collectionConflict, depositCollectionSchema } from '@/lib/appointments/deposits/collection'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const id = bookingResourceIdSchema.safeParse((await params).id)
  if (!id.success) return bookingFailure('NOT_FOUND', 404)
  const write = await parseBookingWrite(request, depositCollectionSchema)
  if (write instanceof Response) return write
  try {
    const result = await withTenant(session, tx => collectDeposit(tx, session, scopeOf(session), id.data, write.key, write.input))
    result.publish?.()
    return result.response
  } catch (error) {
    return collectionConflict(error) ?? depositRouteError(error)
  }
}
