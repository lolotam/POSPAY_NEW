import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleImports } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { calculateImportTax, ImportTaxValidationError } from '@/lib/dealership/import-tax-calculator'
import { DEFAULT_CUSTOMS_DUTY_RATE } from '@/lib/dealership/tax-rates'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { calculateImportTaxSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// POST - Calculate GCC customs duty and save results to the import record
export async function POST(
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
    const parsed = await validateBody(request, calculateImportTaxSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session.user.tenantId, async (db) => {
      const [record] = await db.select().from(vehicleImports).where(eq(vehicleImports.id, id))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Use values from body (form) or fall back to existing record values
      const fobValue = body.fobValue ?? record.fobValue ?? undefined
      const freightCost = body.freightCost ?? record.freightCost ?? '0'
      const insuranceCost = body.insuranceCost ?? record.insuranceCost ?? '0'
      const exchangeRate = body.exchangeRate ?? record.exchangeRate ?? ''
      const customsDutyRate =
        body.customsDutyRate ??
        body.customsImportDutyRate ??
        record.customsImportDutyRate ??
        DEFAULT_CUSTOMS_DUTY_RATE
      const additionalCosts = body.additionalCosts ?? record.additionalCosts ?? '0'

      const breakdown = calculateImportTax({
        fobValue: fobValue as string | number,
        freightCost,
        insuranceCost,
        exchangeRate,
        customsDutyRate,
        additionalCosts,
        currency,
      })

      // Save calculated values back to the import record and null out legacy Sri Lankan columns
      const [updated] = await db.update(vehicleImports).set({
        fobValue: toDbAmount(breakdown.fobValue, currency, { integerDigits: 13 }),
        freightCost: toDbAmount(breakdown.freightCost, currency, { integerDigits: 13 }),
        insuranceCost: toDbAmount(breakdown.insuranceCost, currency, { integerDigits: 13 }),
        cifValue: toDbAmount(breakdown.cifValueOriginal, currency, { integerDigits: 13 }),
        exchangeRate: breakdown.exchangeRate,
        cifValueLocal: toDbAmount(breakdown.cifValueLocal, currency, { integerDigits: 13 }),
        customsImportDuty: toDbAmount(breakdown.customsDuty, currency, { integerDigits: 13 }),
        customsImportDutyRate: breakdown.customsDutyRate,
        surcharge: null,
        surchargeRate: null,
        exciseDuty: null,
        exciseDutyRate: null,
        luxuryTax: null,
        luxuryTaxRate: null,
        vatAmount: null,
        vatRate: null,
        palCharge: null,
        cessFee: null,
        totalTaxes: toDbAmount(breakdown.totalTaxes, currency, { integerDigits: 13 }),
        additionalCosts: toDbAmount(breakdown.additionalCosts, currency, { integerDigits: 13 }),
        totalLandedCost: toDbAmount(breakdown.totalLandedCost, currency, { integerDigits: 13 }),
        updatedAt: new Date(),
      }).where(eq(vehicleImports.id, id)).returning()

      logAndBroadcast(session.user.tenantId, 'vehicle-import', 'updated', id, {
        userId: session.user.id,
        entityName: record.importNo,
        description: `Calculated customs duty for ${record.importNo}`,
      })

      return NextResponse.json({ import: updated, breakdown })
    })
  } catch (error) {
    if (
      error instanceof ImportTaxValidationError ||
      error instanceof MoneyRangeError ||
      error instanceof MoneyScaleError
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    logError('api/vehicle-imports/[id]/calculate-tax', error)
    return NextResponse.json({ error: 'Failed to calculate taxes' }, { status: 500 })
  }
}
