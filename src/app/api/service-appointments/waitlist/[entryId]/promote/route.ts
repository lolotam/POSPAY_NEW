import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingWriteRouteError, parseBookingWrite } from '@/lib/appointments/booking/http'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { promoteWaitlist, waitlistPromoteSchema } from '@/lib/appointments/waitlist'
import { publishBooking } from '@/lib/appointments/booking/create'
export async function POST(request:Request,{params}:{params:Promise<{entryId:string}>}){
  const session=await authWithCompany()
  if(!session)return bookingFailure('UNAUTHORIZED',401)
  const id=bookingResourceIdSchema.safeParse((await params).entryId)
  if(!id.success)return bookingFailure('INVALID_INPUT',400)
  const input=await parseBookingWrite(request,waitlistPromoteSchema)
  if(input instanceof Response)return input
  try {
    const response = await withTenant(session,tx=>promoteWaitlist(tx,session,scopeOf(session),id.data,input.key,input.input))
    if (response.ok && !response.headers.has('Idempotent-Replay')) {
      const { appointmentId } = await response.clone().json()
      publishBooking(session.user.tenantId, appointmentId, 'created', [input.input.booking.branchId])
    }
    return response
  }
  catch(error){return bookingWriteRouteError(error)}
}
