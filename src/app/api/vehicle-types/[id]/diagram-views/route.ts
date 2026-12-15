import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleTypes, vehicleTypeDiagramViews } from '@/lib/db/schema'
import { eq, and, or, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createDiagramViewSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { lockRowsNamingUrl } from '@/lib/files/reuse-lock'

// GET diagram views for a vehicle type
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify access to this vehicle type - allow system defaults (null tenantId) or tenant's own
      const vehicleType = await db.query.vehicleTypes.findFirst({
        where: and(
          eq(vehicleTypes.id, id),
          or(
            isNull(vehicleTypes.tenantId),
            eq(vehicleTypes.tenantId, session.user.tenantId)
          )
        ),
      })

      if (!vehicleType) {
        return NextResponse.json({ error: 'Vehicle type not found' }, { status: 404 })
      }

      const views = await db.query.vehicleTypeDiagramViews.findMany({
        where: eq(vehicleTypeDiagramViews.vehicleTypeId, id),
        orderBy: (views, { asc }) => [asc(views.sortOrder)],
      })

      return NextResponse.json(views)
    })
  } catch (error) {
    logError('api/vehicle-types/[id]/diagram-views', error)
    return NextResponse.json({ error: 'Failed to fetch diagram views' }, { status: 500 })
  }
}

// POST create new diagram view (only for tenant's own vehicle types)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageVehicleTypes')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'file')
    if (quotaError) return quotaError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, createDiagramViewSchema)
      if (!parsed.success) return parsed.response
      const { viewName, imageUrl, imageWidth, imageHeight, sortOrder } = parsed.data

      // Verify ownership - can only add to tenant's own vehicle types
      const vehicleType = await db.query.vehicleTypes.findFirst({
        where: and(
          eq(vehicleTypes.id, id),
          eq(vehicleTypes.tenantId, session.user.tenantId)
        ),
      })

      if (!vehicleType) {
        return NextResponse.json(
          { error: 'Vehicle type not found or cannot be modified' },
          { status: 404 }
        )
      }

      // Get current max sortOrder
      const existingViews = await db.query.vehicleTypeDiagramViews.findMany({
        where: and(
          eq(vehicleTypeDiagramViews.vehicleTypeId, id),
          eq(vehicleTypeDiagramViews.tenantId, session.user.tenantId)
        ),
      })
      const maxSortOrder = Math.max(...existingViews.map(v => v.sortOrder), -1)

      // The image of the view comes from the body, so it has to name an object
      // a row of this company stores, and every row that names it is locked
      // before the view is written: a release of that object waits for this
      // commit and its reference scan then keeps the object. An object of
      // another company, a URL no row names and an object whose row is being
      // released never reach a view of this company. No image at all (null or
      // "") is not a URL and stays allowed.
      let storedImageUrl: string | null = null
      if (imageUrl) {
        const proven = await lockRowsNamingUrl(db, session.user.tenantId, imageUrl)
        if (!proven) {
          return NextResponse.json(
            { error: 'The diagram image is not stored by this company. Upload the diagram again.', code: 'INVALID_IMAGE_URL' },
            { status: 400 },
          )
        }
        storedImageUrl = proven
      }

      const [newView] = await db.insert(vehicleTypeDiagramViews).values({
        tenantId: session.user.tenantId,
        vehicleTypeId: id,
        viewName,
        imageUrl: storedImageUrl,
        imageWidth: imageWidth ?? null,
        imageHeight: imageHeight ?? null,
        sortOrder: sortOrder ?? maxSortOrder + 1,
      }).returning()

      // Broadcast vehicle type update for diagram view change
      logAndBroadcast(session.user.tenantId, 'vehicle-type', 'updated', id)

      return NextResponse.json(newView)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicle-types/[id]/diagram-views', error)
    return NextResponse.json({ error: 'Failed to create diagram view' }, { status: 500 })
  }
}
