import { NextRequest, NextResponse } from 'next/server'
import { auth, authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { db, withTenant } from '@/lib/db'
import { vehicleMakes } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { createVehicleMakeSchema } from '@/lib/validation/schemas/vehicles'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

const SHARED_DATA_FORBIDDEN = 'Vehicle makes and models are shared reference data and can only be changed by a platform administrator'

// GET all vehicle makes
export async function GET() {
  try {
    const session = await auth()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const result = await db.query.vehicleMakes.findMany({
      where: eq(vehicleMakes.isActive, true),
      orderBy: (vehicleMakes, { asc }) => [asc(vehicleMakes.name)],
    })

    return NextResponse.json(result)
  } catch (error) {
    logError('api/vehicle-makes', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle makes' }, { status: 500 })
  }
}

// POST create new vehicle make
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3). The reference
    // data is shared by every company, so it carries no branch at all.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    if (!session.user.isSuperAdmin) {
      return NextResponse.json({ error: SHARED_DATA_FORBIDDEN }, { status: 403 })
    }
    const permError = requirePermission(session, 'manageVehicleTypes')
    if (permError) return permError
    if (session.user.tenantId) {
      const quotaError = await requireQuota(session.user.tenantId, 'standard')
      if (quotaError) return quotaError
    }

    const parsed = await validateBody(request, createVehicleMakeSchema)
    if (!parsed.success) return parsed.response
    const { name, country } = parsed.data

    // Check if make already exists
    const existing = await db.query.vehicleMakes.findFirst({
      where: eq(vehicleMakes.name, name),
    })

    if (existing) {
      return NextResponse.json({ error: 'Make already exists' }, { status: 400 })
    }

    const [newMake] = await db.insert(vehicleMakes).values({
      name,
      country: country || null,
      isActive: true,
    }).returning()

    if (session.user.tenantId) {
      logAndBroadcast(session.user.tenantId, 'vehicle-make', 'created', newMake.id, { userId: session.user.id, entityName: newMake.name })
    }
    return NextResponse.json(newMake)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicle-makes', error)
    return NextResponse.json({ error: 'Failed to create vehicle make' }, { status: 500 })
  }
}
