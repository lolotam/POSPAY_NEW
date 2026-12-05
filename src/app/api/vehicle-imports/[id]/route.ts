import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleImports } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateVehicleImportSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  ImportTaxValidationError,
  validateImportDutyRate,
  validateImportExchangeRate,
  validateImportMoney,
} from '@/lib/dealership/import-tax-calculator'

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

    return await withTenant(session.user.tenantId, async (db) => {
      const [record] = await db.select().from(vehicleImports).where(eq(vehicleImports.id, id))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      return NextResponse.json(record)
    })
  } catch (error) {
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
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateVehicleImportSchema, { keepNulls: true })
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session.user.tenantId, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const updateData: Record<string, unknown> = { updatedAt: new Date() }

      // Map all updatable fields by type
      const stringFields = [
        'status', 'hsCode', 'importCountry', 'billOfLadingNo', 'lcNo',
        'customsDeclarationNo', 'portOfEntry', 'registrationNo', 'notes', 'cifCurrency',
      ] as const
      const moneyFields = [
        'fobValue', 'freightCost', 'insuranceCost', 'cifValue',
        'cifValueLocal', 'customsImportDuty', 'totalTaxes', 'totalLandedCost', 'additionalCosts',
      ] as const
      const intFields = ['engineCapacityCc', 'yearOfManufacture'] as const
      const dateFields = ['arrivalDate', 'clearanceDate'] as const
      const uuidFields = ['vehicleInventoryId', 'supplierId', 'purchaseOrderId'] as const
      const jsonbFields = ['additionalCostsBreakdown', 'documents'] as const

      for (const f of stringFields) {
        if (body[f] !== undefined) updateData[f] = body[f] || null
      }
      for (const f of moneyFields) {
        if (body[f] === null) {
          updateData[f] = null
        } else if (body[f] !== undefined) {
          updateData[f] = toDbAmount(validateImportMoney(body[f]!, currency, f), currency, { integerDigits: 13 })
        }
      }
      if (body.exchangeRate === null) {
        updateData.exchangeRate = null
      } else if (body.exchangeRate !== undefined) {
        updateData.exchangeRate = validateImportExchangeRate(body.exchangeRate)
      }
      if (body.customsImportDutyRate === null) {
        updateData.customsImportDutyRate = null
      } else if (body.customsImportDutyRate !== undefined) {
        updateData.customsImportDutyRate = validateImportDutyRate(body.customsImportDutyRate)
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

      // Clear legacy Sri Lankan tax columns whenever a GCC calculation result is written
      if (
        body.cifValueLocal != null ||
        body.customsImportDuty != null ||
        body.totalTaxes != null ||
        body.totalLandedCost != null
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

      const [updated] = await db.update(vehicleImports)
        .set(updateData)
        .where(eq(vehicleImports.id, id))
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
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session.user.tenantId, async (db) => {
      const [record] = await db.select().from(vehicleImports).where(eq(vehicleImports.id, id))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      if (record.status === 'cleared' || record.status === 'registered') {
        return NextResponse.json({ error: 'Cannot delete cleared or registered imports' }, { status: 400 })
      }

      await db.delete(vehicleImports).where(eq(vehicleImports.id, id))

      logAndBroadcast(session.user.tenantId, 'vehicle-import', 'deleted', id, {
        userId: session.user.id,
        entityName: record.importNo,
        description: `Deleted vehicle import ${record.importNo}`,
      })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    logError('api/vehicle-imports/[id]', error)
    return NextResponse.json({ error: 'Failed to delete vehicle import' }, { status: 500 })
  }
}
