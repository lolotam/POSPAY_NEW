import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { vehicleImports } from '@/lib/db/schema'
import { eq, and, or, ilike, desc, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { vehicleImportsListSchema, createVehicleImportSchema } from '@/lib/validation/schemas/vehicles'
import { MoneyRangeError, MoneyScaleError, toDbAmount, type MoneyInput } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  ImportTaxValidationError,
  validateImportDutyRate,
  validateImportExchangeRate,
  validateImportMoney,
} from '@/lib/dealership/import-tax-calculator'
import { DEFAULT_CUSTOMS_DUTY_RATE } from '@/lib/dealership/tax-rates'

// GET all vehicle imports for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, vehicleImportsListSchema)
    if (!parsed.success) return parsed.response
    const { search, status, vehicleInventoryId, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session.user.tenantId, async (db) => {
      // Build where clause (tenantId filter handled by RLS)
      const conditions = []
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(vehicleImports.importNo, `%${escaped}%`),
            ilike(vehicleImports.billOfLadingNo, `%${escaped}%`),
            ilike(vehicleImports.customsDeclarationNo, `%${escaped}%`),
            ilike(vehicleImports.lcNo, `%${escaped}%`)
          )
        )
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
        .select()
        .from(vehicleImports)
        .where(whereClause)
        .orderBy(desc(vehicleImports.createdAt))
        .limit(limit)
        .offset(offset ?? 0)

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(result)
      }

      return NextResponse.json({
        data: result,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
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
    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createVehicleImportSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session.user.tenantId, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const toOptionalDbMoney = (value: MoneyInput | null | undefined, label: string) =>
        value != null
          ? toDbAmount(validateImportMoney(value, currency, label), currency, { integerDigits: 13 })
          : null

      const fobValue = toOptionalDbMoney(body.fobValue, 'FOB value')
      const freightCost = toOptionalDbMoney(body.freightCost, 'Freight cost')
      const insuranceCost = toOptionalDbMoney(body.insuranceCost, 'Insurance cost')
      const cifValue = toOptionalDbMoney(body.cifValue, 'CIF value')
      const exchangeRate = body.exchangeRate != null ? validateImportExchangeRate(body.exchangeRate) : null
      const cifValueLocal = toOptionalDbMoney(body.cifValueLocal, 'CIF value (local)')
      const customsImportDuty = toOptionalDbMoney(body.customsImportDuty, 'Customs import duty')
      const customsImportDutyRate =
        body.customsImportDutyRate != null
          ? validateImportDutyRate(body.customsImportDutyRate)
          : DEFAULT_CUSTOMS_DUTY_RATE
      const totalTaxes = toOptionalDbMoney(body.totalTaxes, 'Total taxes')
      const totalLandedCost = toOptionalDbMoney(body.totalLandedCost, 'Total landed cost')
      const additionalCosts = toOptionalDbMoney(body.additionalCosts, 'Additional costs')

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
        fobValue,
        freightCost,
        insuranceCost,
        cifValue,
        cifCurrency: body.cifCurrency,
        exchangeRate,
        cifValueLocal,
        customsImportDuty,
        customsImportDutyRate,
        totalTaxes,
        totalLandedCost,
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
        additionalCosts,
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
