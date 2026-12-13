import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleWarranties, vehicleInventory, vehicleMakes, vehicleModels, warehouses } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateVehicleWarrantySchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { vehicleNameFields, vehicleListLabel } from '@/lib/dealership/vehicle-names'

// GET single vehicle warranty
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
      // Station 1.9b, disposition W (B1a): the warranty belongs to the branch
      // of the stock location of its vehicle. A warranty of another branch
      // (and a warranty of a vehicle without a stock location) is answered
      // like a warranty that does not exist.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const result = await db
        .select({
          warranty: vehicleWarranties,
          vehicleMakeName: vehicleMakes.name,
          vehicleModelName: vehicleModels.name,
          vehicleYear: vehicleInventory.year,
          vehicleVin: vehicleInventory.vin,
          vehicleStockNo: vehicleInventory.stockNo,
        })
        .from(vehicleWarranties)
        .leftJoin(vehicleInventory, eq(vehicleWarranties.vehicleInventoryId, vehicleInventory.id))
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(and(eq(vehicleWarranties.id, id), scoped))
        .limit(1)

      if (result.length === 0) {
        return NextResponse.json({ error: 'Warranty not found' }, { status: 404 })
      }

      const data = {
        ...result[0].warranty,
        // The names of the make and the model are joined columns, so every row
        // carries them twice: under makeName/modelName and under make/model.
        ...vehicleNameFields({
          makeName: result[0].vehicleMakeName,
          modelName: result[0].vehicleModelName,
        }),
        vehicleMake: result[0].vehicleMakeName,
        vehicleModel: result[0].vehicleModelName,
        vehicleYear: result[0].vehicleYear,
        vehicleVin: result[0].vehicleVin,
        vehicleStockNo: result[0].vehicleStockNo,
        vehicleName: vehicleListLabel({
          make: result[0].vehicleMakeName,
          model: result[0].vehicleModelName,
          year: result[0].vehicleYear,
          stockNo: result[0].vehicleStockNo,
        }),
      }

      return NextResponse.json(data)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-warranties/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch warranty' }, { status: 500 })
  }
}

// PUT update vehicle warranty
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

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateVehicleWarrantySchema)
    if (!parsed.success) return parsed.response
    const {
      warrantyType, provider, policyNumber,
      startDate, endDate, mileageLimit,
      coverageDetails, price,
      status, isActive,
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Use transaction with FOR UPDATE to prevent race conditions
      const result = await db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(vehicleWarranties)
          .where(eq(vehicleWarranties.id, id))
          .for('update')

        if (!current) {
          throw new Error('NOT_FOUND')
        }

        // Station 1.9b, disposition W: the warranty belongs to the branch of
        // the stock location of its vehicle, so that branch has to be inside
        // the scope of the person before the write (B15). A vehicle without a
        // stock location belongs to no branch, so only a company-wide person
        // may change the warranty.
        const [vehicleWarehouse] = await tx
          .select({ branchId: warehouses.branchId })
          .from(vehicleInventory)
          .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
          .where(eq(vehicleInventory.id, current.vehicleInventoryId))
          .limit(1)
        requireBranchAccess(scopeOf(session), vehicleWarehouse?.branchId ?? null)

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        if (warrantyType !== undefined) updateData.warrantyType = warrantyType
        if (provider !== undefined) updateData.provider = provider || null
        if (policyNumber !== undefined) updateData.policyNumber = policyNumber || null
        if (startDate !== undefined) updateData.startDate = startDate || null
        if (endDate !== undefined) updateData.endDate = endDate || null
        if (mileageLimit !== undefined) updateData.mileageLimit = mileageLimit ?? null
        if (coverageDetails !== undefined) updateData.coverageDetails = coverageDetails || null
        if (price !== undefined) updateData.price = price != null ? String(price) : null
        if (status !== undefined) updateData.status = status
        if (isActive !== undefined) updateData.isActive = isActive

        const [updated] = await tx.update(vehicleWarranties)
          .set(updateData)
          .where(eq(vehicleWarranties.id, id))
          .returning()

        return updated
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'vehicle-warranty', 'updated', id)

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-warranties/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Warranty not found' }, { status: 404 })
    }

    return NextResponse.json({ error: 'Failed to update warranty' }, { status: 500 })
  }
}

// DELETE vehicle warranty
export async function DELETE(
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

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition W: the warranty belongs to the branch of the
      // stock location of its vehicle, so that branch has to be inside the
      // scope of the person before the write (B15).
      const [current] = await db
        .select({ vehicleInventoryId: vehicleWarranties.vehicleInventoryId })
        .from(vehicleWarranties)
        .where(eq(vehicleWarranties.id, id))
        .limit(1)

      if (!current) {
        return NextResponse.json({ error: 'Warranty not found' }, { status: 404 })
      }

      const [vehicleWarehouse] = await db
        .select({ branchId: warehouses.branchId })
        .from(vehicleInventory)
        .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(eq(vehicleInventory.id, current.vehicleInventoryId))
        .limit(1)
      requireBranchAccess(scopeOf(session), vehicleWarehouse?.branchId ?? null)

      const [deleted] = await db.delete(vehicleWarranties)
        .where(eq(vehicleWarranties.id, id))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Warranty not found' }, { status: 404 })
      }

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'vehicle-warranty', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-warranties/[id]', error)
    return NextResponse.json({ error: 'Failed to delete warranty' }, { status: 500 })
  }
}
