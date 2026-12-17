import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingRouteError, parseBookingQuery } from '@/lib/appointments/booking/http'
import { readBookingPosDraft } from '@/lib/appointments/booking/read'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'

const querySchema = z.strictObject({ branchId: bookingResourceIdSchema,
  expectedVersion: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(2147483647)) })

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  const id = bookingResourceIdSchema.safeParse((await params).id)
  const query = parseBookingQuery(request, querySchema)
  if (!id.success || !query.success) return bookingFailure('INVALID_INPUT', 400)
  try {
    return await withTenant(session, tx => readBookingPosDraft(tx, session, scopeOf(session), id.data,
      query.data.branchId, query.data.expectedVersion))
  } catch (error) { return bookingRouteError(error) }
}
