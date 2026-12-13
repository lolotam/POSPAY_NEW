import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { tradeInVehicles, vehicleInventory, vehicleMakes, vehicleModels, warehouses } from '@/lib/db/schema'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateTradeInSchema } from '@/lib/validation/schemas/dealership'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'

// GET single trade-in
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
      // Station 1.9b, disposition W (B1a): a trade-in belongs to the branch of
      // the stock location of the vehicle it was added to the inventory of. A
      // trade-in of another branch (and a trade-in that was not added to the
      // inventory) is answered like a trade-in that does not exist.
      const conditions = [eq(tradeInVehicles.id, id)]
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) {
        conditions.push(
          inArray(
            tradeInVehicles.id,
            db
              .select({ id: tradeInVehicles.id })
              .from(tradeInVehicles)
              .leftJoin(vehicleInventory, eq(tradeInVehicles.addedToInventoryId, vehicleInventory.id))
              .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
              .where(scoped)
          )
        )
      }

      const tradeIn = await db.query.tradeInVehicles.findFirst({
        where: and(...conditions),
      })

      if (!tradeIn) {
        return NextResponse.json({ error: 'Trade-in not found' }, { status: 404 })
      }

      return NextResponse.json(tradeIn)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/trade-ins/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch trade-in' }, { status: 500 })
  }
}

// PUT update trade-in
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
    const parsed = await validateBody(request, updateTradeInSchema)
    if (!parsed.success) return parsed.response
    const {
      saleId, make, model, year, vin, mileage,
      condition, color, appraisalValue, tradeInAllowance,
      conditionNotes, appraisedBy,
      status,
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Use transaction for status changes that create inventory records
      const result = await db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(tradeInVehicles)
          .where(eq(tradeInVehicles.id, id))
          .for('update')

        if (!current) {
          throw new Error('NOT_FOUND')
        }

        // Station 1.9b, disposition W: a trade-in belongs to the branch of the
        // stock location of the vehicle it was added to the inventory of, so
        // that branch has to be inside the scope of the person before the
        // write (B15). A trade-in without a vehicle belongs to no branch, so
        // only a company-wide person may change it.
        const [vehicleWarehouse] = current.addedToInventoryId
          ? await tx
              .select({ branchId: warehouses.branchId })
              .from(vehicleInventory)
              .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
              .where(eq(vehicleInventory.id, current.addedToInventoryId))
              .limit(1)
          : []
        requireBranchAccess(scopeOf(session), vehicleWarehouse?.branchId ?? null)

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        if (saleId !== undefined) updateData.saleId = saleId || null
        if (make !== undefined) updateData.make = make || null
        if (model !== undefined) updateData.model = model || null
        if (year !== undefined) updateData.year = year
        if (vin !== undefined) updateData.vin = vin ? vin.trim().toUpperCase() : null
        if (mileage !== undefined) updateData.mileage = mileage ?? null
        if (condition !== undefined) updateData.condition = condition || null
        if (color !== undefined) updateData.color = color || null
        if (appraisalValue !== undefined) updateData.appraisalValue = appraisalValue != null ? String(appraisalValue) : null
        if (tradeInAllowance !== undefined) updateData.tradeInAllowance = tradeInAllowance != null ? String(tradeInAllowance) : null
        if (conditionNotes !== undefined) updateData.conditionNotes = conditionNotes || null
        if (appraisedBy !== undefined) updateData.appraisedBy = appraisedBy

        if (status !== undefined) {
          updateData.status = status

          // When trade-in is accepted and added to inventory, create a vehicleInventory record
          if (status === 'added_to_inventory' && !current.addedToInventoryId) {
            const tradeInMake = make ?? current.make
            const tradeInModel = model ?? current.model
            const catalogMatches = tradeInMake && tradeInModel
              ? await tx
                  .select({ makeId: vehicleMakes.id, modelId: vehicleModels.id })
                  .from(vehicleMakes)
                  .innerJoin(vehicleModels, eq(vehicleModels.makeId, vehicleMakes.id))
                  .where(and(
                    sql`lower(${vehicleMakes.name}) = lower(${tradeInMake.trim()})`,
                    sql`lower(${vehicleModels.name}) = lower(${tradeInModel.trim()})`,
                  ))
                  .limit(2)
              : []
            if (catalogMatches.length !== 1) {
              return NextResponse.json({
                error: `Make/model not found in the catalog: ${tradeInMake ?? ''} / ${tradeInModel ?? ''}`,
              }, { status: 400 })
            }

            const tradeInVin = vin ? vin.trim().toUpperCase() : current.vin
            const tradeInYear = year ?? current.year
            const tradeInMileage = mileage ?? current.mileage
            const tradeInColor = color || current.color
            const tradeInCondition = condition || current.condition || 'used'

            // Use tradeInAllowance or appraisalValue as purchase price
            const purchasePrice = tradeInAllowance
              ? String(tradeInAllowance)
              : (appraisalValue ? String(appraisalValue) : (current.tradeInAllowance || current.appraisalValue || null))

            const [newInventory] = await tx.insert(vehicleInventory).values({
              tenantId: session.user.tenantId,
              ...catalogMatches[0],
              vin: tradeInVin || null,
              year: tradeInYear,
              condition: tradeInCondition,
              status: 'available',
              mileage: tradeInMileage || null,
              exteriorColor: tradeInColor || null,
              purchasePrice,
              description: `Trade-in vehicle. Trade-in ID: ${id}`,
              isActive: true,
              createdBy: session.user.id,
            }).returning()

            // Store reference to the created inventory record
            updateData.addedToInventoryId = newInventory.id

            // Broadcast inventory change
            logAndBroadcast(session.user.tenantId, 'vehicle-inventory', 'created', newInventory.id)
          }
        }

        const [updated] = await tx.update(tradeInVehicles)
          .set(updateData)
          .where(eq(tradeInVehicles.id, id))
          .returning()

        return updated
      })

      if (result instanceof NextResponse) return result

      // Broadcast the trade-in change to connected clients
      logAndBroadcast(session.user.tenantId, 'trade-in', 'updated', id)

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/trade-ins/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Trade-in not found' }, { status: 404 })
    }

    return NextResponse.json({ error: 'Failed to update trade-in' }, { status: 500 })
  }
}

// DELETE trade-in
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
      // Check if trade-in has been added to inventory
      const tradeIn = await db.query.tradeInVehicles.findFirst({
        where: eq(tradeInVehicles.id, id),
      })

      if (!tradeIn) {
        return NextResponse.json({ error: 'Trade-in not found' }, { status: 404 })
      }

      // Station 1.9b, disposition W: a trade-in belongs to the branch of the
      // stock location of the vehicle it was added to the inventory of, so
      // that branch has to be inside the scope of the person before the
      // write (B15). A trade-in without a vehicle belongs to no branch, so
      // only a company-wide person may delete it.
      const [vehicleWarehouse] = tradeIn.addedToInventoryId
        ? await db
            .select({ branchId: warehouses.branchId })
            .from(vehicleInventory)
            .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
            .where(eq(vehicleInventory.id, tradeIn.addedToInventoryId))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), vehicleWarehouse?.branchId ?? null)

      if (tradeIn.status === 'added_to_inventory') {
        return NextResponse.json({
          error: 'Cannot delete trade-in that has been added to inventory',
        }, { status: 400 })
      }

      const [deleted] = await db.delete(tradeInVehicles)
        .where(eq(tradeInVehicles.id, id))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Trade-in not found' }, { status: 404 })
      }

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'trade-in', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/trade-ins/[id]', error)
    return NextResponse.json({ error: 'Failed to delete trade-in' }, { status: 500 })
  }
}
