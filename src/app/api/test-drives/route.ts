import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { testDrives, vehicleInventory, vehicleMakes, vehicleModels, customers, users, warehouses } from '@/lib/db/schema'
import { eq, and, gte, lte, desc, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { testDrivesListSchema, createTestDriveSchema } from '@/lib/validation/schemas/dealership'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { vehicleNameFields, vehicleListLabel } from '@/lib/dealership/vehicle-names'
import { resolveSalespersonId } from '@/lib/dealership/salesperson'

// GET all test drives for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, testDrivesListSchema)
    if (!parsed.success) return parsed.response
    const { status, vehicleInventoryId, customerId, dateFrom, dateTo, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where clause (tenantId filter handled by RLS)
      const conditions = []

      // Station 1.9b, disposition W (B1a): a test drive belongs to the branch
      // of the stock location of its vehicle. A vehicle without a stock
      // location belongs to no branch, so only a company-wide person sees the
      // test drive. The count and the rows carry the same filter (B10).
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) conditions.push(scoped)

      if (status) {
        conditions.push(eq(testDrives.status, status))
      }
      if (vehicleInventoryId) {
        conditions.push(eq(testDrives.vehicleInventoryId, vehicleInventoryId))
      }
      if (customerId) {
        conditions.push(eq(testDrives.customerId, customerId))
      }
      if (dateFrom) {
        conditions.push(gte(testDrives.scheduledDate, dateFrom))
      }
      if (dateTo) {
        conditions.push(lte(testDrives.scheduledDate, dateTo))
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(testDrives)
        .leftJoin(vehicleInventory, eq(testDrives.vehicleInventoryId, vehicleInventory.id))
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      // Get test drives with related data
      const result = await db
        .select({
          testDrive: testDrives,
          vehicleMakeName: vehicleMakes.name,
          vehicleModelName: vehicleModels.name,
          vehicleYear: vehicleInventory.year,
          vehicleStockNo: vehicleInventory.stockNo,
          customerName: customers.name,
          customerPhone: customers.phone,
          salespersonName: users.fullName,
        })
        .from(testDrives)
        .leftJoin(vehicleInventory, eq(testDrives.vehicleInventoryId, vehicleInventory.id))
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(customers, eq(testDrives.customerId, customers.id))
        .leftJoin(users, eq(testDrives.salespersonId, users.id))
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(desc(testDrives.scheduledDate))
        .limit(limit)
        .offset(offset ?? 0)

      const data = result.map(r => ({
        ...r.testDrive,
        // The names of the make and the model are joined columns, so every row
        // carries them twice: under makeName/modelName and under make/model.
        ...vehicleNameFields({
          makeName: r.vehicleMakeName,
          modelName: r.vehicleModelName,
        }),
        vehicleMake: r.vehicleMakeName,
        vehicleModel: r.vehicleModelName,
        vehicleYear: r.vehicleYear,
        vehicleStockNo: r.vehicleStockNo,
        vehicleName: vehicleListLabel({
          make: r.vehicleMakeName,
          model: r.vehicleModelName,
          year: r.vehicleYear,
          stockNo: r.vehicleStockNo,
        }),
        // The name of the salesperson is joined from the staff of the company.
        salesperson: r.salespersonName ?? null,
        salespersonName: r.salespersonName ?? null,
        customerName: r.customerName || r.testDrive.customerName,
        customerPhone: r.customerPhone || r.testDrive.customerPhone,
      }))

      // Return paginated response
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

    logError('api/test-drives', error)
    return NextResponse.json({ error: 'Failed to fetch test drives' }, { status: 500 })
  }
}

// POST create new test drive
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageAppointments')
    if (permError) return permError
    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createTestDriveSchema)
    if (!parsed.success) return parsed.response
    const {
      vehicleInventoryId, customerId, salespersonId, salesperson,
      scheduledDate, scheduledTime, durationMinutes,
      customerName, customerPhone, customerEmail,
      notes,
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Validate vehicle exists and is available
      const vehicle = await db.query.vehicleInventory.findFirst({
        where: eq(vehicleInventory.id, vehicleInventoryId),
      })
      if (!vehicle) {
        return NextResponse.json({ error: 'Vehicle not found' }, { status: 400 })
      }
      if (!vehicle.isActive) {
        return NextResponse.json({ error: 'Vehicle is not active' }, { status: 400 })
      }

      // Station 1.9b, disposition W: the test drive belongs to the branch of
      // the stock location of its vehicle, so that branch has to be inside
      // the scope of the person before the write (B15). A vehicle without a
      // stock location belongs to no branch, so only a company-wide person
      // may write the test drive.
      const [vehicleWarehouse] = vehicle.warehouseId
        ? await db
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(eq(warehouses.id, vehicle.warehouseId))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), vehicleWarehouse?.branchId ?? null)

      // Validate customer if provided
      if (customerId) {
        const customer = await db.query.customers.findFirst({
          where: eq(customers.id, customerId),
        })
        if (!customer) {
          return NextResponse.json({ error: 'Customer not found' }, { status: 400 })
        }
      }

      // The name of the salesperson is matched against the staff of the
      // company: the row stores the id of the person, and the screens read the
      // name that is joined from the staff.
      const typedSalespersonId = await resolveSalespersonId(
        db,
        session.user.tenantId,
        salesperson
      )

      const [newTestDrive] = await db.insert(testDrives).values({
        tenantId: session.user.tenantId,
        vehicleInventoryId,
        customerId: customerId || null,
        salespersonId: salespersonId || typedSalespersonId || session.user.id,
        scheduledDate,
        scheduledTime: scheduledTime || null,
        durationMinutes,
        customerName: customerName || null,
        customerPhone: customerPhone || null,
        customerEmail: customerEmail || null,
        notes: notes || null,
        status: 'scheduled',
      }).returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'test-drive', 'created', newTestDrive.id)

      return NextResponse.json(newTestDrive)
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/test-drives', error)
    return NextResponse.json({ error: 'Failed to create test drive' }, { status: 500 })
  }
}
