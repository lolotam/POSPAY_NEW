import { and, eq, type SQL } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { purchaseOrders, suppliers, vehicleInventory, warehouses } from '@/lib/db/schema'
import { toDbAmount, type MoneyInput } from '@/lib/money'
import { branchFilter, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { sumImportMoney, toImportDbAmount } from './import-currencies'
import {
  calculateImportTax,
  ImportTaxValidationError,
  normalizeDbImportMoney,
  validateImportDutyRate,
  validateImportExchangeRate,
  validateImportMoney,
} from './import-tax-calculator'
import { DEFAULT_CUSTOMS_DUTY_RATE } from './tax-rates'

export interface VehicleImportReferences {
  vehicleInventoryId?: string | null
  supplierId?: string | null
  purchaseOrderId?: string | null
}

/**
 * Verify that every non-null foreign key reference on a vehicle import belongs
 * to the authorized tenant. Throws ImportTaxValidationError (HTTP 400) when a
 * referenced record does not exist or belongs to another tenant.
 *
 * Station 1.9b, B5: the check takes the scope of the person. The vehicle of
 * the stock carries no branch of its own: it belongs to the branch of its
 * stock location, so the stock locations are joined and filtered. The purchase
 * order carries a branch of its own. The supplier carries none.
 */
export async function verifyVehicleImportReferences(
  scope: BranchScope,
  db: TenantDb,
  tenantId: string,
  refs: VehicleImportReferences,
): Promise<void> {
  if (refs.vehicleInventoryId) {
    const [vehicle] = await db
      .select({ id: vehicleInventory.id })
      .from(vehicleInventory)
      .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
      .where(
        and(
          eq(vehicleInventory.id, refs.vehicleInventoryId),
          eq(vehicleInventory.tenantId, tenantId),
          warehouseBranchFilter(scope, warehouses.branchId),
        ),
      )
    if (!vehicle) {
      throw new ImportTaxValidationError('Referenced vehicle not found')
    }
  }

  if (refs.supplierId) {
    const [supplier] = await db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, refs.supplierId),
          eq(suppliers.tenantId, tenantId),
        ),
      )
    if (!supplier) {
      throw new ImportTaxValidationError('Referenced supplier not found')
    }
  }

  if (refs.purchaseOrderId) {
    const conditions: SQL[] = [
      eq(purchaseOrders.id, refs.purchaseOrderId),
      eq(purchaseOrders.tenantId, tenantId),
    ]
    const scoped = branchFilter(scope, purchaseOrders.branchId)
    if (scoped) conditions.push(scoped)

    const [purchaseOrder] = await db
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(and(...conditions))
    if (!purchaseOrder) {
      throw new ImportTaxValidationError('Referenced purchase order not found')
    }
  }
}

export interface DeriveVehicleImportAmountsInput {
  fobValue: { value: MoneyInput | null | undefined; fromDb?: boolean }
  freightCost: { value: MoneyInput | null | undefined; fromDb?: boolean }
  insuranceCost: { value: MoneyInput | null | undefined; fromDb?: boolean }
  additionalCosts: { value: MoneyInput | null | undefined; fromDb?: boolean }
  exchangeRate: MoneyInput | null | undefined
  customsDutyRate: MoneyInput | null | undefined
  cifCurrency: string
  companyCurrency: string
  defaultDutyRate?: boolean
}

export interface DerivedVehicleImportAmounts {
  fobValue: string | null
  freightCost: string | null
  insuranceCost: string | null
  cifValue: string | null
  exchangeRate: string | null
  cifValueLocal: string | null
  customsImportDuty: string | null
  customsImportDutyRate: string | null
  totalTaxes: string | null
  additionalCosts: string | null
  totalLandedCost: string | null
}

function resolveMoneyField(
  field: { value: MoneyInput | null | undefined; fromDb?: boolean },
  targetCurrency: string,
  label: string,
): string | null {
  if (field.value == null) return null
  const validated = field.fromDb
    ? normalizeDbImportMoney(String(field.value), targetCurrency, label)
    : validateImportMoney(field.value, targetCurrency, label)
  return validated
}

/**
 * Validate raw inputs and derive all computed CIF / GCC customs totals on the
 * server so client-supplied stale or forged totals can never persist.
 */
export function deriveVehicleImportAmounts(
  input: DeriveVehicleImportAmountsInput,
): DerivedVehicleImportAmounts {
  const { cifCurrency, companyCurrency } = input

  const fobValidated = resolveMoneyField(input.fobValue, cifCurrency, 'FOB value')
  const freightValidated = resolveMoneyField(input.freightCost, cifCurrency, 'Freight cost')
  const insuranceValidated = resolveMoneyField(input.insuranceCost, cifCurrency, 'Insurance cost')
  const additionalValidated = resolveMoneyField(input.additionalCosts, companyCurrency, 'Additional costs')

  const exchangeRateValidated =
    input.exchangeRate != null
      ? validateImportExchangeRate(input.exchangeRate, { cifCurrency, companyCurrency })
      : null

  const dutyRateValidated =
    input.customsDutyRate != null
      ? validateImportDutyRate(input.customsDutyRate)
      : input.defaultDutyRate
        ? DEFAULT_CUSTOMS_DUTY_RATE
        : null

  const toCifCol = (val: string | null) =>
    val != null ? toImportDbAmount(val, cifCurrency, 13) : null
  const toLocalCol = (val: string | null) =>
    val != null ? toDbAmount(val, companyCurrency, { integerDigits: 13 }) : null

  if (fobValidated != null && exchangeRateValidated != null) {
    const breakdown = calculateImportTax({
      fobValue: fobValidated,
      freightCost: freightValidated ?? '0',
      insuranceCost: insuranceValidated ?? '0',
      cifCurrency,
      exchangeRate: exchangeRateValidated,
      customsDutyRate: dutyRateValidated ?? DEFAULT_CUSTOMS_DUTY_RATE,
      additionalCosts: additionalValidated ?? '0',
      currency: companyCurrency,
    })

    return {
      fobValue: toCifCol(breakdown.fobValue),
      freightCost: freightValidated != null ? toCifCol(breakdown.freightCost) : null,
      insuranceCost: insuranceValidated != null ? toCifCol(breakdown.insuranceCost) : null,
      cifValue: toCifCol(breakdown.cifValueOriginal),
      exchangeRate: breakdown.exchangeRate,
      cifValueLocal: toLocalCol(breakdown.cifValueLocal),
      customsImportDuty: toLocalCol(breakdown.customsDuty),
      customsImportDutyRate: breakdown.customsDutyRate,
      totalTaxes: toLocalCol(breakdown.totalTaxes),
      additionalCosts: additionalValidated != null ? toLocalCol(breakdown.additionalCosts) : null,
      totalLandedCost: toLocalCol(breakdown.totalLandedCost),
    }
  }

  const cifOriginal =
    fobValidated != null
      ? sumImportMoney([fobValidated, freightValidated ?? '0', insuranceValidated ?? '0'], cifCurrency)
      : null

  return {
    fobValue: toCifCol(fobValidated),
    freightCost: toCifCol(freightValidated),
    insuranceCost: toCifCol(insuranceValidated),
    cifValue: toCifCol(cifOriginal),
    exchangeRate: exchangeRateValidated,
    cifValueLocal: null,
    customsImportDuty: null,
    customsImportDutyRate: dutyRateValidated,
    totalTaxes: null,
    additionalCosts: toLocalCol(additionalValidated),
    totalLandedCost: null,
  }
}
