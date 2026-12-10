import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { vehicleImports } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import {
  calculateImportTax,
  ImportTaxValidationError,
  isLegacySriLankanImport,
  normalizeDbImportMoney,
} from '@/lib/dealership/import-tax-calculator'
import { DEFAULT_CUSTOMS_DUTY_RATE } from '@/lib/dealership/tax-rates'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { calculateImportTaxSchema } from '@/lib/validation/schemas/vehicles'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, toDbAmount } from '@/lib/money'
import { toImportDbAmount } from '@/lib/dealership/import-currencies'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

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

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the vehicle imports have no branch dimension, so
      // a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, calculateImportTaxSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data

      const [record] = await db
        .select()
        .from(vehicleImports)
        .where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId)))
      if (!record) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }

      const currency = await getTenantCurrency(db, session.user.tenantId)
      const isLegacy = isLegacySriLankanImport(record)
      const cifCurrency = (body.cifCurrency ?? record.cifCurrency ?? 'USD').toUpperCase()

      // Use values from body (form) or fall back to existing record values;
      // legacy Sri Lankan rows must supply a fresh exchange rate and default to 5.00% duty.
      const fobValue =
        body.fobValue !== undefined
          ? body.fobValue
          : record.fobValue != null
            ? normalizeDbImportMoney(record.fobValue, cifCurrency, 'FOB value')
            : undefined
      const freightCost =
        body.freightCost !== undefined
          ? body.freightCost
          : record.freightCost != null
            ? normalizeDbImportMoney(record.freightCost, cifCurrency, 'Freight cost')
            : '0'
      const insuranceCost =
        body.insuranceCost !== undefined
          ? body.insuranceCost
          : record.insuranceCost != null
            ? normalizeDbImportMoney(record.insuranceCost, cifCurrency, 'Insurance cost')
            : '0'
      const exchangeRate = isLegacy
        ? body.exchangeRate
        : body.exchangeRate ?? record.exchangeRate ?? ''
      if (isLegacy && (exchangeRate === undefined || exchangeRate === '')) {
        throw new ImportTaxValidationError(
          'A new exchange rate is required to recalculate a legacy import record',
        )
      }
      const customsDutyRate =
        body.customsDutyRate ??
        body.customsImportDutyRate ??
        (isLegacy ? DEFAULT_CUSTOMS_DUTY_RATE : record.customsImportDutyRate ?? DEFAULT_CUSTOMS_DUTY_RATE)
      const additionalCosts =
        body.additionalCosts !== undefined
          ? body.additionalCosts
          : !isLegacy && record.additionalCosts != null
            ? normalizeDbImportMoney(record.additionalCosts, currency, 'Additional costs')
            : '0'

      const breakdown = calculateImportTax({
        fobValue: fobValue as string | number,
        freightCost,
        insuranceCost,
        cifCurrency,
        exchangeRate: exchangeRate as string | number,
        customsDutyRate,
        additionalCosts,
        currency,
      })

      // Save calculated values back to the import record and null out legacy Sri Lankan columns
      const [updated] = await db.update(vehicleImports).set({
        fobValue: toImportDbAmount(breakdown.fobValue, cifCurrency, 13),
        freightCost: toImportDbAmount(breakdown.freightCost, cifCurrency, 13),
        insuranceCost: toImportDbAmount(breakdown.insuranceCost, cifCurrency, 13),
        cifValue: toImportDbAmount(breakdown.cifValueOriginal, cifCurrency, 13),
        cifCurrency,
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
      }).where(and(eq(vehicleImports.id, id), eq(vehicleImports.tenantId, session.user.tenantId))).returning()

      logAndBroadcast(session.user.tenantId, 'vehicle-import', 'updated', id, {
        userId: session.user.id,
        entityName: record.importNo,
        description: `Calculated customs duty for ${record.importNo}`,
      })

      return NextResponse.json({ import: updated, breakdown })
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
    logError('api/vehicle-imports/[id]/calculate-tax', error)
    return NextResponse.json({ error: 'Failed to calculate taxes' }, { status: 500 })
  }
}
