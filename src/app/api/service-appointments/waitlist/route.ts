import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingWriteRouteError, parseBookingQuery, parseBookingWrite } from '@/lib/appointments/booking/http'
import { joinWaitlist, listWaitlist, withdrawWaitlist, waitlistJoinSchema, waitlistQuery, waitlistWithdrawSchema } from '@/lib/appointments/waitlist'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED',401)
  const input = parseBookingQuery(request,waitlistQuery)
  if (!input.success) return bookingFailure('INVALID_INPUT',400)
  try { return await withTenant(session,tx=>listWaitlist(tx,session,scopeOf(session),input.data)) }
  catch(error){return bookingWriteRouteError(error)}
}
export async function POST(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED',401)
  const input=await parseBookingWrite(request,waitlistJoinSchema)
  if(input instanceof Response)return input
  try{return await withTenant(session,tx=>joinWaitlist(tx,session,scopeOf(session),input.key,input.input))}
  catch(error){return bookingWriteRouteError(error)}
}
export async function PUT(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED',401)
  const input=await parseBookingWrite(request,waitlistWithdrawSchema)
  if(input instanceof Response)return input
  try{return await withTenant(session,tx=>withdrawWaitlist(tx,session,scopeOf(session),input.key,input.input))}
  catch(error){return bookingWriteRouteError(error)}
}
