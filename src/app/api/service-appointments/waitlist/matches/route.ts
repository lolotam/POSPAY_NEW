import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingWriteRouteError, parseBookingQuery } from '@/lib/appointments/booking/http'
import { matchWaitlist, waitlistMatchSchema, waitlistQuery, suggestReleasedWaitlist } from '@/lib/appointments/waitlist'
export async function GET(request: Request) {
  const session=await authWithCompany()
  if(!session)return bookingFailure('UNAUTHORIZED',401)
  if (!new URL(request.url).searchParams.has('staffUserId')) {
    const query = parseBookingQuery(request,waitlistQuery)
    if (!query.success) return bookingFailure('INVALID_INPUT',400)
    try { return await withTenant(session,tx=>suggestReleasedWaitlist(tx,session,scopeOf(session),query.data)) }
    catch(error){return bookingWriteRouteError(error)}
  }
  const input=parseBookingQuery(request,waitlistMatchSchema)
  if(!input.success)return bookingFailure('INVALID_INPUT',400)
  try{return await withTenant(session,tx=>matchWaitlist(tx,session,scopeOf(session),input.data))}
  catch(error){return bookingWriteRouteError(error)}
}
