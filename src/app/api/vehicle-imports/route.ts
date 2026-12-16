import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { vehicleImports, vehicleInventory, vehicleMakes, vehicleModels } from '@/lib/db/schema'
import { eq, and, or, ilike, desc, sql, type SQL } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { vehicleImportsListSchema, createVehicleImportSchema } from '@/lib/validation/schemas/vehicles'
import { MoneyRangeError, MoneyScaleError } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { vehicleNameFields } from '@/lib/dealership/vehicle-names'
import { ImportTaxValidationError } from '@/lib/dealership/import-tax-calculator'
import {
  deriveVehicleImportAmounts,
  verifyVehicleImportReferences,
} from '@/lib/dealership/vehicle-imports-server'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET all vehicle imports for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the vehicle imports have no branch dimension, so
      // a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, vehicleImportsListSchema)
      if (!parsed.success) return parsed.response
      const { search, status, vehicleInventoryId, page, pageSize, all } = parsed.data

      // Build where clause with explicit tenant scope alongside RLS
      const conditions: SQL[] = [eq(vehicleImports.tenantId, session.user.tenantId)]
      if (search) {
        const escaped = escapeLikePattern(search)
        const searchCondition = or(
          ilike(vehicleImports.importNo, `%${escaped}%`),
          ilike(vehicleImports.billOfLadingNo, `%${escaped}%`),
          ilike(vehicleImports.customsDeclarationNo, `%${escaped}%`),
          ilike(vehicleImports.lcNo, `%${escaped}%`)
        )
        if (searchCondition) conditions.push(searchCondition)
      }
      if (status) {
        conditions.push(eq(vehicleImports.status, status))
      }
      if (vehicleInventoryId) {
        conditions.push(eq(vehicleImports.vehicleInventoryId, vehicleInventoryId))
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(vehicleImports)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db
        .select({
          record: vehicleImports,
          makeName: vehicleMakes.name,
          modelName: vehicleModels.name,
          stockNo: vehicleInventory.stockNo,
          year: vehicleInventory.year,
        })
        .from(vehicleImports)
        .leftJoin(vehicleInventory, and(
          eq(vehicleImports.vehicleInventoryId, vehicleInventory.id),
          eq(vehicleImports.tenantId, vehicleInventory.tenantId),
        ))
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .where(whereClause)
        .orderBy(desc(vehicleImports.createdAt))
        .limit(limit)
        .offset(offset ?? 0)

      const data = result.map(({ record, makeName, modelName, stockNo, year }) => ({
        ...record,
        ...vehicleNameFields({ makeName, modelName }),
        stockNo,
        year,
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
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicle-imports', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle imports' }, { status: 500 })
  }
}

// POST create new vehicle import record
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the vehicle imports have no branch dimension, so
      // a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
      if (quotaError) return quotaError

      const parsed = await validateBody(request, createVehicleImportSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data

      await verifyVehicleImportReferences(scopeOf(session), db, session.user.tenantId, {
        vehicleInventoryId: body.vehicleInventoryId,
        supplierId: body.supplierId,
        purchaseOrderId: body.purchaseOrderId,
      })

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const cifCurrency = body.cifCurrency.toUpperCase()
      const derived = deriveVehicleImportAmounts({
        fobValue: { value: body.fobValue },
        freightCost: { value: body.freightCost },
        insuranceCost: { value: body.insuranceCost },
        additionalCosts: { value: body.additionalCosts },
        exchangeRate: body.exchangeRate,
        customsDutyRate: body.customsImportDutyRate,
        cifCurrency,
        companyCurrency: currency,
        defaultDutyRate: true,
      })

      // Auto-generate import number: IM-YYYYMMDD-NNN
      const today = new Date()
      const datePrefix = `IM-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}-`
      // withTenant already runs in a transaction, so the advisory lock lasts until the insert commits
      const importNo = await nextDocumentNumber(db, session.user.tenantId, DOCUMENT_SERIES.vehicleImport, datePrefix)

      const [newImport] = await db.insert(vehicleImports).values({
        tenantId: session.user.tenantId,
        importNo,
        vehicleInventoryId: body.vehicleInventoryId || null,
        supplierId: body.supplierId || null,
        purchaseOrderId: body.purchaseOrderId || null,
        fobValue: derived.fobValue,
        freightCost: derived.freightCost,
        insuranceCost: derived.insuranceCost,
        cifValue: derived.cifValue,
        cifCurrency,
        exchangeRate: derived.exchangeRate,
        cifValueLocal: derived.cifValueLocal,
        customsImportDuty: derived.customsImportDuty,
        customsImportDutyRate: derived.customsImportDutyRate,
        totalTaxes: derived.totalTaxes,
        totalLandedCost: derived.totalLandedCost,
        hsCode: body.hsCode || null,
        engineCapacityCc: body.engineCapacityCc ?? null,
        enginePowerKw: body.enginePowerKw != null ? body.enginePowerKw.toString() : null,
        importCountry: body.importCountry || null,
        yearOfManufacture: body.yearOfManufacture ?? null,
        billOfLadingNo: body.billOfLadingNo || null,
        lcNo: body.lcNo || null,
        customsDeclarationNo: body.customsDeclarationNo || null,
        portOfEntry: body.portOfEntry || null,
        arrivalDate: body.arrivalDate || null,
        clearanceDate: body.clearanceDate || null,
        registrationNo: body.registrationNo || null,
        status: body.status,
        notes: body.notes || null,
        additionalCosts: derived.additionalCosts,
        additionalCostsBreakdown: body.additionalCostsBreakdown,
        documents: body.documents,
        createdBy: session.user.id,
      }).returning()

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'vehicle-import', 'created', newImport.id, {
        userId: session.user.id,
        entityName: importNo,
        description: `Created vehicle import ${importNo}`,
      })

      return NextResponse.json(newImport, { status: 201 })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    if (
      error instanceof ImportTaxValidationError ||
      error instanceof MoneyRangeError ||
      error instanceof MoneyScaleError
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    logError('api/vehicle-imports', error)
    return NextResponse.json({ error: 'Failed to create vehicle import' }, { status: 500 })
  }
}
