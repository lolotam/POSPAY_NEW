/**
 * Utility functions for POS shift calculations and payment method tracking
 * Follows project patterns: real-time updates, tenant isolation, and TypeScript safety
 */

import type { PaymentMethod } from '@/lib/db/schema'
import {
  absMoney,
  addMoney,
  compareMoney,
  compareMoneyExact,
  isZeroMoney,
  roundMoney,
  subMoney,
  sumMoney,
  type MoneyInput,
} from '@/lib/money'
import { displayMoney, toAmountText } from '@/lib/utils/money-values'
import { isLayawaySummaryRow } from '@/lib/layaways/summary-payment'

/**
 * The reference of the payment row that pins the money a sale carried on its
 * header before the tenders existed
 * (`src/app/api/sales/[id]/payments/route.ts`).
 *
 * A row with this reference is written when the sale carried NO payment row
 * at the moment it was persisted: it replaces exactly the money the engine of
 * the shift was already counting through the header of the sale, so it is
 * money of the drawer like the header was.
 */
export const LEGACY_HEADER_REFERENCE = 'LEGACY_HEADER'

/**
 * The reference of the payment row that pins the money a sale carried on its
 * header when the sale ALREADY carried payment rows (voided ones included)
 * at the moment it was persisted.
 *
 * The engine of the shift never counted that money: a sale that carries rows
 * is read from its rows, and the part of the header that no row carries is
 * not money any cashier put in a drawer. The row still settles the invoice
 * (`src/lib/sales/outstanding.ts`), and every reading of the money of a sale
 * treats it exactly like a `LEGACY_HEADER` row; only the figures of the
 * drawer of a shift leave it out.
 */
export const LEGACY_HEADER_PRIOR_ROWS_REFERENCE = 'LEGACY_HEADER_PRIOR_ROWS'

/**
 * Whether a payment row is the system row that pins the money a sale carried
 * on its header before the tenders existed.
 *
 * The reference is free text: a cashier may type the very same words on a
 * receipt of their own, and that receipt is money of the branch like any
 * other. The write path of the collection writes the row of the header
 * with no receiver at all (`receivedBy: null`), which no receipt of a
 * person ever carries, so the row of the system is recognised by its
 * reference AND by the receiver it does not have.
 *
 * Every read that leaves the money of the header out of what a scoped
 * person reads (the money of the sale, the rows of the sale and the list
 * of the sales) uses this predicate, so no read hides a real receipt.
 */
export function isLegacyHeaderPinRow(row: {
  reference?: string | null
  receivedBy?: string | null
}): boolean {
  if (row.reference !== LEGACY_HEADER_REFERENCE && row.reference !== LEGACY_HEADER_PRIOR_ROWS_REFERENCE) {
    return false
  }
  return row.receivedBy === null || row.receivedBy === undefined
}

export interface ShiftPaymentRowInput {
  method: string
  amount: string
  voidedAt?: Date | string | null
  /**
   * The part of the receipt that settled the invoice (station 3.4, fix round 7).
   *
   * A receipt that was handed over for more than the invoice owed carries the
   * whole amount in `amount` and the share that settled it in
   * `appliedAmount`. The CASH of such a receipt is the applied share: the
   * change the cashier gave back left the drawer before the drawer was
   * counted (fix round 3, HIGH-3).
   */
  appliedAmount?: string | null
  /** The reference of the row, when it carries one. */
  reference?: string | null
  /**
   * The person who received the money, when the row names one. The rows the
   * system writes itself carry no receiver at all: that is what tells a system
   * row from a receipt a cashier typed the same words on.
   */
  receivedBy?: string | null
}

/**
 * Whether a row is the SYSTEM row that pins the money of the header of a sale
 * that already carried rows.
 *
 * The reference alone is free text: a cashier may type the very same words on
 * a receipt of their own, and that receipt is money of the drawer like any
 * other. The system row is recognised by its reference AND by the receiver it
 * does not have (`receivedBy: null`), which no receipt of a person carries
 * (the write path of the collection writes the pin with no receiver).
 */
function isPriorRowsSystemPin(row: {
  reference?: string | null
  receivedBy?: string | null
}): boolean {
  return row.reference === LEGACY_HEADER_PRIOR_ROWS_REFERENCE && isLegacyHeaderPinRow(row)
}

export interface ShiftRefundRowInput {
  method: string
  amount: string
}

export interface ShiftSaleInput {
  status: string
  isReturn: boolean
  total: string
  paidAmount: string
  paymentMethod: string | null
  payments: readonly ShiftPaymentRowInput[]
  refunds?: readonly ShiftRefundRowInput[]
  creditedOverpayment?: string | null
}

export interface ComputeShiftKeptInput {
  sales: readonly ShiftSaleInput[]
  currency: string
  /**
   * The money that was collected in this shift against a sale of ANOTHER
   * shift (owner decision B of 2026-12-11).
   *
   * A later cash collection belongs to the drawer of the collector, not to
   * the drawer of the invoice. Such a row is money the shift kept, so it is
   * counted per method; it is not a sale of the shift, so it never touches the
   * total of the sales, the total of the returns or the number of the
   * transactions of the shift.
   */
  extraPayments?: readonly ShiftPaymentRowInput[]
}

export interface ShiftMethodTotals {
  sales: string
  returns: string
  netSales: string
  transactionCount: number
}

export interface ShiftKeptResult {
  keptByMethod: Record<string, string>
  methodTotals: Record<string, ShiftMethodTotals>
  totalSales: string
  totalReturns: string
  netSales: string
  transactionCount: number
}

/**
 * The payment methods the drawer of a shift reconciles, whatever the shift
 * was paid with.
 */
export const SHIFT_DRAWER_PAYMENT_METHODS: readonly PaymentMethod[] = [
  'cash',
  'card',
  'bank_transfer',
  'credit',
  'gift_card',
]

/**
 * Every payment method a shift can carry (station 3.4, decision D1): the
 * methods of the drawer plus KNET, the money of the bank.
 *
 * The list is shared, so a screen and a report can never disagree on which
 * methods a shift knows.
 */
export const ALL_SHIFT_PAYMENT_METHODS: readonly PaymentMethod[] = [
  ...SHIFT_DRAWER_PAYMENT_METHODS,
  'knet',
]

/**
 * The payment methods the breakdown of a shift shows.
 *
 * The methods of the drawer are always there, so the shape of the breakdown
 * does not change with the shift. A method the shift was actually paid with
 * is there as well: a shift that was paid with KNET shows it next to the cash
 * and the card, a shift that was not paid with KNET does not carry an empty
 * KNET line.
 *
 * `usedMethods` are the methods the shift has rows of: its opening
 * balances, its payments, its refunds and its reconciliation.
 */
export function resolveShiftBreakdownMethods(usedMethods: readonly string[]): PaymentMethod[] {
  const used = new Set(usedMethods)
  return ALL_SHIFT_PAYMENT_METHODS.filter(
    (method) => SHIFT_DRAWER_PAYMENT_METHODS.includes(method) || used.has(method),
  )
}

/**
 * Compute the money actually kept in the drawer per payment method for a POS shift,
 * along with shift-level sales/returns/net totals and non-void transaction count.
 *
 * All arithmetic uses exact decimal strings via `@/lib/money` at the tenant currency's decimals.
 */
export function computeShiftKeptByMethod(input: ComputeShiftKeptInput): ShiftKeptResult {
  const { sales, currency } = input
  const zero = roundMoney('0', currency)

  const keptByMethod: Record<string, string> = {}
  const methodTotals: Record<string, ShiftMethodTotals> = {}

  const ensureMethod = (method: string) => {
    if (!(method in keptByMethod)) {
      keptByMethod[method] = zero
    }
    if (!(method in methodTotals)) {
      methodTotals[method] = {
        sales: zero,
        returns: zero,
        netSales: zero,
        transactionCount: 0,
      }
    }
  }

  for (const method of ALL_SHIFT_PAYMENT_METHODS) {
    ensureMethod(method)
  }

  let totalSales = zero
  let totalReturns = zero
  let transactionCount = 0

  for (const sale of sales) {
    if (sale.status === 'void') {
      continue
    }

    transactionCount += 1

    if (sale.isReturn) {
      totalReturns = addMoney(totalReturns, absMoney(sale.total, currency), currency)
    } else {
      totalSales = addMoney(totalSales, roundMoney(sale.total, currency), currency)
    }

    const saleKeptByMethod: Record<string, string> = {}
    const addSaleKept = (method: string, amount: string) => {
      // Store credit is not money in the drawer, and neither is a payment
      // the customer made on the page of the provider.
      if (method === 'credit' || method === 'online') return
      ensureMethod(method)
      saleKeptByMethod[method] = addMoney(saleKeptByMethod[method] ?? zero, amount, currency)
    }

    // The rows the drawer of the shift actually saw.
    //
    // A row that pins the money of the header of a sale is money of the
    // drawer only when it replaces what the header branch was already
    // counting: the sale carried no payment row when the row was written
    // (reference `LEGACY_HEADER`), so the row is read like the header was.
    //
    // When the sale already carried rows (reference
    // `LEGACY_HEADER_PRIOR_ROWS`), the engine never counted that money: a
    // sale that carries rows is read from its rows, and the part of the
    // header that no row carries never went through a drawer (fix round 4,
    // P1-A). Such a row is left out of every figure of the shift (the money
    // kept per method, the totals per method, the expected cash of the
    // drawer and the cash a refund has to fit), the way a voided row is. It
    // still settles the invoice (src/lib/sales/outstanding.ts), and the
    // money a return paid back is still read from its own rows.
    // The row is left out only when it is the row of the SYSTEM (the trusted
    // source), never because of the words of its reference alone: a real
    // receipt that happens to carry a reserved word is money of the drawer.
    const activePayments = sale.payments.filter(
      // A summary of a layaway is not money of a drawer: the completion takes
      // no money, and the receipts of the layaway carried it (R06, R08).
      (p) => !p.voidedAt && !isPriorRowsSystemPin(p) && !isLayawaySummaryRow(p),
    )

    // The branch of a sale is decided on every row it carries, the legacy
    // rows included: a sale whose only rows are legacy rows must not fall
    // back to the header of the sale, which carries that very money.
    if (sale.isReturn) {
      if (activePayments.length > 0) {
        for (const payment of activePayments) {
          addSaleKept(payment.method, roundMoney(payment.amount, currency))
        }
      } else if (sale.refunds && sale.refunds.length > 0) {
        for (const refund of sale.refunds) {
          if (refund.method && refund.method !== 'credit') {
            addSaleKept(refund.method, subMoney(zero, absMoney(refund.amount, currency), currency))
          }
        }
      }
    } else if (sale.payments.length > 0) {
      // The receipts of the sale that carry their applied amount know what
      // they settled: the cash of such a receipt is the applied share, and
      // the change the cashier gave back never stayed in the drawer.
      //
      // The rule is the one of a collection against the sale of ANOTHER
      // shift (the extra payments below): the drawer of the shift that holds
      // the row and the drawer of the shift that comes next keep the very
      // same figure. The change of a receipt cannot be derived from the
      // total of the sale when the invoice was paid part by the accounting:
      // the money of the accounting never went through a drawer, and the
      // change the cashier gave back is the change he really gave back
      // (fix round 4, item 2).
      //
      // A receipt that carries NO applied amount (a row written before the
      // column existed) settles the invoice with its whole amount: the
      // change it carried is derived from the total of the sale, the way the
      // engine always derived it.
      const knownReceipts = activePayments.filter(
        (p) => p.appliedAmount !== null && p.appliedAmount !== undefined,
      )

      if (knownReceipts.length > 0) {
        let cashExcess = zero
        let otherExcess = zero
        for (const payment of activePayments) {
          const gross = roundMoney(payment.amount, currency)
          const applied =
            payment.appliedAmount === null || payment.appliedAmount === undefined
              ? gross
              : roundMoney(payment.appliedAmount, currency)
          // The part of the receipt that did not settle the invoice: the
          // change that left the drawer and the overpayment that was
          // credited to a customer.
          const excess = compareMoney(gross, applied, currency) > 0
            ? subMoney(gross, applied, currency)
            : zero
          if (payment.method === 'cash') {
            cashExcess = addMoney(cashExcess, excess, currency)
          } else {
            otherExcess = addMoney(otherExcess, excess, currency)
          }
          // Only the cash of the drawer is the applied share: the change of a
          // receipt of the card or of the bank never left a drawer.
          const amount =
            payment.method === 'cash' && compareMoney(applied, gross, currency) < 0
              ? applied
              : gross
          addSaleKept(payment.method, amount)
        }

        // The overpayment that was credited to a customer stayed in the
        // drawer: it became a credit of the customer and not change. Only
        // the share that came from the cash of a receipt is cash of the
        // drawer (the overpayment of a card receipt is money of the
        // terminal).
        const creditedOverpayment = sale.creditedOverpayment
          ? roundMoney(sale.creditedOverpayment, currency)
          : zero
        if (compareMoney(creditedOverpayment, zero, currency) > 0) {
          const fromOtherReceipts = subMoney(creditedOverpayment, otherExcess, currency)
          const creditedToCash =
            compareMoney(fromOtherReceipts, zero, currency) > 0
              ? compareMoney(fromOtherReceipts, cashExcess, currency) < 0
                ? fromOtherReceipts
                : cashExcess
              : zero
          if (compareMoney(creditedToCash, zero, currency) > 0) {
            addSaleKept('cash', creditedToCash)
          }
        }
      } else {
        for (const payment of activePayments) {
          addSaleKept(payment.method, roundMoney(payment.amount, currency))
        }

        const totalPaymentRows = sumMoney(
          activePayments.map((p) => roundMoney(p.amount, currency)),
          currency
        )
        const creditedOverpayment = sale.creditedOverpayment
          ? roundMoney(sale.creditedOverpayment, currency)
          : zero
        const rawChange = subMoney(
          subMoney(totalPaymentRows, roundMoney(sale.total, currency), currency),
          creditedOverpayment,
          currency
        )
        if (compareMoney(rawChange, zero, currency) > 0) {
          addSaleKept('cash', subMoney(zero, rawChange, currency))
        }
      }
    } else if (sale.paymentMethod && sale.paymentMethod !== 'credit') {
      addSaleKept(sale.paymentMethod, roundMoney(sale.paidAmount, currency))
    }

    for (const [method, amount] of Object.entries(saleKeptByMethod)) {
      keptByMethod[method] = addMoney(keptByMethod[method], amount, currency)

      const cmp = compareMoney(amount, zero, currency)
      if (cmp > 0) {
        methodTotals[method].sales = addMoney(methodTotals[method].sales, amount, currency)
      } else if (cmp < 0) {
        methodTotals[method].returns = addMoney(
          methodTotals[method].returns,
          absMoney(amount, currency),
          currency
        )
      }
      methodTotals[method].netSales = addMoney(methodTotals[method].netSales, amount, currency)
      if (!isZeroMoney(amount, currency)) {
        methodTotals[method].transactionCount += 1
      }
    }
  }

  // The money that was collected in this shift against a sale of another
  // shift (owner decision B): it is money of this drawer, and it is not a
  // sale of this shift.
  for (const payment of input.extraPayments ?? []) {
    if (payment.voidedAt) continue
    if (isPriorRowsSystemPin(payment)) continue
    // A summary of a layaway is not money of a drawer (R06, R08).
    if (isLayawaySummaryRow(payment)) continue
    // Store credit is not money in the drawer, and neither is a payment the
    // customer made on the page of the provider.
    if (payment.method === 'credit' || payment.method === 'online') continue

    ensureMethod(payment.method)
    // Fix round 3 (HIGH-3): the money of the drawer is the NET of the
    // receipt. A collection that was paid with more cash than the invoice
    // owed gave the change back, and that change never stayed in the drawer
    // of the shift that received the collection: the ledger books the net
    // (the tender less the change), and the drawer of the shift has to book
    // the very same figure.
    //
    // The share that settled the invoice is the amount the receipt carries as
    // `appliedAmount`. A row written before the column existed settles the
    // invoice with its whole amount, so it is read as it is.
    const gross = roundMoney(payment.amount, currency)
    const applied = payment.appliedAmount === null || payment.appliedAmount === undefined
      ? gross
      : roundMoney(payment.appliedAmount, currency)
    const amount = payment.method === 'cash'
      ? (compareMoney(applied, gross, currency) < 0 ? applied : gross)
      : gross
    keptByMethod[payment.method] = addMoney(keptByMethod[payment.method] ?? zero, amount, currency)
    methodTotals[payment.method].sales = addMoney(methodTotals[payment.method].sales, amount, currency)
    methodTotals[payment.method].netSales = addMoney(methodTotals[payment.method].netSales, amount, currency)
    // The number of the transactions of a method counts the transactions of
    // the shift. A later collection against a sale of another shift is money
    // of this drawer, not a transaction of the shift (fix round 2, P2-8).
  }

  return {
    keptByMethod,
    methodTotals,
    totalSales,
    totalReturns,
    netSales: subMoney(totalSales, totalReturns, currency),
    transactionCount,
  }
}

/**
 * Group credited overpayment rows by sale ID and sum each sale's overpayment
 * using exact decimal arithmetic. Only rows whose customerId matches the sale's
 * customerId (when the sale has a customer) are counted.
 */
export function sumCreditedOverpaymentsBySaleId(
  rows: ReadonlyArray<{ referenceId: string | null; customerId: string | null; amount: string | number }>,
  currency: string,
  saleCustomerById: ReadonlyMap<string, string | null>,
): Map<string, string> {
  const grouped = new Map<string, string[]>()
  for (const row of rows) {
    if (!row.referenceId) continue
    const saleCustomerId = saleCustomerById.get(row.referenceId)
    if (!saleCustomerId || row.customerId !== saleCustomerId) continue
    const list = grouped.get(row.referenceId) ?? []
    list.push(toAmountText(row.amount))
    grouped.set(row.referenceId, list)
  }

  const result = new Map<string, string>()
  for (const [saleId, amounts] of grouped) {
    result.set(saleId, sumMoney(amounts, currency))
  }
  return result
}

/**
 * Sum opening balances per payment method using exact decimal arithmetic so duplicate
 * opening balance rows of the same method are summed and each method appears once.
 */
export function sumOpeningBalancesByMethod(
  balances: ReadonlyArray<{ paymentMethod: string | null; openingAmount: string | number }>,
  currency: string,
): {
  methods: PaymentMethod[]
  textMap: Record<string, string>
  numberMap: Record<PaymentMethod, number>
} {
  const methods: PaymentMethod[] = []
  const textMap: Record<string, string> = {}

  for (const balance of balances) {
    const method = balance.paymentMethod as PaymentMethod
    if (!method) continue
    const openingText = roundMoney(toAmountText(balance.openingAmount), currency)
    if (method in textMap) {
      textMap[method] = addMoney(textMap[method], openingText, currency)
    } else {
      textMap[method] = openingText
      methods.push(method)
    }
  }

  const numberMap = {} as Record<PaymentMethod, number>
  for (const method of methods) {
    numberMap[method] = Number(textMap[method])
  }

  return { methods, textMap, numberMap }
}

/**
 * The methods that reconcile at the close of a shift when the shift was paid
 * with them, even when the shift was opened without a float for them
 * (station 3.4, decision D1).
 *
 * The cash drawer reconciles when the shift holds cash or took cash. A card
 * terminal and a KNET terminal hold money the cashier counts at the close: a
 * shift that was opened with them at zero still has to give that money back.
 * A bank transfer has no float to count, and the store credit and the gift
 * cards are not money of the drawer: they reconcile only when the shift was
 * opened with them.
 */
export const RECONCILED_ACTIVITY_METHODS: readonly string[] = ['cash', 'card', 'knet']

/** Late collections can add money to a method without adding a sale to the shift. */
export function activeShiftMethods(
  totalsByMethod: Record<string, { transactionCount: number; sales: MoneyInput; returns: MoneyInput }>,
): string[] {
  return Object.entries(totalsByMethod)
    .filter(([, totals]) => totals.transactionCount > 0
      || compareMoneyExact(totals.sales, '0') !== 0
      || compareMoneyExact(totals.returns, '0') !== 0)
    .map(([method]) => method)
}

/**
 * Reconciled payment methods for a shift: the methods the shift was opened
 * with and the methods of the drawers and terminals the shift was actually
 * paid with (station 3.4, decision D1).
 *
 * A card or a KNET terminal that starts the shift at zero has no opening
 * balance row, but the money it took is money the shift has to give back at
 * the close, so it reconciles too.
 *
 * A shift that was opened without any opening balance still reconciles the
 * cash drawer, because a POS shift always has one.
 */
export function resolveReconciledMethods(
  openingMethods: readonly string[],
  activityMethods: readonly string[] = [],
): string[] {
  const methods: string[] = openingMethods.length > 0 ? [...openingMethods] : ['cash']
  for (const method of activityMethods) {
    if (!method) continue
    if (!RECONCILED_ACTIVITY_METHODS.includes(method)) continue
    if (!methods.includes(method)) methods.push(method)
  }
  return methods
}

/**
 * Resolve opening balances for reconciliation: sums duplicate opening-balance rows per method,
 * and falls back to `cash` with opening `0` when the shift has no opening balances.
 */
export function resolveShiftOpeningBalances(
  balances: ReadonlyArray<{ paymentMethod: string | null; openingAmount: string | number }>,
  currency: string,
): {
  methods: PaymentMethod[]
  textMap: Record<string, string>
  numberMap: Record<PaymentMethod, number>
} {
  const summed = sumOpeningBalancesByMethod(balances, currency)
  if (summed.methods.length > 0) {
    return summed
  }

  const zeroText = roundMoney('0', currency)
  return {
    methods: ['cash'],
    textMap: { cash: zeroText },
    numberMap: { cash: 0 } as Record<PaymentMethod, number>,
  }
}

/**
 * Group refund rows by saleId.
 */
export function groupRefundsBySaleId(
  rows: ReadonlyArray<{ saleId: string; method: string; amount: string | number }>,
): Map<string, ShiftRefundRowInput[]> {
  const grouped = new Map<string, ShiftRefundRowInput[]>()
  for (const row of rows) {
    const list = grouped.get(row.saleId) ?? []
    list.push({
      method: row.method,
      amount: toAmountText(row.amount),
    })
    grouped.set(row.saleId, list)
  }
  return grouped
}

/**
 * Group payment rows by saleId.
 */
export function groupPaymentsBySaleId(
  rows: ReadonlyArray<{
    saleId: string
    method: string
    amount: string | number
    voidedAt: Date | string | null
    reference?: string | null
  }>,
): Map<string, ShiftPaymentRowInput[]> {
  const grouped = new Map<string, ShiftPaymentRowInput[]>()
  for (const row of rows) {
    const list = grouped.get(row.saleId) ?? []
    list.push({
      method: row.method,
      amount: toAmountText(row.amount),
      voidedAt: row.voidedAt,
      reference: row.reference ?? null,
    })
    grouped.set(row.saleId, list)
  }
  return grouped
}

export interface PaymentMethodTotal {
  paymentMethod: PaymentMethod
  totalSales: number
  totalReturns: number
  netSales: number
  transactionCount: number
}

export interface ShiftPaymentBreakdown {
  openingBalances: Record<PaymentMethod, number>
  salesByMethod: Record<PaymentMethod, PaymentMethodTotal>
  expectedAmounts: Record<PaymentMethod, number>
  varianceByMethod: Record<PaymentMethod, number>
  totalVariance: number
}

export interface SalesAggregationParams {
  shiftId: string
  tenantId: string
}

/**
 * Calculate payment method totals for a POS shift
 * This would typically query the database to aggregate sales by payment method
 * For now, this is a TypeScript interface - implementation will be in API routes
 */
export async function calculatePaymentMethodTotals(
  _params: SalesAggregationParams
): Promise<ShiftPaymentBreakdown> {
  // This function would query the database and aggregate sales by payment method
  // Implementation will be added in API routes with proper database queries
  // For now, returning a TypeScript-compatible placeholder
  
  return {
    openingBalances: {} as Record<PaymentMethod, number>,
    salesByMethod: {} as Record<PaymentMethod, PaymentMethodTotal>,
    expectedAmounts: {} as Record<PaymentMethod, number>,
    varianceByMethod: {} as Record<PaymentMethod, number>,
    totalVariance: 0,
  }
}

/**
 * Calculate expected amount for a payment method
 * Expected = Opening Balance + (Sales - Returns) for that payment method
 */
export function calculateExpectedAmount(
  openingBalance: number,
  salesTotal: number,
  returnsTotal: number
): number {
  return openingBalance + (salesTotal - returnsTotal)
}

/**
 * Calculate variance between expected and actual amounts
 * Variance = Actual - Expected
 */
export function calculateVariance(
  expectedAmount: number,
  actualAmount: number
): number {
  return actualAmount - expectedAmount
}

/**
 * Format a money amount for the POS shift messages.
 *
 * The currency decides the decimals, so the message shows the amount the company
 * bills in.
 */
function formatPOSCurrency(amount: number, currency: string): string {
  return displayMoney(amount, currency, { symbol: true })
}

/**
 * Get variance severity level for UI display
 */
export function getVarianceSeverity(variance: number, tolerance: number = 0.01): 'none' | 'low' | 'medium' | 'high' {
  const absVariance = Math.abs(variance)
  
  if (absVariance <= tolerance) {
    return 'none'
  } else if (absVariance <= 10) {
    return 'low'
  } else if (absVariance <= 50) {
    return 'medium'
  } else {
    return 'high'
  }
}

/**
 * Generate variance description for UI tooltips
 */
export function getVarianceDescription(variance: number, currency: string): string {
  if (Math.abs(variance) < 0.01) {
    return 'Perfect match'
  } else if (variance > 0) {
    return `Overage of ${formatPOSCurrency(variance, currency)}`
  } else {
    return `Shortage of ${formatPOSCurrency(Math.abs(variance), currency)}`
  }
}

/**
 * Validate payment method breakdown totals match shift totals
 * Ensures data integrity between aggregated payment method data and overall shift totals
 */
export function validatePaymentBreakdown(
  breakdown: ShiftPaymentBreakdown,
  shiftTotals: {
    totalSales: number
    totalReturns: number
    netSales: number
    totalTransactions: number
  }
): { isValid: boolean; discrepancies: string[] } {
  const discrepancies: string[] = []
  
  // Sum up all payment method totals
  const aggregatedSales = Object.values(breakdown.salesByMethod).reduce(
    (sum, method) => sum + method.totalSales,
    0
  )
  
  const aggregatedReturns = Object.values(breakdown.salesByMethod).reduce(
    (sum, method) => sum + method.totalReturns,
    0
  )
  
  const aggregatedNetSales = Object.values(breakdown.salesByMethod).reduce(
    (sum, method) => sum + method.netSales,
    0
  )
  
  const aggregatedTransactions = Object.values(breakdown.salesByMethod).reduce(
    (sum, method) => sum + method.transactionCount,
    0
  )
  
  // Compare with shift totals (allow small floating point differences)
  const tolerance = 0.01
  
  if (Math.abs(aggregatedSales - shiftTotals.totalSales) > tolerance) {
    discrepancies.push(`Sales total mismatch: ${aggregatedSales} vs ${shiftTotals.totalSales}`)
  }
  
  if (Math.abs(aggregatedReturns - shiftTotals.totalReturns) > tolerance) {
    discrepancies.push(`Returns total mismatch: ${aggregatedReturns} vs ${shiftTotals.totalReturns}`)
  }
  
  if (Math.abs(aggregatedNetSales - shiftTotals.netSales) > tolerance) {
    discrepancies.push(`Net sales mismatch: ${aggregatedNetSales} vs ${shiftTotals.netSales}`)
  }
  
  if (aggregatedTransactions !== shiftTotals.totalTransactions) {
    discrepancies.push(`Transaction count mismatch: ${aggregatedTransactions} vs ${shiftTotals.totalTransactions}`)
  }
  
  return {
    isValid: discrepancies.length === 0,
    discrepancies,
  }
}

/**
 * Type guard to check if a string is a valid PaymentMethod
 */
export function isValidPaymentMethod(method: string): method is PaymentMethod {
  const validMethods: PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'credit', 'gift_card', 'online', 'knet']
  return validMethods.includes(method as PaymentMethod)
}

/**
 * Get display label for a payment method
 * Follows the same pattern used in ShiftOpenModal.tsx
 */
export function getPaymentMethodLabel(method: PaymentMethod): string {
  const labels: Record<PaymentMethod, string> = {
    cash: 'Cash',
    card: 'Card',
    bank_transfer: 'Bank Transfer',
    credit: 'Store Credit',
    gift_card: 'Gift Card',
    online: 'Online',
    knet: 'KNET',
  }
  return labels[method] || method
}
