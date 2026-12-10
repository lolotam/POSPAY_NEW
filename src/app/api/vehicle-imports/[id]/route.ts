import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleImports } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateVehicleImportSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  ImportTaxValidationError,
  isLegacySriLankanImport,
} from '@/lib/dealership/import-tax-calculator'
import { DEFAULT_CUSTOMS_DUTY_RATE } from '@/lib/dealership/tax-rates'
import {
  deriveVehicleImportAmounts,
  verifyVehicleImportReferences,
} from '@/lib/dealership/vehicle-imports-server'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the vehicle imports have no branch dimension, so
      // a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const [record] = await db
        .select()
        .from(vehicleImports)
        .where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId)))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      return NextResponse.json(record)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicle-imports/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle import' }, { status: 500 })
  }
}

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
    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the vehicle imports have no branch dimension, so
      // a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateVehicleImportSchema, { keepNulls: true })
      if (!parsed.success) return parsed.response
      const body = parsed.data

      const [record] = await db
        .select()
        .from(vehicleImports)
        .where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId)))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }

      await verifyVehicleImportReferences(scopeOf(session), db, session.user.tenantId, {
        vehicleInventoryId: body.vehicleInventoryId,
        supplierId: body.supplierId,
        purchaseOrderId: body.purchaseOrderId,
      })

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const updateData: Record<string, unknown> = { updatedAt: new Date() }

      // Map non-money updatable fields by type
      const stringFields = [
        'status', 'hsCode', 'importCountry', 'billOfLadingNo', 'lcNo',
        'customsDeclarationNo', 'portOfEntry', 'registrationNo', 'notes',
      ] as const
      const intFields = ['engineCapacityCc', 'yearOfManufacture'] as const
      const dateFields = ['arrivalDate', 'clearanceDate'] as const
      const uuidFields = ['vehicleInventoryId', 'supplierId', 'purchaseOrderId'] as const
      const jsonbFields = ['additionalCostsBreakdown', 'documents'] as const

      for (const f of stringFields) {
        if (body[f] !== undefined) updateData[f] = body[f] || null
      }
      if (body.cifCurrency !== undefined) {
        updateData.cifCurrency = body.cifCurrency
      }
      if (body.enginePowerKw !== undefined) {
        updateData.enginePowerKw = body.enginePowerKw != null ? body.enginePowerKw.toString() : null
      }
      for (const f of intFields) {
        if (body[f] !== undefined) updateData[f] = body[f] ?? null
      }
      for (const f of dateFields) {
        if (body[f] !== undefined) updateData[f] = body[f] || null
      }
      for (const f of uuidFields) {
        if (body[f] !== undefined) updateData[f] = body[f] || null
      }
      for (const f of jsonbFields) {
        if (body[f] !== undefined) updateData[f] = body[f]
      }

      const calculationTouched =
        body.fobValue !== undefined ||
        body.freightCost !== undefined ||
        body.insuranceCost !== undefined ||
        body.cifCurrency !== undefined ||
        body.exchangeRate !== undefined ||
        body.customsImportDutyRate !== undefined ||
        body.additionalCosts !== undefined ||
        body.cifValue !== undefined ||
        body.cifValueLocal !== undefined ||
        body.customsImportDuty !== undefined ||
        body.totalTaxes !== undefined ||
        body.totalLandedCost !== undefined

      if (calculationTouched) {
        const isLegacy = isLegacySriLankanImport(record)
        const cifCurrency = (
          body.cifCurrency !== undefined
            ? body.cifCurrency
            : record.cifCurrency ?? 'USD'
        ).toUpperCase()

        const finalFob =
          body.fobValue !== undefined
            ? { value: body.fobValue, fromDb: false }
            : { value: record.fobValue, fromDb: true }
        const finalFreight =
          body.freightCost !== undefined
            ? { value: body.freightCost, fromDb: false }
            : { value: record.freightCost, fromDb: true }
        const finalInsurance =
          body.insuranceCost !== undefined
            ? { value: body.insuranceCost, fromDb: false }
            : { value: record.insuranceCost, fromDb: true }
        const finalAdditional =
          body.additionalCosts !== undefined
            ? { value: body.additionalCosts, fromDb: false }
            : isLegacy
              ? { value: null, fromDb: false }
              : { value: record.additionalCosts, fromDb: true }

        if (isLegacy) {
          if (body.exchangeRate == null) {
            throw new ImportTaxValidationError(
              'A new exchange rate is required when updating calculation inputs on a legacy import record',
            )
          }
          if (finalFob.value == null) {
            throw new ImportTaxValidationError(
              'FOB value is required when updating calculation inputs on a legacy import record',
            )
          }
        }

        const finalExchangeRate = isLegacy
          ? body.exchangeRate
          : body.exchangeRate !== undefined
            ? body.exchangeRate
            : record.exchangeRate

        const finalDutyRate =
          body.customsImportDutyRate !== undefined
            ? body.customsImportDutyRate
            : isLegacy
              ? DEFAULT_CUSTOMS_DUTY_RATE
              : record.customsImportDutyRate

        const derived = deriveVehicleImportAmounts({
          fobValue: finalFob,
          freightCost: finalFreight,
          insuranceCost: finalInsurance,
          additionalCosts: finalAdditional,
          exchangeRate: finalExchangeRate,
          customsDutyRate: finalDutyRate,
          cifCurrency,
          companyCurrency: currency,
        })

        updateData.fobValue = derived.fobValue
        updateData.freightCost = derived.freightCost
        updateData.insuranceCost = derived.insuranceCost
        updateData.cifValue = derived.cifValue
        updateData.exchangeRate = derived.exchangeRate
        updateData.cifValueLocal = derived.cifValueLocal
        updateData.customsImportDuty = derived.customsImportDuty
        updateData.customsImportDutyRate = derived.customsImportDutyRate
        updateData.totalTaxes = derived.totalTaxes
        updateData.additionalCosts = derived.additionalCosts
        updateData.totalLandedCost = derived.totalLandedCost

        // Clear legacy Sri Lankan tax columns whenever a GCC calculation result is written
        if (
          isLegacy ||
          derived.cifValueLocal != null ||
          derived.customsImportDuty != null ||
          derived.totalTaxes != null ||
          derived.totalLandedCost != null
        ) {
          updateData.surcharge = null
          updateData.surchargeRate = null
          updateData.exciseDuty = null
          updateData.exciseDutyRate = null
          updateData.luxuryTax = null
          updateData.luxuryTaxRate = null
          updateData.vatAmount = null
          updateData.vatRate = null
          updateData.palCharge = null
          updateData.cessFee = null
        }
      }

      const [updated] = await db.update(vehicleImports)
        .set(updateData)
        .where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId)))
        .returning()

      if (!updated) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }

      logAndBroadcast(session.user.tenantId, 'vehicle-import', 'updated', id, {
        userId: session.user.id,
        entityName: updated.importNo,
        description: `Updated vehicle import ${updated.importNo}`,
      })

      return NextResponse.json(updated)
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
    logError('api/vehicle-imports/[id]', error)
    return NextResponse.json({ error: 'Failed to update vehicle import' }, { status: 500 })
  }
}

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

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the vehicle imports have no branch dimension, so
      // a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const [record] = await db
        .select()
        .from(vehicleImports)
        .where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId)))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      if (record.status === 'cleared' || record.status === 'registered') {
        return NextResponse.json({ error: 'Cannot delete cleared or registered imports' }, { status: 400 })
      }

      await db
        .delete(vehicleImports)
        .where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId)))

      logAndBroadcast(session.user.tenantId, 'vehicle-import', 'deleted', id, {
        userId: session.user.id,
        entityName: record.importNo,
        description: `Deleted vehicle import ${record.importNo}`,
      })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/vehicle-imports/[id]', error)
    return NextResponse.json({ error: 'Failed to delete vehicle import' }, { status: 500 })
  }
}
