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

import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import {
  customerCreditTransactions,
  items,
  itemUnits,
  loyaltyTransactions,
  payments,
  purchaseItems,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReceiptItems,
  purchaseReceipts,
  purchases,
  refunds,
  saleItems,
  sales,
  stockMovements,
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
import {
  allocateCappedMinorTotal,
  storedInvoiceDiscountShares as canonicalInvoiceDiscountShares,
} from '@/lib/pos/gift-discount'
import { resolveIssuedGiftEvidence } from '@/lib/sales/gift-issuance-evidence'
import { assertComponents, evidence, money, projectedPrice, type Components } from './cost'
import { aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import {
  allocateReturnEntitlement,
  amountFromMinor,
  minorFromAmount,
  roundHalfUpRatio,
} from './money'
import {
  DecimalParseError,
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
  exactRatioOfDecimal,
  formatBaseQuantity,
  parseAggregateBaseQuantityMills,
  parseBaseQuantityText,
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

const PURCHASE_RETURN_SERVER_OWNED_KEYS = [
  'stockPosted',
  'allocatedComponents',
  'orderedComponents',
  'receivedComponents',
  'acceptedComponents',
  'poCommandId',
  'poCommandActorId',
  'poCommandHash',
  'poCommandResult',
  'baseUnitCode',
  'quantityIncrement',
  'measurementUnitCode',
  'measuredQuantity',
  'pricingBaseAmount',
  'purchaseReceiptItemId',
  'purchaseOrderItemId',
  'purchaseOrderId',
  'returnAgainst',
  'isReturn',
  'branchId',
  'paidAmount',
  'status',
] as const

export interface ReturnPreviewRefundPayment {
  method: string
  amount: string
}

interface ParsedReturnPreviewLineBase {
  itemId: string | null
  itemUnitId?: string
  unitId?: string
  unitCode?: string
  unitVersion?: number
  rawUnitVersion?: unknown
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
  return trimmed.toLowerCase()
}

interface ParsedReturnUnitSelector {
  itemUnitId?: string
  unitId?: string
  unitCode?: string
  unitVersion?: number
  rawUnitVersion?: unknown
  hasRawUnitVersion: boolean
}

function parseReturnUnitSelector(rawLine: Record<string, unknown>): ParsedReturnUnitSelector {
  const hasItemUnitId = hasOwnKey(rawLine, 'itemUnitId') && rawLine.itemUnitId !== undefined
  const hasUnitId = hasOwnKey(rawLine, 'unitId') && rawLine.unitId !== undefined && rawLine.unitId !== null
  const hasUnitCode = hasOwnKey(rawLine, 'unitCode') && rawLine.unitCode !== undefined && rawLine.unitCode !== null
  const selectorCount = Number(hasItemUnitId) + Number(hasUnitId) + Number(hasUnitCode)
  if (selectorCount > 1) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Only one unit selector may be supplied for a return line')
  }
  if (selectorCount === 0) throw uomError('UOM_UNIT_REQUIRED')

  let itemUnitId: string | undefined
  let unitId: string | undefined
  let unitCode: string | undefined
  let unitVersion: number | undefined
  let rawUnitVersion: unknown
  let hasRawUnitVersion = false
  if (hasItemUnitId) {
    itemUnitId = parseItemUnitId(rawLine.itemUnitId).toLowerCase()
    unitVersion = parseUnitVersion(rawLine.unitVersion)
  } else if (hasUnitId) {
    const rawUnitId = rawLine.unitId
    if (typeof rawUnitId !== 'string' || !isValidUuid(rawUnitId.trim())) {
      throw uomError('UOM_REFERENCE_INVALID', 'The selected unit is not a valid identifier')
    }
    unitId = rawUnitId.trim().toLowerCase()
    rawUnitVersion = rawLine.unitVersion
    hasRawUnitVersion = true
  } else {
    const rawUnitCode = rawLine.unitCode
    if (typeof rawUnitCode !== 'string') {
      throw uomError('UOM_SNAPSHOT_INVALID', 'unitCode must be a non-empty string')
    }
    const trimmedCode = rawUnitCode.trim()
    if (trimmedCode.length === 0 || trimmedCode.length > 100) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'unitCode must be a non-empty string of at most 100 characters')
    }
    unitCode = trimmedCode
    rawUnitVersion = rawLine.unitVersion
    hasRawUnitVersion = true
  }
  return {
    ...(itemUnitId !== undefined ? { itemUnitId } : {}),
    ...(unitId !== undefined ? { unitId } : {}),
    ...(unitCode !== undefined ? { unitCode } : {}),
    ...(unitVersion !== undefined ? { unitVersion } : {}),
    ...(hasRawUnitVersion ? { rawUnitVersion } : {}),
    hasRawUnitVersion,
  }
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

  const selector = parseReturnUnitSelector(rawLine)

  const quantityExact = parseQuantity(rawLine.quantity)
  const quantity = exactDecimalToString(quantityExact)

  let itemId: string | null = null
  if (hasOwnKey(rawLine, 'itemId') && rawLine.itemId !== null && rawLine.itemId !== undefined) {
    if (typeof rawLine.itemId !== 'string' || !isValidUuid(rawLine.itemId.trim())) {
      throw uomError('UOM_REFERENCE_INVALID', 'The item identifier is not valid')
    }
    itemId = rawLine.itemId.trim().toLowerCase()
  }

  const factorAssertion = parseOptionalDecimalAssertion(rawLine, 'conversionFactor')
  const baseAssertion = parseOptionalDecimalAssertion(rawLine, 'baseQuantity')

  return {
    itemId,
    ...(selector.itemUnitId !== undefined ? { itemUnitId: selector.itemUnitId } : {}),
    ...(selector.unitId !== undefined ? { unitId: selector.unitId } : {}),
    ...(selector.unitCode !== undefined ? { unitCode: selector.unitCode } : {}),
    ...(selector.unitVersion !== undefined ? { unitVersion: selector.unitVersion } : {}),
    ...(selector.rawUnitVersion !== undefined ? { rawUnitVersion: selector.rawUnitVersion } : {}),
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
  for (const key of PURCHASE_RETURN_SERVER_OWNED_KEYS) {
    if (hasOwnKey(body, key)) throw uomError('UOM_SNAPSHOT_INVALID')
  }
  const lines = body.items as unknown[]
  const items = lines.map((rawLine) => {
    if (!isObjectRecord(rawLine)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Each return line must be an object')
    }
    for (const key of PURCHASE_RETURN_SERVER_OWNED_KEYS) {
      if (hasOwnKey(rawLine, key)) throw uomError('UOM_SNAPSHOT_INVALID')
    }
    rejectMisplacedVersionFields(rawLine)
    const originalPurchaseItemId = parseOriginalLineId(rawLine, 'originalPurchaseItemId')
    const base = parseRequestedLineBase(rawLine)
    return { originalPurchaseItemId, ...base }
  })
  return { items }
}

// ============================================================================
// 3b. Supplier return posting request parser

const PURCHASE_RETURN_V1_LINE_KEYS = [
  'originalPurchaseItemId',
  'itemUnitId',
  'unitId',
  'unitCode',
  'unitVersion',
  'quantity',
  'conversionFactor',
  'baseQuantity',
  'total',
  'supplierCredit',
  'components',
  'serialIds',
  'serialNumbers',
  'stockPosted',
  'allocatedComponents',
  'uomContractVersion',
] as const

export function isUomPurchaseReturnPayload(raw: unknown): boolean {
  if (!isObjectRecord(raw)) return false
  if (hasOwnKey(raw, 'uomContractVersion') || hasOwnKey(raw, 'total')) return true
  if (PURCHASE_RETURN_SERVER_OWNED_KEYS.some((key) => hasOwnKey(raw, key))) return true
  if (Array.isArray(raw.items)) {
    for (const item of raw.items) {
      if (!isObjectRecord(item)) continue
      if (PURCHASE_RETURN_V1_LINE_KEYS.some((key) => hasOwnKey(item, key))) return true
      if (PURCHASE_RETURN_SERVER_OWNED_KEYS.some((key) => hasOwnKey(item, key))) return true
    }
  }
  return false
}

export interface PurchaseReturnPostLine {
  originalPurchaseItemId: string
  itemId: string | null
  itemUnitId?: string
  unitId?: string
  unitCode?: string
  unitVersion?: number
  rawUnitVersion?: unknown
  quantity: string
  quantityExact: ExactDecimal
  conversionFactor?: ConversionFactor
  conversionFactorText?: string
  baseQuantity?: ExactDecimal
  baseQuantityText?: string
  total?: string
  supplierCredit?: string
  components?: unknown
  serialIds: string[]
  serialNumbers: string[]
}

export interface PurchaseReturnPostRequest {
  items: PurchaseReturnPostLine[]
  reason?: string
  returnReason?: string
  total?: string
}

function parseOptionalMoneyAssertion(
  line: Record<string, unknown>,
  key: 'total' | 'supplierCredit',
): string | undefined {
  if (!hasOwnKey(line, key) || line[key] === undefined) return undefined
  try {
    const parsed = parseExactDecimal(line[key], {
      allowNegative: false,
      allowZero: true,
      maxIntegerDigits: 11,
      maxScale: 3,
    })
    return exactDecimalToString(parsed)
  } catch (error) {
    if (error instanceof DecimalParseError && error.reason === 'SIGN') {
      throw uomError('UOM_TOTAL_MISMATCH')
    }
    throw uomError('UOM_PRICE_INVALID')
  }
}

function parsePostReturnLine(rawLine: unknown): PurchaseReturnPostLine {
  if (!isObjectRecord(rawLine)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'Each return line must be an object')
  }
  for (const key of PURCHASE_RETURN_SERVER_OWNED_KEYS) {
    if (hasOwnKey(rawLine, key)) throw uomError('UOM_SNAPSHOT_INVALID')
  }
  rejectMisplacedVersionFields(rawLine)
  const originalPurchaseItemId = parseOriginalLineId(rawLine, 'originalPurchaseItemId')

  const selector = parseReturnUnitSelector(rawLine)

  const quantityExact = parseQuantity(rawLine.quantity)
  const quantity = exactDecimalToString(quantityExact)

  let itemId: string | null = null
  if (hasOwnKey(rawLine, 'itemId') && rawLine.itemId !== null && rawLine.itemId !== undefined) {
    const rawItemId = rawLine.itemId
    if (typeof rawItemId !== 'string' || !isValidUuid(rawItemId.trim())) {
      throw uomError('UOM_REFERENCE_INVALID', 'The item identifier is not valid')
    }
    itemId = rawItemId.trim().toLowerCase()
  }

  const factorAssertion = parseOptionalDecimalAssertion(rawLine, 'conversionFactor')
  const baseAssertion = parseOptionalDecimalAssertion(rawLine, 'baseQuantity')
  const lineTotal = parseOptionalMoneyAssertion(rawLine, 'total')
  const lineCredit = parseOptionalMoneyAssertion(rawLine, 'supplierCredit')
  if (lineTotal !== undefined && lineCredit !== undefined && lineTotal !== lineCredit) {
    throw uomError('UOM_TOTAL_MISMATCH')
  }

  let components: unknown
  if (hasOwnKey(rawLine, 'components') && rawLine.components !== undefined) {
    if (!isObjectRecord(rawLine.components)) throw uomError('UOM_TOTAL_MISMATCH')
    components = rawLine.components
  }

  let serialIds: string[] = []
  if (hasOwnKey(rawLine, 'serialIds') && rawLine.serialIds !== undefined) {
    if (!Array.isArray(rawLine.serialIds)) throw uomError('UOM_SERIAL_INVALID')
    serialIds = rawLine.serialIds.map((id) => {
      if (typeof id !== 'string' || !isValidUuid(id.trim())) throw uomError('UOM_SERIAL_INVALID')
      return id.trim().toLowerCase()
    })
  }

  let serialNumbers: string[] = []
  if (hasOwnKey(rawLine, 'serialNumbers') && rawLine.serialNumbers !== undefined) {
    if (!Array.isArray(rawLine.serialNumbers)) throw uomError('UOM_SERIAL_INVALID')
    serialNumbers = rawLine.serialNumbers.map((value) => {
      if (typeof value !== 'string') throw uomError('UOM_SERIAL_INVALID')
      const trimmedValue = value.trim()
      if (trimmedValue.length === 0 || trimmedValue.length > 255) throw uomError('UOM_SERIAL_INVALID')
      return trimmedValue
    })
  }
  if (serialIds.length > 0 && serialNumbers.length > 0) throw uomError('UOM_SERIAL_INVALID')

  return {
    originalPurchaseItemId,
    itemId,
    ...(selector.itemUnitId !== undefined ? { itemUnitId: selector.itemUnitId } : {}),
    ...(selector.unitId !== undefined ? { unitId: selector.unitId } : {}),
    ...(selector.unitCode !== undefined ? { unitCode: selector.unitCode } : {}),
    ...(selector.unitVersion !== undefined ? { unitVersion: selector.unitVersion } : {}),
    ...(selector.rawUnitVersion !== undefined ? { rawUnitVersion: selector.rawUnitVersion } : {}),
    quantity,
    quantityExact,
    ...(factorAssertion.factor !== undefined
      ? { conversionFactor: factorAssertion.factor, conversionFactorText: factorAssertion.factorText }
      : {}),
    ...(baseAssertion.base !== undefined
      ? { baseQuantity: baseAssertion.base, baseQuantityText: baseAssertion.baseText }
      : {}),
    ...(lineTotal !== undefined ? { total: lineTotal } : {}),
    ...(lineCredit !== undefined ? { supplierCredit: lineCredit } : {}),
    ...(components !== undefined ? { components } : {}),
    serialIds,
    serialNumbers,
  }
}

export function parsePurchaseReturnPostRequest(raw: unknown): PurchaseReturnPostRequest {
  if (!isObjectRecord(raw)) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The request body must be an object')
  }
  for (const key of PURCHASE_RETURN_SERVER_OWNED_KEYS) {
    if (hasOwnKey(raw, key)) throw uomError('UOM_SNAPSHOT_INVALID')
  }
  if (Array.isArray(raw.items)) {
    for (const item of raw.items) {
      if (!isObjectRecord(item)) continue
      for (const key of PURCHASE_RETURN_SERVER_OWNED_KEYS) {
        if (hasOwnKey(item, key)) throw uomError('UOM_SNAPSHOT_INVALID')
      }
    }
  }
  if (readRootContractVersion(raw) !== 'v1') {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A supplier return requires uomContractVersion 1')
  }
  const rawItems = raw.items
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 200) {
    throw uomError('UOM_QTY_INVALID', 'A supplier return requires between 1 and 200 lines')
  }

  let reason: string | undefined
  if (hasOwnKey(raw, 'reason') && raw.reason !== undefined && raw.reason !== null) {
    const rawReason = raw.reason
    if (typeof rawReason !== 'string' || rawReason.length > 1000) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'reason must be a string of at most 1000 characters')
    }
    reason = rawReason
  }
  let returnReason: string | undefined
  if (hasOwnKey(raw, 'returnReason') && raw.returnReason !== undefined && raw.returnReason !== null) {
    const rawReturnReason = raw.returnReason
    if (typeof rawReturnReason !== 'string' || rawReturnReason.length > 1000) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'returnReason must be a string of at most 1000 characters')
    }
    returnReason = rawReturnReason
  }

  let total: string | undefined
  if (hasOwnKey(raw, 'total') && raw.total !== undefined) {
    try {
      const parsed = parseExactDecimal(raw.total, {
        allowNegative: false,
        allowZero: true,
        maxIntegerDigits: 11,
        maxScale: 3,
      })
      total = exactDecimalToString(parsed)
    } catch (error) {
      if (error instanceof DecimalParseError && error.reason === 'SIGN') {
        throw uomError('UOM_TOTAL_MISMATCH')
      }
      throw uomError('UOM_PRICE_INVALID')
    }
  }

  return {
    items: rawItems.map(parsePostReturnLine),
    ...(reason !== undefined ? { reason } : {}),
    ...(returnReason !== undefined ? { returnReason } : {}),
    ...(total !== undefined ? { total } : {}),
  }
}

// ============================================================================
// 4. Internal helpers: stored values, tax breakdowns, largest-remainder split
// ============================================================================

function absStoredBaseMills(value: unknown): bigint {
  if (value === null || value === undefined) return ZERO
  const mills = parseAggregateBaseQuantityMills(value, { allowNegative: true })
  return mills < ZERO ? -mills : mills
}

function parsePositiveBaseMills(value: unknown): bigint {
  const parsed = parseBaseQuantityText(value, { allowNegative: true }).mills
  if (parsed <= ZERO) throw uomError('UOM_SNAPSHOT_INVALID')
  return parsed
}

function parseNonNegativeBaseMills(value: unknown): bigint {
  const parsed = parseBaseQuantityText(value, { allowNegative: true }).mills
  if (parsed < ZERO) throw uomError('UOM_SNAPSHOT_INVALID')
  return parsed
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

/**
 * The portion of one stored monetary component a return takes: the per-return
 * prorated share, capped at what remains, and the exact remainder on the last
 * return. This is the bigint mirror of `proratedRefundMills` in the server
 * return amount, so the preview and the accepted return never disagree on a
 * repeated partial return or a rounding fil.
 */
function proratedRefundMinor(
  storedMinor: bigint,
  soldBaseMills: bigint,
  returnedBaseMills: bigint,
  alreadyRefundedMinor: bigint,
  alreadyReturnedBaseMills: bigint,
): bigint {
  const remaining = storedMinor - alreadyRefundedMinor
  const boundedRemaining = storedMinor >= ZERO && remaining <= ZERO ? ZERO : remaining
  if (alreadyReturnedBaseMills + returnedBaseMills >= soldBaseMills) return boundedRemaining
  const prorated = roundHalfUpRatio(storedMinor * returnedBaseMills, soldBaseMills)
  if (storedMinor >= ZERO && prorated > boundedRemaining) return boundedRemaining
  return prorated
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
  trackSerialNumbers: boolean
  kind: string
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
      trackSerialNumbers: items.trackSerialNumbers,
      kind: items.kind,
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

const MAPPING_ROW_SELECTION = {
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
}

async function loadMappingRowByUnitId(
  db: TenantDb,
  tenantId: string,
  itemId: string,
  unitId: string,
): Promise<MappingRow | null> {
  const [row] = await db
    .select(MAPPING_ROW_SELECTION)
    .from(itemUnits)
    .innerJoin(
      unitsOfMeasure,
      and(eq(unitsOfMeasure.tenantId, itemUnits.tenantId), eq(unitsOfMeasure.id, itemUnits.unitId)),
    )
    .innerJoin(
      items,
      and(eq(items.tenantId, itemUnits.tenantId), eq(items.id, itemUnits.itemId)),
    )
    .where(and(
      eq(itemUnits.tenantId, tenantId),
      eq(itemUnits.itemId, itemId),
      eq(itemUnits.unitId, unitId),
    ))
    .limit(1)
  return row ?? null
}

async function loadMappingRowByUnitCode(
  db: TenantDb,
  tenantId: string,
  itemId: string,
  unitCode: string,
): Promise<MappingRow | null> {
  const [row] = await db
    .select(MAPPING_ROW_SELECTION)
    .from(itemUnits)
    .innerJoin(
      unitsOfMeasure,
      and(eq(unitsOfMeasure.tenantId, itemUnits.tenantId), eq(unitsOfMeasure.id, itemUnits.unitId)),
    )
    .innerJoin(
      items,
      and(eq(items.tenantId, itemUnits.tenantId), eq(items.id, itemUnits.itemId)),
    )
    .where(and(
      eq(itemUnits.tenantId, tenantId),
      eq(itemUnits.itemId, itemId),
      sql`lower(btrim(${unitsOfMeasure.code})) = lower(btrim(${unitCode}))`,
    ))
    .limit(1)
  return row ?? null
}

export interface OriginalLineUnitSnapshot {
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
  selectedItemUnitId?: string
  selectedUnitId?: string
  selectedUnitCode?: string
  unitVersion?: number
  rawUnitVersion?: unknown
  quantity: ExactDecimal
  conversionFactorAssertion?: ConversionFactor
  baseQuantityAssertion?: ExactDecimal
}

export interface ResolvedReturnUnit {
  itemUnitId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  baseMills: bigint
  factor: ConversionFactor
  matchedOriginal: boolean
}

/**
 * Station 6.1 (018 FR-050–053): resolves the unit of one line of a customer
 * return posted through POST /api/sales, with the same validator the return
 * preview and the supplier return use. The selected mapping is named by the
 * server-side plan of the route; the original snapshot is the locked line.
 */
export async function resolveSaleReturnUnitPosting(input: {
  db: TenantDb
  tenantId: string
  itemId: string
  original: OriginalLineUnitSnapshot
  selectedItemUnitId: string
  unitVersion: number
  quantity: ExactDecimal
  conversionFactorAssertion?: ConversionFactor
  baseQuantityAssertion?: ExactDecimal
}): Promise<ResolvedReturnUnit> {
  if (!isValidUuid(input.itemId)) throw uomError('UOM_REFERENCE_INVALID')
  const itemCache = new Map<string, ItemContext | null>()
  const item = await loadCachedItem(itemCache, input.db, input.tenantId, input.itemId)
  if (!item) throw uomError('UOM_REFERENCE_INVALID')
  return resolveReturnUnit({
    db: input.db,
    tenantId: input.tenantId,
    context: 'sale',
    item,
    original: input.original,
    selectedItemUnitId: input.selectedItemUnitId,
    unitVersion: input.unitVersion,
    quantity: input.quantity,
    ...(input.conversionFactorAssertion !== undefined
      ? { conversionFactorAssertion: input.conversionFactorAssertion }
      : {}),
    ...(input.baseQuantityAssertion !== undefined
      ? { baseQuantityAssertion: input.baseQuantityAssertion }
      : {}),
  })
}

async function resolveReturnUnit(input: ResolveReturnUnitInput): Promise<ResolvedReturnUnit> {
  let selectedItemUnitId: string
  let mapping: MappingRow | null
  let resolvedVersion: number | undefined
  if (input.selectedItemUnitId !== undefined) {
    selectedItemUnitId = input.selectedItemUnitId
    mapping = await loadMappingRow(input.db, input.tenantId, selectedItemUnitId)
    resolvedVersion = input.unitVersion
  } else if (input.selectedUnitId !== undefined) {
    const [unit] = await input.db
      .select({ id: unitsOfMeasure.id })
      .from(unitsOfMeasure)
      .where(and(eq(unitsOfMeasure.tenantId, input.tenantId), eq(unitsOfMeasure.id, input.selectedUnitId)))
      .limit(1)
    if (!unit) throw uomError('UOM_REFERENCE_INVALID', 'The selected unit is unavailable')
    mapping = await loadMappingRowByUnitId(input.db, input.tenantId, input.item.id, input.selectedUnitId)
    if (!mapping) throw uomError('UOM_INCOMPATIBLE_UNIT')
    selectedItemUnitId = mapping.id
    resolvedVersion = parseUnitVersion(input.rawUnitVersion)
  } else if (input.selectedUnitCode !== undefined) {
    mapping = await loadMappingRowByUnitCode(input.db, input.tenantId, input.item.id, input.selectedUnitCode)
    if (!mapping) throw uomError('UOM_INCOMPATIBLE_UNIT')
    selectedItemUnitId = mapping.id
    resolvedVersion = parseUnitVersion(input.rawUnitVersion)
  } else {
    throw uomError('UOM_UNIT_REQUIRED')
  }

  const version = resolvedVersion !== undefined ? resolvedVersion : parseUnitVersion(input.unitVersion)
  const whole = input.item.requiresWholeQuantity || input.item.trackSerialNumbers
  const originalMappingId = input.original.itemUnitId ? input.original.itemUnitId.toLowerCase() : null
  const selectedMappingId = selectedItemUnitId.toLowerCase()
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
      if (version !== expectedVersion) throw uomError('UOM_CONFIG_STALE')
    } else if (version !== 1 && version !== legacyCurrentVersion) {
      throw uomError('UOM_CONFIG_STALE')
    }
    if (input.conversionFactorAssertion !== undefined) {
      assertFactorAssertion(input.conversionFactorAssertion, factor)
    }
    assertQuantityIncrement(input.quantity, increment)
    requireInventoryQuantity(exactRatioOfDecimal(input.quantity))
    const base = requireInventoryQuantity(convertToBaseExact(input.quantity, factor), { whole })
    if (input.baseQuantityAssertion !== undefined) {
      assertBaseQuantityAssertion(input.baseQuantityAssertion, base.mills)
    }
    const unitCode = input.original.unitCode ?? mapping?.unitCode ?? ''
    const baseUnitCode = input.original.baseUnitCode
      ?? (legacyCurrentVersion !== null ? mapping?.unitCode ?? input.item.baseUnitCode ?? '' : input.item.baseUnitCode ?? unitCode)
    return {
      itemUnitId: selectedItemUnitId,
      unitId: mapping?.unitId ?? '',
      unitCode,
      baseUnitCode,
      conversionFactor: formatConversionFactor(factor),
      quantityIncrement: formatQuantityIncrement(increment),
      unitVersion: version,
      baseMills: base.mills,
      factor,
      matchedOriginal: true,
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
  if (version !== Number(mapping.version)) throw uomError('UOM_CONFIG_STALE')

  const factor = parseStoredFactor(mapping.conversionFactor)
  const increment = parseStoredIncrement(mapping.quantityIncrement)
  if (input.conversionFactorAssertion !== undefined) {
    assertFactorAssertion(input.conversionFactorAssertion, factor)
  }
  assertQuantityIncrement(input.quantity, increment)
  requireInventoryQuantity(exactRatioOfDecimal(input.quantity))
  const base = requireInventoryQuantity(convertToBaseExact(input.quantity, factor), { whole })
  if (input.baseQuantityAssertion !== undefined) {
    assertBaseQuantityAssertion(input.baseQuantityAssertion, base.mills)
  }
  const baseUnitCode = input.item.baseUnitCode ?? (mapping.isBase ? mapping.unitCode : '')
  return {
    itemUnitId: selectedItemUnitId,
    unitId: mapping.unitId,
    unitCode: mapping.unitCode,
    baseUnitCode,
    conversionFactor: formatConversionFactor(factor),
    quantityIncrement: formatQuantityIncrement(increment),
    unitVersion: version,
    baseMills: base.mills,
    factor,
    matchedOriginal: false,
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
    const remainingInvoiceDiscount = maxZero(
      state.components.invoiceDiscount - state.allocated.invoiceDiscount,
    )
    const proposedInvoiceDiscount = invoiceDiscountShares[sliceIndex] ?? ZERO
    const allocatedInvoiceDiscount = proposedInvoiceDiscount > remainingInvoiceDiscount
      ? remainingInvoiceDiscount
      : proposedInvoiceDiscount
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
      invoiceDiscount: allocatedInvoiceDiscount,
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
    .orderBy(asc(saleItems.restaurantOrderItemId), asc(saleItems.id))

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

  // SAL-P06-GIFT: the issued gift-card lines are the persisted issuance
  // evidence of the sale, not only the current catalogue classification, and
  // the invoice discount is distributed with the same accepted per-line rule
  // the sale and the return engine use (gift lines carry no share).
  const giftEvidence = await resolveIssuedGiftEvidence(
    db,
    tenantId,
    sale.id,
    merchandiseRows,
    currency,
  )
  const merchandiseGiftFlags = merchandiseRows.map((line) =>
    (line.itemId ? giftEvidence.itemIds.has(line.itemId) : false) ||
    giftEvidence.lineIds.has(line.id),
  )
  const discountPolicy = (
    sale.restaurantOrderId !== null ||
    sale.restaurantBillPartId !== null ||
    merchandiseRows.some((line) => line.restaurantOrderItemId !== null)
  ) ? 'restaurant' : 'retail'
  const acceptedInvoiceDiscountShares = canonicalInvoiceDiscountShares(
    merchandiseRows.map((line) => moneyText(line.total, currency)),
    merchandiseGiftFlags,
    moneyText(sale.discountAmount ?? '0', currency),
    currency,
    discountPolicy,
  ).map((share) => storedMoneyMinor(share, currency))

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
      invoiceDiscount: acceptedInvoiceDiscountShares[index] ?? ZERO,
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
    priorReturnedSaleDiscountMinor,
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
      for (const line of lines) {
        attributeReturnLineToSaleStates(
          states,
          byOriginalId,
          line,
          currency,
          saleHasExclusiveTaxFallback,
          ZERO,
        )
      }
    }

    // The prior returns share the accepted invoice discount in the same way
    // the execution attributes it: one allocation over all lines those
    // returns touched, proportional to the returned fraction of each line's
    // accepted share, never above that share. Excess from a capped line is
    // carried to the other returned lines that still have capacity.
    const priorDiscountMinor = activeReturns.reduce(
      (sum, row) => sum + storedMoneyMinor(row.discountAmount, currency),
      ZERO,
    )
    if (priorDiscountMinor > ZERO) {
      const weights = states.map((state) => {
        if (state.returnedBaseMills <= ZERO || state.components.invoiceDiscount <= ZERO) return ZERO
        if (state.returnedBaseMills >= state.baseMills) return state.components.invoiceDiscount
        return proratedRefundMinor(
          state.components.invoiceDiscount,
          state.baseMills,
          state.returnedBaseMills,
          ZERO,
          ZERO,
        )
      })
      const allocations = allocateCappedMinorTotal(
        priorDiscountMinor,
        weights,
        states.map((state) => state.components.invoiceDiscount),
        currency,
      )
      states.forEach((state, index) => {
        const allocated = allocations[index] ?? ZERO
        state.allocated.invoiceDiscount = allocated
        state.priorNetBeforeTaxAllocatedMinor = maxZero(
          maxZero(state.allocated.gross - state.allocated.discount) - allocated,
        )
      })
    }

    const priorReturnedTotalsMinor = activeReturns.reduce(
      (sum, row) => sum + storedMoneyMinor(row.total, currency),
      ZERO,
    )
    const priorReturnedSaleDiscountMinor = activeReturns.reduce(
      (sum, row) => sum + storedMoneyMinor(row.discountAmount, currency),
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
      priorReturnedSaleDiscountMinor,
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
  const useServerProration = saleDiscountMinor > ZERO
  const discountedLineMeta: Array<{
    line: ReturnPreviewLineResult
    index: number
    state: OriginalLineState
    lineTotalRefund: bigint
    provisionalInvoiceDiscount: bigint
    originalInvoiceDiscount: bigint
    priorInvoiceDiscount: bigint
    exclusiveTax: bigint
    netMinor: bigint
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
    if (
      itemContext.isGiftCard ||
      giftEvidence.itemIds.has(originalItemId) ||
      giftEvidence.lineIds.has(state.line.id)
    ) {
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
      ...(requestedLine.itemUnitId !== undefined ? { selectedItemUnitId: requestedLine.itemUnitId } : {}),
      ...(requestedLine.unitId !== undefined ? { selectedUnitId: requestedLine.unitId } : {}),
      ...(requestedLine.unitCode !== undefined ? { selectedUnitCode: requestedLine.unitCode } : {}),
      ...(requestedLine.unitVersion !== undefined ? { unitVersion: requestedLine.unitVersion } : {}),
      ...(requestedLine.rawUnitVersion !== undefined ? { rawUnitVersion: requestedLine.rawUnitVersion } : {}),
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

    const priorAllocated = state.allocated
    let taxItemsForLine = taxAllocation.items
    let taxAllocatedForLine = taxAllocation.allocatedMinorByIndex
    let taxBreakdownToApply = taxAllocation.allocatedMinorByIndex
    let serverLineTotalRefund: bigint | null = null
    let serverLineInvoiceDiscount: bigint | null = null

    if (useServerProration) {
      const originalLineTotalMinor = maxZero(state.components.gross - state.components.discount)
      const priorLineTotalMinor = maxZero(priorAllocated.gross - priorAllocated.discount)
      const lineDiscountRefund = proratedRefundMinor(
        state.components.discount,
        state.baseMills,
        unit.baseMills,
        priorAllocated.discount,
        state.returnedBaseMills,
      )
      const lineTotalRefund = proratedRefundMinor(
        originalLineTotalMinor,
        state.baseMills,
        unit.baseMills,
        priorLineTotalMinor,
        state.returnedBaseMills,
      )
      const lineTaxRefund = proratedRefundMinor(
        state.components.tax,
        state.baseMills,
        unit.baseMills,
        priorAllocated.tax,
        state.returnedBaseMills,
      )
      let exclusiveTax = ZERO
      if (state.taxBreakdown.length > 0) {
        taxBreakdownToApply = allocateMinorTotal(lineTaxRefund, state.taxBreakdownMinors)
        for (const [index, component] of state.taxBreakdown.entries()) {
          if (component.includedInPrice !== true) exclusiveTax += taxBreakdownToApply[index] ?? ZERO
        }
        taxAllocatedForLine = taxBreakdownToApply
        taxItemsForLine = taxAllocation.items.map((item, index) => ({
          ...item,
          amount: amountFromMinor(taxBreakdownToApply[index] ?? ZERO, currency),
        }))
      } else {
        exclusiveTax = saleHasExclusiveTaxFallback ? lineTaxRefund : ZERO
      }
      const lineInvoiceDiscount = proratedRefundMinor(
        state.components.invoiceDiscount,
        state.baseMills,
        unit.baseMills,
        priorAllocated.invoiceDiscount,
        state.returnedBaseMills,
      )
      const grossAllocation = lineTotalRefund + lineDiscountRefund
      result.allocated.gross = grossAllocation
      result.allocated.discount = lineDiscountRefund
      result.allocated.tax = lineTaxRefund
      result.allocated.exclusiveTax = exclusiveTax
      result.allocated.invoiceDiscount = lineInvoiceDiscount
      result.nextAllocated.gross = priorAllocated.gross + grossAllocation
      result.nextAllocated.discount = priorAllocated.discount + lineDiscountRefund
      result.nextAllocated.tax = priorAllocated.tax + lineTaxRefund
      result.nextAllocated.exclusiveTax = priorAllocated.exclusiveTax + exclusiveTax
      result.nextAllocated.invoiceDiscount = priorAllocated.invoiceDiscount + lineInvoiceDiscount
      serverLineTotalRefund = lineTotalRefund
      serverLineInvoiceDiscount = lineInvoiceDiscount
    } else {
      if (state.taxBreakdown.length > 0) {
        const allocatedTaxMinor = taxAllocation.allocatedMinorByIndex.reduce((sum, value) => sum + value, ZERO)
        const priorTaxMinor = state.allocated.tax
        const priorExclusiveMinor = state.allocated.exclusiveTax
        result.allocated.tax = allocatedTaxMinor
        result.allocated.exclusiveTax = taxAllocation.exclusiveMinor
        result.nextAllocated.tax = priorTaxMinor + allocatedTaxMinor
        result.nextAllocated.exclusiveTax = priorExclusiveMinor + taxAllocation.exclusiveMinor
      }
      const nextReturnedBaseForDiscount = result.nextReturnedBaseMills
      const priorInvoiceDiscount = state.allocated.invoiceDiscount
      const remainingInvoiceDiscount = state.components.invoiceDiscount > priorInvoiceDiscount
        ? state.components.invoiceDiscount - priorInvoiceDiscount
        : ZERO
      let lineInvoiceDiscountAllocation = ZERO
      if (remainingInvoiceDiscount > ZERO) {
        if (nextReturnedBaseForDiscount >= state.baseMills) {
          lineInvoiceDiscountAllocation = remainingInvoiceDiscount
        } else {
          const prorated = roundHalfUpRatio(
            state.components.invoiceDiscount * unit.baseMills,
            state.baseMills,
          )
          lineInvoiceDiscountAllocation = prorated > remainingInvoiceDiscount
            ? remainingInvoiceDiscount
            : prorated
        }
      }
      result.allocated.invoiceDiscount = lineInvoiceDiscountAllocation
      result.nextAllocated.invoiceDiscount = priorInvoiceDiscount + lineInvoiceDiscountAllocation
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
      state.breakdownAllocated[index] += taxBreakdownToApply[index] ?? ZERO
    }

    const netBeforeTaxMinor = serverLineTotalRefund !== null
      ? maxZero(serverLineTotalRefund - (serverLineInvoiceDiscount ?? ZERO))
      : allocatedNetBeforeTax
    const netMinor = maxZero(netBeforeTaxMinor + result.allocated.exclusiveTax)
    const { line, breakdownRows: lineRows } = buildLineResult({
      originalLineId: state.line.id,
      originalIdField: 'originalSaleItemId',
      itemId: originalItemId,
      unit,
      quantityText: requestedLine.quantity,
      priorReturnedBaseMills: priorReturnedBase,
      originalComponents: state.components,
      result,
      taxItems: taxItemsForLine,
      taxAllocatedMinorByIndex: useServerProration ? taxAllocatedForLine : taxAllocation.allocatedMinorByIndex,
      netMinor,
      currency,
      kind: 'sale',
    })
    if (useServerProration && serverLineTotalRefund !== null && serverLineInvoiceDiscount !== null) {
      discountedLineMeta.push({
        line,
        index: lines.length,
        state,
        lineTotalRefund: serverLineTotalRefund,
        provisionalInvoiceDiscount: serverLineInvoiceDiscount,
        originalInvoiceDiscount: state.components.invoiceDiscount,
        priorInvoiceDiscount: priorAllocated.invoiceDiscount,
        exclusiveTax: result.allocated.exclusiveTax,
        netMinor,
      })
    }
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
  if (useServerProration && discountedLineMeta.length > 0) {
    const remainingSaleDiscountMinor = maxZero(saleDiscountMinor - priorReturnedSaleDiscountMinor)
    const provisionalInvoiceTotal = discountedLineMeta.reduce(
      (sum, meta) => sum + meta.provisionalInvoiceDiscount,
      ZERO,
    )
    const returnedLineSubtotalMinor = discountedLineMeta.reduce(
      (sum, meta) => sum + meta.lineTotalRefund,
      ZERO,
    )
    const cappedBySubtotal = provisionalInvoiceTotal < remainingSaleDiscountMinor
      ? (provisionalInvoiceTotal < returnedLineSubtotalMinor ? provisionalInvoiceTotal : returnedLineSubtotalMinor)
      : (remainingSaleDiscountMinor < returnedLineSubtotalMinor ? remainingSaleDiscountMinor : returnedLineSubtotalMinor)
    const allowedInvoiceTotal = allOriginalLinesReturned
      ? remainingSaleDiscountMinor
      : maxZero(cappedBySubtotal)
    const needsCappedDistribution = allowedInvoiceTotal !== provisionalInvoiceTotal ||
      discountedLineMeta.some((meta) => meta.provisionalInvoiceDiscount > meta.lineTotalRefund)
    const cappedShares = needsCappedDistribution
      ? allocateMinorTotal(
          allowedInvoiceTotal,
          discountedLineMeta.map((meta) => meta.lineTotalRefund),
        )
      : null
    const stateInvoiceAdjustments = new Map<OriginalLineState, bigint>()
    for (let index = 0; index < discountedLineMeta.length; index += 1) {
      const meta = discountedLineMeta[index]
      const newInvoiceDiscount = cappedShares
        ? (cappedShares[index] ?? ZERO)
        : meta.provisionalInvoiceDiscount
      const delta = newInvoiceDiscount - meta.provisionalInvoiceDiscount
      const adjustmentBefore = stateInvoiceAdjustments.get(meta.state) ?? ZERO
      const remainingInvoiceDiscount = maxZero(
        meta.originalInvoiceDiscount -
        (meta.priorInvoiceDiscount + adjustmentBefore + newInvoiceDiscount),
      )
      meta.line.remainingComponentsAfter.invoiceDiscount =
        amountFromMinor(remainingInvoiceDiscount, currency)
      stateInvoiceAdjustments.set(
        meta.state,
        adjustmentBefore + delta,
      )
      if (newInvoiceDiscount === meta.provisionalInvoiceDiscount) continue
      const newNet = maxZero(meta.lineTotalRefund - newInvoiceDiscount + meta.exclusiveTax)
      const invoiceText = amountFromMinor(newInvoiceDiscount, currency)
      meta.line.invoiceDiscount = invoiceText
      meta.line.components.invoiceDiscount = invoiceText
      const netText = amountFromMinor(newNet, currency)
      meta.line.netRefund = netText
      meta.line.refund = netText
      lineNetMinors[meta.index] = newNet
      totalNetMinor += newNet - meta.netMinor
      totalAllocated.invoiceDiscount += delta
      meta.netMinor = newNet
    }
  }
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

export interface PurchaseLineState {
  line: typeof purchaseItems.$inferSelect
  baseMills: bigint
  components: ReturnComponentAmounts
  originalTotalMinor: bigint
  originalAllTaxMinor: bigint
  originalNetExcludingTaxMinor: bigint
  priorNetExcludingTaxAllocatedMinor: bigint
  taxBreakdown: TaxBreakdownItem[]
  taxBreakdownMinors: bigint[]
  returnedBaseMills: bigint
  allocated: ReturnComponentAmounts
  breakdownAllocated: bigint[]
  receiptItemId: string | null
}

export interface ReceiptCapState {
  acceptedBaseMills: bigint
  cancelledBaseMills: bigint
  cancelled: boolean
  returnedBaseMills: bigint
}

interface ReceiptMetaEvidence {
  id: string
  stockPosted: boolean | null
  itemId: string | null
  purchaseOrderItemId: string | null
  warehouseId: string | null
  purchaseOrderId: string | null
  receiptStatus: string
  acceptedBaseMills: bigint
  cancelledBaseMills: bigint
  cancelled: boolean
}

interface StockOriginMovement {
  referenceType: string | null
  referenceId: string | null
  itemId: string
  warehouseId: string | null
  quantity: string
}

export interface PurchaseReturnEvidence {
  receiptStates: Map<string, ReceiptCapState>
  lineOriginKindById: Map<string, 'purchase' | 'receipt' | 'none'>
}

export function remainingReceiptBase(state: ReceiptCapState): bigint {
  if (state.cancelled) return ZERO
  const raw = state.acceptedBaseMills - state.cancelledBaseMills - state.returnedBaseMills
  return raw > ZERO ? raw : ZERO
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
  nonStructuredOriginalLines: Array<typeof purchaseItems.$inferSelect> = [],
): void {
  const returnedBase = absStoredBaseMills(returnLine.baseQuantity ?? returnLine.quantity)
  if (returnedBase <= ZERO) return

  let targets: PurchaseLineState[]
  let exactTarget = false
  if (returnLine.originalPurchaseItemId) {
    const originalId = returnLine.originalPurchaseItemId.toLowerCase()
    const direct = byId.get(originalId)
    if (!direct) {
      if (nonStructuredOriginalLines.some((line) => line.id.toLowerCase() === originalId)) return
      throw uomError('UOM_SNAPSHOT_INVALID', 'Historical return lineage is ambiguous and cannot be reconciled automatically')
    }
    targets = [direct]
    exactTarget = true
  } else {
    const sameItemLine = (line: typeof purchaseItems.$inferSelect) => (returnLine.itemId
      ? line.itemId === returnLine.itemId
      : line.itemName === returnLine.itemName)
    const priceKey = normalizeUnitPriceKey(returnLine.unitPrice, currency)
    const structuredExactPrice = states.filter((state) =>
      sameItemLine(state.line) &&
      normalizeUnitPriceKey(state.line.unitPrice, currency) === priceKey,
    )
    const nonStructuredExactPrice = nonStructuredOriginalLines.filter((line) =>
      sameItemLine(line) &&
      normalizeUnitPriceKey(line.unitPrice, currency) === priceKey,
    )
    const hasExactPrice = structuredExactPrice.length > 0 || nonStructuredExactPrice.length > 0
    const structuredMatches = hasExactPrice
      ? structuredExactPrice
      : states.filter((state) => sameItemLine(state.line))
    const nonStructuredMatches = hasExactPrice
      ? nonStructuredExactPrice
      : nonStructuredOriginalLines.filter((line) => sameItemLine(line))
    if (structuredMatches.length + nonStructuredMatches.length !== 1) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'Historical return lineage is ambiguous and cannot be reconciled automatically')
    }
    if (nonStructuredMatches.length === 1) return
    targets = structuredMatches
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
    let sliceNetExcludingTaxMinor: bigint
    let sliceComponents: ReturnComponentAmounts
    if (recordedAllocated) {
      sliceNetExcludingTaxMinor = recordedNetSubtotalMinor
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
      const effectiveAllTaxMinor = state.taxBreakdown.length > 0
        ? breakdownTax
        : (hasRecordedBreakdown
          ? recordedBreakdown.minors.reduce((sum, value) => sum + value, ZERO)
          : taxValue)
      sliceNetExcludingTaxMinor = maxZero(totalMinor - effectiveAllTaxMinor)
      const discountAllocation = state.components.discount > ZERO
        ? sliceDerive('discount', state.allocated.discount)
        : ZERO
      const invoiceDiscountAllocation = state.components.invoiceDiscount > ZERO
        ? sliceDerive('invoiceDiscount', state.allocated.invoiceDiscount)
        : ZERO
      const grossAllocation = (state.components.discount > ZERO || state.components.invoiceDiscount > ZERO)
        ? sliceDerive('gross', state.allocated.gross)
        : (slices.length === 1 ? maxZero(totalMinor - effectiveExclusiveTax) : grossValue)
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
    state.priorNetExcludingTaxAllocatedMinor += sliceNetExcludingTaxMinor
    for (let index = 0; index < state.breakdownAllocated.length; index += 1) {
      state.breakdownAllocated[index] += breakdownAdds[index]
    }
  }
}

export function buildPurchaseLineStates(
  originalRows: Array<typeof purchaseItems.$inferSelect>,
  currency: string,
): PurchaseLineState[] {
  const states: PurchaseLineState[] = []
  for (const line of originalRows) {
    const baseMills = line.baseQuantity !== null && line.baseQuantity !== undefined
      ? absStoredBaseMills(line.baseQuantity)
      : absStoredBaseMills(line.quantity)
    const originalTotalMinor = storedMoneyMinor(line.total, currency)
    const originalTaxMinor = storedMoneyMinor(line.taxAmount, currency)
    let parsedBreakdown: ParsedTaxBreakdown
    let components: ReturnComponentAmounts
    let allocatedNetSubtotalMinor: bigint | null = null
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
      allocatedNetSubtotalMinor = minorFromAmount(allocated.netSubtotal, currency)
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
      const taxMinor = parsed.items.length > 0
        ? parsed.minors.reduce((sum, value) => sum + value, ZERO)
        : originalTaxMinor
      const exclusiveMinor = parsed.items.length > 0 ? parsed.exclusiveMinor : originalTaxMinor
      const grossMinor = maxZero(originalTotalMinor - exclusiveMinor)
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
    const originalAllTaxMinor = parsedBreakdown.minors.length > 0
      ? parsedBreakdown.minors.reduce((sum, value) => sum + value, ZERO)
      : originalTaxMinor
    if (originalTotalMinor < originalAllTaxMinor) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stored tax exceeds the line total')
    }
    const originalNetExcludingTaxMinor = originalTotalMinor - originalAllTaxMinor
    if (allocatedNetSubtotalMinor !== null && allocatedNetSubtotalMinor !== originalNetExcludingTaxMinor) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stored allocated components do not reconcile with the line total')
    }
    states.push({
      line,
      baseMills,
      components,
      originalTotalMinor,
      originalAllTaxMinor,
      originalNetExcludingTaxMinor,
      priorNetExcludingTaxAllocatedMinor: ZERO,
      taxBreakdown: parsedBreakdown.items,
      taxBreakdownMinors: parsedBreakdown.minors,
      returnedBaseMills: ZERO,
      allocated: emptyComponents(),
      breakdownAllocated: parsedBreakdown.minors.map(() => ZERO),
      receiptItemId: line.purchaseReceiptItemId ? line.purchaseReceiptItemId.toLowerCase() : null,
    })
  }
  return states
}

async function assertPurchaseWarehouseBranch(
  db: TenantDb,
  tenantId: string,
  purchase: PurchaseSource,
): Promise<void> {
  if (!purchase.warehouseId) return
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

export async function loadPurchaseReturnEvidence(
  db: TenantDb,
  options: {
    tenantId: string
    purchase: PurchaseSource
    states: PurchaseLineState[]
    byOriginalId: Map<string, PurchaseLineState>
    currency: string
    requirePostingMovementEvidence: boolean
    nonStructuredOriginalLines?: Array<typeof purchaseItems.$inferSelect>
  },
): Promise<PurchaseReturnEvidence> {
  const {
    tenantId,
    purchase,
    states,
    byOriginalId,
    currency,
    requirePostingMovementEvidence,
    nonStructuredOriginalLines = [],
  } = options
  const receiptItemIds = Array.from(new Set(
    states
      .map((state) => state.line.purchaseReceiptItemId)
      .filter((value): value is string => typeof value === 'string' && value.length > 0),
  ))
  const originalLineIds = states.map((state) => state.line.id)
  return withScopeElevated(db as unknown as ScopeElevationClient, async () => {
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
          receiptStatus: purchaseReceipts.status,
          receiptPurchaseOrderId: purchaseReceipts.purchaseOrderId,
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

    const receiptCancelMovements = receiptItemIds.length > 0
      ? await db
        .select({
          purchaseReceiptItemId: stockMovements.purchaseReceiptItemId,
          quantity: stockMovements.quantity,
        })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, tenantId),
          eq(stockMovements.referenceType, 'purchase_receipt_cancel'),
          eq(stockMovements.type, 'out'),
          inArray(stockMovements.purchaseReceiptItemId, receiptItemIds),
        ))
      : []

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

    const originPurchaseMovements = originalLineIds.length > 0
      ? await db
        .select({
          id: stockMovements.id,
          referenceType: stockMovements.referenceType,
          referenceId: stockMovements.referenceId,
          itemId: stockMovements.itemId,
          warehouseId: stockMovements.warehouseId,
          quantity: stockMovements.quantity,
          purchaseItemId: stockMovements.purchaseItemId,
        })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, tenantId),
          eq(stockMovements.type, 'in'),
          or(
            isNull(stockMovements.referenceType),
            ne(stockMovements.referenceType, 'purchase_return_cancel'),
          ),
          inArray(stockMovements.purchaseItemId, originalLineIds),
        ))
      : []

    const originReceiptMovements = receiptItemIds.length > 0
      ? await db
        .select({
          id: stockMovements.id,
          referenceType: stockMovements.referenceType,
          referenceId: stockMovements.referenceId,
          itemId: stockMovements.itemId,
          warehouseId: stockMovements.warehouseId,
          quantity: stockMovements.quantity,
          purchaseReceiptItemId: stockMovements.purchaseReceiptItemId,
        })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, tenantId),
          eq(stockMovements.type, 'in'),
          inArray(stockMovements.purchaseReceiptItemId, receiptItemIds),
          or(
            isNull(stockMovements.referenceType),
            ne(stockMovements.referenceType, 'purchase_return_cancel'),
          ),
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
        attributePurchaseReturnLine(
          states,
          byOriginalId,
          line,
          currency,
          nonStructuredOriginalLines,
        )
      }
    }

    for (const state of states) {
      if (state.returnedBaseMills > state.baseMills) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The active supplier returns exceed the original base quantity')
      }
      if (
        state.priorNetExcludingTaxAllocatedMinor < ZERO ||
        state.priorNetExcludingTaxAllocatedMinor > state.originalNetExcludingTaxMinor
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
    const cancelledByReceiptItem = new Map<string, bigint>()
    for (const row of receiptCancelMovements) {
      if (!row.purchaseReceiptItemId) continue
      const key = row.purchaseReceiptItemId.toLowerCase()
      const cancelled = parsePositiveBaseMills(row.quantity)
      cancelledByReceiptItem.set(key, (cancelledByReceiptItem.get(key) ?? ZERO) + cancelled)
    }

    const receiptMetaById = new Map<string, ReceiptMetaEvidence>()
    for (const [key, receipt] of receiptById) {
      const cancelledBaseMills = cancelledByReceiptItem.get(key) ?? ZERO
      receiptMetaById.set(key, {
        id: receipt.id,
        stockPosted: receipt.stockPosted,
        itemId: receipt.itemId,
        purchaseOrderItemId: receipt.purchaseOrderItemId,
        warehouseId: receipt.warehouseId,
        purchaseOrderId: receipt.receiptPurchaseOrderId ?? null,
        receiptStatus: String(receipt.receiptStatus),
        acceptedBaseMills: parseNonNegativeBaseMills(receipt.baseQuantityAccepted ?? receipt.quantityAccepted),
        cancelledBaseMills,
        cancelled: receipt.receiptStatus === 'cancelled',
      })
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
        const meta = receiptMetaById.get(receiptItemId)!
        receiptStates.set(receiptItemId, {
          acceptedBaseMills: meta.acceptedBaseMills,
          cancelledBaseMills: meta.cancelledBaseMills,
          cancelled: meta.cancelled,
          returnedBaseMills: receiptReturnedPrior.get(receiptItemId) ?? ZERO,
        })
      }
    }

    const originPurchaseMovementsByLineId = new Map<string, StockOriginMovement[]>()
    for (const move of originPurchaseMovements) {
      if (!move.purchaseItemId) continue
      const key = move.purchaseItemId.toLowerCase()
      const list = originPurchaseMovementsByLineId.get(key) ?? []
      list.push({
        referenceType: move.referenceType ?? null,
        referenceId: move.referenceId ?? null,
        itemId: move.itemId,
        warehouseId: move.warehouseId ?? null,
        quantity: move.quantity,
      })
      originPurchaseMovementsByLineId.set(key, list)
    }
    const originReceiptMovementsByReceiptItemId = new Map<string, StockOriginMovement[]>()
    for (const move of originReceiptMovements) {
      if (!move.purchaseReceiptItemId) continue
      const key = move.purchaseReceiptItemId.toLowerCase()
      const list = originReceiptMovementsByReceiptItemId.get(key) ?? []
      list.push({
        referenceType: move.referenceType ?? null,
        referenceId: move.referenceId ?? null,
        itemId: move.itemId,
        warehouseId: move.warehouseId ?? null,
        quantity: move.quantity,
      })
      originReceiptMovementsByReceiptItemId.set(key, list)
    }

    const lineOriginKindById = new Map<string, 'purchase' | 'receipt' | 'none'>()
    for (const state of states) {
      const stateKey = state.line.id.toLowerCase()
      const receiptItemKey = state.receiptItemId
      const receiptMeta = receiptItemKey ? receiptMetaById.get(receiptItemKey) : undefined
      if (state.line.stockPosted === true && receiptMeta?.stockPosted === true) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'Both purchase line and receipt line claim stock posting')
      }
      if (state.line.stockPosted === null || (receiptMeta != null && receiptMeta.stockPosted === null)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting origin of this purchase line is ambiguous')
      }
      let originKind: 'purchase' | 'receipt' | 'none'
      if (state.line.stockPosted === true) {
        if (!purchase.warehouseId) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The purchase line claims stock posting without a stock location')
        }
        const movements = originPurchaseMovementsByLineId.get(stateKey) ?? []
        const contradicting = movements.some((move) =>
          move.referenceType !== 'purchase'
          || move.referenceId !== purchase.id
          || move.itemId !== state.line.itemId
          || move.warehouseId !== purchase.warehouseId)
        if (contradicting) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting evidence of the purchase line is inconsistent')
        }
        if (receiptMeta != null && receiptMeta.stockPosted === false) {
          const receiptMovements = originReceiptMovementsByReceiptItemId.get(receiptMeta.id.toLowerCase()) ?? []
          if (receiptMovements.length > 0) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted receipt line carries a stock movement')
          }
        }
        const movementMills = movements.reduce((sum, move) => sum + parsePositiveBaseMills(move.quantity), ZERO)
        if (
          (movements.length > 0 || requirePostingMovementEvidence)
          && (movements.length === 0 || movementMills !== state.baseMills)
        ) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting evidence of the purchase line is inconsistent')
        }
        originKind = 'purchase'
      } else if (state.line.stockPosted === false && receiptMeta && receiptMeta.stockPosted === true) {
        if (!purchase.warehouseId) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The purchase receipt claims stock posting without a stock location')
        }
        if (!receiptItemKey) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting evidence of the linked receipt line is inconsistent')
        }
        const linePurchaseMovements = originPurchaseMovementsByLineId.get(stateKey) ?? []
        if (linePurchaseMovements.length > 0) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted purchase line carries a stock movement')
        }
        const movements = originReceiptMovementsByReceiptItemId.get(receiptItemKey) ?? []
        const contradicting = movements.some((move) =>
          move.referenceType !== 'purchase_order_receive'
          || move.referenceId !== receiptMeta.purchaseOrderId
          || move.itemId !== state.line.itemId
          || move.warehouseId !== purchase.warehouseId)
        if (contradicting) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting evidence of the linked receipt line is inconsistent')
        }
        const movementMills = movements.reduce((sum, move) => sum + parsePositiveBaseMills(move.quantity), ZERO)
        if (
          (movements.length > 0 || requirePostingMovementEvidence)
          && (movements.length === 0 || movementMills !== receiptMeta.acceptedBaseMills)
        ) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting evidence of the linked receipt line is inconsistent')
        }
        originKind = 'receipt'
      } else if (state.line.stockPosted === false && (!receiptMeta || receiptMeta.stockPosted === false)) {
        const movements = originPurchaseMovementsByLineId.get(stateKey) ?? []
        if (movements.length > 0) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted purchase line carries a stock movement')
        }
        if (receiptItemKey) {
          const receiptMovements = originReceiptMovementsByReceiptItemId.get(receiptItemKey) ?? []
          if (receiptMovements.length > 0) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'An unposted receipt line carries a stock movement')
          }
        }
        originKind = 'none'
      } else {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting origin of this purchase line is ambiguous')
      }
      lineOriginKindById.set(stateKey, originKind)
    }

    return {
      receiptStates,
      lineOriginKindById,
    }
  })
}

export type LockedPurchaseReturnSources =
  | { notFound: true }
  | {
      notFound: false
      purchase: PurchaseSource
      originalItems: Array<typeof purchaseItems.$inferSelect>
    }

export async function lockPurchaseReturnSources(
  tx: TenantDb,
  tenantId: string,
  purchaseId: string,
  scope: BranchScope,
): Promise<LockedPurchaseReturnSources> {
  const [discoveredPurchase] = await tx
    .select()
    .from(purchases)
    .where(and(eq(purchases.id, purchaseId), eq(purchases.tenantId, tenantId)))
    .limit(1)
  if (!discoveredPurchase || !visibleRow(scope, discoveredPurchase)) {
    return { notFound: true }
  }
  const discoveredItems = await tx
    .select({
      id: purchaseItems.id,
      purchaseOrderItemId: purchaseItems.purchaseOrderItemId,
      purchaseReceiptItemId: purchaseItems.purchaseReceiptItemId,
    })
    .from(purchaseItems)
    .where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, purchaseId)))
    .orderBy(asc(purchaseItems.id))

  const discoveredPoId = discoveredPurchase.purchaseOrderId ?? null
  const linkedPoItemIds = Array.from(new Set(
    discoveredItems
      .map((item) => item.purchaseOrderItemId)
      .filter((value): value is string => typeof value === 'string' && value.length > 0),
  ))
  const receiptItemIds = Array.from(new Set(
    discoveredItems
      .map((item) => item.purchaseReceiptItemId)
      .filter((value): value is string => typeof value === 'string' && value.length > 0),
  ))

  interface LinkedParentExpectation {
    poIds: Set<string>
    poItemIds: Set<string>
    receiptIds: Set<string>
    receiptItemIds: Set<string>
    poItemRows: Map<string, string | null>
    receiptRows: Map<string, string | null>
    receiptItemRows: Map<string, string>
  }

  interface LinkedParentSnapshot {
    poIds: Set<string>
    poItemRows: Map<string, string | null>
    receiptRows: Map<string, string | null>
    receiptItemRows: Map<string, string>
  }

  let expectedParents: LinkedParentExpectation | null = null
  let lockedParents: LinkedParentSnapshot | null = null

  if (discoveredPoId || linkedPoItemIds.length > 0 || receiptItemIds.length > 0) {
    const parents = await withScopeElevated(tx as unknown as ScopeElevationClient, async () => {
      const receiptItemRows = receiptItemIds.length > 0
        ? await tx
          .select({
            id: purchaseReceiptItems.id,
            receiptId: purchaseReceiptItems.receiptId,
            purchaseOrderItemId: purchaseReceiptItems.purchaseOrderItemId,
          })
          .from(purchaseReceiptItems)
          .where(and(
            eq(purchaseReceiptItems.tenantId, tenantId),
            inArray(purchaseReceiptItems.id, receiptItemIds),
          ))
        : []
      const receiptIds = Array.from(new Set(
        receiptItemRows
          .map((row) => row.receiptId)
          .filter((value): value is string => typeof value === 'string' && value.length > 0),
      ))
      const receiptHeaders = receiptIds.length > 0
        ? await tx
          .select({
            id: purchaseReceipts.id,
            purchaseOrderId: purchaseReceipts.purchaseOrderId,
          })
          .from(purchaseReceipts)
          .where(and(
            eq(purchaseReceipts.tenantId, tenantId),
            inArray(purchaseReceipts.id, receiptIds),
          ))
        : []
      const allPoItemIds = Array.from(new Set([
        ...linkedPoItemIds,
        ...receiptItemRows
          .map((row) => row.purchaseOrderItemId)
          .filter((value): value is string => typeof value === 'string' && value.length > 0),
      ]))
      const poItemRows = allPoItemIds.length > 0
        ? await tx
          .select({
            id: purchaseOrderItems.id,
            purchaseOrderId: purchaseOrderItems.purchaseOrderId,
          })
          .from(purchaseOrderItems)
          .where(and(
            eq(purchaseOrderItems.tenantId, tenantId),
            inArray(purchaseOrderItems.id, allPoItemIds),
          ))
        : []
      const poIds = Array.from(new Set([
        ...(discoveredPoId ? [discoveredPoId] : []),
        ...receiptHeaders
          .map((row) => row.purchaseOrderId)
          .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ...poItemRows
          .map((row) => row.purchaseOrderId)
          .filter((value): value is string => typeof value === 'string' && value.length > 0),
      ]))
      const lockedPoRows = poIds.length > 0
        ? await tx
          .select({ id: purchaseOrders.id })
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.tenantId, tenantId), inArray(purchaseOrders.id, poIds)))
          .orderBy(asc(purchaseOrders.id))
          .for('update')
        : []
      const lockedPoItemRows = allPoItemIds.length > 0
        ? await tx
          .select({ id: purchaseOrderItems.id, purchaseOrderId: purchaseOrderItems.purchaseOrderId })
          .from(purchaseOrderItems)
          .where(and(
            eq(purchaseOrderItems.tenantId, tenantId),
            inArray(purchaseOrderItems.id, allPoItemIds),
          ))
          .orderBy(asc(purchaseOrderItems.id))
          .for('update')
        : []
      const lockedReceiptRows = receiptIds.length > 0
        ? await tx
          .select({ id: purchaseReceipts.id, purchaseOrderId: purchaseReceipts.purchaseOrderId })
          .from(purchaseReceipts)
          .where(and(eq(purchaseReceipts.tenantId, tenantId), inArray(purchaseReceipts.id, receiptIds)))
          .orderBy(asc(purchaseReceipts.id))
          .for('update')
        : []
      const lockedReceiptItemRows = receiptItemIds.length > 0
        ? await tx
          .select({
            id: purchaseReceiptItems.id,
            receiptId: purchaseReceiptItems.receiptId,
            purchaseOrderItemId: purchaseReceiptItems.purchaseOrderItemId,
          })
          .from(purchaseReceiptItems)
          .where(and(
            eq(purchaseReceiptItems.tenantId, tenantId),
            inArray(purchaseReceiptItems.id, receiptItemIds),
          ))
          .orderBy(asc(purchaseReceiptItems.id))
          .for('update')
        : []
      return {
        expected: {
          poIds: new Set(poIds),
          poItemIds: new Set(allPoItemIds),
          receiptIds: new Set(receiptIds),
          receiptItemIds: new Set(receiptItemIds),
          poItemRows: new Map(poItemRows.map((row) => [row.id, row.purchaseOrderId ?? null] as const)),
          receiptRows: new Map(receiptHeaders.map((row) => [row.id, row.purchaseOrderId ?? null] as const)),
          receiptItemRows: new Map(receiptItemRows.map((row) => [
            row.id,
            `${row.receiptId}|${row.purchaseOrderItemId ?? ''}`,
          ] as const)),
        },
        locked: {
          poIds: new Set(lockedPoRows.map((row) => row.id)),
          poItemRows: new Map(lockedPoItemRows.map((row) => [row.id, row.purchaseOrderId ?? null] as const)),
          receiptRows: new Map(lockedReceiptRows.map((row) => [row.id, row.purchaseOrderId ?? null] as const)),
          receiptItemRows: new Map(lockedReceiptItemRows.map((row) => [
            row.id,
            `${row.receiptId}|${row.purchaseOrderItemId ?? ''}`,
          ] as const)),
        },
      }
    })
    expectedParents = parents.expected
    lockedParents = parents.locked
  }

  const [lockedPurchase] = await tx
    .select()
    .from(purchases)
    .where(and(eq(purchases.id, purchaseId), eq(purchases.tenantId, tenantId)))
    .limit(1)
    .for('update')
  if (!lockedPurchase || !visibleRow(scope, lockedPurchase)) {
    return { notFound: true }
  }
  const lockedOriginalItems = await tx
    .select()
    .from(purchaseItems)
    .where(and(eq(purchaseItems.tenantId, tenantId), eq(purchaseItems.purchaseId, purchaseId)))
    .orderBy(asc(purchaseItems.id))
    .for('update')
  if ((lockedPurchase.purchaseOrderId ?? null) !== discoveredPoId) {
    throw uomError('UOM_CONFIG_STALE', 'The linked order of the purchase changed; restart the transaction')
  }

  // Exact set equality of every locked parent document and line, plus exact
  // purchase-order / receipt header and item mappings.
  if (expectedParents !== null && lockedParents !== null) {
    const sameSet = (left: Set<string>, right: Set<string>) =>
      left.size === right.size && Array.from(left).every((value) => right.has(value))
    const sameMap = <T>(left: Map<string, T>, right: Map<string, T>) =>
      left.size === right.size
      && Array.from(left.entries()).every(([key, value]) => right.has(key) && right.get(key) === value)
    if (!sameSet(lockedParents.poIds, expectedParents.poIds)) {
      throw uomError('UOM_CONFIG_STALE', 'The linked purchase orders changed; restart the transaction')
    }
    if (
      lockedParents.poItemRows.size !== expectedParents.poItemIds.size
      || !sameMap(lockedParents.poItemRows, expectedParents.poItemRows)
    ) {
      throw uomError('UOM_CONFIG_STALE', 'The linked purchase order lines changed; restart the transaction')
    }
    if (
      !sameSet(new Set(lockedParents.receiptRows.keys()), expectedParents.receiptIds)
      || !sameMap(lockedParents.receiptRows, expectedParents.receiptRows)
    ) {
      throw uomError('UOM_CONFIG_STALE', 'The linked purchase receipts changed; restart the transaction')
    }
    if (
      !sameSet(new Set(lockedParents.receiptItemRows.keys()), expectedParents.receiptItemIds)
      || !sameMap(lockedParents.receiptItemRows, expectedParents.receiptItemRows)
    ) {
      throw uomError('UOM_CONFIG_STALE', 'The linked purchase receipt lines changed; restart the transaction')
    }
    for (const purchaseOrderId of lockedParents.poItemRows.values()) {
      if (purchaseOrderId === null || !lockedParents.poIds.has(purchaseOrderId)) {
        throw uomError('UOM_CONFIG_STALE', 'The linked purchase order line changed; restart the transaction')
      }
    }
    for (const purchaseOrderId of lockedParents.receiptRows.values()) {
      if (purchaseOrderId === null || !lockedParents.poIds.has(purchaseOrderId)) {
        throw uomError('UOM_CONFIG_STALE', 'The linked purchase receipt changed; restart the transaction')
      }
    }
    for (const mapping of lockedParents.receiptItemRows.values()) {
      const separator = mapping.indexOf('|')
      const receiptId = mapping.slice(0, separator)
      const purchaseOrderItemId = mapping.slice(separator + 1)
      if (!lockedParents.receiptRows.has(receiptId)) {
        throw uomError('UOM_CONFIG_STALE', 'The linked purchase receipt line changed; restart the transaction')
      }
      if (purchaseOrderItemId.length > 0 && !lockedParents.poItemRows.has(purchaseOrderItemId)) {
        throw uomError('UOM_CONFIG_STALE', 'The linked purchase receipt line changed; restart the transaction')
      }
    }
  } else if (discoveredPoId !== null || linkedPoItemIds.length > 0 || receiptItemIds.length > 0) {
    throw uomError('UOM_CONFIG_STALE', 'The linked purchase documents changed; restart the transaction')
  }

  const discoveredItemMappings = new Map(discoveredItems.map((item) => [
    item.id,
    `${item.purchaseOrderItemId ?? ''}|${item.purchaseReceiptItemId ?? ''}`,
  ]))
  const lockedItemMappings = new Map(lockedOriginalItems.map((item) => [
    item.id,
    `${item.purchaseOrderItemId ?? ''}|${item.purchaseReceiptItemId ?? ''}`,
  ]))
  if (
    discoveredItemMappings.size !== lockedItemMappings.size
    || Array.from(discoveredItemMappings.entries()).some(([id, mapping]) => lockedItemMappings.get(id) !== mapping)
  ) {
    throw uomError('UOM_CONFIG_STALE', 'The purchase lines changed; restart the transaction')
  }
  for (const item of lockedOriginalItems) {
    if (item.purchaseOrderItemId && !(lockedParents?.poItemRows.has(item.purchaseOrderItemId) ?? false)) {
      throw uomError('UOM_CONFIG_STALE', 'The linked purchase order line changed; restart the transaction')
    }
    if (item.purchaseReceiptItemId && !(lockedParents?.receiptItemRows.has(item.purchaseReceiptItemId) ?? false)) {
      throw uomError('UOM_CONFIG_STALE', 'The linked purchase receipt line changed; restart the transaction')
    }
  }
  return { notFound: false, purchase: lockedPurchase, originalItems: lockedOriginalItems }
}

export interface AllocatedPurchaseReturnState {
  result: AllocateLineReturnComponentsResult
  taxAllocation: AllocateTaxBreakdownForReturnResult
  allocatedNetExcludingTaxMinor: bigint
  allocatedTaxMinor: bigint
  supplierCreditMinor: bigint
}

export function allocatePurchaseReturnState(
  state: PurchaseLineState,
  requestedBaseMills: bigint,
  currency: string,
): AllocatedPurchaseReturnState {
  const result = allocateLineReturnComponents({
    original: { baseMills: state.baseMills, components: state.components },
    prior: { returnedBaseMills: state.returnedBaseMills, allocated: state.allocated },
    requestedBaseMills,
    overQuantityCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    alreadyReturnedCode: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
  })
  const taxAllocation = allocateTaxBreakdownForReturn({
    originalComponents: state.taxBreakdown,
    priorAllocatedByIndex: state.breakdownAllocated,
    originalBaseMills: state.baseMills,
    priorReturnedBaseMills: state.returnedBaseMills,
    requestedBaseMills,
    currency,
  })
  let allocatedNetExcludingTaxMinor: bigint
  try {
    allocatedNetExcludingTaxMinor = allocateReturnEntitlement({
      originalMinor: state.originalNetExcludingTaxMinor,
      originalBaseMills: state.baseMills,
      cumulativeReturnedBaseMills: result.nextReturnedBaseMills,
      previouslyAllocatedMinor: state.priorNetExcludingTaxAllocatedMinor,
    })
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'The recorded return net allocation is inconsistent')
  }
  let allocatedTaxMinor: bigint
  if (state.taxBreakdown.length > 0) {
    allocatedTaxMinor = taxAllocation.allocatedMinorByIndex.reduce((sum, value) => sum + value, ZERO)
    const priorTaxMinor = state.allocated.tax
    const priorExclusiveMinor = state.allocated.exclusiveTax
    result.allocated.tax = allocatedTaxMinor
    result.allocated.exclusiveTax = taxAllocation.exclusiveMinor
    result.nextAllocated.tax = priorTaxMinor + allocatedTaxMinor
    result.nextAllocated.exclusiveTax = priorExclusiveMinor + taxAllocation.exclusiveMinor
  } else {
    allocatedTaxMinor = result.allocated.tax
  }
  state.returnedBaseMills = result.nextReturnedBaseMills
  state.allocated = result.nextAllocated
  state.priorNetExcludingTaxAllocatedMinor += allocatedNetExcludingTaxMinor
  for (let index = 0; index < state.breakdownAllocated.length; index += 1) {
    state.breakdownAllocated[index] += taxAllocation.allocatedMinorByIndex[index] ?? ZERO
  }
  return {
    result,
    taxAllocation,
    allocatedNetExcludingTaxMinor,
    allocatedTaxMinor,
    supplierCreditMinor: allocatedNetExcludingTaxMinor + allocatedTaxMinor,
  }
}

/** The exact persisted components snapshot of one allocated supplier return line. */
export function buildAllocatedComponentsForReturn(
  allocation: AllocatedPurchaseReturnState,
  currency: string,
): Components {
  const { result, taxAllocation, allocatedNetExcludingTaxMinor, allocatedTaxMinor, supplierCreditMinor } = allocation
  const returnTaxComponents = taxAllocation.items.map((item, index) => ({
    id: item.taxComponentId || item.taxName,
    name: item.taxName,
    rate: exactDecimalToString(
      parseExactDecimal(String(item.rate), { allowZero: true }),
      { fixedScale: 3 },
    ),
    accountId: item.accountId ?? null,
    inclusive: item.includedInPrice === true,
    amount: money(taxAllocation.allocatedMinorByIndex[index] ?? ZERO, currency),
  }))
  if (returnTaxComponents.length === 0 && allocatedTaxMinor > ZERO) {
    returnTaxComponents.push({
      id: 'Flat tax',
      name: 'Flat tax',
      rate: '0.000',
      accountId: null,
      inclusive: false,
      amount: money(allocatedTaxMinor, currency),
    })
  }
  const components: Components = {
    currency,
    subtotal: money(result.allocated.gross, currency),
    discounts: {
      line: money(result.allocated.discount, currency),
      document: money(result.allocated.invoiceDiscount, currency),
    },
    taxComponents: returnTaxComponents,
    netSubtotal: money(allocatedNetExcludingTaxMinor, currency),
    total: money(supplierCreditMinor, currency),
    eligibleCost: money(allocatedNetExcludingTaxMinor, currency),
  }
  return evidence(components, currency, components.total)
}

export interface PlanLockedPurchaseReturnOptions {
  tenantId: string
  scope: BranchScope
  purchase: PurchaseSource
  originalItems: Array<typeof purchaseItems.$inferSelect>
  request: PurchaseReturnPostRequest
}

export interface PlannedPurchaseReturnLine {
  originalPurchaseItemId: string
  itemId: string
  itemName: string
  purchaseOrderItemId: string | null
  purchaseReceiptItemId: string | null
  itemUnitId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  quantity: string
  quantityExact: ExactDecimal
  returnBaseMills: bigint
  returnBaseQuantity: string
  factor: ConversionFactor
  unitPrice: string
  taxRate: number
  lineTaxMinor: bigint
  lineSubtotalMinor: bigint
  lineTotalMinor: bigint
  supplierCreditMinor: bigint
  subtotal: string
  taxAmount: string
  total: string
  taxBreakdown: TaxBreakdownItem[]
  allocatedComponents: Components | null
  stockOrigin: 'purchase' | 'receipt' | 'none'
  shouldDeductStock: boolean
  lockMappingIn11b: boolean
  serialIds: string[]
  serialNumbers: string[]
}

export interface PlannedPurchaseReturn {
  currency: string
  purchaseId: string
  reason: string | null
  returnReason: string | null
  lines: PlannedPurchaseReturnLine[]
  totals: {
    subtotal: string
    tax: string
    total: string
    supplierCredit: string
    subtotalMinor: bigint
    taxMinor: bigint
    totalMinor: bigint
    supplierCreditMinor: bigint
    taxBreakdown: TaxBreakdownItem[]
  }
}

export async function planLockedPurchaseReturn(
  db: TenantDb,
  options: PlanLockedPurchaseReturnOptions,
): Promise<PlannedPurchaseReturn> {
  const { tenantId, scope, purchase, originalItems, request } = options
  if (purchase.isReturn || purchase.status === 'draft' || purchase.status === 'cancelled') {
    throw uomError('UOM_RETURN_LINE_MISMATCH', 'The original purchase cannot be returned')
  }
  await assertPurchaseWarehouseBranch(db, tenantId, purchase)

  const currency = await getTenantCurrency(db, tenantId)
  const itemCache = new Map<string, ItemContext | null>()
  const states = buildPurchaseLineStates(originalItems, currency)
  const byOriginalId = new Map<string, PurchaseLineState>()
  for (const state of states) byOriginalId.set(state.line.id.toLowerCase(), state)
  const evidenceBundle = await loadPurchaseReturnEvidence(db, {
    tenantId,
    purchase,
    states,
    byOriginalId,
    currency,
    requirePostingMovementEvidence: true,
  })

  const plannedLines: PlannedPurchaseReturnLine[] = []
  let totalSubtotalMinor = ZERO
  let totalTaxMinor = ZERO
  let totalSupplierCreditMinor = ZERO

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
      if (sameTenantLine && visibleRow(scope, { branchId: sameTenantLine.branchId })) {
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
      ...(requestedLine.itemUnitId !== undefined ? { selectedItemUnitId: requestedLine.itemUnitId } : {}),
      ...(requestedLine.unitId !== undefined ? { selectedUnitId: requestedLine.unitId } : {}),
      ...(requestedLine.unitCode !== undefined ? { selectedUnitCode: requestedLine.unitCode } : {}),
      ...(requestedLine.unitVersion !== undefined ? { unitVersion: requestedLine.unitVersion } : {}),
      ...(requestedLine.rawUnitVersion !== undefined ? { rawUnitVersion: requestedLine.rawUnitVersion } : {}),
      quantity: requestedLine.quantityExact,
      conversionFactorAssertion: requestedLine.conversionFactor,
      baseQuantityAssertion: requestedLine.baseQuantity,
    })

    const originKind = evidenceBundle.lineOriginKindById.get(state.line.id.toLowerCase())
    if (originKind === undefined) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The stock posting origin of this purchase line is ambiguous')
    }
    const stockOrigin = originKind
    const shouldDeductStock = stockOrigin !== 'none'

    const receiptState = state.receiptItemId
      ? evidenceBundle.receiptStates.get(state.receiptItemId)
      : undefined
    const invoiceRemainingBefore = state.baseMills - state.returnedBaseMills
    const receiptRemainingBefore = receiptState ? remainingReceiptBase(receiptState) : null
    let effectiveRemainingBefore = invoiceRemainingBefore
    if (receiptRemainingBefore !== null && receiptRemainingBefore < effectiveRemainingBefore) {
      effectiveRemainingBefore = receiptRemainingBefore
    }
    if (effectiveRemainingBefore <= ZERO || unit.baseMills > effectiveRemainingBefore) {
      throw uomError('UOM_SUPPLIER_RETURN_OVER_QUANTITY')
    }

    const {
      result,
      taxAllocation,
      allocatedNetExcludingTaxMinor,
      allocatedTaxMinor,
      supplierCreditMinor,
    } = allocatePurchaseReturnState(state, unit.baseMills, currency)
    if (receiptState) receiptState.returnedBaseMills += unit.baseMills

    const allocation = {
      result,
      taxAllocation,
      allocatedNetExcludingTaxMinor,
      allocatedTaxMinor,
      supplierCreditMinor,
    }
    const lineTaxMinor = allocatedTaxMinor
    const lineSubtotalMinor = allocatedNetExcludingTaxMinor
    const candidateComponents = buildAllocatedComponentsForReturn(allocation, currency)
    const taxBreakdown: TaxBreakdownItem[] = candidateComponents.taxComponents.map((component) => ({
      ...(component.id !== component.name ? { taxComponentId: component.id } : {}),
      taxName: component.name,
      rate: Number(component.rate),
      amount: Number(component.amount),
      accountId: component.accountId,
      includedInPrice: component.inclusive,
    }))
    const allocatedComponents = candidateComponents

    for (const assertion of [requestedLine.total, requestedLine.supplierCredit]) {
      if (assertion === undefined) continue
      let assertionMinor: bigint
      try {
        assertionMinor = minorFromAmount(assertion, currency)
      } catch {
        throw uomError('UOM_TOTAL_MISMATCH')
      }
      if (assertionMinor !== supplierCreditMinor) throw uomError('UOM_TOTAL_MISMATCH')
    }
    if (requestedLine.components !== undefined) {
      assertComponents(requestedLine.components, candidateComponents)
    }

    const unitPrice = projectedPrice(state.line, unit.conversionFactor, currency)
    const taxRate = parseFloat(state.line.taxRate)
    const lineSubtotal = amountFromMinor(lineSubtotalMinor, currency)
    const lineTax = amountFromMinor(lineTaxMinor, currency)
    const lineTotal = amountFromMinor(supplierCreditMinor, currency)
    plannedLines.push({
      originalPurchaseItemId: state.line.id,
      itemId: originalItemId,
      itemName: state.line.itemName,
      purchaseOrderItemId: state.line.purchaseOrderItemId ?? null,
      purchaseReceiptItemId: state.line.purchaseReceiptItemId ?? null,
      itemUnitId: unit.itemUnitId,
      unitId: unit.unitId,
      unitCode: unit.unitCode,
      baseUnitCode: unit.baseUnitCode,
      conversionFactor: unit.conversionFactor,
      quantityIncrement: unit.quantityIncrement,
      unitVersion: unit.unitVersion,
      quantity: requestedLine.quantity,
      quantityExact: requestedLine.quantityExact,
      returnBaseMills: unit.baseMills,
      returnBaseQuantity: formatBaseQuantity(unit.baseMills),
      factor: unit.factor,
      unitPrice,
      taxRate,
      lineTaxMinor,
      lineSubtotalMinor,
      lineTotalMinor: supplierCreditMinor,
      supplierCreditMinor,
      subtotal: lineSubtotal,
      taxAmount: lineTax,
      total: lineTotal,
      taxBreakdown,
      allocatedComponents,
      stockOrigin,
      shouldDeductStock,
      lockMappingIn11b: !unit.matchedOriginal || state.line.itemUnitId === null,
      serialIds: [...requestedLine.serialIds],
      serialNumbers: [...requestedLine.serialNumbers],
    })
    totalSubtotalMinor += lineSubtotalMinor
    totalTaxMinor += lineTaxMinor
    totalSupplierCreditMinor += supplierCreditMinor
  }

  if (request.total !== undefined) {
    let requestedMinor: bigint
    try {
      requestedMinor = minorFromAmount(request.total, currency)
    } catch {
      throw uomError('UOM_TOTAL_MISMATCH')
    }
    if (requestedMinor !== totalSupplierCreditMinor) throw uomError('UOM_TOTAL_MISMATCH')
  }

  return {
    currency,
    purchaseId: purchase.id,
    reason: request.reason ?? null,
    returnReason: request.returnReason ?? null,
    lines: plannedLines,
    totals: {
      subtotal: amountFromMinor(totalSubtotalMinor, currency),
      tax: amountFromMinor(totalTaxMinor, currency),
      total: amountFromMinor(totalSupplierCreditMinor, currency),
      supplierCredit: amountFromMinor(totalSupplierCreditMinor, currency),
      subtotalMinor: totalSubtotalMinor,
      taxMinor: totalTaxMinor,
      totalMinor: totalSupplierCreditMinor,
      supplierCreditMinor: totalSupplierCreditMinor,
      taxBreakdown: aggregateTaxBreakdownForCurrency(
        plannedLines.map((line) => line.taxBreakdown),
        currency,
      ),
    },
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
  await assertPurchaseWarehouseBranch(db, tenantId, purchase)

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

  const states = buildPurchaseLineStates(originalRows, currency)
  const byOriginalId = new Map<string, PurchaseLineState>()
  for (const state of states) byOriginalId.set(state.line.id.toLowerCase(), state)

  const { receiptStates } = await loadPurchaseReturnEvidence(db, {
    tenantId,
    purchase,
    states,
    byOriginalId,
    currency,
    requirePostingMovementEvidence: false,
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
      ...(requestedLine.itemUnitId !== undefined ? { selectedItemUnitId: requestedLine.itemUnitId } : {}),
      ...(requestedLine.unitId !== undefined ? { selectedUnitId: requestedLine.unitId } : {}),
      ...(requestedLine.unitCode !== undefined ? { selectedUnitCode: requestedLine.unitCode } : {}),
      ...(requestedLine.unitVersion !== undefined ? { unitVersion: requestedLine.unitVersion } : {}),
      ...(requestedLine.rawUnitVersion !== undefined ? { rawUnitVersion: requestedLine.rawUnitVersion } : {}),
      quantity: requestedLine.quantityExact,
      conversionFactorAssertion: requestedLine.conversionFactor,
      baseQuantityAssertion: requestedLine.baseQuantity,
    })

    const receiptState = state.receiptItemId ? receiptStates.get(state.receiptItemId) : undefined
    const invoiceRemainingBefore = state.baseMills - state.returnedBaseMills
    const receiptRemainingBefore = receiptState ? remainingReceiptBase(receiptState) : null
    let effectiveRemainingBefore = invoiceRemainingBefore
    if (receiptRemainingBefore !== null && receiptRemainingBefore < effectiveRemainingBefore) {
      effectiveRemainingBefore = receiptRemainingBefore
    }
    if (effectiveRemainingBefore <= ZERO || unit.baseMills > effectiveRemainingBefore) {
      throw uomError('UOM_SUPPLIER_RETURN_OVER_QUANTITY')
    }

    const priorReturnedBase = state.returnedBaseMills
    const {
      result,
      taxAllocation,
      supplierCreditMinor,
    } = allocatePurchaseReturnState(state, unit.baseMills, currency)
    if (receiptState) receiptState.returnedBaseMills += unit.baseMills

    const invoiceRemainingAfter = state.baseMills - state.returnedBaseMills
    const receiptRemainingAfter = receiptState ? remainingReceiptBase(receiptState) : null
    let effectiveRemainingAfter = invoiceRemainingAfter
    if (receiptRemainingAfter !== null && receiptRemainingAfter < effectiveRemainingAfter) {
      effectiveRemainingAfter = receiptRemainingAfter
    }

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
