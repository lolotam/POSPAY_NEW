import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingWriteRouteError, parseBookingWrite } from '@/lib/appointments/booking/http'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { messageWaitlist, waitlistMessageSchema } from '@/lib/appointments/waitlist'
export async function POST(request:Request,{params}:{params:Promise<{entryId:string}>}){
  const session=await authWithCompany()
  if(!session)return bookingFailure('UNAUTHORIZED',401)
  const id=bookingResourceIdSchema.safeParse((await params).entryId)
  if(!id.success)return bookingFailure('INVALID_INPUT',400)
  const input=await parseBookingWrite(request,waitlistMessageSchema)
  if(input instanceof Response)return input
  try{return await withTenant(session,tx=>messageWaitlist(tx,session,scopeOf(session),id.data,input.key,input.input))}
  catch(error){return bookingWriteRouteError(error)}
}
