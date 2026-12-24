/**
 * Station 6.1 (T104): exact original-line return entitlement and the read-only
 * return previews of a sale and of a purchase.
 *
 * The monetary entitlement of a return is allocated from the historical
 * components of the original document line using the original physical base
 * quantity. Nothing in this module writes to the database: both previews run
 * inside the read-only tenant transaction of their route and answer the same
 * refusal contract as posting.
 */

import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import {
  customerCreditTransactions,
  items,
  itemUnits,
  loyaltyTransactions,
  payments,
  purchaseItems,
  purchaseReceiptItems,
  purchaseReceipts,
  purchases,
  refunds,
  saleItems,
  sales,
  unitsOfMeasure,
  warehouses,
} from '@/lib/db/schema'
import {
  COMPANY_SCOPE,
  visibleRow,
  withScopeElevated,
  type BranchScope,
  type ScopeElevationClient,
} from '@/lib/branches/scope'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { assertStampsAgree } from '@/lib/branches/writers'
import { absMoney, addMoney, compareMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { paymentRowsInTenderOrder } from '@/lib/sales/payment-order'
import { computeRefundedByMethod } from '@/lib/sales/refund-consumption'
import {
  computeReturnRefundPlan,
  computeTenderChannels,
  saleRefundRows,
  validateRefundSplit,
} from '@/lib/sales/tenders'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { lineTotalOf, loyaltyReturnBasis, loyaltyReturnMoney } from '@/lib/sales/loyalty-return'
import { includedDeliveryFee } from '@/lib/sales/included-delivery-fee'
import {
  originalServiceChargeEvidence,
  ServiceChargeMismatch,
  serviceChargeEntitlementForReturn,
  sumPriorServiceReversals,
  type OriginalServiceChargeEvidence,
} from '@/lib/sales/service-charge-return'
import { evidence, money } from './cost'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'
import {
  allocateReturnEntitlement,
  amountFromMinor,
  minorFromAmount,
  roundHalfUpRatio,
} from './money'
import {
  exactDecimalToString,
  formatConversionFactor,
  formatQuantityIncrement,
  parseConversionFactor,
  parseExactDecimal,
  parseQuantityIncrement,
} from './decimal'
import {
  assertBaseQuantityAssertion,
  assertFactorAssertion,
  hasOwnKey,
  isValidUuid,
  parseItemUnitId,
  parseUnitVersion,
  readRootContractVersion,
  rejectMisplacedVersionFields,
} from './snapshot'
import {
  assertQuantityIncrement,
  convertToBaseExact,
  formatBaseQuantity,
  parseAggregateBaseQuantityMills,
  parseQuantity,
  requireInventoryQuantity,
} from './quantity'
import { uomError } from './errors'
import type { ConversionFactor, ExactDecimal } from './types'

export { allocateReturnEntitlement }
export type { ReturnEntitlementInput } from './money'

/** A return line that points at the line of a gift card is refused with 400. */
export class GiftCardNotReturnableError extends Error {
  readonly code = 'GIFT_CARD_NOT_RETURNABLE' as const
  readonly status = 400 as const

  constructor(itemName: string) {
    super(`Gift card item "${itemName}" cannot be returned`)
    this.name = 'GiftCardNotReturnableError'
  }
}

const ZERO = BigInt(0)
const ONE = BigInt(1)
const THOUSAND = BigInt(1000)
const ONE_SCALED9 = BigInt(1000000000)

// ============================================================================
// 1. Exact component allocation
// ============================================================================

/** The unsigned historical component amounts of one original returnable line. */
export interface ReturnComponentAmounts {
  gross: bigint
  discount: bigint
  tax: bigint
  exclusiveTax: bigint
  invoiceDiscount: bigint
  cost: bigint
  loyalty: bigint
}

const COMPONENT_KEYS = [
  'gross',
  'discount',
  'tax',
  'exclusiveTax',
  'invoiceDiscount',
  'cost',
  'loyalty',
] as const

type ComponentKey = (typeof COMPONENT_KEYS)[number]

function emptyComponents(): ReturnComponentAmounts {
  return {
    gross: ZERO,
    discount: ZERO,
    tax: ZERO,
    exclusiveTax: ZERO,
    invoiceDiscount: ZERO,
    cost: ZERO,
    loyalty: ZERO,
  }
}

function addComponentAmounts(left: ReturnComponentAmounts, right: ReturnComponentAmounts): ReturnComponentAmounts {
  return {
    gross: left.gross + right.gross,
    discount: left.discount + right.discount,
    tax: left.tax + right.tax,
    exclusiveTax: left.exclusiveTax + right.exclusiveTax,
    invoiceDiscount: left.invoiceDiscount + right.invoiceDiscount,
    cost: left.cost + right.cost,
    loyalty: left.loyalty + right.loyalty,
  }
}

function subtractComponentAmounts(left: ReturnComponentAmounts, right: ReturnComponentAmounts): ReturnComponentAmounts {
  return {
    gross: maxZero(left.gross - right.gross),
    discount: maxZero(left.discount - right.discount),
    tax: maxZero(left.tax - right.tax),
    exclusiveTax: maxZero(left.exclusiveTax - right.exclusiveTax),
    invoiceDiscount: maxZero(left.invoiceDiscount - right.invoiceDiscount),
    cost: maxZero(left.cost - right.cost),
    loyalty: maxZero(left.loyalty - right.loyalty),
  }
}

function componentStrings(components: ReturnComponentAmounts, currency: string): Record<ComponentKey, string> {
  return {
    gross: amountFromMinor(components.gross, currency),
    discount: amountFromMinor(components.discount, currency),
    tax: amountFromMinor(components.tax, currency),
    exclusiveTax: amountFromMinor(components.exclusiveTax, currency),
    invoiceDiscount: amountFromMinor(components.invoiceDiscount, currency),
    cost: amountFromMinor(components.cost, currency),
    loyalty: amountFromMinor(components.loyalty, currency),
  }
}

function validateComponentState(original: ReturnComponentAmounts, prior: ReturnComponentAmounts): void {
  for (const key of COMPONENT_KEYS) {
    const originalMinor = original[key]
    const allocatedMinor = prior[key]
    if (originalMinor < ZERO) {
      throw uomError('UOM_SNAPSHOT_INVALID', `The original ${key} component is negative`)
    }
    if (allocatedMinor < ZERO || allocatedMinor > originalMinor) {
      throw uomError('UOM_SNAPSHOT_INVALID', `The prior ${key} allocation is inconsistent`)
    }
  }
}

export interface AllocateLineReturnComponentsInput {
  original: {
    baseMills: bigint
    components: ReturnComponentAmounts
  }
  prior: {
    returnedBaseMills: bigint
    allocated: ReturnComponentAmounts
  }
  requestedBaseMills: bigint
  overQuantityCode?: 'RETURN_ITEM_OVER_QUANTITY' | 'UOM_SUPPLIER_RETURN_OVER_QUANTITY'
  alreadyReturnedCode?: 'RETURN_ITEM_ALREADY_RETURNED' | 'UOM_SUPPLIER_RETURN_OVER_QUANTITY'
}

export interface AllocateLineReturnComponentsResult {
  allocated: ReturnComponentAmounts
  nextReturnedBaseMills: bigint
  nextAllocated: ReturnComponentAmounts
  /** The remaining base quantity before this allocation. */
  remainingBaseMills: bigint
  /** The remaining base quantity after this allocation. */
  remainingAfter: bigint
  /** The remaining base quantity after this allocation. */
  remainingBaseAfterMills: bigint
}

/**
 * Allocates one request's share of every historical component of an original
 * line, cumulatively over the physical base quantity already returned.
 */
export function allocateLineReturnComponents(
  input: AllocateLineReturnComponentsInput,
): AllocateLineReturnComponentsResult {
  if (input.original.baseMills <= ZERO) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The original base quantity must be positive')
  }
  if (input.prior.returnedBaseMills < ZERO || input.prior.returnedBaseMills > input.original.baseMills) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The prior returned base quantity is inconsistent')
  }
  validateComponentState(input.original.components, input.prior.allocated)
  if (input.requestedBaseMills <= ZERO) {
    throw uomError('UOM_QTY_INVALID', 'The return quantity must be positive')
  }

  const priorRemaining = input.original.baseMills - input.prior.returnedBaseMills
  if (priorRemaining <= ZERO) {
    throw uomError(input.alreadyReturnedCode ?? 'RETURN_ITEM_ALREADY_RETURNED')
  }
  if (input.requestedBaseMills > priorRemaining) {
    throw uomError(input.overQuantityCode ?? 'RETURN_ITEM_OVER_QUANTITY')
  }

  const nextReturnedBaseMills = input.prior.returnedBaseMills + input.requestedBaseMills
  const allocated = emptyComponents()
  const nextAllocated = emptyComponents()

  for (const key of COMPONENT_KEYS) {
    const value = allocateReturnEntitlement({
      originalMinor: input.original.components[key],
      originalBaseMills: input.original.baseMills,
      cumulativeReturnedBaseMills: nextReturnedBaseMills,
      previouslyAllocatedMinor: input.prior.allocated[key],
    })
    allocated[key] = value
    nextAllocated[key] = input.prior.allocated[key] + value
  }

  const remainingBaseAfterMills = input.original.baseMills - nextReturnedBaseMills
  return {
    allocated,
    nextReturnedBaseMills,
    nextAllocated,
    remainingBaseMills: priorRemaining,
    remainingAfter: remainingBaseAfterMills,
    remainingBaseAfterMills,
  }
}

// ============================================================================
// 2. Tax breakdown allocation
// ============================================================================

export type ReturnTaxBreakdownItem = Omit<TaxBreakdownItem, 'amount'> & { amount: string; name?: string }

export type ReturnTaxComponentInput =
  | TaxBreakdownItem
  | {
      name: string
      rate: number
      accountId: string | null
      includedInPrice: boolean
      amount: number | string
      taxComponentId?: string | null
    }

export interface AllocateTaxBreakdownForReturnInput {
  originalComponents: readonly ReturnTaxComponentInput[]
  priorAllocatedByIndex: readonly bigint[]
  originalBaseMills: bigint
  priorReturnedBaseMills: bigint
  requestedBaseMills: bigint
  currency: string
}

export interface AllocateTaxBreakdownForReturnResult {
  items: ReturnTaxBreakdownItem[]
  allocatedMinorByIndex: bigint[]
  exclusiveMinor: bigint
}

function nonNegativeStoredMinor(value: unknown, currency: string): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is not a decimal')
  }
  let text: string
  try {
    text = moneyText(value, currency)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is invalid')
  }
  if (compareMoney(text, '0', currency) < 0) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A return component amount must not be negative')
  }
  try {
    return minorFromAmount(text, currency)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is invalid')
  }
}

function storedMoneyMinor(value: unknown, currency: string): bigint {
  if (value === null || value === undefined) return ZERO
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is not a decimal')
  }
  let text: string
  try {
    text = moneyText(value, currency)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is invalid')
  }
  const absolute = compareMoney(text, '0', currency) < 0 ? subMoney('0', text, currency) : text
  try {
    return minorFromAmount(absolute, currency)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is invalid')
  }
}

/**
 * Allocates the tax components of a return cumulatively from the original
 * stored breakdown, preserving every component's metadata.
 */
export function allocateTaxBreakdownForReturn(
  input: AllocateTaxBreakdownForReturnInput,
): AllocateTaxBreakdownForReturnResult {
  if (input.originalBaseMills <= ZERO) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The original base quantity must be positive')
  }
  if (input.priorReturnedBaseMills < ZERO || input.priorReturnedBaseMills > input.originalBaseMills) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The prior returned base quantity is inconsistent')
  }
  if (input.originalComponents.length !== input.priorAllocatedByIndex.length) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The prior tax allocation list does not match the tax components')
  }

  const components: Array<{ item: ReturnTaxComponentInput; originalMinor: bigint; priorMinor: bigint }> = []
  for (const [index, component] of input.originalComponents.entries()) {
    const rawAmount = (component as unknown as { amount?: unknown }).amount
    const originalMinor = nonNegativeStoredMinor(rawAmount, input.currency)
    const priorMinor = input.priorAllocatedByIndex[index]
    if (priorMinor < ZERO || priorMinor > originalMinor) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A prior tax component allocation is inconsistent')
    }
    components.push({ item: component, originalMinor, priorMinor })
  }

  if (input.requestedBaseMills <= ZERO) {
    throw uomError('UOM_QTY_INVALID', 'The return quantity must be positive')
  }
  const priorRemaining = input.originalBaseMills - input.priorReturnedBaseMills
  if (priorRemaining <= ZERO) {
    throw uomError('RETURN_ITEM_ALREADY_RETURNED')
  }
  if (input.requestedBaseMills > priorRemaining) {
    throw uomError('RETURN_ITEM_OVER_QUANTITY')
  }

  const cumulativeReturnedBaseMills = input.priorReturnedBaseMills + input.requestedBaseMills
  const allocatedMinorByIndex: bigint[] = []
  let exclusiveMinor = ZERO
  const items: ReturnTaxBreakdownItem[] = []

  for (const component of components) {
    const minor = allocateReturnEntitlement({
      originalMinor: component.originalMinor,
      originalBaseMills: input.originalBaseMills,
      cumulativeReturnedBaseMills,
      previouslyAllocatedMinor: component.priorMinor,
    })
    allocatedMinorByIndex.push(minor)
    if (component.item.includedInPrice !== true) exclusiveMinor += minor
    const source = component.item as unknown as Record<string, unknown>
    const rawTaxName = typeof source.taxName === 'string' ? source.taxName : undefined
    const rawName = typeof source.name === 'string' ? source.name : undefined
    const rawRate = typeof source.rate === 'number' ? source.rate : Number(source.rate ?? 0)
    const normalized: ReturnTaxBreakdownItem = {
      taxName: rawTaxName ?? rawName ?? '',
      ...(rawName !== undefined ? { name: rawName } : {}),
      rate: Number.isFinite(rawRate) ? rawRate : 0,
      accountId: typeof source.accountId === 'string' ? source.accountId : null,
      includedInPrice: source.includedInPrice === true,
      amount: amountFromMinor(minor, input.currency),
    }
    if (Object.prototype.hasOwnProperty.call(source, 'taxComponentId')) {
      normalized.taxComponentId = typeof source.taxComponentId === 'string' ? source.taxComponentId : null
    }
    items.push(normalized)
  }

  return { items, allocatedMinorByIndex, exclusiveMinor }
}

// ============================================================================
// 3. Strict v1 return preview request parsers
// ============================================================================

export interface ReturnPreviewRefundPayment {
  method: string
  amount: string
}

interface ParsedReturnPreviewLineBase {
  itemId: string | null
  itemUnitId: string
  unitVersion: number
  quantity: string
  quantityExact: ExactDecimal
  conversionFactor?: ConversionFactor
  conversionFactorText?: string
  baseQuantity?: ExactDecimal
  baseQuantityText?: string
}

export interface SaleReturnPreviewLineInput extends ParsedReturnPreviewLineBase {
  originalSaleItemId: string
}

export interface PurchaseReturnPreviewLineInput extends ParsedReturnPreviewLineBase {
  originalPurchaseItemId: string
}

export interface SaleReturnPreviewRequest {
  items: SaleReturnPreviewLineInput[]
  refundPayments?: ReturnPreviewRefundPayment[]
}

export interface PurchaseReturnPreviewRequest {
  items: PurchaseReturnPreviewLineInput[]
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseOriginalLineId(line: Record<string, unknown>, key: 'originalSaleItemId' | 'originalPurchaseItemId'): string {
  const raw = line[key]
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    throw uomError('UOM_ORIGINAL_LINE_REQUIRED')
  }
  if (typeof raw !== 'string') {
    throw uomError('UOM_REFERENCE_INVALID', 'The original document line is not a valid identifier')
  }
  const trimmed = raw.trim()
  if (!isValidUuid(trimmed)) {
    throw uomError('UOM_REFERENCE_INVALID', 'The original document line is not a valid identifier')
  }
  return trimmed
}

function parseOptionalDecimalAssertion(
  line: Record<string, unknown>,
  key: 'conversionFactor' | 'baseQuantity',
): { factor?: ConversionFactor; factorText?: string; base?: ExactDecimal; baseText?: string } {
  if (!hasOwnKey(line, key)) return {}
  const raw = line[key]
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw uomError('UOM_SNAPSHOT_INVALID', `${key} must be a non-empty decimal string`)
  }
  if (key === 'conversionFactor') {
    try {
      const factor = parseConversionFactor(raw)
      return { factor, factorText: formatConversionFactor(factor) }
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor is malformed')
    }
  }
  try {
    const parsed = parseExactDecimal(raw, {
      allowNegative: true,
      allowZero: true,
      maxIntegerDigits: 12,
      maxScale: 6,
    })
    return { base: parsed, baseText: exactDecimalToString(parsed) }
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity is malformed')
  }
}

function parseRequestedLineBase(rawLine: unknown): ParsedReturnPreviewLineBase {
  if (!isObjectRecord(rawLine)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Each return line must be an object')
  }
  rejectMisplacedVersionFields(rawLine)

  if (!hasOwnKey(rawLine, 'itemUnitId')) {
    throw uomError('UOM_UNIT_REQUIRED')
  }
  const itemUnitId = parseItemUnitId(rawLine.itemUnitId)
  const unitVersion = parseUnitVersion(rawLine.unitVersion)

  const quantityExact = parseQuantity(rawLine.quantity)
  const quantity = exactDecimalToString(quantityExact)

  let itemId: string | null = null
  if (hasOwnKey(rawLine, 'itemId') && rawLine.itemId !== null && rawLine.itemId !== undefined) {
    if (typeof rawLine.itemId !== 'string' || !isValidUuid(rawLine.itemId.trim())) {
      throw uomError('UOM_REFERENCE_INVALID', 'The item identifier is not valid')
    }
    itemId = rawLine.itemId.trim()
  }

  const factorAssertion = parseOptionalDecimalAssertion(rawLine, 'conversionFactor')
  const baseAssertion = parseOptionalDecimalAssertion(rawLine, 'baseQuantity')

  return {
    itemId,
    itemUnitId,
    unitVersion,
    quantity,
    quantityExact,
    ...(factorAssertion.factor !== undefined
      ? { conversionFactor: factorAssertion.factor, conversionFactorText: factorAssertion.factorText }
      : {}),
    ...(baseAssertion.base !== undefined
      ? { baseQuantity: baseAssertion.base, baseQuantityText: baseAssertion.baseText }
      : {}),
  }
}

function parseRequestRoot(raw: unknown): Record<string, unknown> {
  const version = readRootContractVersion(raw)
  if (version !== 'v1') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Return preview requires uomContractVersion 1')
  }
  if (!isObjectRecord(raw)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The request body must be an object')
  }
  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    throw uomError('UOM_QTY_INVALID', 'At least one return line is required')
  }
  return raw
}

function parseRefundPayments(raw: unknown): ReturnPreviewRefundPayment[] {
  if (!Array.isArray(raw)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'refundPayments must be an array')
  }
  return raw.map((entry) => {
    if (!isObjectRecord(entry)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Each refund payment must be an object')
    }
    const method = entry.method
    if (typeof method !== 'string' || method.trim() === '') {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A refund payment method is required')
    }
    const rawAmount = entry.amount
    if (typeof rawAmount !== 'string' && typeof rawAmount !== 'number') {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A refund payment amount is required')
    }
    try {
      const parsed = parseExactDecimal(rawAmount, {
        allowNegative: false,
        allowZero: true,
        maxIntegerDigits: 11,
        maxScale: 3,
      })
      return { method: method.trim(), amount: exactDecimalToString(parsed) }
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'A refund payment amount is not a non-negative decimal')
    }
  })
}

export function parseSaleReturnPreviewRequest(raw: unknown): SaleReturnPreviewRequest {
  const body = parseRequestRoot(raw)
  const lines = body.items as unknown[]
  const items = lines.map((rawLine) => {
    if (!isObjectRecord(rawLine)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Each return line must be an object')
    }
    rejectMisplacedVersionFields(rawLine)
    const originalSaleItemId = parseOriginalLineId(rawLine, 'originalSaleItemId')
    const base = parseRequestedLineBase(rawLine)
    return { originalSaleItemId, ...base }
  })
  let refundPayments: ReturnPreviewRefundPayment[] | undefined
  if (hasOwnKey(body, 'refundPayments') && body.refundPayments !== undefined) {
    refundPayments = parseRefundPayments(body.refundPayments)
  }
  return {
    items,
    ...(refundPayments !== undefined ? { refundPayments } : {}),
  }
}

export function parsePurchaseReturnPreviewRequest(raw: unknown): PurchaseReturnPreviewRequest {
  const body = parseRequestRoot(raw)
  const lines = body.items as unknown[]
  const items = lines.map((rawLine) => {
    if (!isObjectRecord(rawLine)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Each return line must be an object')
    }
    rejectMisplacedVersionFields(rawLine)
    const originalPurchaseItemId = parseOriginalLineId(rawLine, 'originalPurchaseItemId')
    const base = parseRequestedLineBase(rawLine)
    return { originalPurchaseItemId, ...base }
  })
  return { items }
}

// ============================================================================
// 4. Internal helpers: stored values, tax breakdowns, largest-remainder split
// ============================================================================

function absStoredBaseMills(value: unknown): bigint {
  if (value === null || value === undefined) return ZERO
  const mills = parseAggregateBaseQuantityMills(value, { allowNegative: true })
  return mills < ZERO ? -mills : mills
}

function parseStoredFactor(value: string): ConversionFactor {
  try {
    return parseConversionFactor(value)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored conversion factor is invalid')
  }
}

function parseStoredIncrement(value: string): ReturnType<typeof parseQuantityIncrement> {
  try {
    return parseQuantityIncrement(value)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The stored quantity increment is invalid')
  }
}

interface ParsedTaxBreakdown {
  items: TaxBreakdownItem[]
  minors: bigint[]
  exclusiveMinor: bigint
}

function parseTaxBreakdown(raw: unknown, currency: string): ParsedTaxBreakdown {
  if (!Array.isArray(raw)) return { items: [], minors: [], exclusiveMinor: ZERO }
  const items: TaxBreakdownItem[] = []
  const minors: bigint[] = []
  let exclusiveMinor = ZERO
  for (const entry of raw) {
    if (!isObjectRecord(entry)) continue
    const rawAmount = entry.amount
    if (typeof rawAmount !== 'string' && typeof rawAmount !== 'number') continue
    let amountMinor: bigint
    try {
      amountMinor = nonNegativeStoredMinor(rawAmount, currency)
    } catch {
      continue
    }
    const rateValue = typeof entry.rate === 'number' ? entry.rate : Number(entry.rate ?? 0)
    const rawName = typeof entry.name === 'string' ? entry.name : undefined
    const item = {
      ...(entry.taxComponentId !== undefined
        ? { taxComponentId: typeof entry.taxComponentId === 'string' ? entry.taxComponentId : null }
        : {}),
      taxName: typeof entry.taxName === 'string'
        ? entry.taxName
        : (rawName ?? ''),
      ...(rawName !== undefined ? { name: rawName } : {}),
      rate: Number.isFinite(rateValue) ? rateValue : 0,
      amount: rawAmount as number,
      accountId: typeof entry.accountId === 'string' ? entry.accountId : null,
      includedInPrice: entry.includedInPrice === true,
    } as TaxBreakdownItem
    items.push(item)
    minors.push(amountMinor)
    if (!item.includedInPrice) exclusiveMinor += amountMinor
  }
  return { items, minors, exclusiveMinor }
}

/** Largest-remainder split of an unsigned minor amount over non-negative weights. */
function allocateMinorTotal(total: bigint, weights: readonly bigint[]): bigint[] {
  if (weights.length === 0) return []
  if (total === ZERO) return weights.map(() => ZERO)
  let effectiveWeights = weights.map((w) => (w < ZERO ? ZERO : w))
  let sum = effectiveWeights.reduce((acc, w) => acc + w, ZERO)
  if (sum === ZERO) {
    effectiveWeights = weights.map(() => ONE)
    sum = BigInt(effectiveWeights.length)
  }
  const shares: bigint[] = []
  let distributed = ZERO
  const remainders: Array<{ index: number; remainder: bigint }> = []
  for (const [index, weight] of effectiveWeights.entries()) {
    const numerator = total * weight
    const share = numerator / sum
    shares.push(share)
    distributed += share
    remainders.push({ index, remainder: numerator % sum })
  }
  let leftover = total - distributed
  remainders.sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index
    return a.remainder > b.remainder ? -1 : 1
  })
  for (const entry of remainders) {
    if (leftover <= ZERO) break
    shares[entry.index] += ONE
    leftover -= ONE
  }
  return shares
}

function maxZero(value: bigint): bigint {
  return value > ZERO ? value : ZERO
}

// ============================================================================
// 5. Unit resolution for return lines
// ============================================================================

interface ItemContext {
  id: string
  name: string
  isGiftCard: boolean
  isActive: boolean
  requiresWholeQuantity: boolean
  trackStock: boolean
  costPrice: string
  baseUnitCode: string | null
}

async function loadItemContext(db: TenantDb, tenantId: string, itemId: string): Promise<ItemContext | null> {
  const [row] = await db
    .select({
      id: items.id,
      name: items.name,
      isGiftCard: items.isGiftCard,
      isActive: items.isActive,
      requiresWholeQuantity: items.requiresWholeQuantity,
      trackStock: items.trackStock,
      costPrice: items.costPrice,
    })
    .from(items)
    .where(and(eq(items.tenantId, tenantId), eq(items.id, itemId)))
    .limit(1)
  if (!row) return null
  const [baseUnit] = await db
    .select({ code: unitsOfMeasure.code })
    .from(itemUnits)
    .innerJoin(
      unitsOfMeasure,
      and(eq(unitsOfMeasure.tenantId, itemUnits.tenantId), eq(unitsOfMeasure.id, itemUnits.unitId)),
    )
    .where(and(
      eq(itemUnits.tenantId, tenantId),
      eq(itemUnits.itemId, itemId),
      eq(itemUnits.isBase, true),
      eq(itemUnits.isActive, true),
      eq(unitsOfMeasure.isActive, true),
    ))
    .orderBy(asc(itemUnits.id))
    .limit(1)
  return { ...row, baseUnitCode: baseUnit?.code ?? null }
}

interface MappingRow {
  id: string
  itemId: string
  unitId: string
  conversionFactor: string
  quantityIncrement: string
  isBase: boolean
  allowPurchase: boolean
  allowSale: boolean
  isActive: boolean
  version: number
  unitCode: string
  unitActive: boolean
  itemActive: boolean
}

async function loadMappingRow(
  db: TenantDb,
  tenantId: string,
  itemUnitId: string,
): Promise<MappingRow | null> {
  const [row] = await db
    .select({
      id: itemUnits.id,
      itemId: itemUnits.itemId,
      unitId: itemUnits.unitId,
      conversionFactor: itemUnits.conversionFactor,
      quantityIncrement: itemUnits.quantityIncrement,
      isBase: itemUnits.isBase,
      allowPurchase: itemUnits.allowPurchase,
      allowSale: itemUnits.allowSale,
      isActive: itemUnits.isActive,
      version: itemUnits.version,
      unitCode: unitsOfMeasure.code,
      unitActive: unitsOfMeasure.isActive,
      itemActive: items.isActive,
    })
    .from(itemUnits)
    .innerJoin(
      unitsOfMeasure,
      and(eq(unitsOfMeasure.tenantId, itemUnits.tenantId), eq(unitsOfMeasure.id, itemUnits.unitId)),
    )
    .innerJoin(
      items,
      and(eq(items.tenantId, itemUnits.tenantId), eq(items.id, itemUnits.itemId)),
    )
    .where(and(eq(itemUnits.tenantId, tenantId), eq(itemUnits.id, itemUnitId)))
    .limit(1)
  return row ?? null
}

interface OriginalLineUnitSnapshot {
  itemUnitId: string | null
  unitCode: string | null
  baseUnitCode: string | null
  conversionFactor: string | null
  quantityIncrement: string | null
  unitVersion: number | null
}

interface ResolveReturnUnitInput {
  db: TenantDb
  tenantId: string
  context: 'sale' | 'purchase'
  item: ItemContext
  original: OriginalLineUnitSnapshot
  selectedItemUnitId: string
  unitVersion: number
  quantity: ExactDecimal
  conversionFactorAssertion?: ConversionFactor
  baseQuantityAssertion?: ExactDecimal
}

interface ResolvedReturnUnit {
  itemUnitId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  baseMills: bigint
  factor: ConversionFactor
}

async function resolveReturnUnit(input: ResolveReturnUnitInput): Promise<ResolvedReturnUnit> {
  const mapping = await loadMappingRow(input.db, input.tenantId, input.selectedItemUnitId)
  const originalMappingId = input.original.itemUnitId ? input.original.itemUnitId.toLowerCase() : null
  const selectedMappingId = input.selectedItemUnitId.toLowerCase()
  let matchesOriginal = originalMappingId !== null && selectedMappingId === originalMappingId
  let legacyCurrentVersion: number | null = null
  let legacyCurrentIncrement: ReturnType<typeof parseQuantityIncrement> | null = null

  if (!matchesOriginal && originalMappingId === null) {
    if (!mapping) throw uomError('UOM_REFERENCE_INVALID')
    if (mapping.itemId.toLowerCase() !== input.item.id.toLowerCase()) {
      throw uomError('UOM_ITEM_MISMATCH')
    }
    const currentFactor = parseStoredFactor(mapping.conversionFactor)
    if (mapping.isBase && currentFactor.scaled9 === ONE_SCALED9) {
      matchesOriginal = true
      legacyCurrentVersion = Number(mapping.version)
      legacyCurrentIncrement = parseStoredIncrement(mapping.quantityIncrement)
    }
  }

  if (matchesOriginal) {
    const factor = parseStoredFactor(input.original.conversionFactor ?? '1')
    const increment = originalMappingId === null && legacyCurrentIncrement !== null
      ? legacyCurrentIncrement
      : parseStoredIncrement(input.original.quantityIncrement ?? '1.0000')
    if (originalMappingId !== null) {
      const expectedVersion = input.original.unitVersion ?? 1
      if (input.unitVersion !== expectedVersion) throw uomError('UOM_CONFIG_STALE')
    } else if (input.unitVersion !== 1 && input.unitVersion !== legacyCurrentVersion) {
      throw uomError('UOM_CONFIG_STALE')
    }
    if (input.conversionFactorAssertion !== undefined) {
      assertFactorAssertion(input.conversionFactorAssertion, factor)
    }
    assertQuantityIncrement(input.quantity, increment)
    const base = requireInventoryQuantity(convertToBaseExact(input.quantity, factor), {
      whole: input.item.requiresWholeQuantity,
    })
    if (input.baseQuantityAssertion !== undefined) {
      assertBaseQuantityAssertion(input.baseQuantityAssertion, base.mills)
    }
    const unitCode = input.original.unitCode ?? mapping?.unitCode ?? ''
    const baseUnitCode = input.original.baseUnitCode
      ?? (legacyCurrentVersion !== null ? mapping?.unitCode ?? input.item.baseUnitCode ?? '' : input.item.baseUnitCode ?? unitCode)
    return {
      itemUnitId: input.selectedItemUnitId,
      unitId: mapping?.unitId ?? '',
      unitCode,
      baseUnitCode,
      conversionFactor: formatConversionFactor(factor),
      quantityIncrement: formatQuantityIncrement(increment),
      unitVersion: input.unitVersion,
      baseMills: base.mills,
      factor,
    }
  }

  if (!mapping || !mapping.itemActive) throw uomError('UOM_REFERENCE_INVALID')
  if (mapping.itemId.toLowerCase() !== input.item.id.toLowerCase()) {
    throw uomError('UOM_ITEM_MISMATCH')
  }
  if (!mapping.isActive || !mapping.unitActive) throw uomError('UOM_UNIT_INACTIVE')
  if (input.context === 'sale' ? !mapping.allowSale : !mapping.allowPurchase) {
    throw uomError('UOM_CONTEXT_NOT_ALLOWED')
  }
  if (input.unitVersion !== Number(mapping.version)) throw uomError('UOM_CONFIG_STALE')

  const factor = parseStoredFactor(mapping.conversionFactor)
  const increment = parseStoredIncrement(mapping.quantityIncrement)
  if (input.conversionFactorAssertion !== undefined) {
    assertFactorAssertion(input.conversionFactorAssertion, factor)
  }
  assertQuantityIncrement(input.quantity, increment)
  const base = requireInventoryQuantity(convertToBaseExact(input.quantity, factor), {
    whole: input.item.requiresWholeQuantity,
  })
  if (input.baseQuantityAssertion !== undefined) {
    assertBaseQuantityAssertion(input.baseQuantityAssertion, base.mills)
  }
  const baseUnitCode = input.item.baseUnitCode ?? (mapping.isBase ? mapping.unitCode : '')
  return {
    itemUnitId: input.selectedItemUnitId,
    unitId: mapping.unitId,
    unitCode: mapping.unitCode,
    baseUnitCode,
    conversionFactor: formatConversionFactor(factor),
    quantityIncrement: formatQuantityIncrement(increment),
    unitVersion: input.unitVersion,
    baseMills: base.mills,
    factor,
  }
}

// ============================================================================
// 6. Sale return preview
// ============================================================================

type SaleSource = typeof sales.$inferSelect
type PurchaseSource = typeof purchases.$inferSelect

export interface PreviewSaleReturnOptions {
  tenantId: string
  scope: BranchScope
  sale: SaleSource
  request: SaleReturnPreviewRequest
}

export interface ReturnPreviewLineResult {
  originalSaleItemId?: string
  originalPurchaseItemId?: string
  purchaseReceiptItemId?: string | null
  invoiceRemainingBaseQuantityAfter?: string
  receiptRemainingBaseQuantityAfter?: string
  sourceLineId: string
  itemId: string | null
  itemUnitId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  unitVersion: number
  conversionFactor: string
  quantityIncrement: string
  quantity: string
  requestedQuantity: string
  baseQuantity: string
  requestedBase: string
  requestedBaseQuantity: string
  priorReturnedBase: string
  priorReturnedBaseQuantity: string
  priorRemainingBase: string
  priorRemainingBaseQuantity: string
  remainingAfter: string
  remainingBaseAfter: string
  remainingBaseQuantityAfter: string
  remainingAllowanceAfter: string
  components: Record<ComponentKey, string>
  gross: string
  discount: string
  tax: string
  exclusiveTax: string
  invoiceDiscount: string
  cost: string
  loyalty: string
  netRefund?: string
  refund?: string
  supplierCredit?: string
  remainingComponentsAfter: Record<ComponentKey, string>
  taxBreakdown: ReturnTaxBreakdownItem[]
}

export interface ReturnPreviewTotalsResult {
  requestedBaseQuantity?: string
  requestedBase?: string
  components: Record<ComponentKey, string>
  gross: string
  discount: string
  tax: string
  exclusiveTax: string
  invoiceDiscount: string
  cost: string
  loyalty: string
  netRefund?: string
  refund?: string
  supplierCredit?: string
  remainingBaseQuantityAfter?: string
  remainingAllowanceAfter?: string
}

export interface SaleTenderCapsResult {
  tenders: Array<{ method: string; amount: string; refunded: string; refundable: string }>
  byMethod: Record<string, { amount: string; refunded: string; refundable: string }>
  refundableMoneyTotal: string
  moneyTotal: string
  nonMoneyTotal: string
  receivableTotal: string
  storeCreditTotal: string
}

export interface SaleReturnPreviewResult {
  currency: string
  saleId: string
  lines: ReturnPreviewLineResult[]
  totals: ReturnPreviewTotalsResult
  taxBreakdown: ReturnTaxBreakdownItem[]
  tenderCaps: SaleTenderCapsResult
  proposedSplit: ReturnPreviewRefundPayment[] | null
}

export interface PurchaseReturnPreviewResult {
  currency: string
  purchaseId: string
  lines: ReturnPreviewLineResult[]
  totals: ReturnPreviewTotalsResult
  taxBreakdown: ReturnTaxBreakdownItem[]
}

interface OriginalLineState {
  line: typeof saleItems.$inferSelect
  baseMills: bigint
  components: ReturnComponentAmounts
  originalNetBeforeTaxMinor: bigint
  priorNetBeforeTaxAllocatedMinor: bigint
  taxBreakdown: TaxBreakdownItem[]
  taxBreakdownMinors: bigint[]
  returnedBaseMills: bigint
  allocated: ReturnComponentAmounts
  breakdownAllocated: bigint[]
}

interface SliceTarget<T> {
  state: T
  baseMills: bigint
}

// The item context is cached per request so repeated lines of the same item
// share one catalogue read.
async function loadCachedItem(
  cache: Map<string, ItemContext | null>,
  db: TenantDb,
  tenantId: string,
  itemId: string,
): Promise<ItemContext | null> {
  const key = itemId.toLowerCase()
  if (cache.has(key)) return cache.get(key) ?? null
  const loaded = await loadItemContext(db, tenantId, itemId)
  cache.set(key, loaded)
  return loaded
}

function normalizeUnitPriceKey(value: unknown, currency: string): string {
  return String(storedMoneyMinor(value, currency))
}

function attributeReturnLineToSaleStates(
  states: OriginalLineState[],
  byId: Map<string, OriginalLineState>,
  returnLine: typeof saleItems.$inferSelect,
  currency: string,
  saleHasExclusiveTaxFallback: boolean,
  invoiceDiscountMinor: bigint,
): void {
  const returnedBase = absStoredBaseMills(returnLine.baseQuantity ?? returnLine.quantity)
  if (returnedBase <= ZERO) return

  let targets: OriginalLineState[]
  let exactTarget = false
  if (returnLine.originalSaleItemId) {
    const direct = byId.get(returnLine.originalSaleItemId.toLowerCase())
    if (!direct) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Historical return lineage is ambiguous and cannot be reconciled automatically')
    }
    targets = [direct]
    exactTarget = true
  } else {
    const returnItemId = returnLine.itemId ? returnLine.itemId.toLowerCase() : null
    const returnPriceKey = normalizeUnitPriceKey(returnLine.unitPrice, currency)
    const sameItem = (state: OriginalLineState) => {
      const stateItemId = state.line.itemId ? state.line.itemId.toLowerCase() : null
      return stateItemId === returnItemId
    }
    const exactPrice = states.filter((state) =>
      sameItem(state) &&
      normalizeUnitPriceKey(state.line.unitPrice, currency) === returnPriceKey,
    )
    const fallback = states.filter((state) => sameItem(state))
    targets = exactPrice.length > 0 ? exactPrice : fallback
    if (targets.length !== 1) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Historical return lineage is ambiguous and cannot be reconciled automatically')
    }
    exactTarget = true
  }

  const slices: SliceTarget<OriginalLineState>[] = []
  let remaining = returnedBase
  for (const state of targets) {
    if (remaining <= ZERO) break
    if (exactTarget) {
      slices.push({ state, baseMills: returnedBase })
      remaining = ZERO
      break
    }
    const available = state.baseMills - state.returnedBaseMills
    if (available <= ZERO) continue
    const take = available < remaining ? available : remaining
    slices.push({ state, baseMills: take })
    remaining -= take
  }
  if (slices.length === 0) return

  const totalMinor = storedMoneyMinor(returnLine.total, currency)
  const discountMinor = storedMoneyMinor(returnLine.discount, currency)
  const grossMinor = totalMinor + discountMinor
  const taxMinor = storedMoneyMinor(returnLine.taxAmount, currency)
  const recordedBreakdown = parseTaxBreakdown(returnLine.taxBreakdown, currency)
  const hasRecordedBreakdown = recordedBreakdown.items.length > 0
  const recordedExclusive = hasRecordedBreakdown
    ? recordedBreakdown.exclusiveMinor
    : (saleHasExclusiveTaxFallback ? taxMinor : undefined)
  const recordedCost = returnLine.returnedCogs !== null && returnLine.returnedCogs !== undefined
    ? storedMoneyMinor(returnLine.returnedCogs, currency)
    : undefined

  const sliceWeights = slices.map((slice) => slice.baseMills)
  const grossShares = allocateMinorTotal(grossMinor, sliceWeights)
  const discountShares = allocateMinorTotal(discountMinor, sliceWeights)
  const taxShares = allocateMinorTotal(taxMinor, sliceWeights)
  const exclusiveShares = recordedExclusive !== undefined
    ? allocateMinorTotal(recordedExclusive, sliceWeights)
    : null
  const costShares = recordedCost !== undefined ? allocateMinorTotal(recordedCost, sliceWeights) : null
  const invoiceDiscountShares = allocateMinorTotal(invoiceDiscountMinor, sliceWeights)
  const priorNetMinor = maxZero(grossMinor - discountMinor - invoiceDiscountMinor)
  const priorNetShares = allocateMinorTotal(priorNetMinor, sliceWeights)

  for (const [sliceIndex, slice] of slices.entries()) {
    const state = slice.state
    const nextReturnedBase = state.returnedBaseMills + slice.baseMills
    const sliceDerive = (key: ComponentKey, previousAllocated: bigint): bigint => {
      try {
        return allocateReturnEntitlement({
          originalMinor: state.components[key],
          originalBaseMills: state.baseMills,
          cumulativeReturnedBaseMills: nextReturnedBase,
          previouslyAllocatedMinor: previousAllocated,
        })
      } catch {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded return allocation is inconsistent')
      }
    }
    let grossAllocation: bigint
    if (slices.length === 1) grossAllocation = grossMinor
    else grossAllocation = grossShares[sliceIndex]
    const exclusiveAllocation = recordedExclusive !== undefined
      ? (exclusiveShares ? exclusiveShares[sliceIndex] : recordedExclusive)
      : sliceDerive('exclusiveTax', state.allocated.exclusiveTax)
    const costAllocation = costShares ? costShares[sliceIndex] : sliceDerive('cost', state.allocated.cost)
    const sliceComponents: ReturnComponentAmounts = {
      gross: grossAllocation,
      discount: discountShares[sliceIndex],
      tax: taxShares[sliceIndex],
      exclusiveTax: exclusiveAllocation,
      invoiceDiscount: invoiceDiscountShares[sliceIndex],
      cost: costAllocation,
      loyalty: sliceDerive('loyalty', state.allocated.loyalty),
    }

    const breakdownAdds: bigint[] = state.taxBreakdown.map(() => ZERO)
    if (slices.length === 1 && hasRecordedBreakdown && recordedBreakdown.items.length === state.taxBreakdown.length) {
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        breakdownAdds[index] = recordedBreakdown.minors[index]
      }
    } else {
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        try {
          breakdownAdds[index] = allocateReturnEntitlement({
            originalMinor: state.taxBreakdownMinors[index],
            originalBaseMills: state.baseMills,
            cumulativeReturnedBaseMills: nextReturnedBase,
            previouslyAllocatedMinor: state.breakdownAllocated[index],
          })
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded tax allocation is inconsistent')
        }
      }
    }

    if (state.taxBreakdown.length > 0) {
      let breakdownTax = ZERO
      let breakdownExclusive = ZERO
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        breakdownTax += breakdownAdds[index]
        if (state.taxBreakdown[index]?.includedInPrice !== true) breakdownExclusive += breakdownAdds[index]
      }
      sliceComponents.tax = breakdownTax
      sliceComponents.exclusiveTax = breakdownExclusive
    }

    state.returnedBaseMills = nextReturnedBase
    state.allocated = addComponentAmounts(state.allocated, sliceComponents)
    state.priorNetBeforeTaxAllocatedMinor += priorNetShares[sliceIndex] ?? ZERO
    for (let index = 0; index < state.breakdownAllocated.length; index += 1) {
      state.breakdownAllocated[index] += breakdownAdds[index]
    }
  }
}

function aggregateBreakdownForResponse(
  rows: ReadonlyArray<{ item: ReturnTaxBreakdownItem; minor: bigint }>,
  currency: string,
): ReturnTaxBreakdownItem[] {
  const grouped = new Map<string, {
    taxName: string
    rate: number
    accountId: string | null
    includedInPrice: boolean
    minor: bigint
  }>()
  for (const { item, minor } of rows) {
    const key = `${item.accountId ?? '__no_account__'}:${item.includedInPrice ? '1' : '0'}`
    const existing = grouped.get(key)
    if (existing) {
      existing.minor += minor
    } else {
      grouped.set(key, {
        taxName: item.taxName,
        rate: item.rate,
        accountId: item.accountId ?? null,
        includedInPrice: item.includedInPrice === true,
        minor,
      })
    }
  }
  return Array.from(grouped.values()).map((entry) => ({
    taxName: entry.taxName,
    rate: entry.rate,
    amount: amountFromMinor(entry.minor, currency),
    accountId: entry.accountId,
    includedInPrice: entry.includedInPrice,
  }))
}

function buildLineResult(input: {
  originalLineId: string
  originalIdField: 'originalSaleItemId' | 'originalPurchaseItemId'
  itemId: string | null
  purchaseReceiptItemId?: string | null
  unit: ResolvedReturnUnit
  quantityText: string
  priorReturnedBaseMills: bigint
  priorRemainingBaseMills?: bigint
  remainingAfterBaseMills?: bigint
  invoiceRemainingAfterBaseMills?: bigint
  receiptRemainingAfterBaseMills?: bigint | null
  originalComponents: ReturnComponentAmounts
  result: AllocateLineReturnComponentsResult
  taxItems: ReturnTaxBreakdownItem[]
  taxAllocatedMinorByIndex: bigint[]
  netMinor: bigint
  currency: string
  kind: 'sale' | 'purchase'
}): { line: ReturnPreviewLineResult; breakdownRows: Array<{ item: ReturnTaxBreakdownItem; minor: bigint }> } {
  const { result, currency } = input
  const components = componentStrings(result.allocated, currency)
  const remainingComponents = componentStrings(
    subtractComponentAmounts(input.originalComponents, result.nextAllocated),
    currency,
  )
  const netAmount = maxZero(input.netMinor)
  const netText = amountFromMinor(netAmount, currency)
  const requestedBaseText = formatBaseQuantity(input.unit.baseMills)
  const priorReturnedText = formatBaseQuantity(input.priorReturnedBaseMills)
  const priorRemainingBaseMills = input.priorRemainingBaseMills ?? result.remainingBaseMills
  const remainingAfterBaseMills = input.remainingAfterBaseMills ?? result.remainingBaseAfterMills
  const priorRemainingText = formatBaseQuantity(priorRemainingBaseMills)
  const remainingAfterText = formatBaseQuantity(remainingAfterBaseMills)
  const base: ReturnPreviewLineResult = {
    sourceLineId: input.originalLineId,
    itemId: input.itemId,
    itemUnitId: input.unit.itemUnitId,
    unitId: input.unit.unitId,
    unitCode: input.unit.unitCode,
    baseUnitCode: input.unit.baseUnitCode,
    unitVersion: input.unit.unitVersion,
    conversionFactor: input.unit.conversionFactor,
    quantityIncrement: input.unit.quantityIncrement,
    quantity: input.quantityText,
    requestedQuantity: input.quantityText,
    baseQuantity: requestedBaseText,
    requestedBase: requestedBaseText,
    requestedBaseQuantity: requestedBaseText,
    priorReturnedBase: priorReturnedText,
    priorReturnedBaseQuantity: priorReturnedText,
    priorRemainingBase: priorRemainingText,
    priorRemainingBaseQuantity: priorRemainingText,
    remainingAfter: remainingAfterText,
    remainingBaseAfter: remainingAfterText,
    remainingBaseQuantityAfter: remainingAfterText,
    remainingAllowanceAfter: remainingAfterText,
    components,
    gross: components.gross,
    discount: components.discount,
    tax: components.tax,
    exclusiveTax: components.exclusiveTax,
    invoiceDiscount: components.invoiceDiscount,
    cost: components.cost,
    loyalty: components.loyalty,
    ...(input.kind === 'sale' ? { netRefund: netText, refund: netText } : { supplierCredit: netText }),
    remainingComponentsAfter: remainingComponents,
    taxBreakdown: input.taxItems,
  }
  if (input.originalIdField === 'originalSaleItemId') {
    base.originalSaleItemId = input.originalLineId
  } else {
    base.originalPurchaseItemId = input.originalLineId
    base.purchaseReceiptItemId = input.purchaseReceiptItemId ?? null
    base.invoiceRemainingBaseQuantityAfter = formatBaseQuantity(
      input.invoiceRemainingAfterBaseMills ?? result.remainingBaseAfterMills,
    )
    if (input.receiptRemainingAfterBaseMills !== undefined && input.receiptRemainingAfterBaseMills !== null) {
      base.receiptRemainingBaseQuantityAfter = formatBaseQuantity(input.receiptRemainingAfterBaseMills)
    }
  }
  const breakdownRows = input.taxItems.map((item, index) => ({
    item,
    minor: input.taxAllocatedMinorByIndex[index] ?? ZERO,
  }))
  return { line: base, breakdownRows }
}

export async function previewSaleReturn(
  db: TenantDb,
  options: PreviewSaleReturnOptions,
): Promise<SaleReturnPreviewResult> {
  const { tenantId, sale, request } = options
  if (sale.isReturn || sale.status === 'void' || (sale.status as string) === 'cancelled') {
    throw uomError('UOM_RETURN_LINE_MISMATCH', 'The original sale cannot be returned')
  }

  const currency = await getTenantCurrency(db, tenantId)
  const itemCache = new Map<string, ItemContext | null>()

  // The lines of the already-authorized sale are read under the scope of the
  // person; only the historical returns, their lines, the loyalty redemption
  // and the tender/refund money of the sale lift the branch scope. Only scalar
  // caps and aggregates leave the elevated closure.
  const originalRows = await db
    .select()
    .from(saleItems)
    .where(and(eq(saleItems.tenantId, tenantId), eq(saleItems.saleId, sale.id)))
    .orderBy(asc(saleItems.id))

  let serviceEvidence: OriginalServiceChargeEvidence
  try {
    serviceEvidence = originalServiceChargeEvidence({
      originalSale: {
        servicePolicyRevision: sale.servicePolicyRevision,
        serviceRateBps: sale.serviceRateBps,
        serviceBase: sale.serviceBase,
        serviceAmount: sale.serviceAmount,
        serviceRemovalId: sale.serviceRemovalId,
      },
      originalLines: originalRows,
      currency,
    })
  } catch (error) {
    if (error instanceof ServiceChargeMismatch) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stored service charge evidence on the original sale is inconsistent')
    }
    throw error
  }

  const merchandiseRows = originalRows.filter((line) => line.lineKind !== 'service_charge')

  const saleSubtotalMinor = storedMoneyMinor(sale.subtotal, currency)
  const saleTotalMinor = storedMoneyMinor(sale.total, currency)
  const saleDiscountMinor = storedMoneyMinor(sale.discountAmount, currency)
  const saleNetBeforeExclusive = maxZero(saleSubtotalMinor - saleDiscountMinor)
  const saleHasExclusiveTaxFallback = saleTotalMinor > saleNetBeforeExclusive

  const subtotalWeights = merchandiseRows.map((line) => storedMoneyMinor(line.total, currency))
  const invoiceDiscountShares = allocateMinorTotal(saleDiscountMinor, subtotalWeights)

  const states: OriginalLineState[] = []
  for (const [index, line] of merchandiseRows.entries()) {
    const baseMills = line.baseQuantity !== null && line.baseQuantity !== undefined
      ? absStoredBaseMills(line.baseQuantity)
      : absStoredBaseMills(line.quantity)
    const parsedBreakdown = parseTaxBreakdown(line.taxBreakdown, currency)
    const lineTotalMinor = storedMoneyMinor(line.total, currency)
    const lineDiscountMinor = storedMoneyMinor(line.discount, currency)
    const storedTaxMinor = storedMoneyMinor(line.taxAmount, currency)
    const breakdownTaxMinor = parsedBreakdown.minors.reduce((sum, value) => sum + value, ZERO)
    const taxMinor = parsedBreakdown.items.length > 0 ? breakdownTaxMinor : storedTaxMinor
    const grossMinor = lineTotalMinor + lineDiscountMinor
    const exclusiveMinor = parsedBreakdown.items.length > 0
      ? parsedBreakdown.exclusiveMinor
      : (saleHasExclusiveTaxFallback ? storedTaxMinor : ZERO)
    let costMinor = ZERO
    if (line.lineCogs !== null && line.lineCogs !== undefined) {
      costMinor = storedMoneyMinor(line.lineCogs, currency)
    } else if (line.itemId && baseMills > ZERO) {
      const item = await loadCachedItem(itemCache, db, tenantId, line.itemId)
      if (line.itemUnitId !== null && item?.trackStock === true) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Structured stock sale line is missing lineCogs')
      }
      if (item) {
        const unitCostMinor = storedMoneyMinor(item.costPrice, currency)
        costMinor = roundHalfUpRatio(unitCostMinor * baseMills, THOUSAND)
      }
    }
    const components: ReturnComponentAmounts = {
      gross: grossMinor,
      discount: lineDiscountMinor,
      tax: taxMinor,
      exclusiveTax: exclusiveMinor,
      invoiceDiscount: invoiceDiscountShares[index] ?? ZERO,
      cost: costMinor,
      loyalty: ZERO,
    }
    const originalNetBeforeTaxMinor = maxZero(
      components.gross - components.discount - components.invoiceDiscount,
    )
    states.push({
      line,
      baseMills,
      components,
      originalNetBeforeTaxMinor,
      priorNetBeforeTaxAllocatedMinor: ZERO,
      taxBreakdown: parsedBreakdown.items,
      taxBreakdownMinors: parsedBreakdown.minors,
      returnedBaseMills: ZERO,
      allocated: emptyComponents(),
      breakdownAllocated: parsedBreakdown.minors.map(() => ZERO),
    })
  }

  const byOriginalId = new Map<string, OriginalLineState>()
  for (const state of states) byOriginalId.set(state.line.id.toLowerCase(), state)

  const {
    priorReturnedTotalsMinor,
    priorReturnedLineTotalSum,
    priorReturnedMoneySum,
    priorReturnedDeliveryFeeMinor,
    priorDeliveryFeeRefunded,
    priorServiceReversalsText,
    originalRedeemedPoints,
    tenderBasis,
  } = await withScopeElevated(db as unknown as ScopeElevationClient, async () => {
    const activeReturns = await db
      .select({
        id: sales.id,
        subtotal: sales.subtotal,
        discountAmount: sales.discountAmount,
        taxBreakdown: sales.taxBreakdown,
        total: sales.total,
        serviceAmount: sales.serviceAmount,
        deliveryFeeCharged: sales.deliveryFeeCharged,
        createdAt: sales.createdAt,
      })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        eq(sales.returnAgainst, sale.id),
        eq(sales.isReturn, true),
        ne(sales.status, 'void'),
      ))
      .orderBy(asc(sales.createdAt), asc(sales.id))
    const activeReturnIds = activeReturns.map((row) => row.id)
    const activeReturnItems = activeReturnIds.length > 0
      ? await db
        .select()
        .from(saleItems)
        .where(and(eq(saleItems.tenantId, tenantId), inArray(saleItems.saleId, activeReturnIds)))
        .orderBy(asc(saleItems.saleId), asc(saleItems.id))
      : []
    const loyaltyRows = await db
      .select({ points: loyaltyTransactions.points })
      .from(loyaltyTransactions)
      .where(and(
        eq(loyaltyTransactions.tenantId, tenantId),
        eq(loyaltyTransactions.saleId, sale.id),
        eq(loyaltyTransactions.type, 'redeem'),
      ))
    const tenderBasis = await buildSaleTenderBasis(db, { tenantId, sale, currency })

    // Attribute every active historical return line to its original line.
    const returnItemsBySale = new Map<string, Array<typeof saleItems.$inferSelect>>()
    for (const line of activeReturnItems) {
      const list = returnItemsBySale.get(line.saleId) ?? []
      list.push(line)
      returnItemsBySale.set(line.saleId, list)
    }
    for (const activeReturn of activeReturns) {
      const lines = (returnItemsBySale.get(activeReturn.id) ?? []).filter((line) => line.lineKind !== 'service_charge')
      if (lines.length === 0) continue
      const returnLineWeights = lines.map((line) => storedMoneyMinor(line.total, currency))
      const returnDiscountShares = allocateMinorTotal(
        storedMoneyMinor(activeReturn.discountAmount, currency),
        returnLineWeights,
      )
      for (const [index, line] of lines.entries()) {
        attributeReturnLineToSaleStates(
          states,
          byOriginalId,
          line,
          currency,
          saleHasExclusiveTaxFallback,
          returnDiscountShares[index] ?? ZERO,
        )
      }
    }

    const priorReturnedTotalsMinor = activeReturns.reduce(
      (sum, row) => sum + storedMoneyMinor(row.total, currency),
      ZERO,
    )
    const priorReturnedLineTotalSum = sumMoney(
      activeReturns.map((row) => lineTotalOf(row, currency)),
      currency,
    )
    const priorReturnedMoneySum = sumMoney(
      activeReturns.map((row) => absMoney(moneyText(row.total, currency), currency)),
      currency,
    )
    const priorReturnedDeliveryFeeMinor = activeReturns.reduce((sum, row) => {
      const fee = includedDeliveryFee({ deliveryFeeCharged: row.deliveryFeeCharged ?? null })
      return fee !== '0' ? sum + storedMoneyMinor(fee, currency) : sum
    }, ZERO)
    const priorDeliveryFeeRefunded = activeReturns.some(
      (row) => includedDeliveryFee({ deliveryFeeCharged: row.deliveryFeeCharged ?? null }) !== '0',
    )
    const priorServiceReversalsText = sumPriorServiceReversals(activeReturns, currency)
    const originalRedeemedPoints = loyaltyRows.reduce((sum, row) => sum - row.points, 0)

    return {
      priorReturnedTotalsMinor,
      priorReturnedLineTotalSum,
      priorReturnedMoneySum,
      priorReturnedDeliveryFeeMinor,
      priorDeliveryFeeRefunded,
      priorServiceReversalsText,
      originalRedeemedPoints,
      tenderBasis,
    }
  })

  for (const state of states) {
    if (state.returnedBaseMills > state.baseMills) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The active returns exceed the original base quantity')
    }
    if (
      state.priorNetBeforeTaxAllocatedMinor < ZERO ||
      state.priorNetBeforeTaxAllocatedMinor > state.originalNetBeforeTaxMinor
    ) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The prior net allocation is inconsistent')
    }
    validateComponentState(state.components, state.allocated)
  }

  let totalRemaining = ZERO
  for (const state of states) {
    const remaining = state.baseMills - state.returnedBaseMills
    if (remaining > ZERO) totalRemaining += remaining
  }
  if (totalRemaining === ZERO) throw uomError('SALE_FULLY_RETURNED')

  const lines: ReturnPreviewLineResult[] = []
  const lineNetMinors: bigint[] = []
  const lineStatesForPreview: OriginalLineState[] = []
  const lineReturnedBaseMills: bigint[] = []
  const breakdownRows: Array<{ item: ReturnTaxBreakdownItem; minor: bigint }> = []
  let totalAllocated = emptyComponents()
  let totalNetMinor = ZERO
  let totalRequestedBase = ZERO

  const priorReturnedBaseById = new Map(
    states.map((state) => [state.line.id.toLowerCase(), state.returnedBaseMills]),
  )
  const runningRemainingBaseById = new Map(
    states.map((state) => [state.line.id.toLowerCase(), maxZero(state.baseMills - state.returnedBaseMills)]),
  )
  const currentServiceReturnLines: Array<{
    originalSaleItemId: string
    itemId: string
    itemName: string
    unitPrice: string
    quantity: string
    total: string
  }> = []

  for (const requestedLine of request.items) {
    const state = byOriginalId.get(requestedLine.originalSaleItemId.toLowerCase())
    if (!state) {
      const [sameTenantLine] = await db
        .select({ id: saleItems.id, branchId: sales.branchId })
        .from(saleItems)
        .innerJoin(sales, and(eq(sales.tenantId, tenantId), eq(sales.id, saleItems.saleId)))
        .where(and(eq(saleItems.tenantId, tenantId), eq(saleItems.id, requestedLine.originalSaleItemId)))
        .limit(1)
      if (sameTenantLine && visibleRow(options.scope, { branchId: sameTenantLine.branchId })) {
        throw uomError('RETURN_LINE_NOT_IN_SALE')
      }
      throw uomError('UOM_REFERENCE_INVALID')
    }
    const originalItemId = state.line.itemId
    if (!originalItemId) throw uomError('UOM_REFERENCE_INVALID')
    const itemContext = await loadCachedItem(itemCache, db, tenantId, originalItemId)
    if (!itemContext) throw uomError('UOM_REFERENCE_INVALID')
    if (itemContext.isGiftCard) {
      throw new GiftCardNotReturnableError(state.line.itemName || itemContext.name)
    }
    if (requestedLine.itemId !== null) {
      if (requestedLine.itemId.toLowerCase() !== originalItemId.toLowerCase()) {
        throw uomError('UOM_ITEM_MISMATCH')
      }
    }

    const unit = await resolveReturnUnit({
      db,
      tenantId,
      context: 'sale',
      item: itemContext,
      original: {
        itemUnitId: state.line.itemUnitId,
        unitCode: state.line.unitCode,
        baseUnitCode: state.line.baseUnitCode,
        conversionFactor: state.line.conversionFactor,
        quantityIncrement: state.line.quantityIncrement,
        unitVersion: state.line.unitVersion,
      },
      selectedItemUnitId: requestedLine.itemUnitId,
      unitVersion: requestedLine.unitVersion,
      quantity: requestedLine.quantityExact,
      conversionFactorAssertion: requestedLine.conversionFactor,
      baseQuantityAssertion: requestedLine.baseQuantity,
    })
    currentServiceReturnLines.push({
      originalSaleItemId: state.line.id,
      itemId: originalItemId,
      itemName: state.line.itemName,
      unitPrice: state.line.unitPrice,
      quantity: formatBaseQuantity(unit.baseMills),
      total: '0',
    })

    const priorReturnedBase = state.returnedBaseMills
    const result = allocateLineReturnComponents({
      original: { baseMills: state.baseMills, components: state.components },
      prior: { returnedBaseMills: state.returnedBaseMills, allocated: state.allocated },
      requestedBaseMills: unit.baseMills,
    })
    const taxAllocation = allocateTaxBreakdownForReturn({
      originalComponents: state.taxBreakdown,
      priorAllocatedByIndex: state.breakdownAllocated,
      originalBaseMills: state.baseMills,
      priorReturnedBaseMills: state.returnedBaseMills,
      requestedBaseMills: unit.baseMills,
      currency,
    })

    if (state.taxBreakdown.length > 0) {
      const allocatedTaxMinor = taxAllocation.allocatedMinorByIndex.reduce((sum, value) => sum + value, ZERO)
      const priorTaxMinor = state.allocated.tax
      const priorExclusiveMinor = state.allocated.exclusiveTax
      result.allocated.tax = allocatedTaxMinor
      result.allocated.exclusiveTax = taxAllocation.exclusiveMinor
      result.nextAllocated.tax = priorTaxMinor + allocatedTaxMinor
      result.nextAllocated.exclusiveTax = priorExclusiveMinor + taxAllocation.exclusiveMinor
    }

    const nextReturnedBase = result.nextReturnedBaseMills
    let allocatedNetBeforeTax: bigint
    try {
      allocatedNetBeforeTax = allocateReturnEntitlement({
        originalMinor: state.originalNetBeforeTaxMinor,
        originalBaseMills: state.baseMills,
        cumulativeReturnedBaseMills: nextReturnedBase,
        previouslyAllocatedMinor: state.priorNetBeforeTaxAllocatedMinor,
      })
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded return net allocation is inconsistent')
    }

    state.returnedBaseMills = nextReturnedBase
    state.allocated = result.nextAllocated
    state.priorNetBeforeTaxAllocatedMinor += allocatedNetBeforeTax
    for (let index = 0; index < state.breakdownAllocated.length; index += 1) {
      state.breakdownAllocated[index] += taxAllocation.allocatedMinorByIndex[index] ?? ZERO
    }

    const netMinor = maxZero(allocatedNetBeforeTax + result.allocated.exclusiveTax)
    const { line, breakdownRows: lineRows } = buildLineResult({
      originalLineId: state.line.id,
      originalIdField: 'originalSaleItemId',
      itemId: originalItemId,
      unit,
      quantityText: requestedLine.quantity,
      priorReturnedBaseMills: priorReturnedBase,
      originalComponents: state.components,
      result,
      taxItems: taxAllocation.items,
      taxAllocatedMinorByIndex: taxAllocation.allocatedMinorByIndex,
      netMinor,
      currency,
      kind: 'sale',
    })
    lines.push(line)
    lineNetMinors.push(netMinor)
    lineStatesForPreview.push(state)
    lineReturnedBaseMills.push(unit.baseMills)
    breakdownRows.push(...lineRows)
    totalAllocated = addComponentAmounts(totalAllocated, result.allocated)
    totalNetMinor += netMinor
    totalRequestedBase += unit.baseMills
  }

  const allOriginalLinesReturned = states.every((state) => state.returnedBaseMills >= state.baseMills)
  const serviceReversalText = serviceEvidence.hasPositiveService
    ? serviceChargeEntitlementForReturn({
      evidence: serviceEvidence,
      originalLines: originalRows.map((line) => ({
        ...line,
        quantity: line.lineKind === 'service_charge'
          ? line.quantity
          : (line.baseQuantity ?? line.quantity),
      })),
      priorReturnLines: states
        .filter((state) => (priorReturnedBaseById.get(state.line.id.toLowerCase()) ?? ZERO) > ZERO)
        .map((state) => ({
          originalSaleItemId: state.line.id,
          itemId: state.line.itemId,
          itemName: state.line.itemName,
          unitPrice: state.line.unitPrice,
          quantity: formatBaseQuantity(priorReturnedBaseById.get(state.line.id.toLowerCase()) ?? ZERO),
          total: '0',
        })),
      currentReturnLines: currentServiceReturnLines,
      priorReversals: priorServiceReversalsText,
      currency,
    }).currentReversal
    : roundMoney('0', currency)
  const serviceReversalMinor = storedMoneyMinor(serviceReversalText, currency)
  const originalDeliveryFee = includedDeliveryFee({ deliveryFeeCharged: sale.deliveryFeeCharged ?? null })
  const refundedDeliveryFeeMinor = allOriginalLinesReturned && originalDeliveryFee !== '0' && !priorDeliveryFeeRefunded
    ? storedMoneyMinor(originalDeliveryFee, currency)
    : ZERO

  const loyaltyBasis = loyaltyReturnBasis({
    redeemedPoints: originalRedeemedPoints,
    originalSubtotal: sale.subtotal,
    originalDiscount: sale.discountAmount,
    originalTaxBreakdown: sale.taxBreakdown,
    originalTotal: sale.total,
    originalTip: sale.tipAmount,
    originalDeliveryFee,
    ...(serviceEvidence.hasPositiveService ? { originalService: serviceEvidence.originalService } : {}),
    currency,
  })

  const originalEligibleTotalMinor = maxZero(
    saleTotalMinor - storedMoneyMinor(sale.tipAmount, currency),
  )
  const remainingOriginalEligibleMinor = maxZero(originalEligibleTotalMinor - priorReturnedTotalsMinor)

  let loyaltyDeductedMinor = ZERO
  let totalRefundMinor: bigint
  if (loyaltyBasis.applies) {
    const moneyReturnText = loyaltyReturnMoney({
      basis: loyaltyBasis,
      priorReturnedLineTotals: [priorReturnedLineTotalSum],
      priorReturnedMoney: [priorReturnedMoneySum],
      returnedLineTotal: addMoney(
        amountFromMinor(maxZero(totalNetMinor), currency),
        serviceReversalText,
        currency,
      ),
      allOriginalLinesReturned,
      currency,
    }).money
    const moneyReturnMinor = minorFromAmount(moneyReturnText, currency)
    const commercialBeforeLoyaltyMinor = maxZero(totalNetMinor) + serviceReversalMinor + refundedDeliveryFeeMinor
    loyaltyDeductedMinor = maxZero(commercialBeforeLoyaltyMinor - moneyReturnMinor)
    const originalSaleLoyaltyMinor = maxZero(
      minorFromAmount(loyaltyBasis.originalLineTotal, currency) -
      minorFromAmount(loyaltyBasis.paidForLines, currency),
    )
    const priorReturnedCommercialMinor = storedMoneyMinor(priorReturnedLineTotalSum, currency) +
      priorReturnedDeliveryFeeMinor
    const priorReturnedMoneyMinor = storedMoneyMinor(priorReturnedMoneySum, currency)
    const rawPriorSaleLoyalty = maxZero(priorReturnedCommercialMinor - priorReturnedMoneyMinor)
    const priorSaleLoyaltyMinor = rawPriorSaleLoyalty > originalSaleLoyaltyMinor
      ? originalSaleLoyaltyMinor
      : rawPriorSaleLoyalty
    const originalDeliveryFeeMinor = originalDeliveryFee !== '0'
      ? storedMoneyMinor(originalDeliveryFee, currency)
      : ZERO
    const deliveryFeeLoyaltyMinor = originalDeliveryFeeMinor < originalSaleLoyaltyMinor
      ? originalDeliveryFeeMinor
      : originalSaleLoyaltyMinor
    const originalGoodsLoyaltyMinor = maxZero(originalSaleLoyaltyMinor - deliveryFeeLoyaltyMinor)
    const priorDeliveryFeeLoyaltyMinor = priorDeliveryFeeRefunded
      ? (priorReturnedDeliveryFeeMinor < deliveryFeeLoyaltyMinor
        ? priorReturnedDeliveryFeeMinor
        : deliveryFeeLoyaltyMinor)
      : ZERO
    const rawPriorGoodsLoyalty = maxZero(priorSaleLoyaltyMinor - priorDeliveryFeeLoyaltyMinor)
    const priorGoodsLoyaltyMinor = rawPriorGoodsLoyalty > originalGoodsLoyaltyMinor
      ? originalGoodsLoyaltyMinor
      : rawPriorGoodsLoyalty
    let remainingGoodsLoyaltyMinor = maxZero(originalGoodsLoyaltyMinor - priorGoodsLoyaltyMinor)
    const maxFeeLoyaltyHere = refundedDeliveryFeeMinor < deliveryFeeLoyaltyMinor
      ? refundedDeliveryFeeMinor
      : deliveryFeeLoyaltyMinor
    const deliveryFeeLoyaltyDeductedMinor = loyaltyDeductedMinor < maxFeeLoyaltyHere
      ? loyaltyDeductedMinor
      : maxFeeLoyaltyHere
    const rawLineLoyaltyDeducted = maxZero(loyaltyDeductedMinor - deliveryFeeLoyaltyDeductedMinor)
    const lineLoyaltyDeductedMinor = rawLineLoyaltyDeducted > totalNetMinor
      ? totalNetMinor
      : rawLineLoyaltyDeducted
    const stateIndexById = new Map(
      states.map((state, index) => [state.line.id.toLowerCase(), index]),
    )
    const deductionShares = lineLoyaltyDeductedMinor > ZERO && lines.length > 0
      ? allocateMinorTotal(lineLoyaltyDeductedMinor, lineNetMinors)
      : lines.map(() => ZERO)
    totalAllocated.loyalty = loyaltyDeductedMinor
    for (let index = 0; index < lines.length; index += 1) {
      const share = deductionShares[index] ?? ZERO
      const shareText = amountFromMinor(share, currency)
      const reduced = maxZero((lineNetMinors[index] ?? ZERO) - share)
      const reducedText = amountFromMinor(reduced, currency)
      const stateKey = lineStatesForPreview[index].line.id.toLowerCase()
      remainingGoodsLoyaltyMinor = maxZero(remainingGoodsLoyaltyMinor - share)
      const prevRemBase = runningRemainingBaseById.get(stateKey) ?? ZERO
      const nextRemBase = maxZero(prevRemBase - (lineReturnedBaseMills[index] ?? ZERO))
      runningRemainingBaseById.set(stateKey, nextRemBase)
      let nextRemLoyalty: bigint
      if (nextRemBase <= ZERO || remainingGoodsLoyaltyMinor <= ZERO) {
        nextRemLoyalty = ZERO
      } else {
        const remWeights = states.map((state) => {
          const remBase = runningRemainingBaseById.get(state.line.id.toLowerCase()) ?? ZERO
          if (remBase <= ZERO || state.baseMills <= ZERO) return ZERO
          const lineValue = state.originalNetBeforeTaxMinor + state.components.exclusiveTax
          if (lineValue <= ZERO) return ZERO
          return roundHalfUpRatio(lineValue * remBase * THOUSAND, state.baseMills)
        })
        const stateIdx = stateIndexById.get(stateKey)
        if (stateIdx !== undefined && (remWeights[stateIdx] ?? ZERO) > ZERO) {
          const remShares = allocateMinorTotal(remainingGoodsLoyaltyMinor, remWeights)
          nextRemLoyalty = remShares[stateIdx] ?? ZERO
        } else {
          nextRemLoyalty = ZERO
        }
      }
      lines[index].netRefund = reducedText
      lines[index].refund = reducedText
      lines[index].loyalty = shareText
      lines[index].components.loyalty = shareText
      lines[index].remainingComponentsAfter.loyalty = amountFromMinor(nextRemLoyalty, currency)
    }
    totalRefundMinor = moneyReturnMinor
  } else if (allOriginalLinesReturned) {
    // The final return settles the exact remaining eligible balance (tip excluded).
    totalRefundMinor = remainingOriginalEligibleMinor
  } else {
    totalRefundMinor = maxZero(totalNetMinor) + serviceReversalMinor + refundedDeliveryFeeMinor
  }

  if (totalRefundMinor > remainingOriginalEligibleMinor) {
    totalRefundMinor = remainingOriginalEligibleMinor
  }
  const returnTotalText = amountFromMinor(maxZero(totalRefundMinor), currency)
  const loyaltyTotalText = amountFromMinor(maxZero(loyaltyDeductedMinor), currency)

  const refundPlan = computeReturnRefundPlan({
    ...tenderBasis,
    returnTotal: returnTotalText,
    currency,
  })
  if (!refundPlan.ok) {
    throw uomError('UOM_SNAPSHOT_INVALID', refundPlan.error.message)
  }

  let proposedSplit: ReturnPreviewRefundPayment[] | null = null
  if (request.refundPayments !== undefined) {
    const checked = validateRefundSplit({
      shares: request.refundPayments,
      refundableTenders: refundPlan.plan.tenders,
      refundAmount: refundPlan.plan.moneyTotal,
      currency,
    })
    if (!checked.ok) {
      if (checked.error.code === 'REFUND_SPLIT_OVER_CAP') {
        throw uomError('REFUND_SPLIT_OVER_CAP', checked.error.message)
      }
      throw uomError('UOM_TOTAL_MISMATCH', checked.error.message)
    }
    proposedSplit = checked.shares
  }

  const totalComponentStrings = componentStrings(totalAllocated, currency)
  const totalRequestedBaseText = formatBaseQuantity(totalRequestedBase)
  const totalRemainingAfter = formatBaseQuantity(
    totalRemaining > totalRequestedBase ? totalRemaining - totalRequestedBase : ZERO,
  )
  const totals: ReturnPreviewTotalsResult = {
    requestedBaseQuantity: totalRequestedBaseText,
    requestedBase: totalRequestedBaseText,
    components: totalComponentStrings,
    ...totalComponentStrings,
    netRefund: returnTotalText,
    refund: returnTotalText,
    loyalty: loyaltyTotalText,
    remainingBaseQuantityAfter: totalRemainingAfter,
    remainingAllowanceAfter: totalRemainingAfter,
  }

  const byMethod: SaleTenderCapsResult['byMethod'] = {}
  const capsTenders = refundPlan.plan.tenders.map((tender) => {
    const entry = {
      method: tender.method,
      amount: tender.amount,
      refunded: tender.refunded,
      refundable: tender.refundable,
    }
    byMethod[tender.method] = {
      amount: tender.amount,
      refunded: tender.refunded,
      refundable: tender.refundable,
    }
    return entry
  })

  return {
    currency,
    saleId: sale.id,
    lines,
    totals,
    taxBreakdown: aggregateBreakdownForResponse(breakdownRows, currency),
    tenderCaps: {
      tenders: capsTenders,
      byMethod,
      refundableMoneyTotal: refundPlan.plan.refundableMoneyTotal,
      moneyTotal: refundPlan.plan.moneyTotal,
      nonMoneyTotal: refundPlan.plan.nonMoneyTotal,
      receivableTotal: refundPlan.plan.receivableTotal,
      storeCreditTotal: refundPlan.plan.storeCreditTotal,
    },
    proposedSplit,
  }
}

type ReturnRefundBasisInput = Omit<Parameters<typeof computeReturnRefundPlan>[0], 'returnTotal' | 'currency'>

async function buildSaleTenderBasis(
  db: TenantDb,
  options: { tenantId: string; sale: SaleSource; currency: string },
): Promise<ReturnRefundBasisInput> {
  const { tenantId, sale, currency } = options
  const paymentRows = await db
    .select({
      method: payments.method,
      amount: payments.amount,
      appliedAmount: payments.appliedAmount,
      voidedAt: payments.voidedAt,
    })
    .from(payments)
    .where(and(eq(payments.tenantId, tenantId), eq(payments.saleId, sale.id)))
    .orderBy(...paymentRowsInTenderOrder)

  const earlierRefundRows = await db
    .select({ method: refunds.method, amount: refunds.amount })
    .from(refunds)
    .innerJoin(
      sales,
      and(eq(sales.id, refunds.saleId), eq(sales.tenantId, tenantId)),
    )
    .where(and(
      eq(refunds.tenantId, tenantId),
      eq(refunds.originalSaleId, sale.id),
      ne(sales.status, 'void'),
    ))
    .orderBy(asc(refunds.createdAt), asc(refunds.id))

  const overpaymentRows = await db
    .select({ amount: customerCreditTransactions.amount })
    .from(customerCreditTransactions)
    .where(and(
      eq(customerCreditTransactions.tenantId, tenantId),
      eq(customerCreditTransactions.referenceType, 'sale'),
      eq(customerCreditTransactions.referenceId, sale.id),
      eq(customerCreditTransactions.type, 'overpayment'),
    ))
  const creditedOverpayment = sumMoney(
    overpaymentRows.map((row) => moneyText(row.amount, currency)),
    currency,
  )

  const allocations = await readSalePaymentAllocations(
    { elevated: true },
    COMPANY_SCOPE,
    db,
    tenantId,
    sale.id,
    currency,
  )

  const normalizedRows = paymentRows.map((row) => ({
    method: String(row.method),
    amount: moneyText(row.amount, currency),
    appliedAmount: row.appliedAmount === null || row.appliedAmount === undefined
      ? null
      : moneyText(row.appliedAmount, currency),
    voidedAt: row.voidedAt,
  }))
  const saleTotal = moneyText(sale.total, currency)
  const headerPaidAmount = subMoney(
    moneyText(sale.paidAmount, currency),
    allocations.appointmentAdvance ?? '0',
    currency,
  )
  const refundRows = saleRefundRows({
    rows: normalizedRows,
    headerPaymentMethod: sale.paymentMethod ?? undefined,
    headerPaidAmount,
    legacyHeaderAmount: allocations.legacyHeaderPaid,
    currency,
  })
  const channels = computeTenderChannels({
    rows: refundRows,
    saleTotal,
    creditedOverpayment,
    currency,
  })
  const refundedByMethod = channels.ok
    ? computeRefundedByMethod({
      channels: channels.channels,
      refunds: earlierRefundRows.map((row) => ({
        method: String(row.method),
        amount: moneyText(row.amount, currency),
      })),
      currency,
    })
    : []

  return {
    rows: normalizedRows,
    saleTotal,
    creditedOverpayment,
    refundedByMethod,
    receivableOutstanding: saleOutstanding(saleTotal, allocations, currency).outstanding,
    headerPaymentMethod: sale.paymentMethod ?? undefined,
    headerPaidAmount,
    legacyHeaderAmount: allocations.legacyHeaderPaid,
  }
}

// ============================================================================
// 7. Purchase return preview
// ============================================================================

interface PurchaseLineState {
  line: typeof purchaseItems.$inferSelect
  baseMills: bigint
  components: ReturnComponentAmounts
  originalNetBeforeTaxMinor: bigint
  priorNetBeforeTaxAllocatedMinor: bigint
  taxBreakdown: TaxBreakdownItem[]
  taxBreakdownMinors: bigint[]
  returnedBaseMills: bigint
  allocated: ReturnComponentAmounts
  breakdownAllocated: bigint[]
  receiptItemId: string | null
}

interface ReceiptCapState {
  acceptedBaseMills: bigint
  returnedBaseMills: bigint
}

export interface PreviewPurchaseReturnOptions {
  tenantId: string
  scope: BranchScope
  purchase: PurchaseSource
  request: PurchaseReturnPreviewRequest
}

function attributePurchaseReturnLine(
  states: PurchaseLineState[],
  byId: Map<string, PurchaseLineState>,
  returnLine: typeof purchaseItems.$inferSelect,
  currency: string,
): void {
  const returnedBase = absStoredBaseMills(returnLine.baseQuantity ?? returnLine.quantity)
  if (returnedBase <= ZERO) return

  let targets: PurchaseLineState[]
  let exactTarget = false
  if (returnLine.originalPurchaseItemId) {
    const direct = byId.get(returnLine.originalPurchaseItemId.toLowerCase())
    if (!direct) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Historical return lineage is ambiguous and cannot be reconciled automatically')
    }
    targets = [direct]
    exactTarget = true
  } else {
    const sameItem = (state: PurchaseLineState) => (returnLine.itemId
      ? state.line.itemId === returnLine.itemId
      : state.line.itemName === returnLine.itemName)
    const exactPrice = states.filter((state) =>
      sameItem(state) &&
      normalizeUnitPriceKey(state.line.unitPrice, currency) === normalizeUnitPriceKey(returnLine.unitPrice, currency),
    )
    const fallback = states.filter((state) => sameItem(state))
    targets = exactPrice.length > 0 ? exactPrice : fallback
    if (targets.length !== 1) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Historical return lineage is ambiguous and cannot be reconciled automatically')
    }
    exactTarget = true
  }

  const slices: SliceTarget<PurchaseLineState>[] = []
  let remaining = returnedBase
  for (const state of targets) {
    if (remaining <= ZERO) break
    if (exactTarget) {
      slices.push({ state, baseMills: returnedBase })
      remaining = ZERO
      break
    }
    const available = state.baseMills - state.returnedBaseMills
    if (available <= ZERO) continue
    const take = available < remaining ? available : remaining
    slices.push({ state, baseMills: take })
    remaining -= take
  }
  if (slices.length === 0) return

  const totalMinor = storedMoneyMinor(returnLine.total, currency)
  const taxMinor = storedMoneyMinor(returnLine.taxAmount, currency)
  const recordedBreakdown = parseTaxBreakdown(returnLine.taxBreakdown, currency)
  const hasRecordedBreakdown = recordedBreakdown.items.length > 0
  const grossMinor = maxZero(totalMinor - (hasRecordedBreakdown ? recordedBreakdown.exclusiveMinor : taxMinor))

  const recordedAllocated = returnLine.allocatedComponents !== null && returnLine.allocatedComponents !== undefined
    ? evidence(
      returnLine.allocatedComponents,
      currency,
      money(storedMoneyMinor(returnLine.total, currency), currency),
    )
    : null
  let recordedSubtotalMinor = ZERO
  let recordedLineDiscountMinor = ZERO
  let recordedDocDiscountMinor = ZERO
  let recordedNetSubtotalMinor = ZERO
  let recordedInclusiveTaxMinor = ZERO
  let recordedExclusiveTaxMinor = ZERO
  if (recordedAllocated) {
    recordedSubtotalMinor = minorFromAmount(recordedAllocated.subtotal, currency)
    recordedLineDiscountMinor = minorFromAmount(recordedAllocated.discounts.line, currency)
    recordedDocDiscountMinor = minorFromAmount(recordedAllocated.discounts.document, currency)
    recordedNetSubtotalMinor = minorFromAmount(recordedAllocated.netSubtotal, currency)
    for (const taxComponent of recordedAllocated.taxComponents) {
      const componentMinor = minorFromAmount(taxComponent.amount, currency)
      if (taxComponent.inclusive === true) {
        recordedInclusiveTaxMinor += componentMinor
      } else {
        recordedExclusiveTaxMinor += componentMinor
      }
    }
  }
  const recordedAllocatedTaxMinor = recordedInclusiveTaxMinor + recordedExclusiveTaxMinor

  const sliceWeights = slices.map((slice) => slice.baseMills)
  const grossShares = allocateMinorTotal(grossMinor, sliceWeights)
  const taxShares = allocateMinorTotal(taxMinor, sliceWeights)

  for (const [sliceIndex, slice] of slices.entries()) {
    const state = slice.state
    const nextReturnedBase = state.returnedBaseMills + slice.baseMills
    const grossValue = slices.length === 1 ? grossMinor : grossShares[sliceIndex]
    const taxValue = slices.length === 1 ? taxMinor : taxShares[sliceIndex]
    const sliceDerive = (key: ComponentKey, previousAllocated: bigint): bigint => {
      try {
        return allocateReturnEntitlement({
          originalMinor: state.components[key],
          originalBaseMills: state.baseMills,
          cumulativeReturnedBaseMills: nextReturnedBase,
          previouslyAllocatedMinor: previousAllocated,
        })
      } catch {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded return allocation is inconsistent')
      }
    }
    const breakdownAdds: bigint[] = state.taxBreakdown.map(() => ZERO)
    if (
      slices.length === 1 &&
      recordedAllocated &&
      recordedAllocated.taxComponents.length === state.taxBreakdown.length
    ) {
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        breakdownAdds[index] = minorFromAmount(recordedAllocated.taxComponents[index].amount, currency)
      }
    } else if (
      slices.length === 1 &&
      hasRecordedBreakdown &&
      recordedBreakdown.items.length === state.taxBreakdown.length
    ) {
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        breakdownAdds[index] = recordedBreakdown.minors[index]
      }
    } else {
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        try {
          breakdownAdds[index] = allocateReturnEntitlement({
            originalMinor: state.taxBreakdownMinors[index],
            originalBaseMills: state.baseMills,
            cumulativeReturnedBaseMills: nextReturnedBase,
            previouslyAllocatedMinor: state.breakdownAllocated[index],
          })
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded tax allocation is inconsistent')
        }
      }
    }
    let breakdownTax = ZERO
    let breakdownExclusive = ZERO
    if (state.taxBreakdown.length > 0) {
      for (let index = 0; index < breakdownAdds.length; index += 1) {
        breakdownTax += breakdownAdds[index]
        if (state.taxBreakdown[index]?.includedInPrice !== true) breakdownExclusive += breakdownAdds[index]
      }
    }
    let sliceNetBeforeTaxMinor: bigint
    let sliceComponents: ReturnComponentAmounts
    if (recordedAllocated) {
      sliceNetBeforeTaxMinor = recordedNetSubtotalMinor + recordedInclusiveTaxMinor
      sliceComponents = {
        gross: recordedSubtotalMinor,
        discount: recordedLineDiscountMinor,
        tax: state.taxBreakdown.length > 0 ? breakdownTax : recordedAllocatedTaxMinor,
        exclusiveTax: state.taxBreakdown.length > 0 ? breakdownExclusive : recordedExclusiveTaxMinor,
        invoiceDiscount: recordedDocDiscountMinor,
        cost: ZERO,
        loyalty: ZERO,
      }
    } else {
      const effectiveExclusiveTax = state.taxBreakdown.length > 0
        ? breakdownExclusive
        : (hasRecordedBreakdown ? recordedBreakdown.exclusiveMinor : taxValue)
      sliceNetBeforeTaxMinor = maxZero(totalMinor - effectiveExclusiveTax)
      const discountAllocation = state.components.discount > ZERO
        ? sliceDerive('discount', state.allocated.discount)
        : ZERO
      const invoiceDiscountAllocation = state.components.invoiceDiscount > ZERO
        ? sliceDerive('invoiceDiscount', state.allocated.invoiceDiscount)
        : ZERO
      const grossAllocation = (state.components.discount > ZERO || state.components.invoiceDiscount > ZERO)
        ? sliceDerive('gross', state.allocated.gross)
        : (slices.length === 1 ? sliceNetBeforeTaxMinor : grossValue)
      sliceComponents = {
        gross: grossAllocation,
        discount: discountAllocation,
        tax: state.taxBreakdown.length > 0 ? breakdownTax : taxValue,
        exclusiveTax: state.taxBreakdown.length > 0 ? breakdownExclusive : taxValue,
        invoiceDiscount: invoiceDiscountAllocation,
        cost: ZERO,
        loyalty: ZERO,
      }
    }
    state.returnedBaseMills = nextReturnedBase
    state.allocated = addComponentAmounts(state.allocated, sliceComponents)
    state.priorNetBeforeTaxAllocatedMinor += sliceNetBeforeTaxMinor
    for (let index = 0; index < state.breakdownAllocated.length; index += 1) {
      state.breakdownAllocated[index] += breakdownAdds[index]
    }
  }
}

export async function previewPurchaseReturn(
  db: TenantDb,
  options: PreviewPurchaseReturnOptions,
): Promise<PurchaseReturnPreviewResult> {
  const { tenantId, purchase, request } = options
  if (purchase.isReturn || purchase.status === 'draft' || purchase.status === 'cancelled') {
    throw uomError('UOM_RETURN_LINE_MISMATCH', 'The original purchase cannot be returned')
  }

  if (purchase.warehouseId) {
    const [warehouse] = await db
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, purchase.warehouseId)))
      .limit(1)
    if (!warehouse) {
      throw new HierarchyConflictError(
        'WAREHOUSE_NOT_FOUND',
        'This stock location does not belong to this company.',
      )
    }
    assertStampsAgree(
      purchase.branchId,
      warehouse.branchId,
      'The stock location of this invoice is on another branch than the invoice itself.',
    )
  }

  const currency = await getTenantCurrency(db, tenantId)
  const itemCache = new Map<string, ItemContext | null>()

  // The lines of the already-authorized purchase are read under the scope of
  // the person; only the linked receipt lines and the active supplier returns
  // lift the branch scope, and only numeric receipt caps leave the closure.
  const originalRows = await db
    .select()
    .from(purchaseItems)
    .where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, purchase.id)))
    .orderBy(asc(purchaseItems.id))

  const receiptItemIds = Array.from(new Set(
    originalRows
      .map((line) => line.purchaseReceiptItemId)
      .filter((value): value is string => typeof value === 'string' && value.length > 0),
  ))

  const states: PurchaseLineState[] = []
  for (const line of originalRows) {
    const baseMills = line.baseQuantity !== null && line.baseQuantity !== undefined
      ? absStoredBaseMills(line.baseQuantity)
      : absStoredBaseMills(line.quantity)
    let parsedBreakdown: ParsedTaxBreakdown
    let components: ReturnComponentAmounts
    let originalNetBeforeTaxMinor: bigint
    if (line.allocatedComponents !== null && line.allocatedComponents !== undefined) {
      const allocated = evidence(
        line.allocatedComponents,
        currency,
        money(storedMoneyMinor(line.total, currency), currency),
      )
      const taxItems: TaxBreakdownItem[] = []
      const taxMinors: bigint[] = []
      let inclusiveTaxMinor = ZERO
      let exclusiveTaxMinor = ZERO
      for (const taxComponent of allocated.taxComponents) {
        const componentMinor = minorFromAmount(taxComponent.amount, currency)
        const taxItem = {
          taxComponentId: taxComponent.id,
          taxName: taxComponent.name,
          name: taxComponent.name,
          rate: Number(taxComponent.rate),
          amount: taxComponent.amount,
          accountId: taxComponent.accountId,
          includedInPrice: taxComponent.inclusive === true,
        }
        taxItems.push(taxItem as unknown as TaxBreakdownItem)
        taxMinors.push(componentMinor)
        if (taxComponent.inclusive === true) {
          inclusiveTaxMinor += componentMinor
        } else {
          exclusiveTaxMinor += componentMinor
        }
      }
      const subtotalMinor = minorFromAmount(allocated.subtotal, currency)
      const lineDiscountMinor = minorFromAmount(allocated.discounts.line, currency)
      const docDiscountMinor = minorFromAmount(allocated.discounts.document, currency)
      const netSubtotalMinor = minorFromAmount(allocated.netSubtotal, currency)
      originalNetBeforeTaxMinor = netSubtotalMinor + inclusiveTaxMinor
      const taxMinor = inclusiveTaxMinor + exclusiveTaxMinor
      components = {
        gross: subtotalMinor,
        discount: lineDiscountMinor,
        tax: taxMinor,
        exclusiveTax: exclusiveTaxMinor,
        invoiceDiscount: docDiscountMinor,
        cost: ZERO,
        loyalty: ZERO,
      }
      parsedBreakdown = { items: taxItems, minors: taxMinors, exclusiveMinor: exclusiveTaxMinor }
    } else {
      const parsed = parseTaxBreakdown(line.taxBreakdown, currency)
      const totalMinor = storedMoneyMinor(line.total, currency)
      const storedTaxMinor = storedMoneyMinor(line.taxAmount, currency)
      const taxMinor = parsed.items.length > 0
        ? parsed.minors.reduce((sum, value) => sum + value, ZERO)
        : storedTaxMinor
      const exclusiveMinor = parsed.items.length > 0 ? parsed.exclusiveMinor : storedTaxMinor
      const grossMinor = maxZero(totalMinor - exclusiveMinor)
      originalNetBeforeTaxMinor = grossMinor
      components = {
        gross: grossMinor,
        discount: ZERO,
        tax: taxMinor,
        exclusiveTax: exclusiveMinor,
        invoiceDiscount: ZERO,
        cost: ZERO,
        loyalty: ZERO,
      }
      parsedBreakdown = parsed
    }
    states.push({
      line,
      baseMills,
      components,
      originalNetBeforeTaxMinor,
      priorNetBeforeTaxAllocatedMinor: ZERO,
      taxBreakdown: parsedBreakdown.items,
      taxBreakdownMinors: parsedBreakdown.minors,
      returnedBaseMills: ZERO,
      allocated: emptyComponents(),
      breakdownAllocated: parsedBreakdown.minors.map(() => ZERO),
      receiptItemId: line.purchaseReceiptItemId ? line.purchaseReceiptItemId.toLowerCase() : null,
    })
  }

  const byOriginalId = new Map<string, PurchaseLineState>()
  for (const state of states) byOriginalId.set(state.line.id.toLowerCase(), state)

  const { receiptStates } = await withScopeElevated(db as unknown as ScopeElevationClient, async () => {
    const receiptRows = receiptItemIds.length > 0
      ? await db
        .select({
          id: purchaseReceiptItems.id,
          stockPosted: purchaseReceiptItems.stockPosted,
          baseQuantityAccepted: purchaseReceiptItems.baseQuantityAccepted,
          quantityAccepted: purchaseReceiptItems.quantityAccepted,
          itemId: purchaseReceiptItems.itemId,
          purchaseOrderItemId: purchaseReceiptItems.purchaseOrderItemId,
          warehouseId: purchaseReceipts.warehouseId,
        })
        .from(purchaseReceiptItems)
        .innerJoin(
          purchaseReceipts,
          and(
            eq(purchaseReceipts.tenantId, tenantId),
            eq(purchaseReceipts.id, purchaseReceiptItems.receiptId),
          ),
        )
        .where(and(
          eq(purchaseReceiptItems.tenantId, tenantId),
          inArray(purchaseReceiptItems.id, receiptItemIds),
        ))
      : []
    const receiptById = new Map<string, (typeof receiptRows)[number]>()
    for (const receipt of receiptRows) receiptById.set(receipt.id.toLowerCase(), receipt)

    const activeReturns = await db
      .select({ id: purchases.id, createdAt: purchases.createdAt })
      .from(purchases)
      .where(and(
        eq(purchases.tenantId, tenantId),
        eq(purchases.returnAgainst, purchase.id),
        eq(purchases.isReturn, true),
        ne(purchases.status, 'cancelled'),
      ))
      .orderBy(asc(purchases.createdAt), asc(purchases.id))
    const activeReturnIds = activeReturns.map((row) => row.id)
    const activeReturnItems = activeReturnIds.length > 0
      ? await db
        .select()
        .from(purchaseItems)
        .where(and(eq(purchaseItems.tenantId, tenantId), inArray(purchaseItems.purchaseId, activeReturnIds)))
        .orderBy(asc(purchaseItems.purchaseId), asc(purchaseItems.id))
      : []

    // The physical cap of a linked stock-posted receipt item counts every active
    // supplier return across the tenant that names the same receipt item.
    const receiptReturnRows = receiptItemIds.length > 0
      ? await db
        .select({
          purchaseReceiptItemId: purchaseItems.purchaseReceiptItemId,
          baseQuantity: purchaseItems.baseQuantity,
          quantity: purchaseItems.quantity,
        })
        .from(purchaseItems)
        .innerJoin(
          purchases,
          and(eq(purchases.tenantId, purchaseItems.tenantId), eq(purchases.id, purchaseItems.purchaseId)),
        )
        .where(and(
          eq(purchaseItems.tenantId, tenantId),
          eq(purchases.tenantId, tenantId),
          eq(purchases.isReturn, true),
          ne(purchases.status, 'cancelled'),
          inArray(purchaseItems.purchaseReceiptItemId, receiptItemIds),
        ))
      : []

    const returnItemsByPurchase = new Map<string, Array<typeof purchaseItems.$inferSelect>>()
    for (const line of activeReturnItems) {
      const list = returnItemsByPurchase.get(line.purchaseId) ?? []
      list.push(line)
      returnItemsByPurchase.set(line.purchaseId, list)
    }
    for (const activeReturn of activeReturns) {
      const lines = returnItemsByPurchase.get(activeReturn.id) ?? []
      for (const line of lines) {
        attributePurchaseReturnLine(states, byOriginalId, line, currency)
      }
    }

    for (const state of states) {
      if (state.returnedBaseMills > state.baseMills) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The active supplier returns exceed the original base quantity')
      }
      if (
        state.priorNetBeforeTaxAllocatedMinor < ZERO ||
        state.priorNetBeforeTaxAllocatedMinor > state.originalNetBeforeTaxMinor
      ) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The prior net allocation is inconsistent')
      }
      validateComponentState(state.components, state.allocated)
    }

    const receiptReturnedPrior = new Map<string, bigint>()
    for (const row of receiptReturnRows) {
      if (!row.purchaseReceiptItemId) continue
      const key = row.purchaseReceiptItemId.toLowerCase()
      const returned = absStoredBaseMills(row.baseQuantity ?? row.quantity)
      receiptReturnedPrior.set(key, (receiptReturnedPrior.get(key) ?? ZERO) + returned)
    }
    const receiptStates = new Map<string, ReceiptCapState>()
    for (const state of states) {
      const receiptItemId = state.receiptItemId
      if (!receiptItemId) continue
      const receipt = receiptById.get(receiptItemId)
      if (!receipt) throw uomError('UOM_REFERENCE_INVALID', 'The linked purchase receipt line is unavailable')
      if (receipt.itemId !== state.line.itemId) {
        throw uomError('UOM_RECEIPT_MISMATCH', 'The linked purchase receipt line item does not match the original purchase line')
      }
      if ((receipt.purchaseOrderItemId ?? null) !== (state.line.purchaseOrderItemId ?? null)) {
        throw uomError('UOM_RECEIPT_MISMATCH', 'The linked purchase receipt line order does not match the original purchase line')
      }
      if ((receipt.warehouseId ?? null) !== (purchase.warehouseId ?? null)) {
        throw uomError('UOM_RECEIPT_MISMATCH', 'The linked purchase receipt warehouse does not match the original purchase')
      }
      if (receipt.stockPosted !== true) continue
      if (!receiptStates.has(receiptItemId)) {
        receiptStates.set(receiptItemId, {
          acceptedBaseMills: absStoredBaseMills(receipt.baseQuantityAccepted ?? receipt.quantityAccepted),
          returnedBaseMills: receiptReturnedPrior.get(receiptItemId) ?? ZERO,
        })
      }
    }

    return { receiptStates }
  })

  const lines: ReturnPreviewLineResult[] = []
  const breakdownRows: Array<{ item: ReturnTaxBreakdownItem; minor: bigint }> = []
  let totalAllocated = emptyComponents()
  let totalSupplierCreditMinor = ZERO
  let totalRequestedBase = ZERO

  for (const requestedLine of request.items) {
    const state = byOriginalId.get(requestedLine.originalPurchaseItemId.toLowerCase())
    if (!state) {
      const [sameTenantLine] = await db
        .select({ id: purchaseItems.id, branchId: purchases.branchId })
        .from(purchaseItems)
        .innerJoin(purchases, and(eq(purchases.tenantId, tenantId), eq(purchases.id, purchaseItems.purchaseId)))
        .where(and(
          eq(purchaseItems.tenantId, tenantId),
          eq(purchaseItems.id, requestedLine.originalPurchaseItemId),
        ))
        .limit(1)
      if (sameTenantLine && visibleRow(options.scope, { branchId: sameTenantLine.branchId })) {
        throw uomError('UOM_RETURN_LINE_MISMATCH', 'The original purchase line does not belong to this purchase')
      }
      throw uomError('UOM_REFERENCE_INVALID', 'The original purchase line is unavailable')
    }
    const originalItemId = state.line.itemId
    if (requestedLine.itemId !== null) {
      if (!originalItemId || requestedLine.itemId.toLowerCase() !== originalItemId.toLowerCase()) {
        throw uomError('UOM_RETURN_LINE_MISMATCH', 'The return line does not match the original purchase line item')
      }
    }
    if (!originalItemId) throw uomError('UOM_REFERENCE_INVALID')
    const itemContext = await loadCachedItem(itemCache, db, tenantId, originalItemId)
    if (!itemContext) throw uomError('UOM_REFERENCE_INVALID')

    const unit = await resolveReturnUnit({
      db,
      tenantId,
      context: 'purchase',
      item: itemContext,
      original: {
        itemUnitId: state.line.itemUnitId,
        unitCode: state.line.unitCode,
        baseUnitCode: state.line.baseUnitCode,
        conversionFactor: state.line.conversionFactor,
        quantityIncrement: state.line.quantityIncrement,
        unitVersion: state.line.unitVersion,
      },
      selectedItemUnitId: requestedLine.itemUnitId,
      unitVersion: requestedLine.unitVersion,
      quantity: requestedLine.quantityExact,
      conversionFactorAssertion: requestedLine.conversionFactor,
      baseQuantityAssertion: requestedLine.baseQuantity,
    })

    const receiptState = state.receiptItemId ? receiptStates.get(state.receiptItemId) : undefined
    const invoiceRemainingBefore = state.baseMills - state.returnedBaseMills
    const receiptRemainingBefore = receiptState
      ? receiptState.acceptedBaseMills - receiptState.returnedBaseMills
      : null
    let effectiveRemainingBefore = invoiceRemainingBefore
    if (receiptRemainingBefore !== null && receiptRemainingBefore < effectiveRemainingBefore) {
      effectiveRemainingBefore = receiptRemainingBefore
    }
    if (effectiveRemainingBefore <= ZERO || unit.baseMills > effectiveRemainingBefore) {
      throw uomError('UOM_SUPPLIER_RETURN_OVER_QUANTITY')
    }

    const priorReturnedBase = state.returnedBaseMills
    const result = allocateLineReturnComponents({
      original: { baseMills: state.baseMills, components: state.components },
      prior: { returnedBaseMills: state.returnedBaseMills, allocated: state.allocated },
      requestedBaseMills: unit.baseMills,
      overQuantityCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
      alreadyReturnedCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    })
    const taxAllocation = allocateTaxBreakdownForReturn({
      originalComponents: state.taxBreakdown,
      priorAllocatedByIndex: state.breakdownAllocated,
      originalBaseMills: state.baseMills,
      priorReturnedBaseMills: state.returnedBaseMills,
      requestedBaseMills: unit.baseMills,
      currency,
    })

    if (state.taxBreakdown.length > 0) {
      const allocatedTaxMinor = taxAllocation.allocatedMinorByIndex.reduce((sum, value) => sum + value, ZERO)
      const priorTaxMinor = state.allocated.tax
      const priorExclusiveMinor = state.allocated.exclusiveTax
      result.allocated.tax = allocatedTaxMinor
      result.allocated.exclusiveTax = taxAllocation.exclusiveMinor
      result.nextAllocated.tax = priorTaxMinor + allocatedTaxMinor
      result.nextAllocated.exclusiveTax = priorExclusiveMinor + taxAllocation.exclusiveMinor
    }

    state.returnedBaseMills = result.nextReturnedBaseMills
    state.allocated = result.nextAllocated
    let allocatedNetBeforeTax: bigint
    try {
      allocatedNetBeforeTax = allocateReturnEntitlement({
        originalMinor: state.originalNetBeforeTaxMinor,
        originalBaseMills: state.baseMills,
        cumulativeReturnedBaseMills: result.nextReturnedBaseMills,
        previouslyAllocatedMinor: state.priorNetBeforeTaxAllocatedMinor,
      })
    } catch {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded return net allocation is inconsistent')
    }
    state.priorNetBeforeTaxAllocatedMinor += allocatedNetBeforeTax
    for (let index = 0; index < state.breakdownAllocated.length; index += 1) {
      state.breakdownAllocated[index] += taxAllocation.allocatedMinorByIndex[index] ?? ZERO
    }
    if (receiptState) receiptState.returnedBaseMills += unit.baseMills

    const invoiceRemainingAfter = state.baseMills - state.returnedBaseMills
    const receiptRemainingAfter = receiptState
      ? receiptState.acceptedBaseMills - receiptState.returnedBaseMills
      : null
    let effectiveRemainingAfter = invoiceRemainingAfter
    if (receiptRemainingAfter !== null && receiptRemainingAfter < effectiveRemainingAfter) {
      effectiveRemainingAfter = receiptRemainingAfter
    }

    const supplierCreditMinor = maxZero(allocatedNetBeforeTax + result.allocated.exclusiveTax)
    const { line, breakdownRows: lineRows } = buildLineResult({
      originalLineId: state.line.id,
      originalIdField: 'originalPurchaseItemId',
      itemId: originalItemId,
      purchaseReceiptItemId: state.line.purchaseReceiptItemId,
      unit,
      quantityText: requestedLine.quantity,
      priorReturnedBaseMills: priorReturnedBase,
      priorRemainingBaseMills: effectiveRemainingBefore,
      remainingAfterBaseMills: effectiveRemainingAfter,
      invoiceRemainingAfterBaseMills: invoiceRemainingAfter,
      receiptRemainingAfterBaseMills: receiptRemainingAfter,
      originalComponents: state.components,
      result,
      taxItems: taxAllocation.items,
      taxAllocatedMinorByIndex: taxAllocation.allocatedMinorByIndex,
      netMinor: supplierCreditMinor,
      currency,
      kind: 'purchase',
    })
    lines.push(line)
    breakdownRows.push(...lineRows)
    totalAllocated = addComponentAmounts(totalAllocated, result.allocated)
    totalSupplierCreditMinor += maxZero(supplierCreditMinor)
    totalRequestedBase += unit.baseMills
  }

  const totalComponentStrings = componentStrings(totalAllocated, currency)
  const totalRequestedBaseText = formatBaseQuantity(totalRequestedBase)
  const creditText = amountFromMinor(maxZero(totalSupplierCreditMinor), currency)
  const totals: ReturnPreviewTotalsResult = {
    requestedBaseQuantity: totalRequestedBaseText,
    requestedBase: totalRequestedBaseText,
    components: totalComponentStrings,
    ...totalComponentStrings,
    supplierCredit: creditText,
  }

  return {
    currency,
    purchaseId: purchase.id,
    lines,
    totals,
    taxBreakdown: aggregateBreakdownForResponse(breakdownRows, currency),
  }
}
