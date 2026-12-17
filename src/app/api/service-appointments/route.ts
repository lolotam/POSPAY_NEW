import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingAgendaQuerySchema, bookingCreateSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingRouteError, bookingWriteRouteError, bookingFailure, checkBookingDate, parseBookingQuery, parseBookingWrite } from '@/lib/appointments/booking/http'
import { readBookingAgenda } from '@/lib/appointments/booking/read'
import { createBooking, publishBooking } from '@/lib/appointments/booking/create'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const query = parseBookingQuery(request, bookingAgendaQuerySchema)
  if (!query.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    const failure = await checkBookingDate(session, query.data.day, true)
    if (failure) return failure
    return await withTenant(session, tx => readBookingAgenda(tx, session, scopeOf(session), query.data))
  } catch (error) {
    return bookingRouteError(error)
  }
}

export async function POST(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const write = await parseBookingWrite(request, bookingCreateSchema)
  if (write instanceof Response) return write
  try {
    const failure = await checkBookingDate(session, write.input.scheduledDate)
    if (failure) return failure
    const response = await withTenant(session, tx => createBooking(tx, session, scopeOf(session), write.key, write.input))
    if (response.ok && !response.headers.has('Idempotent-Replay')) {
      const { id } = await response.clone().json()
      publishBooking(session.user.tenantId, id, 'created', [write.input.branchId])
    }
    return response
  } catch (error) {
    return bookingWriteRouteError(error)
  }
}
