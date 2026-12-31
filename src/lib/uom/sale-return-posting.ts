/**
 * Station 6.1 (018 FR-050–053): posting of a customer return whose original
 * sale lines carry a published unit snapshot.
 *
 * The posting runs inside the transaction that already holds the original
 * sale FOR UPDATE. Every selected unit is validated by the same resolver the
 * return preview uses (`resolveSaleReturnUnitPosting`), the physical base
 * quantity is allocated against the locked original line and every accepted,
 * non-cancelled prior return (`allocateLineReturnComponents`), and the
 * historical components of the original line are allocated to this return by
 * the original physical base quantity. The plan only reads under the lock;
 * the route writes the snapshot, the commercial quantity and the allocated
 * money.
 */

import type { saleItems } from '@/lib/db/schema'
import { absMoney, compareMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { storedInvoiceDiscountShares } from '@/lib/pos/gift-discount'
import { amountFromMinor, allocateReturnEntitlement, minorFromAmount, roundHalfUpRatio } from './money'
import {
  allocateLineReturnComponents,
  allocateTaxBreakdownForReturn,
  resolveSaleReturnUnitPosting,
  type ReturnComponentAmounts,
  type ReturnTaxBreakdownItem,
} from './returns'
import { projectedPrice } from './cost'
import {
  exactDecimalToString,
  formatConversionFactor,
  parseConversionFactor,
  parseExactDecimal,
} from './decimal'
import { formatBaseQuantity, parseBaseQuantityText, parseQuantity } from './quantity'
import { uomError } from './errors'
import type { TenantDb } from '@/lib/db'

const ZERO = BigInt(0)

type StoredSaleLine = typeof saleItems.$inferSelect

export interface SaleReturnUomEvidenceLine {
  index: number
  itemId?: string
  itemUnitId?: string
  unitVersion?: number
  conversionFactor?: string
  baseQuantity?: string
  quantity: string
  unitPrice: string
  discount: string
  total?: string
}

export interface SaleReturnUomEvidence {
  total: string
  lines: readonly SaleReturnUomEvidenceLine[]
}

export interface StructuredReturnCartLine {
  itemId?: string | null
  name?: string | null
  quantity: number | string
  unitPrice: number | string
  originalSaleItemId?: string | null
  serialNumberIds?: string[]
}

export interface StructuredSaleReturnLinePlan {
  cartIndex: number
  originalLineId: string
  itemId: string
  itemName: string
  /** Positive physical base quantity requested by this return line. */
  baseMills: bigint
  /** Signed physical base quantity stored on the return line (negative on a return). */
  signedBaseMills: bigint
  priorReturnedBaseMills: bigint
  remainingBaseMillsAfter: bigint
  /** Signed commercial quantity of the selected unit, e.g. '-1' or '-3'. */
  commercialQuantityText: string
  /** Price of one selected unit derived from the original line. */
  unitPrice: string
  pricingBaseAmount: string | null
  /** Signed commercial total of the line (negative on a return). */
  lineTotalText: string
  /** Positive magnitudes allocated to this return line. */
  discountText: string
  taxAmountText: string
  exclusiveTaxText: string
  netRefundText: string
  invoiceDiscountText: string
  costText: string
  taxRateText: string
  taxTemplateId: string | null
  taxBreakdown: ReturnTaxBreakdownItem[] | null
  allocated: ReturnComponentAmounts
  snapshot: {
    itemUnitId: string
    unitCode: string
    baseUnitCode: string
    conversionFactor: string
    quantityIncrement: string
    unitVersion: number
    baseQuantity: string
    pricingBaseAmount: string | null
  }
  unitIds: string[]
  itemUnitIds: string[]
}

export interface StructuredSaleReturnPlan {
  byCartIndex: Map<number, StructuredSaleReturnLinePlan>
  /** Positive physical base quantity text per structured cart line. */
  baseQuantityByCartIndex: Map<number, string>
  unitIds: string[]
  itemUnitIds: string[]
  hasStructuredLine: boolean
}

export interface PlanStructuredSaleReturnInput {
  db: TenantDb
  tenantId: string
  currency: string
  originalSale: {
    subtotal: string | number | null
    discountAmount: string | number | null
    total: string | number | null
  }
  originalLines: readonly StoredSaleLine[]
  priorReturns: readonly { id: string; total: string | number | null; discountAmount: string | number | null }[]
  priorReturnLines: readonly StoredSaleLine[]
  giftItemIds: ReadonlySet<string>
  giftLineIds: ReadonlySet<string>
  discountPolicy: 'retail' | 'restaurant'
  uomEvidence: SaleReturnUomEvidence | null
  cartItems: readonly { cartIndex: number; requestLine: StructuredReturnCartLine }[]
}

interface ParsedBreakdown {
  items: Array<ReturnTaxBreakdownItem & { name: string }>
  minors: bigint[]
  exclusiveMinor: bigint
  taxMinor: bigint
  hasRecorded: boolean
}

function storedMinorAbs(value: string | number | null | undefined, currency: string): bigint {
  if (value === null || value === undefined || value === '') return ZERO
  try {
    return minorFromAmount(absMoney(moneyText(value, currency), currency), currency)
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored monetary amount is invalid')
  }
}

function storedBaseMillsAbs(value: unknown): bigint {
  if (value === null || value === undefined || value === '') return ZERO
  let mills: bigint
  try {
    mills = parseBaseQuantityText(String(value), { allowNegative: true }).mills
  } catch {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A stored return quantity is invalid')
  }
  return mills < ZERO ? -mills : mills
}

function parseBreakdown(raw: unknown, currency: string): ParsedBreakdown {
  const items: Array<ReturnTaxBreakdownItem & { name: string }> = []
  const minors: bigint[] = []
  let exclusiveMinor = ZERO
  let taxMinor = ZERO
  let hasRecorded = false
  if (!Array.isArray(raw)) {
    return { items, minors, exclusiveMinor, taxMinor, hasRecorded }
  }
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const rawAmount = record.amount
    if (typeof rawAmount !== 'string' && typeof rawAmount !== 'number') continue
    let amountMinor: bigint
    try {
      const parsed = parseExactDecimal(rawAmount, { allowNegative: false, allowZero: true, maxIntegerDigits: 16, maxScale: 6 })
      amountMinor = minorFromAmount(exactDecimalToString(parsed), currency)
    } catch {
      continue
    }
    const rateValue = typeof record.rate === 'number' ? record.rate : Number(record.rate ?? 0)
    const taxName = typeof record.taxName === 'string'
      ? record.taxName
      : (typeof record.name === 'string' ? record.name : '')
    const item: ReturnTaxBreakdownItem & { name: string } = {
      ...(record.taxComponentId !== undefined
        ? { taxComponentId: typeof record.taxComponentId === 'string' ? record.taxComponentId : null }
        : {}),
      taxName,
      name: taxName,
      rate: Number.isFinite(rateValue) ? rateValue : 0,
      amount: amountFromMinor(amountMinor, currency),
      accountId: typeof record.accountId === 'string' ? record.accountId : null,
      includedInPrice: record.includedInPrice === true,
    }
    items.push(item)
    minors.push(amountMinor)
    taxMinor += amountMinor
    if (record.includedInPrice !== true) exclusiveMinor += amountMinor
    hasRecorded = true
  }
  return { items, minors, exclusiveMinor, taxMinor, hasRecorded }
}

function expectedVersionOf(
  original: StoredSaleLine,
  evidence: SaleReturnUomEvidenceLine | undefined,
  selectedItemUnitId: string,
): number {
  const originalMappingId = original.itemUnitId ? original.itemUnitId.toLowerCase() : null
  const isOriginalSelection = originalMappingId !== null
    && selectedItemUnitId.toLowerCase() === originalMappingId
  if (evidence && evidence.unitVersion !== undefined) return evidence.unitVersion
  if (evidence && !isOriginalSelection) {
    throw uomError('UOM_SNAPSHOT_INVALID', 'A selected unit requires its unitVersion')
  }
  if (original.unitVersion !== null && original.unitVersion !== undefined) return original.unitVersion
  return 1
}

function signedCommercialQuantity(evidence: SaleReturnUomEvidenceLine | undefined, requestLine: StructuredReturnCartLine): string {
  if (evidence) {
    const parsed = parseQuantity(evidence.quantity, { allowNegative: true })
    const magnitude = parsed.coefficient < ZERO ? -parsed.coefficient : parsed.coefficient
    return exactDecimalToString({ coefficient: -magnitude, scale: parsed.scale })
  }
  const parsed = parseQuantity(requestLine.quantity, { allowNegative: true, allowZero: false })
  const magnitude = parsed.coefficient < ZERO ? -parsed.coefficient : parsed.coefficient
  return exactDecimalToString({ coefficient: -magnitude, scale: parsed.scale })
}

function absoluteExact(value: unknown): ReturnType<typeof parseQuantity> {
  const parsed = parseQuantity(value, { allowNegative: true })
  return parsed.coefficient < ZERO ? { coefficient: -parsed.coefficient, scale: parsed.scale } : parsed
}

/**
 * Plans the structured lines of a linked customer return under the lock of the
 * original sale. Returns null when no targeted original line carries a unit
 * snapshot: a legacy return keeps its historical commercial computation.
 */
export async function planStructuredSaleReturn(
  input: PlanStructuredSaleReturnInput,
): Promise<StructuredSaleReturnPlan | null> {
  const { tenantId, currency } = input
  const originalById = new Map<string, StoredSaleLine>()
  for (const line of input.originalLines) originalById.set(line.id.toLowerCase(), line)

  const targeted: Array<{ cartIndex: number; requestLine: StructuredReturnCartLine; evidence: SaleReturnUomEvidenceLine | undefined; original: StoredSaleLine }> = []
  for (const { cartIndex, requestLine } of input.cartItems) {
    const originalId = requestLine.originalSaleItemId
    if (!originalId) continue
    const original = originalById.get(String(originalId).toLowerCase())
    if (!original) continue
    if (original.lineKind === 'service_charge') continue
    if (!original.itemUnitId) continue
    const evidence = input.uomEvidence?.lines[cartIndex]
    targeted.push({ cartIndex, requestLine, evidence, original })
  }
  if (targeted.length === 0) return null

  // The share of the invoice discount accepted on every original merchandise
  // line, exactly as the preview and the return amount allocate it.
  const merchandiseLines = input.originalLines.filter((line) => line.lineKind !== 'service_charge')
  const merchandiseGiftFlags = merchandiseLines.map((line) =>
    (line.itemId ? input.giftItemIds.has(line.itemId) : false) || input.giftLineIds.has(line.id))
  const discountShares = storedInvoiceDiscountShares(
    merchandiseLines.map((line) => moneyText(line.total, currency)),
    merchandiseGiftFlags,
    moneyText(input.originalSale.discountAmount ?? '0', currency),
    currency,
    input.discountPolicy,
  )
  const invoiceDiscountMinorByLineId = new Map<string, bigint>()
  merchandiseLines.forEach((line, index) => {
    invoiceDiscountMinorByLineId.set(line.id.toLowerCase(), storedMinorAbs(discountShares[index] ?? '0', currency))
  })
  const saleNetBeforeExclusive = subMoney(
    absMoney(moneyText(input.originalSale.subtotal ?? '0', currency), currency),
    absMoney(moneyText(input.originalSale.discountAmount ?? '0', currency), currency),
    currency,
  )
  const saleHasExclusiveTaxFallback = compareMoney(
    absMoney(moneyText(input.originalSale.total ?? '0', currency), currency),
    saleNetBeforeExclusive,
    currency,
  ) > 0

  // The header invoice discount of each prior return, attributed across its
  // own lines in proportion to their stored totals.
  const priorDiscountByReturnId = new Map<string, bigint>()
  for (const prior of input.priorReturns) {
    priorDiscountByReturnId.set(prior.id.toLowerCase(), storedMinorAbs(prior.discountAmount ?? '0', currency))
  }
  const priorLinesByReturnId = new Map<string, StoredSaleLine[]>()
  for (const line of input.priorReturnLines) {
    if (line.lineKind === 'service_charge') continue
    const list = priorLinesByReturnId.get(line.saleId.toLowerCase()) ?? []
    list.push(line)
    priorLinesByReturnId.set(line.saleId.toLowerCase(), list)
  }
  const priorInvoiceDiscountByLineId = new Map<string, bigint>()
  for (const [returnId, lines] of priorLinesByReturnId) {
    const headerDiscount = priorDiscountByReturnId.get(returnId) ?? ZERO
    if (headerDiscount <= ZERO) continue
    const weights = lines.map((line) => storedMinorAbs(line.total, currency))
    const weightSum = weights.reduce((sum, weight) => sum + weight, ZERO)
    if (weightSum <= ZERO) continue
    let distributed = ZERO
    lines.forEach((line, index) => {
      const share = index === lines.length - 1
        ? headerDiscount - distributed
        : roundHalfUpRatio(headerDiscount * weights[index], weightSum)
      distributed += share
      if (!line.originalSaleItemId) return
      const key = line.originalSaleItemId.toLowerCase()
      priorInvoiceDiscountByLineId.set(key, (priorInvoiceDiscountByLineId.get(key) ?? ZERO) + share)
    })
  }

  const byCartIndex = new Map<number, StructuredSaleReturnLinePlan>()
  const baseQuantityByCartIndex = new Map<number, string>()
  const unitIds = new Set<string>()
  const itemUnitIds = new Set<string>()
  // Repeated return lines of the same request against one original line are
  // cumulative: the second line sees what the first one already took.
  const requestedBaseSoFar = new Map<string, bigint>()
  const requestedAllocatedSoFar = new Map<string, ReturnComponentAmounts>()
  const emptyComponents = (): ReturnComponentAmounts => ({
    gross: ZERO, discount: ZERO, tax: ZERO, exclusiveTax: ZERO,
    invoiceDiscount: ZERO, cost: ZERO, loyalty: ZERO,
  })
  const addComponents = (left: ReturnComponentAmounts, right: ReturnComponentAmounts): ReturnComponentAmounts => ({
    gross: left.gross + right.gross,
    discount: left.discount + right.discount,
    tax: left.tax + right.tax,
    exclusiveTax: left.exclusiveTax + right.exclusiveTax,
    invoiceDiscount: left.invoiceDiscount + right.invoiceDiscount,
    cost: left.cost + right.cost,
    loyalty: left.loyalty + right.loyalty,
  })

  for (const { cartIndex, requestLine, evidence, original } of targeted) {
    if (original.itemId === null || original.itemId === undefined) {
      throw uomError('UOM_REFERENCE_INVALID')
    }
    const itemId = original.itemId
    if (evidence && evidence.itemId && evidence.itemId.toLowerCase() !== itemId.toLowerCase()) {
      throw uomError('UOM_ITEM_MISMATCH')
    }

    const originalBaseMills = storedBaseMillsAbs(original.baseQuantity ?? original.quantity)
    if (originalBaseMills <= ZERO) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The original base quantity must be positive')
    }

    let selectedItemUnitId: string
    let quantityExact: ReturnType<typeof parseQuantity>
    let conversionFactorAssertion: ReturnType<typeof parseConversionFactor> | undefined
    let baseQuantityAssertion: ReturnType<typeof parseQuantity> | undefined
    if (evidence) {
      if (evidence.itemUnitId === undefined) throw uomError('UOM_UNIT_REQUIRED')
      selectedItemUnitId = evidence.itemUnitId
      quantityExact = absoluteExact(evidence.quantity)
      if (evidence.conversionFactor !== undefined) {
        try {
          conversionFactorAssertion = parseConversionFactor(evidence.conversionFactor)
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'conversionFactor is malformed')
        }
      }
      if (evidence.baseQuantity !== undefined) {
        try {
          const parsed = parseExactDecimal(evidence.baseQuantity, {
            allowNegative: true,
            allowZero: true,
            maxIntegerDigits: 12,
            maxScale: 6,
          })
          baseQuantityAssertion = parsed.coefficient < ZERO
            ? { coefficient: -parsed.coefficient, scale: parsed.scale }
            : parsed
        } catch {
          throw uomError('UOM_SNAPSHOT_INVALID', 'baseQuantity is malformed')
        }
      }
    } else {
      selectedItemUnitId = original.itemUnitId as string
      quantityExact = absoluteExact(requestLine.quantity)
    }

    const unit = await resolveSaleReturnUnitPosting({
      db: input.db,
      tenantId,
      itemId,
      original: {
        itemUnitId: original.itemUnitId,
        unitCode: original.unitCode,
        baseUnitCode: original.baseUnitCode,
        conversionFactor: original.conversionFactor,
        quantityIncrement: original.quantityIncrement,
        unitVersion: original.unitVersion,
      },
      selectedItemUnitId,
      unitVersion: expectedVersionOf(original, evidence, selectedItemUnitId),
      quantity: quantityExact,
      ...(conversionFactorAssertion !== undefined ? { conversionFactorAssertion } : {}),
      ...(baseQuantityAssertion !== undefined ? { baseQuantityAssertion } : {}),
    })

    const originalKey = original.id.toLowerCase()
    const priorLines = input.priorReturnLines.filter((line) =>
      line.lineKind !== 'service_charge'
      && line.originalSaleItemId !== null
      && line.originalSaleItemId !== undefined
      && line.originalSaleItemId.toLowerCase() === originalKey)

    let priorReturnedBaseMills = ZERO
    const priorAllocated: ReturnComponentAmounts = {
      gross: ZERO, discount: ZERO, tax: ZERO, exclusiveTax: ZERO,
      invoiceDiscount: ZERO, cost: ZERO, loyalty: ZERO,
    }
    for (const prior of priorLines) {
      priorReturnedBaseMills += storedBaseMillsAbs(prior.baseQuantity ?? prior.quantity)
      const priorTotal = storedMinorAbs(prior.total, currency)
      const priorDiscount = storedMinorAbs(prior.discount, currency)
      const priorTax = storedMinorAbs(prior.taxAmount, currency)
      const priorBreakdown = parseBreakdown(prior.taxBreakdown, currency)
      priorAllocated.gross += priorTotal + priorDiscount
      priorAllocated.discount += priorDiscount
      priorAllocated.tax += priorTax
      priorAllocated.exclusiveTax += priorBreakdown.hasRecorded
        ? priorBreakdown.exclusiveMinor
        : (saleHasExclusiveTaxFallback ? priorTax : ZERO)
      priorAllocated.cost += storedMinorAbs(prior.returnedCogs, currency)
    }
    priorAllocated.invoiceDiscount = priorInvoiceDiscountByLineId.get(originalKey) ?? ZERO
    const sameRequestBase = requestedBaseSoFar.get(originalKey) ?? ZERO
    const sameRequestAllocated = requestedAllocatedSoFar.get(originalKey) ?? emptyComponents()
    const effectivePriorBase = priorReturnedBaseMills + sameRequestBase
    const effectivePriorAllocated = addComponents(priorAllocated, sameRequestAllocated)
    if (effectivePriorBase > originalBaseMills) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The active returns exceed the original base quantity')
    }

    const originalLineTotal = storedMinorAbs(original.total, currency)
    const originalLineDiscount = storedMinorAbs(original.discount, currency)
    const originalBreakdown = parseBreakdown(original.taxBreakdown, currency)
    const originalTaxMinor = originalBreakdown.hasRecorded
      ? originalBreakdown.taxMinor
      : storedMinorAbs(original.taxAmount, currency)
    const originalExclusiveMinor = originalBreakdown.hasRecorded
      ? originalBreakdown.exclusiveMinor
      : (saleHasExclusiveTaxFallback ? originalTaxMinor : ZERO)
    const components: ReturnComponentAmounts = {
      gross: originalLineTotal + originalLineDiscount,
      discount: originalLineDiscount,
      tax: originalTaxMinor,
      exclusiveTax: originalExclusiveMinor,
      invoiceDiscount: invoiceDiscountMinorByLineId.get(originalKey) ?? ZERO,
      cost: storedMinorAbs(original.lineCogs, currency),
      loyalty: ZERO,
    }

    const result = allocateLineReturnComponents({
      original: { baseMills: originalBaseMills, components },
      prior: { returnedBaseMills: effectivePriorBase, allocated: effectivePriorAllocated },
      requestedBaseMills: unit.baseMills,
    })
    requestedBaseSoFar.set(originalKey, effectivePriorBase + unit.baseMills)
    requestedAllocatedSoFar.set(originalKey, addComponents(effectivePriorAllocated, result.allocated))

    const priorTaxByIndex = originalBreakdown.minors.map((originalMinor, index) => {
      let recorded = ZERO
      let recordedComplete = priorLines.length > 0
      for (const prior of priorLines) {
        const priorBreakdown = parseBreakdown(prior.taxBreakdown, currency)
        if (priorBreakdown.hasRecorded && priorBreakdown.minors.length === originalBreakdown.minors.length) {
          recorded += priorBreakdown.minors[index] ?? ZERO
        } else {
          recordedComplete = false
        }
      }
      if (recordedComplete) return recorded > originalMinor ? originalMinor : recorded
      try {
        return allocateReturnEntitlement({
          originalMinor,
          originalBaseMills,
          cumulativeReturnedBaseMills: priorReturnedBaseMills,
          previouslyAllocatedMinor: ZERO,
        })
      } catch {
        throw uomError('UOM_SNAPSHOT_INVALID', 'A prior tax allocation is inconsistent')
      }
    })

    const taxAllocation = originalBreakdown.items.length > 0
      ? allocateTaxBreakdownForReturn({
          originalComponents: originalBreakdown.items,
          priorAllocatedByIndex: priorTaxByIndex,
          originalBaseMills,
          priorReturnedBaseMills,
          requestedBaseMills: unit.baseMills,
          currency,
        })
      : { items: [] as ReturnTaxBreakdownItem[], allocatedMinorByIndex: [] as bigint[], exclusiveMinor: ZERO }

    const exclusiveTaxMinor = originalBreakdown.items.length > 0
      ? taxAllocation.exclusiveMinor
      : result.allocated.exclusiveTax

    const lineTotalMinor = result.allocated.gross - result.allocated.discount
    const netRefundMinor = lineTotalMinor - result.allocated.invoiceDiscount + exclusiveTaxMinor
    const signedBaseMills = -unit.baseMills
    const baseQuantityText = formatBaseQuantity(signedBaseMills)

    const unitPrice = projectedPrice(
      { unitPrice: moneyText(original.unitPrice, currency), conversionFactor: original.conversionFactor ?? '1' },
      unit.conversionFactor,
      currency,
    )
    let pricingBaseAmount: string | null = null
    if (original.pricingBaseAmount !== null && original.pricingBaseAmount !== undefined) {
      const baseRateMinor = storedMinorAbs(original.pricingBaseAmount, currency)
      const selectedFactor = parseConversionFactor(unit.conversionFactor)
      const derivedMinor = roundHalfUpRatio(baseRateMinor * selectedFactor.scaled9, BigInt(1000000000))
      if (derivedMinor === minorFromAmount(unitPrice, currency)) {
        pricingBaseAmount = moneyText(original.pricingBaseAmount, currency)
      }
    }

    const commercialQuantityText = signedCommercialQuantity(evidence, requestLine)
    const taxBreakdown = taxAllocation.items.length > 0 ? taxAllocation.items : null

    byCartIndex.set(cartIndex, {
      cartIndex,
      originalLineId: original.id,
      itemId,
      itemName: original.itemName,
      baseMills: unit.baseMills,
      signedBaseMills,
      priorReturnedBaseMills,
      remainingBaseMillsAfter: result.remainingBaseAfterMills,
      commercialQuantityText,
      unitPrice,
      pricingBaseAmount,
      lineTotalText: `-${amountFromMinor(lineTotalMinor, currency)}`,
      discountText: amountFromMinor(result.allocated.discount, currency),
      taxAmountText: amountFromMinor(result.allocated.tax, currency),
      exclusiveTaxText: amountFromMinor(exclusiveTaxMinor, currency),
      netRefundText: amountFromMinor(netRefundMinor > ZERO ? netRefundMinor : ZERO, currency),
      invoiceDiscountText: amountFromMinor(result.allocated.invoiceDiscount, currency),
      costText: amountFromMinor(result.allocated.cost, currency),
      taxRateText: String(original.taxRate ?? '0'),
      taxTemplateId: original.taxTemplateId ?? null,
      taxBreakdown,
      allocated: result.allocated,
      snapshot: {
        itemUnitId: unit.itemUnitId,
        unitCode: unit.unitCode,
        baseUnitCode: unit.baseUnitCode,
        conversionFactor: formatConversionFactor(parseConversionFactor(unit.conversionFactor)),
        quantityIncrement: unit.quantityIncrement,
        unitVersion: unit.unitVersion,
        baseQuantity: baseQuantityText,
        pricingBaseAmount,
      },
      unitIds: unit.unitId ? [unit.unitId] : [],
      itemUnitIds: [unit.itemUnitId, ...(original.itemUnitId ? [original.itemUnitId] : [])],
    })
    baseQuantityByCartIndex.set(cartIndex, formatBaseQuantity(unit.baseMills))
    for (const id of [unit.itemUnitId, ...(original.itemUnitId ? [original.itemUnitId] : [])]) itemUnitIds.add(id)
    if (unit.unitId) unitIds.add(unit.unitId)
  }

  if (byCartIndex.size === 0) return null
  return {
    byCartIndex,
    baseQuantityByCartIndex,
    unitIds: [...unitIds],
    itemUnitIds: [...itemUnitIds],
    hasStructuredLine: true,
  }
}

/** Signed base mills of one structured line, as the stock finalisation reads them. */
export function structuredReturnSignedBaseMills(planLine: StructuredSaleReturnLinePlan): bigint {
  return planLine.signedBaseMills
}
