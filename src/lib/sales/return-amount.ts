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
import { moneyNumber, moneyText, proratedRefund } from '@/lib/utils/money-values'
import { aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'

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
}

/** One line of the cart of the return: what the cashier picked. */
export interface ReturnCartLine {
  itemId?: string | null
  name?: string | null
  unitPrice: string | number
  quantity: number
  serialNumberIds?: string[]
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
  /** The returns that were already posted against the original sale. */
  existingReturns: readonly { total: string; discountAmount: string | null }[]
  /** The lines of the returns that were already posted. */
  existingReturnLines: readonly ReturnSourceLine[]
  /** The lines the cashier picked. */
  cartLines: readonly ReturnCartLine[]
  /** The cost price of an item, for the line of the return. */
  costPriceOf?: (itemId: string) => string | number
  currency: string
}): { ok: true; amount: ReturnAmount } | { ok: false; error: ReturnAmountError } {
  const { currency } = input
  const zero = roundMoney('0', currency)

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

  interface SaleLineRefundState {
    item: ReturnSourceLine
    origQty: number
    storedLineTotal: string
    storedLineDiscount: string
    storedLineTax: string
    storedBreakdown: TaxBreakdownItem[]
    returnedQty: number
    refundedLineTotal: string
    refundedLineDiscount: string
    refundedLineTax: string
  }

  const lineStates: SaleLineRefundState[] = input.originalLines.map((line) => ({
    item: line,
    origQty: Math.abs(parseFloat(line.quantity)),
    storedLineTotal: absMoney(moneyText(line.total, currency), currency),
    storedLineDiscount: absMoney(moneyText(line.discount || '0', currency), currency),
    storedLineTax: absMoney(moneyText(line.taxAmount || '0', currency), currency),
    storedBreakdown: (line.taxBreakdown as TaxBreakdownItem[] | null) || [],
    returnedQty: 0,
    refundedLineTotal: zero,
    refundedLineDiscount: zero,
    refundedLineTax: zero,
  }))

  const attributeExistingReturnItem = (
    existingLine: ReturnSourceLine,
    candidates: SaleLineRefundState[],
  ) => {
    let remainingQty = Math.abs(parseFloat(existingLine.quantity))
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

  for (const existingLine of input.existingReturnLines) {
    const matchesItem = (state: SaleLineRefundState) =>
      (existingLine.itemId && state.item.itemId === existingLine.itemId) ||
      state.item.itemName === existingLine.itemName
    const exactPrice = lineStates.filter(
      (state) =>
        matchesItem(state) &&
        compareMoney(state.item.unitPrice, existingLine.unitPrice, currency) === 0 &&
        state.origQty - state.returnedQty > 0,
    )
    const fallback = lineStates.filter(
      (state) => matchesItem(state) && state.origQty - state.returnedQty > 0,
    )
    attributeExistingReturnItem(existingLine, exactPrice.length > 0 ? exactPrice : fallback)
  }

  const storedSaleSubtotalText = absMoney(input.originalSubtotal, currency)
  const storedSaleDiscountText = absMoney(input.originalDiscount, currency)
  const saleHasExclusiveTaxFallback = compareMoney(
    originalTotalText,
    subMoney(storedSaleSubtotalText, storedSaleDiscountText, currency),
    currency,
  ) > 0

  const resolvedLines: ReturnLineResult[] = []

  for (const [cartIndex, cartItem] of input.cartLines.entries()) {
    const returnQty = Math.abs(cartItem.quantity)
    const matchesItem = (state: SaleLineRefundState) =>
      (cartItem.itemId && state.item.itemId === cartItem.itemId) ||
      state.item.itemName === cartItem.name

    const candidateExact = lineStates.find(
      (state) =>
        matchesItem(state) &&
        compareMoney(state.item.unitPrice, cartItem.unitPrice, currency) === 0 &&
        state.origQty - state.returnedQty > 0,
    )
    const candidateFallback = lineStates.find(
      (state) => matchesItem(state) && state.origQty - state.returnedQty > 0,
    )
    const anyMatch = lineStates.find(matchesItem)
    const matchedState = candidateExact || candidateFallback || anyMatch

    if (!matchedState) {
      return {
        ok: false,
        error: {
          code: 'RETURN_ITEM_NOT_IN_SALE',
          message: `Item "${cartItem.name}" was not in the original sale`,
        },
      }
    }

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
          message: `Cannot return ${returnQty} of "${cartItem.name}". Only ${maxReturnable} remaining (${matchedState.returnedQty} already returned)`,
        },
      }
    }

    const lineTotalRefund = proratedRefund(
      matchedState.storedLineTotal,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineTotal,
      matchedState.returnedQty,
      currency,
    )
    const lineDiscountRefund = proratedRefund(
      matchedState.storedLineDiscount,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineDiscount,
      matchedState.returnedQty,
      currency,
    )
    const lineTaxRefund = proratedRefund(
      matchedState.storedLineTax,
      matchedState.origQty,
      returnQty,
      matchedState.refundedLineTax,
      matchedState.returnedQty,
      currency,
    )

    matchedState.returnedQty += returnQty
    matchedState.refundedLineTotal = addMoney(matchedState.refundedLineTotal, lineTotalRefund, currency)
    matchedState.refundedLineDiscount = addMoney(matchedState.refundedLineDiscount, lineDiscountRefund, currency)
    matchedState.refundedLineTax = addMoney(matchedState.refundedLineTax, lineTaxRefund, currency)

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
        quantity: -returnQty,
        unitPrice: moneyNumber(matchedState.item.unitPrice, currency),
        discount: moneyNumber(lineDiscountRefund, currency),
        total: moneyNumber(subMoney('0', lineTotalRefund, currency), currency),
        costPrice: moneyNumber(costPrice, currency),
        serialNumberIds: cartItem.serialNumberIds || undefined,
        taxRate: parseFloat((matchedState.item as { taxRate?: string | null }).taxRate || '0'),
        taxAmount: moneyNumber(lineTaxRefund, currency),
        taxTemplateId: (matchedState.item as { taxTemplateId?: string | null }).taxTemplateId || null,
        taxBreakdown: lineTaxBreakdown.length > 0 ? lineTaxBreakdown : null,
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

  const allOriginalLinesReturned = lineStates.every((state) => state.returnedQty >= state.origQty)
  let returnSaleDiscountText = zero
  if (allOriginalLinesReturned) {
    returnSaleDiscountText = remainingSaleDiscountText
  } else if (
    compareMoney(storedSaleSubtotalText, zero, currency) > 0 &&
    compareMoney(storedSaleDiscountText, zero, currency) > 0
  ) {
    const proratedDiscount = mulDivMoney(
      storedSaleDiscountText,
      returnSubtotalText,
      storedSaleSubtotalText,
      currency,
    )
    returnSaleDiscountText =
      compareMoney(proratedDiscount, remainingSaleDiscountText, currency) > 0
        ? remainingSaleDiscountText
        : proratedDiscount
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
