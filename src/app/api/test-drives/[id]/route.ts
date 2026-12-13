import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { testDrives, vehicleInventory, vehicleMakes, vehicleModels, customers, users, warehouses } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateTestDriveSchema } from '@/lib/validation/schemas/dealership'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { vehicleNameFields, vehicleListLabel } from '@/lib/dealership/vehicle-names'
import { resolveSalespersonId } from '@/lib/dealership/salesperson'

// The branch of a test drive is the branch of the stock location of its
// vehicle. A vehicle without a stock location belongs to no branch, so the
// answer is null and only a company-wide person may write the test drive.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function vehicleBranchId(db: any, vehicleInventoryId: string): Promise<string | null> {
  const [vehicleWarehouse] = await db
    .select({ branchId: warehouses.branchId })
    .from(vehicleInventory)
    .innerJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
    .where(eq(vehicleInventory.id, vehicleInventoryId))
    .limit(1)

  return vehicleWarehouse?.branchId ?? null
}

// GET single test drive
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
      // Station 1.9b, disposition W (B1a): the test drive belongs to the branch
      // of the stock location of its vehicle. A test drive of another branch
      // (and a test drive of a vehicle without a stock location) is answered
      // like a test drive that does not exist.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const result = await db
        .select({
          testDrive: testDrives,
          vehicleMakeName: vehicleMakes.name,
          vehicleModelName: vehicleModels.name,
          vehicleYear: vehicleInventory.year,
          vehicleStockNo: vehicleInventory.stockNo,
          vehicleVin: vehicleInventory.vin,
          customerName: customers.name,
          customerPhone: customers.phone,
          customerEmail: customers.email,
          salespersonName: users.fullName,
        })
        .from(testDrives)
        .leftJoin(vehicleInventory, eq(testDrives.vehicleInventoryId, vehicleInventory.id))
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(customers, eq(testDrives.customerId, customers.id))
        .leftJoin(users, eq(testDrives.salespersonId, users.id))
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(and(eq(testDrives.id, id), scoped))
        .limit(1)

      if (result.length === 0) {
        return NextResponse.json({ error: 'Test drive not found' }, { status: 404 })
      }

      const data = {
        ...result[0].testDrive,
        // The names of the make and the model are joined columns, so every row
        // carries them twice: under makeName/modelName and under make/model.
        ...vehicleNameFields({
          makeName: result[0].vehicleMakeName,
          modelName: result[0].vehicleModelName,
        }),
        vehicleMake: result[0].vehicleMakeName,
        vehicleModel: result[0].vehicleModelName,
        vehicleYear: result[0].vehicleYear,
        vehicleStockNo: result[0].vehicleStockNo,
        vehicleVin: result[0].vehicleVin,
        vehicleName: vehicleListLabel({
          make: result[0].vehicleMakeName,
          model: result[0].vehicleModelName,
          year: result[0].vehicleYear,
          stockNo: result[0].vehicleStockNo,
        }),
        // The name of the salesperson is joined from the staff of the company.
        salesperson: result[0].salespersonName ?? null,
        salespersonName: result[0].salespersonName ?? null,
        customerName: result[0].customerName || result[0].testDrive.customerName,
        customerPhone: result[0].customerPhone || result[0].testDrive.customerPhone,
        customerEmail: result[0].customerEmail || result[0].testDrive.customerEmail,
      }

      return NextResponse.json(data)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/test-drives/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch test drive' }, { status: 500 })
  }
}

// PUT update test drive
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
    const parsed = await validateBody(request, updateTestDriveSchema)
    if (!parsed.success) return parsed.response
    const {
      vehicleInventoryId, customerId, salespersonId, salesperson,
      scheduledDate, scheduledTime, durationMinutes,
      customerName, customerPhone, customerEmail,
      status, notes, feedback, cancellationReason,
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Use transaction with FOR UPDATE to prevent race conditions
      const result = await db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(testDrives)
          .where(eq(testDrives.id, id))
          .for('update')

        if (!current) {
          throw new Error('NOT_FOUND')
        }

        // Station 1.9b, disposition W: the test drive belongs to the branch
        // of the stock location of its vehicle, so that branch has to be
        // inside the scope of the person before the write (B15). A vehicle
        // without a stock location belongs to no branch, so only a
        // company-wide person may change the test drive. The request may
        // move the test drive to another vehicle, so the branch of the new
        // vehicle is checked as well.
        requireBranchAccess(scopeOf(session), await vehicleBranchId(tx, current.vehicleInventoryId))
        if (vehicleInventoryId !== undefined && vehicleInventoryId !== current.vehicleInventoryId) {
          requireBranchAccess(scopeOf(session), await vehicleBranchId(tx, vehicleInventoryId))
        }

        // The name of the salesperson is matched against the staff of the
        // company: the row stores the id of the person, and the screens read the
        // name that is joined from the staff. A name that belongs to nobody
        // leaves the salesperson of the test drive as it is.
        const typedSalespersonId =
          salesperson !== undefined
            ? await resolveSalespersonId(tx, session.user.tenantId, salesperson)
            : null

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        if (vehicleInventoryId !== undefined) updateData.vehicleInventoryId = vehicleInventoryId
        if (customerId !== undefined) updateData.customerId = customerId || null
        if (salespersonId !== undefined) updateData.salespersonId = salespersonId
        else if (typedSalespersonId) updateData.salespersonId = typedSalespersonId
        if (scheduledDate !== undefined) updateData.scheduledDate = scheduledDate
        if (scheduledTime !== undefined) updateData.scheduledTime = scheduledTime
        if (durationMinutes !== undefined) updateData.durationMinutes = durationMinutes ?? null
        if (customerName !== undefined) updateData.customerName = customerName || null
        if (customerPhone !== undefined) updateData.customerPhone = customerPhone || null
        if (customerEmail !== undefined) updateData.customerEmail = customerEmail || null
        if (notes !== undefined) updateData.notes = notes || null
        if (feedback !== undefined) updateData.feedback = feedback || null

        if (status !== undefined) {
          updateData.status = status
          if (status === 'cancelled') {
            updateData.cancellationReason = cancellationReason || null
            updateData.cancelledAt = new Date()
          }
        }

        const [updated] = await tx.update(testDrives)
          .set(updateData)
          .where(eq(testDrives.id, id))
          .returning()

        return updated
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'test-drive', 'updated', id)

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/test-drives/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Test drive not found' }, { status: 404 })
    }

    return NextResponse.json({ error: 'Failed to update test drive' }, { status: 500 })
  }
}

// DELETE test drive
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
      const [current] = await db
        .select({ vehicleInventoryId: testDrives.vehicleInventoryId })
        .from(testDrives)
        .where(eq(testDrives.id, id))
        .limit(1)

      if (!current) {
        return NextResponse.json({ error: 'Test drive not found' }, { status: 404 })
      }

      // Station 1.9b, disposition W: the test drive belongs to the branch of
      // the stock location of its vehicle, so that branch has to be inside
      // the scope of the person before the write (B15).
      requireBranchAccess(scopeOf(session), await vehicleBranchId(db, current.vehicleInventoryId))

      const [deleted] = await db.delete(testDrives)
        .where(eq(testDrives.id, id))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Test drive not found' }, { status: 404 })
      }

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'test-drive', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/test-drives/[id]', error)
    return NextResponse.json({ error: 'Failed to delete test drive' }, { status: 500 })
  }
}
