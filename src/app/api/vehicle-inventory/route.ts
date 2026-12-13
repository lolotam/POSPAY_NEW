import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleInventory, vehicleMakes, vehicleModels, warehouses } from '@/lib/db/schema'
import { eq, and, or, ilike, desc, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { vehicleInventoryListSchema, createVehicleInventorySchema } from '@/lib/validation/schemas/vehicles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { vehicleNameFields } from '@/lib/dealership/vehicle-names'
import { nextCounterNumber } from '@/lib/db/document-number'
import { lockVehicleStockNumbers, stockNumberExists } from '@/lib/dealership/stock-number'

// GET all vehicle inventory for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, vehicleInventoryListSchema)
    if (!parsed.success) return parsed.response
    const { search, status, condition, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where clause (tenantId filter handled by RLS)
      const conditions = []

      // Station 1.9b, disposition W (B1a): a vehicle belongs to the branch of
      // its stock location. A vehicle without a stock location belongs to no
      // branch, so only a company-wide person sees it. The count and the rows
      // carry the same filter (B10).
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) conditions.push(scoped)

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(vehicleInventory.stockNo, `%${escaped}%`),
            ilike(vehicleInventory.vin, `%${escaped}%`),
            ilike(vehicleInventory.trim, `%${escaped}%`),
            ilike(vehicleInventory.exteriorColor, `%${escaped}%`),
            ilike(vehicleInventory.location, `%${escaped}%`)
          )
        )
      }
      if (status) {
        conditions.push(eq(vehicleInventory.status, status))
      }
      if (condition) {
        conditions.push(eq(vehicleInventory.condition, condition))
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(vehicleInventory)
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      // Get vehicle inventory with make/model info
      const result = await db
        .select({
          vehicle: vehicleInventory,
          makeName: vehicleMakes.name,
          modelName: vehicleModels.name,
        })
        .from(vehicleInventory)
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(desc(vehicleInventory.createdAt))
        .limit(limit)
        .offset(offset ?? 0)

      // The names of the make and the model are joined columns, so every row
      // carries them twice: under makeName/modelName and under make/model.
      const data = result.map(r => ({
        ...r.vehicle,
        ...vehicleNameFields({ makeName: r.makeName, modelName: r.modelName }),
      }))

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(data)
      }

      return NextResponse.json({
        data,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-inventory', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle inventory' }, { status: 500 })
  }
}

// POST create new vehicle inventory record
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageItems')
    if (permError) return permError
    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createVehicleInventorySchema)
    if (!parsed.success) return parsed.response
    const {
      stockNo, vin, makeId, modelId, year, trim,
      condition, status: vehicleStatus, mileage, exteriorColor, interiorColor,
      transmission, fuelType, engineType, drivetrain, bodyType,
      purchasePrice, askingPrice, minimumPrice,
      warehouseId, location, description, features, photos,
      purchasedFrom, purchaseDate,
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Check for duplicate VIN within tenant (RLS scopes the query)
      if (vin) {
        const existingVin = await db.query.vehicleInventory.findFirst({
          where: eq(vehicleInventory.vin, vin.trim().toUpperCase()),
        })
        if (existingVin) {
          return NextResponse.json({ error: 'A vehicle with this VIN already exists' }, { status: 400 })
        }
      }

      // Station 1.9b, disposition W: the vehicle belongs to the branch of
      // its stock location, so that branch has to be inside the scope of the
      // person. A vehicle without a stock location belongs to no branch, so
      // only a company-wide person may create it. The check runs before the
      // first write of this handler (B15).
      const [vehicleWarehouse] = warehouseId
        ? await db
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(eq(warehouses.id, warehouseId))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session!), vehicleWarehouse?.branchId ?? null)

      const tenantId = session!.user.tenantId
      await lockVehicleStockNumbers(db, tenantId)
      let finalStockNo = stockNo
      if (finalStockNo) {
        if (await stockNumberExists(db, tenantId, finalStockNo)) {
          return NextResponse.json({ error: 'A vehicle with this stock number already exists' }, { status: 400 })
        }
      } else {
        for (let attempt = 0; attempt < 100; attempt++) {
          const candidate = await nextCounterNumber(db, tenantId, 'STK')
          if (!(await stockNumberExists(db, tenantId, candidate))) {
            finalStockNo = candidate
            break
          }
        }
        if (!finalStockNo) {
          return NextResponse.json({ error: 'Could not allocate an unused stock number' }, { status: 409 })
        }
      }

      const [newVehicle] = await db.insert(vehicleInventory).values({
        tenantId: session!.user.tenantId,
        stockNo: finalStockNo,
        vin: vin ? vin.trim().toUpperCase() : null,
        makeId: makeId || null,
        modelId: modelId || null,
        year,
        trim: trim || null,
        condition,
        status: vehicleStatus,
        mileage: mileage ?? null,
        exteriorColor: exteriorColor || null,
        interiorColor: interiorColor || null,
        transmission: transmission || null,
        fuelType: fuelType || null,
        engineType: engineType || null,
        drivetrain: drivetrain || null,
        bodyType: bodyType || null,
        purchasePrice: purchasePrice != null ? String(purchasePrice) : null,
        askingPrice: askingPrice != null ? String(askingPrice) : null,
        minimumPrice: minimumPrice != null ? String(minimumPrice) : null,
        warehouseId: warehouseId || null,
        location: location || null,
        description: description || null,
        features,
        photos,
        purchasedFrom: purchasedFrom || null,
        purchaseDate: purchaseDate || null,
        isActive: true,
        createdBy: session!.user.id,
      }).returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'vehicle-inventory', 'created', newVehicle.id)

      return NextResponse.json(newVehicle)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-inventory', error)
    return NextResponse.json({ error: 'Failed to create vehicle inventory record' }, { status: 500 })
  }
}
