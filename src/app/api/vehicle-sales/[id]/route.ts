import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleSaleDetails, vehicleInventory, vehicleMakes, vehicleModels, sales, customers, financingOptions, warehouses } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateVehicleSaleDetailSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, scopeOf, visibleRow, warehouseBranchFilter } from '@/lib/branches/scope'
import { vehicleNameFields, vehicleListLabel } from '@/lib/dealership/vehicle-names'

export async function GET(
  _request: NextRequest,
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
      const scope = scopeOf(session)

      // Station 1.9b, Codex final review P0 #6: the inventory row joined here
      // carries the data of TODAY, and a vehicle may have moved to a stock
      // location of another branch since the sale. The join is filtered by
      // the branch of the stock location of the vehicle, so an out-of-scope
      // vehicle answers null fields instead of its current VIN, stock number
      // and condition.
      const inventoryScope = warehouseBranchFilter(scope, warehouses.branchId)
      const inventoryJoin = inventoryScope
        ? and(
            eq(vehicleSaleDetails.vehicleInventoryId, vehicleInventory.id),
            inArray(
              vehicleInventory.warehouseId,
              db.select({ id: warehouses.id }).from(warehouses).where(inventoryScope)
            )
          )
        : eq(vehicleSaleDetails.vehicleInventoryId, vehicleInventory.id)

      const result = await db
        .select({
          vehicleSale: vehicleSaleDetails,
          vehicleMakeName: vehicleMakes.name,
          vehicleModelName: vehicleModels.name,
          vehicleYear: vehicleInventory.year,
          vehicleVin: vehicleInventory.vin,
          vehicleStockNo: vehicleInventory.stockNo,
          vehicleColor: vehicleInventory.exteriorColor,
          vehicleTrim: vehicleInventory.trim,
          vehicleCondition: vehicleInventory.condition,
          saleInvoiceNo: sales.invoiceNo,
          saleTotal: sales.total,
          saleStatus: sales.status,
          saleBranchId: sales.branchId,
          saleDate: sales.createdAt,
          customerName: customers.name,
          customerPhone: customers.phone,
          customerEmail: customers.email,
          financingLenderName: financingOptions.lenderName,
        })
        .from(vehicleSaleDetails)
        .leftJoin(vehicleInventory, inventoryJoin)
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(sales, eq(vehicleSaleDetails.saleId, sales.id))
        .leftJoin(customers, eq(sales.customerId, customers.id))
        .leftJoin(financingOptions, eq(vehicleSaleDetails.financingOptionId, financingOptions.id))
        .where(eq(vehicleSaleDetails.id, id))

      if (!result.length) {
        return NextResponse.json({ error: 'Vehicle sale not found' }, { status: 404 })
      }

      const r = result[0]

      // Station 1.9b, disposition P: the vehicle sale detail is a child of the
      // sale, and the sale carries the branch. A vehicle sale of another
      // branch is answered like a vehicle sale that does not exist.
      if (!visibleRow(scope, { branchId: r.saleBranchId })) {
        return NextResponse.json({ error: 'Vehicle sale not found' }, { status: 404 })
      }
      return NextResponse.json({
        ...r.vehicleSale,
        // The names of the make and the model are joined columns, so every row
        // carries them twice: under makeName/modelName and under make/model.
        ...vehicleNameFields({
          makeName: r.vehicleMakeName,
          modelName: r.vehicleModelName,
        }),
        vehicleMake: r.vehicleMakeName,
        vehicleModel: r.vehicleModelName,
        vehicleYear: r.vehicleYear,
        vehicleVin: r.vehicleVin,
        vehicleStockNo: r.vehicleStockNo,
        vehicleName: vehicleListLabel({
          make: r.vehicleMakeName,
          model: r.vehicleModelName,
          year: r.vehicleYear,
          stockNo: r.vehicleStockNo,
        }),
        vehicleColor: r.vehicleColor,
        vehicleTrim: r.vehicleTrim,
        vehicleCondition: r.vehicleCondition,
        saleInvoiceNo: r.saleInvoiceNo,
        saleTotal: r.saleTotal,
        saleStatus: r.saleStatus,
        saleDate: r.saleDate,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        customerEmail: r.customerEmail,
        financingName: r.financingLenderName,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle sale' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateVehicleSaleDetailSchema)
    if (!parsed.success) return parsed.response
    const { deliveryDate, deliveryNotes, warrantyType, warrantyMonths, warrantyMileage, warrantyPrice, commissionAmount } = parsed.data

    return await withTenant(session!, async (db) => {
      const existing = await db.query.vehicleSaleDetails.findFirst({
        where: eq(vehicleSaleDetails.id, id),
        with: { sale: true },
      })

      if (!existing) {
        return NextResponse.json({ error: 'Vehicle sale not found' }, { status: 404 })
      }

      // Station 1.9b, disposition P: the write is on a child of the sale, so
      // the branch of the sale has to be inside the scope of the person
      // before the write (B15). A missing or hidden sale is refused.
      assertRowFoundInScope(scopeOf(session!), existing.sale)

      const updateData: Record<string, unknown> = { updatedAt: new Date() }

      if (deliveryDate !== undefined) updateData.deliveryDate = deliveryDate
      if (deliveryNotes !== undefined) updateData.deliveryNotes = deliveryNotes
      if (warrantyType !== undefined) updateData.warrantyType = warrantyType
      if (warrantyMonths !== undefined) updateData.warrantyMonths = warrantyMonths
      if (warrantyMileage !== undefined) updateData.warrantyMileage = warrantyMileage
      if (warrantyPrice !== undefined) updateData.warrantyPrice = warrantyPrice ? String(warrantyPrice) : null
      if (commissionAmount !== undefined) updateData.commissionAmount = commissionAmount ? String(commissionAmount) : null

      const [updated] = await db.update(vehicleSaleDetails)
        .set(updateData)
        .where(eq(vehicleSaleDetails.id, id))
        .returning()

      logAndBroadcast(session!.user.tenantId, 'vehicle-sale', 'updated', id)

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to update vehicle sale' }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'voidSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session!, async (db) => {
      const existing = await db.query.vehicleSaleDetails.findFirst({
        where: eq(vehicleSaleDetails.id, id),
        with: { sale: true },
      })

      if (!existing) {
        return NextResponse.json({ error: 'Vehicle sale not found' }, { status: 404 })
      }

      // Station 1.9b, disposition P: the write is on a child of the sale, so
      // the branch of the sale has to be inside the scope of the person
      // before the write (B15). A missing or hidden sale is refused.
      assertRowFoundInScope(scopeOf(session!), existing.sale)

      // Only allow deletion of draft/pending sales
      if (existing.sale && existing.sale.status === 'completed') {
        return NextResponse.json(
          { error: 'Cannot delete a completed vehicle sale. Use void instead.' },
          { status: 400 }
        )
      }

      await db.delete(vehicleSaleDetails).where(eq(vehicleSaleDetails.id, id))

      logAndBroadcast(session!.user.tenantId, 'vehicle-sale', 'deleted', id)

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to delete vehicle sale' }, { status: 500 })
  }
}
