import {
  compareMoneyExact,
  currencyDecimals,
  formatMoney,
  mulMoney,
  parseMoneyInput,
  percentOf,
  roundDecimal,
  sumMoney,
  type MoneyInput,
} from '@/lib/money'
import { DEFAULT_CUSTOMS_DUTY_RATE } from './tax-rates'

export class ImportTaxValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportTaxValidationError'
  }
}

export interface ImportTaxInput {
  fobValue: MoneyInput
  freightCost?: MoneyInput
  insuranceCost?: MoneyInput
  exchangeRate: MoneyInput
  customsDutyRate?: MoneyInput
  additionalCosts?: MoneyInput
  currency: string
}

export interface ImportTaxBreakdown {
  currency: string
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

const EXPONENT_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/
const DECIMAL_PATTERN = /^([+-]?)(\d*)(?:\.(\d*))?$/

function toExactDecimalText(value: MoneyInput, label: string): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new ImportTaxValidationError(`${label} must be a finite number`)
    }
  } else if (typeof value !== 'string') {
    throw new ImportTaxValidationError(`${label} must be a number or decimal string`)
  }

  const raw = typeof value === 'string' ? value.trim() : String(value)
  if (!raw) {
    throw new ImportTaxValidationError(`${label} is required`)
  }

  const match = EXPONENT_PATTERN.exec(raw)
  if (!match) return raw

  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2]
  const fracPart = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = intPart + fracPart
  const pointPosition = intPart.length + exponent

  if (pointPosition <= 0) return `${sign}0.${'0'.repeat(-pointPosition)}${digits}`
  if (pointPosition >= digits.length) return `${sign}${digits}${'0'.repeat(pointPosition - digits.length)}`
  return `${sign}${digits.slice(0, pointPosition)}.${digits.slice(pointPosition)}`
}

export function validateImportMoney(
  value: MoneyInput | undefined,
  currency: string,
  label: string,
  defaultZero = false,
): string {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    if (defaultZero) {
      const zero = parseMoneyInput('0', currency)
      return zero.ok ? zero.value : '0'
    }
    throw new ImportTaxValidationError(`${label} is required`)
  }

  const text = toExactDecimalText(value, label)
  const parsed = parseMoneyInput(text, currency)
  if (!parsed.ok) {
    if (parsed.reason === 'too_many_decimals') {
      throw new ImportTaxValidationError(
        `${label} cannot have more than ${currencyDecimals(currency)} decimal places for ${currency}`,
      )
    }
    if (parsed.reason === 'out_of_range') {
      throw new ImportTaxValidationError(`${label} exceeds the maximum allowed amount`)
    }
    throw new ImportTaxValidationError(`${label} must be a valid non-negative amount`)
  }

  if (compareMoneyExact(parsed.value, '0') < 0 || text.trim().startsWith('-')) {
    throw new ImportTaxValidationError(`${label} cannot be negative`)
  }

  return parsed.value
}

export function validateImportExchangeRate(value: MoneyInput): string {
  const text = toExactDecimalText(value, 'Exchange rate')
  const match = DECIMAL_PATTERN.exec(text)
  if (!match) {
    throw new ImportTaxValidationError('Exchange rate must be a valid positive number')
  }

  const sign = match[1]
  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? ''
  if (intPart === '' && fracPart === '') {
    throw new ImportTaxValidationError('Exchange rate must be a valid positive number')
  }
  if (sign === '-' || compareMoneyExact(text, '0') <= 0) {
    throw new ImportTaxValidationError('Exchange rate must be greater than zero')
  }

  return text
}

export function validateImportDutyRate(value: MoneyInput | undefined): string {
  const effective = value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
    ? DEFAULT_CUSTOMS_DUTY_RATE
    : value

  const text = toExactDecimalText(effective, 'Customs duty rate')
  const match = DECIMAL_PATTERN.exec(text)
  if (!match) {
    throw new ImportTaxValidationError('Customs duty rate must be a valid percentage')
  }

  const sign = match[1]
  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? ''
  if (intPart === '' && fracPart === '') {
    throw new ImportTaxValidationError('Customs duty rate must be a valid percentage')
  }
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
 * 1. CIF (original)   = FOB + Freight + Insurance
 * 2. CIF (local)      = round(CIF (original) x exchange rate)
 * 3. Customs Duty     = round(CIF (local) x customs duty rate / 100)
 * 4. Total Taxes      = Customs Duty
 * 5. Total Landed Cost = CIF (local) + Customs Duty + Additional Costs
 */
export function calculateImportTax(input: ImportTaxInput): ImportTaxBreakdown {
  if (!input.currency || typeof input.currency !== 'string' || !input.currency.trim()) {
    throw new ImportTaxValidationError('Company currency is required')
  }

  const currency = input.currency.trim()
  const fobValue = validateImportMoney(input.fobValue, currency, 'FOB value')
  const freightCost = validateImportMoney(input.freightCost, currency, 'Freight cost', true)
  const insuranceCost = validateImportMoney(input.insuranceCost, currency, 'Insurance cost', true)
  const additionalCosts = validateImportMoney(input.additionalCosts, currency, 'Additional costs', true)
  const exchangeRate = validateImportExchangeRate(input.exchangeRate)
  const customsDutyRate = validateImportDutyRate(input.customsDutyRate)

  const cifValueOriginal = sumMoney([fobValue, freightCost, insuranceCost], currency)
  const cifValueLocal = mulMoney(cifValueOriginal, exchangeRate, currency)
  const customsDuty = percentOf(cifValueLocal, customsDutyRate, currency)
  const totalTaxes = customsDuty
  const totalLandedCost = sumMoney([cifValueLocal, customsDuty, additionalCosts], currency)

  return {
    currency,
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
    `  (CIF Original: ${breakdown.cifValueOriginal} x ${breakdown.exchangeRate})`,
    ``,
    `Customs Duty (${breakdown.customsDutyRate}%): ${fmt(breakdown.customsDuty)}`,
    `Additional Costs: ${fmt(breakdown.additionalCosts)}`,
    ``,
    `Total Taxes: ${fmt(breakdown.totalTaxes)}`,
    `Total Landed Cost: ${fmt(breakdown.totalLandedCost)}`,
  ]
  return lines.join('\n')
}
