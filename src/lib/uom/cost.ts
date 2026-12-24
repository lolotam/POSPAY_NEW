import { isDeepStrictEqual } from 'node:util'
import { parseConversionFactor } from './decimal'
import { currencyDecimals } from '@/lib/money/currencies'
import type { TaxBreakdownJson } from '@/lib/utils/tax-template'
import { exactDecimalToString, formatScaledFixed, parseExactDecimal, pow10 } from './decimal'
import { uomError } from './errors'
import { allocateReturnEntitlement, calculateBaseCost, minorFromAmount as minor, roundHalfUpRatio } from './money'
import { parseBaseQuantityText } from './quantity'

export const zero = BigInt(0)
export const mills = (q: string) => parseBaseQuantityText(q).mills
export const money = (n: bigint, c: string) => formatScaledFixed(n * pow10(3 - currencyDecimals(c)), 3)

export function check(ok: unknown): asserts ok {
  if (!ok) throw uomError('UOM_SNAPSHOT_INVALID')
}

export function assertAmount(input: unknown, expected: string, currency: string) {
  if (input !== undefined && minor(input, currency) !== minor(expected, currency)) throw uomError('UOM_TOTAL_MISMATCH')
}

export function basis(price: string, currency: string, tax = '0', breakdown?: TaxBreakdownJson[] | null,
  discounts = { line: '0', document: '0' }) {
  const amount = (s: string) => minor(s, currency)
  const fmt = (n: bigint) => money(n, currency)
  const taxes = breakdown?.length ? breakdown : amount(tax) === zero ? [] : [
    { taxName: 'Flat tax', taxComponentId: null, rate: 0, includedInPrice: false, accountId: null, amount: tax },
  ]
  const taxComponents = taxes.map(t => ({
    id: t.taxComponentId || t.taxName, name: t.taxName, rate: exactDecimalToString(parseExactDecimal(String(t.rate), { allowZero: true }), { fixedScale: 3 }),
    accountId: t.accountId, inclusive: t.includedInPrice, amount: fmt(amount(t.amount)),
  }))
  const sum = taxComponents.reduce((n, t) => n + amount(t.amount), zero)
  check(sum === amount(tax))
  const line = amount(discounts.line), document = amount(discounts.document)
  const net = amount(price) - line - document - taxComponents.reduce((n, t) => t.inclusive ? n + amount(t.amount) : n, zero)
  check(net >= zero)
  return { currency, subtotal: fmt(amount(price)), discounts: { line: fmt(line), document: fmt(document) },
    taxComponents, netSubtotal: fmt(net), total: fmt(net + sum), eligibleCost: fmt(net) }
}

export type Components = ReturnType<typeof basis>
export type Share = { quantity: string; value: Components }

export function assertComponents(input: unknown, expected: Components) {
  if (input !== undefined && !isDeepStrictEqual(input, expected)) throw uomError('UOM_TOTAL_MISMATCH')
}

// Project only for display. Allocations always use the original component amounts.
export function projectedPrice(line: { unitPrice: string; conversionFactor: string | null }, factor: string, c: string) {
  return money(roundHalfUpRatio(minor(line.unitPrice, c) * parseConversionFactor(factor).scaled9,
    parseConversionFactor(line.conversionFactor ?? '1').scaled9), c)
}

export function evidence(raw: unknown, currency: string, total: string | null) {
  const v = raw as Components
  check(v && v.currency === currency && v.total === total && Array.isArray(v.taxComponents))
  check(v.discounts && v.taxComponents.every(t => t && t.id && t.name && typeof t.inclusive === 'boolean'
    && (t.accountId === null || typeof t.accountId === 'string') && /^\d+\.\d{3}$/.test(t.rate)))
  for (const s of [v.subtotal, v.discounts.line, v.discounts.document, v.netSubtotal, v.eligibleCost, v.total,
    ...v.taxComponents.map(t => t.amount)]) {
    check(typeof s === 'string' && /^\d+\.\d{3}$/.test(s))
    minor(s, currency)
  }
  check(v.eligibleCost === v.netSubtotal)
  const tax = v.taxComponents.reduce((n, t) => n + minor(t.amount, currency), zero)
  check(minor(v.netSubtotal, currency) + tax === minor(v.total, currency))
  return v
}

// Prior shares are actual active allocations, including any rounding residuals.
export function allocate(source: Components, quantity: string, prior: Share[], take: string): Components {
  const c = source.currency
  const cumulative = prior.reduce((n, row) => n + mills(row.quantity), mills(take))
  check(mills(quantity) > zero && cumulative <= mills(quantity) && mills(take) >= zero)
  for (const { value } of prior) check(value.currency === c && value.taxComponents.length === source.taxComponents.length)
  const part = (read: (v: Components) => string) => {
    const originalMinor = minor(read(source), c)
    const used = prior.reduce((n, row) => n + minor(read(row.value), c), zero)
    check(used <= originalMinor)
    return money(allocateReturnEntitlement({ originalMinor, originalBaseMills: mills(quantity),
      cumulativeReturnedBaseMills: cumulative, previouslyAllocatedMinor: used }), c)
  }
  const taxComponents = source.taxComponents.map((t, i) => ({
    ...t, amount: part(v => {
      const saved = v.taxComponents[i]
      check(saved?.id === t.id && saved.rate === t.rate && saved.name === t.name &&
        saved.inclusive === t.inclusive && saved.accountId === t.accountId)
      return v.taxComponents[i].amount
    }),
  }))
  const netSubtotal = part(v => v.netSubtotal)
  const total = money(taxComponents.reduce((n, t) => n + minor(t.amount, c), minor(netSubtotal, c)), c)
  return { currency: c, subtotal: part(v => v.subtotal), netSubtotal, total, taxComponents,
    discounts: { line: part(v => v.discounts.line), document: part(v => v.discounts.document) },
    eligibleCost: part(v => v.eligibleCost) }
}

export function unitCost({ quantity, value }: Share) {
  return calculateBaseCost({ commercialValueMinor: minor(value.eligibleCost, value.currency),
    baseMills: mills(quantity), currency: value.currency })
}

export function weightedCost(stock: string, cost: string, incoming: Share[]) {
  const c = incoming[0].value.currency
  const baseMills = incoming.reduce((n, s) => n + mills(s.quantity), zero)
  const commercialValueMinor = incoming.reduce((n, s) => n + minor(s.value.eligibleCost, c), zero)
  const units = mills(stock) + baseMills
  const value = mills(stock) * minor(cost, c) + commercialValueMinor * BigInt(1000)
  return units > zero && value >= zero ? money(roundHalfUpRatio(value, units), c)
    : calculateBaseCost({ commercialValueMinor, baseMills, currency: c }).amount
}
