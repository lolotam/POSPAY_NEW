import { eq } from 'drizzle-orm'
import { tenants } from '@/lib/db/schema'
import { authWithCompany } from '@/lib/auth'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { bookingFailure, bookingRouteError, bookingSuccess } from '@/lib/appointments/booking/http'
import { readBookingNavigation } from '@/lib/appointments/booking/read'

export async function GET(request: Request) {
  const session = await authWithCompany()
  if (!session) return bookingFailure('UNAUTHORIZED', 401)
  if (new URL(request.url).searchParams.size) return bookingFailure('INVALID_INPUT', 400)
  try {
    const canOpenServiceAppointments = await withTenant(session, async tx => {
      const [tenant] = await tx.select({ businessType: tenants.businessType }).from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
      if (tenant?.businessType !== 'salon') return false
      const branches = await readBookingNavigation(tx, session, scopeOf(session))
      return branches.length > 0
    })
    return bookingSuccess({ canOpenServiceAppointments })
  } catch (error) {
    return bookingRouteError(error)
  }
}
