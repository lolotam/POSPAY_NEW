import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleTypes } from '@/lib/db/schema'
import { eq, or, isNull, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { createVehicleTypeSchema } from '@/lib/validation/schemas/vehicles'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { dedupeVehicleTypes } from '@/lib/vehicles/vehicle-type-identity'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET all vehicle types (system defaults + tenant custom)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const includeInactive = searchParams.get('includeInactive') === 'true'

    // Execute with RLS tenant context
    return await withTenant(session, async (tenantDb) => {
      // Get both system defaults (tenantId is null) and tenant-specific types
      // Note: RLS allows null tenantId for system defaults, and tenant's own records
      let whereClause = or(
        isNull(vehicleTypes.tenantId),
        eq(vehicleTypes.tenantId, session.user.tenantId)
      )

      if (!includeInactive) {
        whereClause = and(
          whereClause,
          eq(vehicleTypes.isActive, true)
        )
      }

      const result = await tenantDb.query.vehicleTypes.findMany({
        where: whereClause,
        with: {
          diagramViews: {
            orderBy: (views, { asc }) => [asc(views.sortOrder)],
          },
        },
        orderBy: (types, { asc, desc }) => [desc(types.isSystemDefault), asc(types.name)],
      })

      // A company that seeded its own copy of the vehicle types owns two
      // rows for one type: the row of the system defaults and the row of the
      // company. The user sees one entry for them, and the entry carries the
      // name of the company.
      return NextResponse.json(dedupeVehicleTypes(result, session.user.tenantId))
    })
  } catch (error) {
    logError('api/vehicle-types', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle types' }, { status: 500 })
  }
}

// POST create new vehicle type (tenant-owned; system defaults are seeded by scripts/seed-system-defaults.ts)
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageVehicleTypes')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session, async (tenantDb) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before the body is read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, createVehicleTypeSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data

      const { name, bodyType, description, wheelCount } = body

      const [newType] = await tenantDb.insert(vehicleTypes).values({
        tenantId: session.user.tenantId,
        name,
        bodyType: bodyType as typeof vehicleTypes.bodyType.enumValues[number],
        description: description || null,
        wheelCount: wheelCount || 4,
        isSystemDefault: false,
        isActive: true,
      }).returning()

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'vehicle-type', 'created', newType.id)

      return NextResponse.json(newType)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicle-types', error)
    return NextResponse.json({ error: 'Failed to create vehicle type' }, { status: 500 })
  }
}
