import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { dealershipInspections, vehicleInventory, warehouses } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateVehicleInspectionSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'

// The branch of a vehicle inspection is the branch of the stock location
// of its vehicle. An inspection without a vehicle belongs to no branch,
// so the answer is null and only a company-wide person may write the
// inspection.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function vehicleBranchId(db: any, vehicleInventoryId: string | null): Promise<string | null> {
  if (!vehicleInventoryId) return null

  const [vehicleWarehouse] = await db
    .select({ branchId: warehouses.branchId })
    .from(vehicleInventory)
    .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
    .where(eq(vehicleInventory.id, vehicleInventoryId))
    .limit(1)

  return vehicleWarehouse?.branchId ?? null
}

// GET single vehicle inspection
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

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition W (B1a): an inspection belongs to the
      // branch of the stock location of its vehicle. An inspection of
      // another branch (and an inspection without a vehicle) is answered
      // like an inspection that does not exist.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const conditions = [eq(dealershipInspections.id, id)]
      if (scoped) {
        conditions.push(
          inArray(
            dealershipInspections.id,
            db
              .select({ id: dealershipInspections.id })
              .from(dealershipInspections)
              .leftJoin(vehicleInventory, eq(dealershipInspections.vehicleInventoryId, vehicleInventory.id))
              .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
              .where(scoped)
          )
        )
      }

      const inspection = await db.query.dealershipInspections.findFirst({
        where: and(...conditions),
        with: {
          vehicleInventory: true,
          inspectedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      if (!inspection) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      return NextResponse.json(inspection)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-inspections/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle inspection' }, { status: 500 })
  }
}

// PUT update vehicle inspection
export async function PUT(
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

    const userId = await resolveUserIdRequired(session)
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateVehicleInspectionSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session, async (db) => {
      const existing = await db.query.dealershipInspections.findFirst({
        where: eq(dealershipInspections.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }

      // Station 1.9b, disposition W: the inspection belongs to the branch
      // of the stock location of its vehicle, so that branch has to be
      // inside the scope of the person before the write (B15). An
      // inspection without a vehicle belongs to no branch, so only a
      // company-wide person may change it.
      requireBranchAccess(scopeOf(session), await vehicleBranchId(db, existing.vehicleInventoryId))

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updateData: Record<string, any> = {
        updatedAt: new Date(),
      }

      if (body.type !== undefined) updateData.type = body.type
      if (body.inspectionDate !== undefined) updateData.inspectionDate = body.inspectionDate
      if (body.overallRating !== undefined) updateData.overallRating = body.overallRating
      if (body.checklist !== undefined) updateData.checklist = body.checklist
      if (body.photos !== undefined) updateData.photos = body.photos
      if (body.mileageAtInspection !== undefined) updateData.mileageAtInspection = body.mileageAtInspection ?? null
      if (body.notes !== undefined) updateData.notes = body.notes
      if (body.status !== undefined) updateData.status = body.status

      const [updated] = await db.update(dealershipInspections)
        .set(updateData)
        .where(eq(dealershipInspections.id, id))
        .returning()

      logAndBroadcast(session.user.tenantId, 'vehicle-inspection', 'updated', updated.id, {
        userId,
        entityName: `${updated.type} inspection`,
        description: `Updated ${updated.type} inspection`,
      })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/vehicle-inspections/[id]', error)
    return NextResponse.json({ error: 'Failed to update vehicle inspection' }, { status: 500 })
  }
}
