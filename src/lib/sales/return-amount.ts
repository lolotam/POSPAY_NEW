/**
 * The amount of a return of a sale, and the lines the return carries
 * (station 3.4).
 *
 * The amount of a return is not the sum of the prices of the lines the
 * cashier picked: the discount of the invoice and the tax of the lines are
 * prorated over the quantity that is returned, and the last return settles
 * the exact balance that is left of the original sale.
 *
 * The server and the screen of the return run this function over the same
 * data, so the amount the screen shows and the amount the server accepts are
 * the very same number (station 3.4, decision D4).
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`.
 */

import { absMoney, addMoney, allocate, compareMoney, mulDivMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { amountFromMinor, minorFromAmount } from '@/lib/uom/money'
import { moneyNumber, moneyText, proratedRefundMills } from '@/lib/utils/money-values'
import {
  parseQuantityMills,
  quantityMillsToNumber,
  quantityMillsToText,
  QuantityError,
} from '@/lib/utils/quantity-values'
import { aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import { normalizePerformers, performersSignature, type PerformerShare } from '@/lib/sales/performers'
import { allocateCappedMinorTotal, storedInvoiceDiscountShares, type InvoiceDiscountPolicy } from '@/lib/pos/gift-discount'

/** One line of the cart of a sale, as the request carries it. */
export interface ExpandedCartItem {
  cartIndex: number
  expandedIndex?: number
  itemId: string
  name: string
  quantity: number
  unitPrice: number
  discount: number
  total: number
  costPrice: number
  serialNumberIds?: string[]
  taxRate?: number
  taxAmount?: number
  taxTemplateId?: string | null
  taxBreakdown?: TaxBreakdownItem[] | null
  /**
   * Station 4.3: the people who served this line, with their share.
   *
   * A line without performers is not assigned: it carries no people.
   */
  performers?: PerformerShare[]
  /**
   * Station 4.3: the line of the original sale a return line comes from.
   *
   * A sold line has no original line: the field is empty for it.
   */
  originalSaleItemId?: string
  /**
   * Station 6.1: the server-resolved unit evidence of a linked return line
   * that answers a unit-structured original line. The route persists the
   * commercial quantity and price of the selected unit and its snapshot from
   * here; the expanded quantity and amounts of the line are in base units.
   */
  structuredReturn?: {
    commercialQuantity: string
    unitPrice: string
    baseMills: bigint
    baseQuantity: string
    itemUnitId: string
    unitCode: string
    baseUnitCode: string
    conversionFactor: string
    quantityIncrement: string
    unitVersion: number
    pricingBaseAmount: string | null
  }
}

/**
 * One line of the original sale, or of a return that was already posted
 * against it.
 */
export interface ReturnSourceLine {
  itemId: string | null
  itemName: string
  unitPrice: string
  quantity: string
  total: string
  discount: string | null
  taxAmount: string | null
  /** The tax of the line, split over the components of the template. */
  taxBreakdown?: unknown
  /**
   * Station 4.3: the id of the line (the id of the row of sale_items).
   *
   * A return line names the line of the original sale it comes from, and the
   * match of the lines runs on that id.
   */
  id?: string
  /**
   * Station 4.3: the line of the original sale this line comes from.
   *
   * It is empty for a line that was sold, and for a line that was returned
   * before the column existed.
   */
  originalSaleItemId?: string | null
  /**
   * Station 5.2: the classification of the line. The dedicated
   * `service_charge` line is a financial classification and never
   * merchandise: it is excluded from return quantity and eligible base.
   */
  lineKind?: string | null
  /** Station 5.2: the accepted eligible merchandise base of the line, when stored. */
  serviceEligibleBase?: string | number | null
  /**
   * Station 6.1 (018 FR-050–053): the stored physical base quantity of the
   * line, signed like `quantity` (negative on a return line). It is present
   * only on a unit-structured line; a legacy line carries none and its
   * commercial quantity is its base quantity.
   */
  baseQuantity?: string | number | null
}

/** One line of the cart of the return: what the cashier picked. */
export interface ReturnCartLine {
  itemId?: string | null
  name?: string | null
  unitPrice: string | number
  /**
   * The quantity the cashier picked.
   *
   * Station 4.5: it is read as an integer number of thousandths, so a request
   * may carry it as a number or as the decimal text of the column.
   */
  quantity: number | string
  serialNumberIds?: string[]
  /**
   * Station 4.3: the line of the original sale this return line comes from.
   *
   * When the request names it, the line is matched on that id and on nothing
   * else: the same service sold twice for two different people is two lines.
   */
  originalSaleItemId?: string | null
  /**
   * Station 6.1 (018 FR-050–053): the exact physical base quantity requested
   * (positive), resolved by the server under the lock. When the caller
   * supplies it, the whole computation runs in physical base units instead of
   * commercial quantities; a caller that sends none keeps the commercial
   * computation of the screen.
   */
  baseQuantity?: string | number | null
}

/** One line of the return, with the money it carries. */
export interface ReturnLineResult {
  /** The line of the cart of the return. */
  expanded: ExpandedCartItem
  /** The total of the line, without the discount and the tax. */
  lineTotalRefund: string
  /** The tax of the line. */
  lineTaxRefund: string
  /** The tax of the line that is not in the price. */
  exclusiveLineTaxRefund: string
  /** The tax of the line, split over the components of the template. */
  taxBreakdown: TaxBreakdownItem[]
}

/** What a return of a sale is worth. */
export interface ReturnAmount {
  /** The total of the original sale. */
  originalTotal: string
  /** The subtotal of the return: the lines without the discount and the tax. */
  subtotal: string
  /** The discount of the invoice that the return takes off. */
  discount: string
  /** The tax of the lines that are returned. */
  tax: string
  /** The amount of the return: what the customer gets back. */
  total: string
  /** The tax of the return, split over the components of the template. */
  taxBreakdown: TaxBreakdownItem[] | null
  /** The lines of the return. */
  lines: ReturnLineResult[]
}

/** Why a return cannot be computed. */
export interface ReturnAmountError {
  code: string
  message: string
}

/**
 * The state of a line of the original sale while the returns that were
 * already posted are read against it.
 */
interface SaleLineRefundState {
  item: ReturnSourceLine
  /** The quantity that was sold, in thousandths. */
  origQty: number
  storedLineTotal: string
  storedLineDiscount: string
  storedLineTax: string
  storedBreakdown: TaxBreakdownItem[]
  /** The quantity that earlier returns took, in thousandths. */
  returnedQty: number
  refundedLineTotal: string
  refundedLineDiscount: string
  refundedLineTax: string
  /** The exact accepted share of the invoice discount of this line. */
  originalInvoiceDiscount: string
  /** The part of originalInvoiceDiscount already returned. */
  refundedLineInvoiceDiscount: string
}

/**
 * Station 6.1: the quantity of a line in thousandths. When the return runs in
 * physical base units, a line that carries a stored base quantity (structured
 * sale line, structured return line, or the server-resolved base quantity of
 * the current return line) is measured by it; a legacy line carries none and
 * keeps its commercial quantity.
 */
function quantityOfLine(
  line: { quantity: number | string; baseQuantity?: number | string | null },
  baseUnits: boolean,
): number {
  if (baseUnits && line.baseQuantity !== undefined && line.baseQuantity !== null) {
    return parseQuantityMills(line.baseQuantity)
  }
  return parseQuantityMills(line.quantity)
}

/** The lines of the original sale, with the quantity that was sold on each. */
function buildLineStates(
  originalLines: readonly ReturnSourceLine[],
  currency: string,
  zero: string,
  baseUnits = false,
): SaleLineRefundState[] {
  return originalLines.filter((line) => line.lineKind !== 'service_charge').map((line) => ({
    item: line,
    origQty: Math.abs(quantityOfLine(line, baseUnits)),
    storedLineTotal: absMoney(moneyText(line.total, currency), currency),
    storedLineDiscount: absMoney(moneyText(line.discount || '0', currency), currency),
    storedLineTax: absMoney(moneyText(line.taxAmount || '0', currency), currency),
    storedBreakdown: (line.taxBreakdown as TaxBreakdownItem[] | null) || [],
    returnedQty: 0,
    refundedLineTotal: zero,
    refundedLineDiscount: zero,
    refundedLineTax: zero,
    originalInvoiceDiscount: zero,
    refundedLineInvoiceDiscount: zero,
  }))
}

/**
 * Reads the returns that were already posted against the lines of the
 * original sale: every line of a return takes its quantity from the line of
 * the original sale it comes from.
 *
 * The rule is the rule of the amount of a return: the line of the original
 * sale is named by the line of the return when it is known, and the item and
 * the price are the fallback for the lines that were returned before the
 * column existed.
 */
function attributeExistingReturns(
  lineStates: SaleLineRefundState[],
  existingReturnLines: readonly ReturnSourceLine[],
  exactSourceLinks: boolean,
  currency: string,
  baseUnits = false,
): void {
  const attributeExistingReturnItem = (
    existingLine: ReturnSourceLine,
    candidates: SaleLineRefundState[],
  ) => {
    let remainingQty = Math.abs(quantityOfLine(existingLine, baseUnits))
    if (remainingQty <= 0 || candidates.length === 0) return

    const existingTotal = absMoney(moneyText(existingLine.total, currency), currency)
    const existingDiscount = absMoney(moneyText(existingLine.discount || '0', currency), currency)
    const existingTax = absMoney(moneyText(existingLine.taxAmount || '0', currency), currency)
    const initialQty = remainingQty
    let remTotal = existingTotal
    let remDiscount = existingDiscount
    let remTax = existingTax

    for (let idx = 0; idx < candidates.length && remainingQty > 0; idx++) {
      const state = candidates[idx]
      const available = state.origQty - state.returnedQty
      if (available <= 0) continue

      const takeQty = Math.min(available, remainingQty)
      const isLastSlice = takeQty >= remainingQty
      const sliceTotal = isLastSlice
        ? remTotal
        : mulDivMoney(existingTotal, String(takeQty), String(initialQty), currency)
      const sliceDiscount = isLastSlice
        ? remDiscount
        : mulDivMoney(existingDiscount, String(takeQty), String(initialQty), currency)
      const sliceTax = isLastSlice
        ? remTax
        : mulDivMoney(existingTax, String(takeQty), String(initialQty), currency)

      state.returnedQty += takeQty
      state.refundedLineTotal = addMoney(state.refundedLineTotal, sliceTotal, currency)
      state.refundedLineDiscount = addMoney(state.refundedLineDiscount, sliceDiscount, currency)
      state.refundedLineTax = addMoney(state.refundedLineTax, sliceTax, currency)

      remainingQty -= takeQty
      remTotal = subMoney(remTotal, sliceTotal, currency)
      remDiscount = subMoney(remDiscount, sliceDiscount, currency)
      remTax = subMoney(remTax, sliceTax, currency)
    }
  }

  for (const existingLine of existingReturnLines) {
    if (existingLine.lineKind === 'service_charge') continue
    const matchesItem = (state: SaleLineRefundState) =>
      exactSourceLinks
        ? (state.item.itemId || null) === (existingLine.itemId || null)
        : ((existingLine.itemId && state.item.itemId === existingLine.itemId) ||
          state.item.itemName === existingLine.itemName)
    const exactPrice = lineStates.filter(
      (state) =>
        matchesItem(state) &&
        compareMoney(state.item.unitPrice, existingLine.unitPrice, currency) === 0 &&
        state.origQty - state.returnedQty > 0,
    )
    const fallback = lineStates.filter(
      (state) => matchesItem(state) && state.origQty - state.returnedQty > 0,
    )
    // Station 4.3: a return line knows the line of the original sale it came
    // from. When it is known, that exact line carries the quantity that is
    // already returned. The item and the price are only the fallback for the
    // lines that were returned before the column existed.
    const byOriginalLine = existingLine.originalSaleItemId
      ? lineStates.filter(
          (state) => state.item.id === existingLine.originalSaleItemId && matchesItem(state),
        )
      : []
    const candidates = exactSourceLinks || byOriginalLine.length > 0
      ? byOriginalLine
      : (exactPrice.length > 0 ? exactPrice : fallback)
    attributeExistingReturnItem(existingLine, candidates)
  }
}

/** The quantity that can still be returned on a line of the original sale. */
export interface RemainingReturnQuantity {
  /** The id of the line of the original sale, when the row carries one. */
  id: string | null
  /** The place of the line in the list of the lines of the original sale. */
  index: number
  itemId: string | null
  itemName: string
  /** What is left of the line, as the decimal text of the quantity. */
  remaining: string
}

/**
 * The quantity of every line of the original sale that can still be returned:
 * what was sold, minus what the returns that were already posted took.
 *
 * The screen of the return prefills its lines with these quantities, so a line
 * that was returned before is never offered again in full. A return that was
 * voided took nothing back: the caller leaves it out of the lines.
 *
 * The lines of the returns are matched on the line of the original sale they
 * come from, the way the amount of a return matches them, so the screen and
 * the server never disagree about what is left of a line.
 */
export function computeRemainingReturnQuantities(input: {
  /** The lines of the original sale. */
  originalLines: readonly ReturnSourceLine[]
  /** The lines of the returns that were already posted. */
  existingReturnLines: readonly ReturnSourceLine[]
  /** Whether a return line has to name the line of the original sale. */
  exactSourceLinks?: boolean
  currency: string
}): RemainingReturnQuantity[] {
  const zero = roundMoney('0', input.currency)
  const lineStates = buildLineStates(input.originalLines, input.currency, zero)
  attributeExistingReturns(
    lineStates,
    input.existingReturnLines,
    !!input.exactSourceLinks,
    input.currency,
  )
  return lineStates.map((state, index) => ({
    id: state.item.id ?? null,
    index,
    itemId: state.item.itemId ?? null,
    itemName: state.item.itemName,
    remaining: quantityMillsToText(Math.max(0, state.origQty - state.returnedQty)),
  }))
}

/**
 * Computes the amount of a return of a sale and the lines it carries.
 *
 * The rules are the rules of the server:
 * - a line of the cart has to belong to the original sale;
 * - a line cannot be returned more than what is left of it;
 * - the discount of the invoice is prorated over the returned lines, and the
 *   last return takes what is left of it;
 * - the tax of the lines is prorated the same way, and the tax that is not in
 *   the price is added to the amount of the return;
 * - the last return settles the exact balance that is left of the original
 *   sale.
 */
export function computeReturnAmount(input: {
  /** The total of the original sale. */
  originalTotal: string
  /** The subtotal of the original sale. */
  originalSubtotal: string
  /** The discount of the invoice of the original sale. */
  originalDiscount: string
  /** The lines of the original sale. */
  originalLines: readonly ReturnSourceLine[]
  /** Covered salon invoices require exact source links on current and prior returns. */
  exactSourceLinks?: boolean
  /** The returns that were already posted against the original sale. */
  existingReturns: readonly { total: string; discountAmount: string | null }[]
  /** The lines of the returns that were already posted. */
  existingReturnLines: readonly ReturnSourceLine[]
  /** The lines the cashier picked. */
  cartLines: readonly ReturnCartLine[]
  /** The cost price of an item, for the line of the return. */
  costPriceOf?: (itemId: string) => string | number
  /**
   * Station 4.3: the people who served a line of the original sale.
   *
   * A return line copies the people of the line it comes from: they are not
   * chosen again and they are not checked against the branch of the return.
   * The screen of the return does not know the people of the sale, so the
   * function works without them and the lines it answers carry none.
   */
  performersOf?: (saleItemId: string) => readonly PerformerShare[]
  /**
   * Station 4.3: the items that are gift cards.
   *
   * A gift card is not returnable. The block applies to the line of the
   * original sale the return comes from and not only to the item the request
   * names: a request may name a service and point at the line of a gift card.
   */
  giftCardItemIds?: ReadonlySet<string>
  /** Sale line ids that issued gift cards, when the issuance evidence names lines. */
  giftCardLineIds?: ReadonlySet<string>
  /** The pricing allocation origin of the original sale; defaults to retail. */
  discountPolicy?: InvoiceDiscountPolicy
  currency: string
}): { ok: true; amount: ReturnAmount; allOriginalLinesReturned: boolean } | { ok: false; error: ReturnAmountError } {
  const { currency } = input
  const zero = roundMoney('0', currency)
  // Station 6.1: a linked return whose original line is unit-structured runs
  // in physical base units (the stored base quantity of the original line,
  // the prior return lines and this request's server-resolved base quantity).
  // The base quantity of a cart line is supplied by the posting route under
  // the lock; a screen that computes the amount before submitting supplies
  // none and keeps the commercial computation of the cart.
  const baseUnits = input.cartLines.some((cartLine) =>
    cartLine.baseQuantity !== undefined && cartLine.baseQuantity !== null)

  const originalTotalText = absMoney(input.originalTotal, currency)
  const totalAlreadyReturnedText = sumMoney(
    input.existingReturns.map((ret) => absMoney(ret.total, currency)),
    currency,
  )

  if (
    compareMoney(originalTotalText, zero, currency) > 0 &&
    compareMoney(totalAlreadyReturnedText, originalTotalText, currency) >= 0
  ) {
    return {
      ok: false,
      error: {
        code: 'SALE_FULLY_RETURNED',
        message: 'This sale has already been fully returned',
      },
    }
  }

  // Station 4.5 (section 1.6): every quantity below is an integer number of
  // thousandths, read from the decimal text of the column and never from a float.
  // A quantity the column cannot hold is refused here, before anything is prorated:
  // a non-zero fourth fractional digit is a different quantity, not a rounding.
  try {
    for (const line of input.originalLines) quantityOfLine(line, baseUnits)
    for (const line of input.existingReturnLines) quantityOfLine(line, baseUnits)
    for (const cartLine of input.cartLines) quantityOfLine(cartLine, baseUnits)
  } catch (error) {
    if (error instanceof QuantityError) {
      return {
        ok: false,
        error: {
          code: 'RETURN_QUANTITY_NOT_REPRESENTABLE',
          message: error.message,
        },
      }
    }
    throw error
  }

  const lineStates = buildLineStates(input.originalLines, currency, zero, baseUnits)
  attributeExistingReturns(
    lineStates,
    input.existingReturnLines,
    !!input.exactSourceLinks,
    currency,
    baseUnits,
  )

  const storedSaleSubtotalText = absMoney(input.originalSubtotal, currency)
  const storedSaleDiscountText = absMoney(input.originalDiscount, currency)
  const saleHasExclusiveTaxFallback = compareMoney(
    originalTotalText,
    subMoney(storedSaleSubtotalText, storedSaleDiscountText, currency),
    currency,
  ) > 0

  const giftCardItemIds = input.giftCardItemIds
  const giftCardLineIds = input.giftCardLineIds
  const excludedGiftLineStates = lineStates.filter((state) =>
    (typeof state.item.itemId === 'string' && giftCardItemIds?.has(state.item.itemId) === true) ||
    (typeof state.item.id === 'string' && giftCardLineIds?.has(state.item.id) === true),
  )
  const excludedGiftSet = new Set(excludedGiftLineStates)
  const hasExcludedGiftLines = excludedGiftLineStates.length > 0
  const giftLineFlags = lineStates.map((state) => excludedGiftSet.has(state))
  const acceptedDiscountShares = storedInvoiceDiscountShares(
    lineStates.map((state) => state.storedLineTotal),
    giftLineFlags,
    storedSaleDiscountText,
    currency,
    input.discountPolicy ?? 'retail',
  )
  lineStates.forEach((state, index) => {
    state.originalInvoiceDiscount = acceptedDiscountShares[index] ?? zero
  })

  const alreadyRefundedSaleDiscountText = sumMoney(
    input.existingReturns.map((ret) => absMoney(ret.discountAmount || '0', currency)),
    currency,
  )
  const remainingSaleDiscountRaw = subMoney(
    storedSaleDiscountText,
    alreadyRefundedSaleDiscountText,
    currency,
  )
  const remainingSaleDiscountText =
    compareMoney(remainingSaleDiscountRaw, zero, currency) > 0
      ? remainingSaleDiscountRaw
      : zero

  // The prior returns took their invoice discount from the same accepted
  // per-line shares. The persisted headers keep the exact amount already
  // refunded; it is attributed across the lines by their accepted shares so a
  // later return of a line starts from the share that line really carries.
  if (compareMoney(alreadyRefundedSaleDiscountText, zero, currency) > 0) {
    const tentative = lineStates.map((state) => {
      if (state.returnedQty <= 0 || compareMoney(state.originalInvoiceDiscount, zero, currency) <= 0) {
        return zero
      }
      if (state.returnedQty >= state.origQty) return state.originalInvoiceDiscount
      return proratedRefundMills(
        state.originalInvoiceDiscount,
        state.origQty,
        state.returnedQty,
        zero,
        0,
        currency,
      )
    })
    const priorAllocationsMinor = allocateCappedMinorTotal(
      minorFromAmount(alreadyRefundedSaleDiscountText, currency),
      tentative.map((amount) => minorFromAmount(amount, currency)),
      lineStates.map((state) => minorFromAmount(state.originalInvoiceDiscount, currency)),
      currency,
    )
    lineStates.forEach((state, index) => {
      state.refundedLineInvoiceDiscount = amountFromMinor(priorAllocationsMinor[index] ?? BigInt(0), currency)
    })
  }

  const resolvedLines: ReturnLineResult[] = []
  let returnedInvoiceDiscountText = zero

  for (const [cartIndex, cartItem] of input.cartLines.entries()) {
    const returnQty = Math.abs(quantityOfLine(cartItem, baseUnits))
    const matchesItem = (state: SaleLineRefundState) =>
      input.exactSourceLinks
        ? (state.item.itemId || null) === (cartItem.itemId || null)
        : ((cartItem.itemId && state.item.itemId === cartItem.itemId) ||
          state.item.itemName === cartItem.name)

    // Station 4.3: the request names the line of the original sale this
    // return line comes from. That exact line is the one the performers are
    // copied from: matching the line by item and price would copy the wrong
    // people when the same service was sold twice for two different people.
    const candidateById = cartItem.originalSaleItemId
      ? lineStates.find(
          (state) => state.item.id === cartItem.originalSaleItemId && matchesItem(state),
        )
      : undefined

    if ((input.exactSourceLinks || cartItem.originalSaleItemId) && !candidateById) {
      return {
        ok: false,
        error: {
          code: 'RETURN_LINE_NOT_IN_SALE',
          message: `Line "${cartItem.name}" is not a line of the original sale`,
        },
      }
    }

    // The lines of the original sale this return line can come from: the
    // lines of the same item and the same price first, and the lines of the
    // same item when no line has that price.
    const priceCandidates = lineStates.filter(
      (state) =>
        matchesItem(state) &&
        compareMoney(state.item.unitPrice, cartItem.unitPrice, currency) === 0 &&
        state.origQty - state.returnedQty > 0,
    )
    const itemCandidates = lineStates.filter(
      (state) => matchesItem(state) && state.origQty - state.returnedQty > 0,
    )
    const candidateExact = priceCandidates[0]
    const candidateFallback = itemCandidates[0]
    const anyMatch = lineStates.find(matchesItem)
    const matchedState = candidateById || candidateExact || candidateFallback || anyMatch

    if (!matchedState) {
      return {
        ok: false,
        error: {
          code: 'RETURN_ITEM_NOT_IN_SALE',
          message: `Item "${cartItem.name}" was not in the original sale`,
        },
      }
    }

    // Station 4.3: a gift card is not returnable. The block applies to the
    // line of the original sale the return comes from and not only to the
    // item the request names: a request may name a service and point at the
    // line of a gift card.
    const originalItemId = matchedState.item.itemId
    const originalLineId = matchedState.item.id
    if (
      (originalItemId && input.giftCardItemIds?.has(originalItemId)) ||
      (originalLineId && input.giftCardLineIds?.has(originalLineId))
    ) {
      return {
        ok: false,
        error: {
          code: 'GIFT_CARD_NOT_RETURNABLE',
          message: `Gift card item "${cartItem.name}" cannot be returned`,
        },
      }
    }

    // Station 4.3: the performers of the original line are copied. They are
    // not chosen again and they are not checked against the branch of the
    // return.
    //
    // When the request names the line of the original sale, that line is the
    // only candidate. When it does not, the copy is only made when every
    // candidate carries the same people: a service that was sold twice for
    // two different people must not be returned against the people of the
    // first one. The line of an ambiguous match stays not assigned.
    const performersOf = input.performersOf
    const performerCandidates = candidateById
      ? [candidateById]
      : (priceCandidates.length > 0 ? priceCandidates : itemCandidates)
    const matchedPerformers = performersOf && matchedState.item.id
      ? performersOf(matchedState.item.id)
      : []
    const performersAreUnambiguous = performersOf
      ? performerCandidates.length > 0 &&
        performerCandidates.every((candidate) =>
          performersSignature(
            candidate.item.id ? performersOf(candidate.item.id) : [],
          ) === performersSignature(matchedPerformers))
      : false
    const copiedPerformers = performersAreUnambiguous
      ? normalizePerformers(matchedPerformers)
      : []

    const maxReturnable = matchedState.origQty - matchedState.returnedQty
    if (returnQty > maxReturnable) {
      if (maxReturnable <= 0) {
        return {
          ok: false,
          error: {
            code: 'RETURN_ITEM_ALREADY_RETURNED',
            message: `Item "${cartItem.name}" has already been fully returned`,
          },
        }
      }
      return {
        ok: false,
        error: {
          code: 'RETURN_ITEM_OVER_QUANTITY',
          message: `Cannot return ${quantityMillsToText(returnQty)} of "${cartItem.name}". Only ${quantityMillsToText(maxReturnable)} remaining (${quantityMillsToText(matchedState.returnedQty)} already returned)`,
        },
      }
    }

    const lineTotalRefund = proratedRefundMills(
      matchedState.storedLineTotal,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineTotal,
      matchedState.returnedQty,
      currency,
    )
    const lineDiscountRefund = proratedRefundMills(
      matchedState.storedLineDiscount,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineDiscount,
      matchedState.returnedQty,
      currency,
    )
    const lineTaxRefund = proratedRefundMills(
      matchedState.storedLineTax,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineTax,
      matchedState.returnedQty,
      currency,
    )
    const lineInvoiceDiscountRefund = proratedRefundMills(
      matchedState.originalInvoiceDiscount,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineInvoiceDiscount,
      matchedState.returnedQty,
      currency,
    )

    matchedState.returnedQty += returnQty
    matchedState.refundedLineTotal = addMoney(matchedState.refundedLineTotal, lineTotalRefund, currency)
    matchedState.refundedLineDiscount = addMoney(matchedState.refundedLineDiscount, lineDiscountRefund, currency)
    matchedState.refundedLineTax = addMoney(matchedState.refundedLineTax, lineTaxRefund, currency)
    matchedState.refundedLineInvoiceDiscount = addMoney(
      matchedState.refundedLineInvoiceDiscount,
      lineInvoiceDiscountRefund,
      currency,
    )
    returnedInvoiceDiscountText = addMoney(returnedInvoiceDiscountText, lineInvoiceDiscountRefund, currency)

    const lineTaxBreakdown: TaxBreakdownItem[] = matchedState.storedBreakdown.map((component) => ({
      ...component,
      amount: Number(component.amount),
    }))
    if (lineTaxBreakdown.length > 0) {
      const componentAmounts = lineTaxBreakdown.map((component) => moneyText(component.amount, currency))
      const allocated = allocate(lineTaxRefund, componentAmounts, currency)
      lineTaxBreakdown.forEach((component, index) => {
        component.amount = Number(allocated[index])
      })
    }

    const exclusiveLineTaxRefund =
      lineTaxBreakdown.length > 0
        ? sumMoney(
            lineTaxBreakdown
              .filter((component) => !component.includedInPrice)
              .map((component) => moneyText(component.amount, currency)),
            currency,
          )
        : saleHasExclusiveTaxFallback
          ? lineTaxRefund
          : zero

    // Station 3.4 (fix round 6): the item of the return is the item of the
    // original line, and nothing else. A line of an old sale may carry no
    // item at all: the return then keeps no item either, and the stock of an
    // item that happens to carry the same name is never touched.
    const itemId = matchedState.item.itemId || ''
    const costPrice = input.costPriceOf ? input.costPriceOf(itemId) : 0

    resolvedLines.push({
      expanded: {
        cartIndex,
        itemId,
        name: matchedState.item.itemName || cartItem.name || '',
        quantity: -quantityMillsToNumber(returnQty),
        unitPrice: moneyNumber(matchedState.item.unitPrice, currency),
        discount: moneyNumber(lineDiscountRefund, currency),
        total: moneyNumber(subMoney('0', lineTotalRefund, currency), currency),
        costPrice: moneyNumber(costPrice, currency),
        serialNumberIds: cartItem.serialNumberIds || undefined,
        taxRate: parseFloat((matchedState.item as { taxRate?: string | null }).taxRate || '0'),
        taxAmount: moneyNumber(lineTaxRefund, currency),
        taxTemplateId: (matchedState.item as { taxTemplateId?: string | null }).taxTemplateId || null,
        taxBreakdown: lineTaxBreakdown.length > 0 ? lineTaxBreakdown : null,
        // Station 4.3: the line of the original sale this return line comes
        // from, and the people of that line (or none, when the match is
        // ambiguous: see the candidates above).
        originalSaleItemId: matchedState.item.id,
        performers: copiedPerformers,
      },
      lineTotalRefund,
      lineTaxRefund,
      exclusiveLineTaxRefund,
      taxBreakdown: lineTaxBreakdown,
    })
  }

  const returnSubtotalText = sumMoney(
    resolvedLines.map((line) => line.lineTotalRefund),
    currency,
  )
  const returnTaxText = sumMoney(
    resolvedLines.map((line) => line.lineTaxRefund),
    currency,
  )
  const returnExclusiveTaxText = sumMoney(
    resolvedLines.map((line) => line.exclusiveLineTaxRefund),
    currency,
  )
  const aggregatedReturnTaxBreakdown = aggregateTaxBreakdownForCurrency(
    resolvedLines.map((line) => line.taxBreakdown),
    currency,
  )

  // SAL-P06-GIFT: the gift-card issuance lines of the original sale. They stay
  // in the line states: they are never returnable, so the return of the last
  // ordinary line is never a full return while a gift line remains, and it
  // must not settle the remaining balance of the sale (which still carries the
  // gift face) as cash of the ordinary lines.
  const allOriginalLinesReturned =
    !hasExcludedGiftLines &&
    lineStates.every((state) => state.returnedQty >= state.origQty)

  let returnSaleDiscountText = returnedInvoiceDiscountText
  if (allOriginalLinesReturned) {
    returnSaleDiscountText = remainingSaleDiscountText
  } else {
    if (compareMoney(returnSaleDiscountText, remainingSaleDiscountText, currency) > 0) {
      returnSaleDiscountText = remainingSaleDiscountText
    }
    if (compareMoney(returnSaleDiscountText, returnSubtotalText, currency) > 0) {
      returnSaleDiscountText = returnSubtotalText
    }
  }

  const remainingOriginalTotalRaw = subMoney(
    originalTotalText,
    totalAlreadyReturnedText,
    currency,
  )
  const remainingOriginalTotalText =
    compareMoney(remainingOriginalTotalRaw, zero, currency) > 0
      ? remainingOriginalTotalRaw
      : zero

  let returnTotalText: string
  if (allOriginalLinesReturned) {
    // The final return settles the exact remaining balance of the original sale.
    returnTotalText = remainingOriginalTotalText
  } else {
    const computedReturnTotal = addMoney(
      subMoney(returnSubtotalText, returnSaleDiscountText, currency),
      returnExclusiveTaxText,
      currency,
    )
    if (compareMoney(computedReturnTotal, zero, currency) <= 0) {
      returnTotalText = zero
    } else if (compareMoney(computedReturnTotal, remainingOriginalTotalText, currency) > 0) {
      returnTotalText = remainingOriginalTotalText
    } else {
      returnTotalText = computedReturnTotal
    }
  }

  return {
    ok: true,
    allOriginalLinesReturned,
    amount: {
      originalTotal: originalTotalText,
      subtotal: returnSubtotalText,
      discount: returnSaleDiscountText,
      tax: returnTaxText,
      total: returnTotalText,
      taxBreakdown: aggregatedReturnTaxBreakdown.length > 0 ? aggregatedReturnTaxBreakdown : null,
      lines: resolvedLines,
    },
  }
}
