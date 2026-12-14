import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { appointments } from '@/lib/db/schema'
import { eq, and, isNull, notInArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { requireServiceCenterBusinessType } from '@/lib/appointments/guard'

// GET pending appointments for a vehicle (not yet converted to work order)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError

    // The module of the service center belongs to the auto service and to the
    // dealership: a company of another business type gets 404, so the route
    // does not disclose that it exists. The refusal comes after the refusals
    // of the person (403) and before the body of the request (400).
    const businessRefusal = requireServiceCenterBusinessType(session.user.businessType)
    if (businessRefusal) return businessRefusal

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: vehicleId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Get appointments that are not cancelled, not completed, and not yet linked to a work order
      // RLS scopes to tenant automatically
      const pendingAppointments = await db.query.appointments.findMany({
        where: and(
          eq(appointments.vehicleId, vehicleId),
          isNull(appointments.workOrderId),
          notInArray(appointments.status, ['cancelled', 'no_show', 'completed']),
          // Station 1.9b, disposition F: the appointments of the branches
          // outside the scope of the person are not read.
          branchFilter(scopeOf(session), appointments.branchId)
        ),
        with: {
          customer: true,
          serviceType: true,
        },
        orderBy: (appointments, { asc }) => [asc(appointments.scheduledDate), asc(appointments.scheduledTime)],
      })

      return NextResponse.json(pendingAppointments)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicles/[id]/appointments', error)
    return NextResponse.json({ error: 'Failed to fetch appointments' }, { status: 500 })
  }
}
