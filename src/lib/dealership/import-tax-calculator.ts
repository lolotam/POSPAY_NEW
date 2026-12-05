import {
  compareMoneyExact,
  formatMoney,
  isSupportedCurrency,
  mulMoney,
  percentOf,
  roundDecimal,
  sumMoney,
  type MoneyInput,
} from '@/lib/money'
import {
  getImportCurrencyDecimals,
  isSupportedImportCurrency,
  sumImportMoney,
} from './import-currencies'
import { DEFAULT_CUSTOMS_DUTY_RATE } from './tax-rates'

export class ImportTaxValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportTaxValidationError'
  }
}

export interface LegacySriLankanTaxColumns {
  surcharge?: string | null
  surchargeRate?: string | null
  exciseDuty?: string | null
  exciseDutyRate?: string | null
  luxuryTax?: string | null
  luxuryTaxRate?: string | null
  vatAmount?: string | null
  vatRate?: string | null
  palCharge?: string | null
  cessFee?: string | null
}

/**
 * Legacy Sri Lankan vehicle import rows carry non-null values in at least one
 * of the 10 pre-GCC Sri Lankan tax columns (denominated in LKR).
 */
export function isLegacySriLankanImport(record: LegacySriLankanTaxColumns): boolean {
  return (
    record.surcharge != null ||
    record.surchargeRate != null ||
    record.exciseDuty != null ||
    record.exciseDutyRate != null ||
    record.luxuryTax != null ||
    record.luxuryTaxRate != null ||
    record.vatAmount != null ||
    record.vatRate != null ||
    record.palCharge != null ||
    record.cessFee != null
  )
}

export interface ImportTaxInput {
  fobValue: MoneyInput
  freightCost?: MoneyInput
  insuranceCost?: MoneyInput
  /** Source currency of FOB/Freight/Insurance/CIF. */
  cifCurrency: string
  exchangeRate: MoneyInput
  customsDutyRate?: MoneyInput
  additionalCosts?: MoneyInput
  currency: string
}

export interface ImportTaxBreakdown {
  currency: string
  cifCurrency: string
  fobValue: string
  freightCost: string
  insuranceCost: string
  cifValueOriginal: string
  exchangeRate: string
  cifValueLocal: string
  customsDutyRate: string
  customsDuty: string
  totalTaxes: string
  additionalCosts: string
  totalLandedCost: string
}

const MAX_DECIMAL_INPUT_LENGTH = 32
const MAX_JS_SIGNIFICANT_DIGITS = 15
const MAX_EXPONENT_EXPANSION = 20
const MAX_MONEY_INTEGER_DIGITS = 13
const EXCHANGE_RATE_MAX_WHOLE_DIGITS = 6
const EXCHANGE_RATE_MAX_DECIMALS = 6

const EXPONENT_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/
const PLAIN_DECIMAL_PATTERN = /^([+-]?)(?:(\d+)(?:\.(\d+))?|\.(\d+))$/

function countSignificantDigits(text: string): number {
  const unsigned = text.replace(/^[+-]/, '')
  const [intPart, fracPart = ''] = unsigned.split('.')
  const intDigits = intPart.replace(/^0+/, '')
  const fracDigits = fracPart.replace(/0+$/, '')

  if (intDigits === '') return fracDigits.replace(/^0+/, '').length
  return intDigits.length + fracDigits.length
}

function toExactDecimalText(value: MoneyInput, label: string): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new ImportTaxValidationError(`${label} must be a finite number`)
    }
    const rawNumber = String(value)
    const expMatch = EXPONENT_PATTERN.exec(rawNumber)
    let expanded = rawNumber
    if (expMatch) {
      const sign = expMatch[1] === '-' ? '-' : ''
      const intPart = expMatch[2]
      const fracPart = expMatch[3] ?? ''
      const exponent = Number(expMatch[4])
      if (!Number.isInteger(exponent) || Math.abs(exponent) > MAX_EXPONENT_EXPANSION) {
        throw new ImportTaxValidationError(`${label} is out of supported range`)
      }
      const digits = intPart + fracPart
      const pointPosition = intPart.length + exponent
      if (pointPosition <= 0) {
        expanded = `${sign}0.${'0'.repeat(-pointPosition)}${digits}`
      } else if (pointPosition >= digits.length) {
        expanded = `${sign}${digits}${'0'.repeat(pointPosition - digits.length)}`
      } else {
        expanded = `${sign}${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`
      }
    }
    if (countSignificantDigits(expanded) > MAX_JS_SIGNIFICANT_DIGITS) {
      throw new ImportTaxValidationError(
        `${label} has more than ${MAX_JS_SIGNIFICANT_DIGITS} significant digits and cannot be read exactly; pass a decimal string`,
      )
    }
    return expanded
  }

  if (typeof value !== 'string') {
    throw new ImportTaxValidationError(`${label} must be a number or decimal string`)
  }

  const raw = value.trim()
  if (!raw) {
    throw new ImportTaxValidationError(`${label} is required`)
  }
  if (raw.length > MAX_DECIMAL_INPUT_LENGTH) {
    throw new ImportTaxValidationError(`${label} exceeds maximum allowed length`)
  }
  if (!PLAIN_DECIMAL_PATTERN.test(raw)) {
    throw new ImportTaxValidationError(`${label} must be a valid decimal number`)
  }

  return raw
}

function normalizeImportCurrencyCode(currency: string, label: string): string {
  if (typeof currency !== 'string' || !currency.trim()) {
    throw new ImportTaxValidationError(`${label} is required`)
  }
  const normalized = currency.trim().toUpperCase()
  if (!isSupportedImportCurrency(normalized)) {
    throw new ImportTaxValidationError(`Unsupported ${label.toLowerCase()}: ${normalized}`)
  }
  return normalized
}

export function validateImportMoney(
  value: MoneyInput | null | undefined,
  currency: string,
  label: string,
  defaultZero = false,
): string {
  const normalizedCurrency = normalizeImportCurrencyCode(currency, 'Currency')
  const decimals = getImportCurrencyDecimals(normalizedCurrency)

  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    if (defaultZero) {
      return roundDecimal('0', decimals)
    }
    throw new ImportTaxValidationError(`${label} is required`)
  }

  const text = toExactDecimalText(value, label)
  const match = PLAIN_DECIMAL_PATTERN.exec(text)
  if (!match) {
    throw new ImportTaxValidationError(`${label} must be a valid non-negative amount`)
  }

  const sign = match[1]
  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? match[4] ?? ''

  if (sign === '-' || compareMoneyExact(text, '0') < 0) {
    throw new ImportTaxValidationError(`${label} cannot be negative`)
  }
  if (fracPart.length > decimals) {
    throw new ImportTaxValidationError(
      `${label} cannot have more than ${decimals} decimal places for ${normalizedCurrency}`,
    )
  }
  if (intPart.replace(/^0+/, '').length > MAX_MONEY_INTEGER_DIGITS) {
    throw new ImportTaxValidationError(`${label} exceeds the maximum allowed amount`)
  }

  return roundDecimal(text, decimals)
}

export function tryValidateImportMoney(
  value: MoneyInput | null | undefined,
  currency: string,
  label: string,
  defaultZero = false,
): { ok: true; value: string } | { ok: false; error: string } {
  try {
    return { ok: true, value: validateImportMoney(value, currency, label, defaultZero) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : `${label} is invalid`,
    }
  }
}

/**
 * Normalize a value previously stored in a `numeric(16, 3)` money column back
 * to the currency's own decimals (e.g. `'1000.000'` -> `'1000.00'` for USD/SAR,
 * `'1500000.000'` -> `'1500000'` for JPY) while refusing non-zero extra precision.
 */
export function normalizeDbImportMoney(value: string, currency: string, label: string): string {
  const normalizedCurrency = normalizeImportCurrencyCode(currency, 'Currency')
  const decimals = getImportCurrencyDecimals(normalizedCurrency)
  const text = toExactDecimalText(value, label)
  const rounded = roundDecimal(text, decimals)
  if (compareMoneyExact(text, rounded) !== 0) {
    throw new ImportTaxValidationError(
      `${label} cannot have more than ${decimals} decimal places for ${normalizedCurrency}`,
    )
  }
  if (compareMoneyExact(rounded, '0') < 0) {
    throw new ImportTaxValidationError(`${label} cannot be negative`)
  }
  return rounded
}

export function validateImportExchangeRate(
  value: MoneyInput,
  options?: { cifCurrency?: string; companyCurrency?: string },
): string {
  const text = toExactDecimalText(value, 'Exchange rate')
  const match = PLAIN_DECIMAL_PATTERN.exec(text)
  if (!match) {
    throw new ImportTaxValidationError('Exchange rate must be a valid positive number')
  }

  const sign = match[1]
  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? match[4] ?? ''
  if (sign === '-' || compareMoneyExact(text, '0') <= 0) {
    throw new ImportTaxValidationError('Exchange rate must be greater than zero')
  }
  if (fracPart.length > EXCHANGE_RATE_MAX_DECIMALS) {
    throw new ImportTaxValidationError(
      `Exchange rate cannot have more than ${EXCHANGE_RATE_MAX_DECIMALS} decimal places`,
    )
  }
  const wholeDigits = intPart.replace(/^0+/, '')
  if (wholeDigits.length > EXCHANGE_RATE_MAX_WHOLE_DIGITS) {
    throw new ImportTaxValidationError(
      `Exchange rate exceeds maximum column capacity (${EXCHANGE_RATE_MAX_WHOLE_DIGITS} whole digits)`,
    )
  }

  const normalized = roundDecimal(text, EXCHANGE_RATE_MAX_DECIMALS)

  if (options?.cifCurrency && options?.companyCurrency) {
    const src = options.cifCurrency.trim().toUpperCase()
    const dst = options.companyCurrency.trim().toUpperCase()
    if (src && dst && src === dst && compareMoneyExact(normalized, '1') !== 0) {
      throw new ImportTaxValidationError(
        'Exchange rate must be 1 when CIF currency matches the company currency',
      )
    }
  }

  return normalized
}

export function validateImportDutyRate(value: MoneyInput | undefined): string {
  const effective = value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
    ? DEFAULT_CUSTOMS_DUTY_RATE
    : value

  const text = toExactDecimalText(effective, 'Customs duty rate')
  const match = PLAIN_DECIMAL_PATTERN.exec(text)
  if (!match) {
    throw new ImportTaxValidationError('Customs duty rate must be a valid percentage')
  }

  const sign = match[1]
  const fracPart = match[3] ?? match[4] ?? ''
  if (fracPart.length > 2) {
    throw new ImportTaxValidationError('Customs duty rate cannot have more than 2 decimal places')
  }
  if (sign === '-' || compareMoneyExact(text, '0') < 0 || compareMoneyExact(text, '100') > 0) {
    throw new ImportTaxValidationError('Customs duty rate must be between 0 and 100')
  }

  return roundDecimal(text, 2)
}

/**
 * Calculate the GCC customs breakdown for a vehicle import in the company's currency.
 *
 * Formulas (half-up once per computed line):
 * 1. CIF (original)    = FOB + Freight + Insurance (at CIF currency's decimals)
 * 2. CIF (local)       = round(CIF (original) x exchange rate) (at company currency's decimals)
 * 3. Customs Duty      = round(CIF (local) x customs duty rate / 100) (at company currency's decimals)
 * 4. Total Taxes       = Customs Duty
 * 5. Total Landed Cost = CIF (local) + Customs Duty + Additional Costs
 */
export function calculateImportTax(input: ImportTaxInput): ImportTaxBreakdown {
  if (!input.currency || typeof input.currency !== 'string' || !input.currency.trim()) {
    throw new ImportTaxValidationError('Company currency is required')
  }
  const currency = input.currency.trim().toUpperCase()
  if (!isSupportedCurrency(currency)) {
    throw new ImportTaxValidationError(`Unsupported company currency: ${currency}`)
  }

  const cifCurrency = normalizeImportCurrencyCode(input.cifCurrency, 'CIF currency')

  const fobValue = validateImportMoney(input.fobValue, cifCurrency, 'FOB value')
  const freightCost = validateImportMoney(input.freightCost, cifCurrency, 'Freight cost', true)
  const insuranceCost = validateImportMoney(input.insuranceCost, cifCurrency, 'Insurance cost', true)
  const additionalCosts = validateImportMoney(input.additionalCosts, currency, 'Additional costs', true)
  const exchangeRate = validateImportExchangeRate(input.exchangeRate, {
    cifCurrency,
    companyCurrency: currency,
  })
  const customsDutyRate = validateImportDutyRate(input.customsDutyRate)

  const cifValueOriginal = sumImportMoney([fobValue, freightCost, insuranceCost], cifCurrency)
  const cifValueLocal = mulMoney(cifValueOriginal, exchangeRate, currency)
  const customsDuty = percentOf(cifValueLocal, customsDutyRate, currency)
  const totalTaxes = customsDuty
  const totalLandedCost = sumMoney([cifValueLocal, customsDuty, additionalCosts], currency)

  return {
    currency,
    cifCurrency,
    fobValue,
    freightCost,
    insuranceCost,
    cifValueOriginal,
    exchangeRate,
    cifValueLocal,
    customsDutyRate,
    customsDuty,
    totalTaxes,
    additionalCosts,
    totalLandedCost,
  }
}

/**
 * Format a GCC customs breakdown into a human-readable summary in the company currency.
 */
export function formatTaxSummary(breakdown: ImportTaxBreakdown): string {
  const fmt = (value: string) => formatMoney(value, breakdown.currency)
  const lines = [
    `CIF Value (${breakdown.currency}): ${fmt(breakdown.cifValueLocal)}`,
    `  (CIF Original: ${breakdown.cifValueOriginal} ${breakdown.cifCurrency} x ${breakdown.exchangeRate})`,
    ``,
    `Customs Duty (${breakdown.customsDutyRate}%): ${fmt(breakdown.customsDuty)}`,
    `Additional Costs: ${fmt(breakdown.additionalCosts)}`,
    ``,
    `Total Taxes: ${fmt(breakdown.totalTaxes)}`,
    `Total Landed Cost: ${fmt(breakdown.totalLandedCost)}`,
  ]
  return lines.join('\n')
}
