import {
  compareMoneyExact,
  MONEY_STORAGE_SCALE,
  MoneyRangeError,
  MoneyScaleError,
  roundDecimal,
  type FormatMoneyOptions,
  type MoneyInput,
} from '@/lib/money'

export interface ImportCurrencyInfo {
  code: ImportCurrencyCode
  name: string
  decimals: 0 | 2 | 3
}

/**
 * Accepted CIF (purchase) currencies for vehicle imports with their ISO 4217
 * minor-unit decimals. Kept alongside the dealership import calculator rather
 * than in `@/lib/money` (which is strictly GCC-only).
 */
export const IMPORT_PURCHASE_CURRENCIES = [
  { code: 'USD', name: 'US Dollar', decimals: 2 },
  { code: 'EUR', name: 'Euro', decimals: 2 },
  { code: 'GBP', name: 'British Pound', decimals: 2 },
  { code: 'JPY', name: 'Japanese Yen', decimals: 0 },
  { code: 'KWD', name: 'Kuwaiti Dinar', decimals: 3 },
  { code: 'SAR', name: 'Saudi Riyal', decimals: 2 },
  { code: 'AED', name: 'UAE Dirham', decimals: 2 },
  { code: 'BHD', name: 'Bahraini Dinar', decimals: 3 },
  { code: 'OMR', name: 'Omani Rial', decimals: 3 },
  { code: 'QAR', name: 'Qatari Riyal', decimals: 2 },
  { code: 'JOD', name: 'Jordanian Dinar', decimals: 3 },
  { code: 'CNY', name: 'Chinese Yuan', decimals: 2 },
  { code: 'AUD', name: 'Australian Dollar', decimals: 2 },
  { code: 'CAD', name: 'Canadian Dollar', decimals: 2 },
  { code: 'CHF', name: 'Swiss Franc', decimals: 2 },
  { code: 'SGD', name: 'Singapore Dollar', decimals: 2 },
  { code: 'THB', name: 'Thai Baht', decimals: 2 },
  { code: 'KRW', name: 'South Korean Won', decimals: 0 },
  { code: 'INR', name: 'Indian Rupee', decimals: 2 },
] as const

export const IMPORT_CURRENCY_CODES = [
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'KWD',
  'SAR',
  'AED',
  'BHD',
  'OMR',
  'QAR',
  'JOD',
  'CNY',
  'AUD',
  'CAD',
  'CHF',
  'SGD',
  'THB',
  'KRW',
  'INR',
] as const

export type ImportCurrencyCode = (typeof IMPORT_CURRENCY_CODES)[number]

const IMPORT_CURRENCY_MAP: ReadonlyMap<string, (typeof IMPORT_PURCHASE_CURRENCIES)[number]> = new Map(
  IMPORT_PURCHASE_CURRENCIES.map((entry) => [entry.code, entry]),
)

export function isSupportedImportCurrency(code: string): code is ImportCurrencyCode {
  return IMPORT_CURRENCY_MAP.has(code)
}

/**
 * ISO 4217 decimal places for an import currency (0, 2, or 3).
 * Falls back to 2 only for display of legacy/unknown codes.
 */
export function getImportCurrencyDecimals(code: string): 0 | 2 | 3 {
  return IMPORT_CURRENCY_MAP.get(code)?.decimals ?? 2
}

/** Input `step` attribute matching the import currency's ISO 4217 decimals. */
export function importMoneyInputStep(code: string): '1' | '0.01' | '0.001' {
  const decimals = getImportCurrencyDecimals(code)
  if (decimals === 0) return '1'
  return decimals === 3 ? '0.001' : '0.01'
}

const ZERO = BigInt(0)

function toScaledUnits(text: string, scale: number): bigint {
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const [intPart = '0', fracPart = ''] = unsigned.split('.')
  const paddedFrac = fracPart.slice(0, scale).padEnd(scale, '0')
  const units = BigInt((intPart || '0') + paddedFrac)
  return negative ? -units : units
}

function formatUnits(units: bigint, scale: number): string {
  const negative = units < ZERO
  let digits = (negative ? -units : units).toString()
  if (scale === 0) {
    return `${negative ? '-' : ''}${digits}`
  }
  if (digits.length <= scale) {
    digits = digits.padStart(scale + 1, '0')
  }
  const whole = digits.slice(0, digits.length - scale)
  const frac = digits.slice(digits.length - scale)
  return `${negative ? '-' : ''}${whole}.${frac}`
}

/**
 * Sum decimal amounts at an import currency's exact ISO 4217 decimals (0, 2, or 3)
 * using BigInt minor-unit arithmetic.
 */
export function sumImportMoney(values: readonly MoneyInput[], currency: string): string {
  const decimals = getImportCurrencyDecimals(currency)
  let totalUnits = ZERO
  for (const val of values) {
    const rounded = roundDecimal(val, decimals)
    totalUnits += toScaledUnits(rounded, decimals)
  }
  return formatUnits(totalUnits, decimals)
}

/**
 * Format an import (CIF) money amount at its ISO 4217 decimals (0, 2, or 3)
 * without using `@/lib/money`'s GCC-only 2-decimal fallback.
 */
export function formatImportMoney(
  value: MoneyInput | null | undefined,
  currency: string,
  opts?: FormatMoneyOptions,
): string {
  const decimals = getImportCurrencyDecimals(currency)
  const normalized = roundDecimal(
    value === null || value === undefined || value === '' ? '0' : value,
    decimals,
  )
  const negative = normalized.startsWith('-')
  const unsigned = negative ? normalized.slice(1) : normalized
  const dotIndex = unsigned.indexOf('.')
  const whole = dotIndex === -1 ? unsigned : unsigned.slice(0, dotIndex)
  const frac = dotIndex === -1 ? '' : unsigned.slice(dotIndex + 1)

  const groupedWhole = new Intl.NumberFormat(opts?.locale || 'en-US', {
    useGrouping: true,
    maximumFractionDigits: 0,
  }).format(BigInt(whole || '0'))

  const formattedNumber = frac
    ? `${negative ? '-' : ''}${groupedWhole}.${frac}`
    : `${negative ? '-' : ''}${groupedWhole}`

  if (opts?.symbol === false) return formattedNumber
  return `${currency} ${formattedNumber}`
}

/**
 * Check whether an import money string is strictly positive without rounding.
 */
export function isPositiveImportMoney(value: string | null | undefined): boolean {
  if (value == null || value === '') return false
  return compareMoneyExact(value, '0') > 0
}

/**
 * Format a validated import amount for a `numeric(16, 3)` money column, checking
 * whole-digit capacity and storage scale against the import currency's ISO 4217 decimals.
 */
export function toImportDbAmount(
  value: MoneyInput,
  currency: string,
  integerDigits = 13,
): string {
  const decimals = getImportCurrencyDecimals(currency)
  const rounded = roundDecimal(value, decimals)
  const unsigned = rounded.startsWith('-') ? rounded.slice(1) : rounded
  const [wholePart = '', fracPart = ''] = unsigned.split('.')
  const wholeDigits = wholePart.replace(/^0+/, '').length
  if (wholeDigits > integerDigits) {
    throw new MoneyRangeError(
      `Money value ${rounded} does not fit a column with ${integerDigits} whole digits`,
    )
  }
  if (fracPart.length > MONEY_STORAGE_SCALE) {
    throw new MoneyScaleError(
      `Money value ${rounded} has more precision than the ${MONEY_STORAGE_SCALE}-decimal money columns can hold`,
    )
  }
  return roundDecimal(rounded, MONEY_STORAGE_SCALE)
}
