/**
 * The cash that is in the drawer of a POS shift (station 3.4, decision D3).
 *
 * The owner rule of 2026-12-10: a cash refund on a POS return must fit the
 * cash that is currently in the drawer of the shift the return happens in.
 *
 * The figure is the one of the shift engine (`computeShiftKeptByMethod`),
 * fed exactly the way the close of the shift feeds it: the sales of the shift,
 * their payment rows, their refund rows and the overpayment that was credited
 * to the credit of a customer. The expected cash of a method is its opening
 * balance plus the money the shift kept.
 *
 * The close route and the return path read the drawer through this module, so
 * the figure a return is checked against is the figure the shift is closed
 * with: the two numbers can never drift.
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`. No
 * amount is ever carried as a JS float.
 */

import { and, eq, inArray } from 'drizzle-orm'
import { customerCreditTransactions, posOpeningEntries, refunds } from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { addMoney, roundMoney } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import {
  computeShiftKeptByMethod,
  groupRefundsBySaleId,
  resolveShiftOpeningBalances,
  sumCreditedOverpaymentsBySaleId,
  type ShiftMethodTotals,
} from '@/lib/utils/pos-calculations'

/** One payment row of a sale of the shift. */
export interface ShiftDrawerPaymentRow {
  method: string
  amount: string | number
  voidedAt: Date | string | null
  /**
   * The reference of the row. A row that pins the money of the header of a
   * sale the sale already carried rows for (reference
   * `LEGACY_HEADER_PRIOR_ROWS`) never went through a drawer, and the
   * engine of the shift leaves it out of every figure of the drawer. A row
   * with the reference `LEGACY_HEADER` was written for a sale that carried
   * no row: it replaces the money of the header, and it is money of the
   * drawer.
   */
  reference: string | null
}

/** One sale of the shift, with its payment rows. */
export interface ShiftDrawerSaleRow {
  id: string
  customerId: string | null
  status: string
  isReturn: boolean
  total: string | number
  paidAmount: string | number
  paymentMethod: string | null
  payments: readonly ShiftDrawerPaymentRow[]
}

/**
 * The shift, as the drawer needs it: the opening balances of the shift and
 * its sales with their payment rows.
 */
export interface ShiftDrawerEntry {
  balances: ReadonlyArray<{ paymentMethod: string | null; openingAmount: string | number }>
  sales: readonly ShiftDrawerSaleRow[]
}

/** The drawer of a shift: what is expected in it, per method. */
export interface ShiftDrawerSummary {
  /** The opening balance of every method of the shift, in exact decimal text. */
  openingByMethod: Record<string, string>
  /** The methods that are reconciled when the shift is closed. */
  methods: PaymentMethod[]
  /** The money the shift kept, per method. */
  keptByMethod: Record<string, string>
  /** The expected amount per method: the opening balance plus the money kept. */
  expectedByMethod: Record<string, string>
  /** The cash that is expected in the drawer right now. */
  expectedCash: string
  /** The sales of the shift. */
  totalSales: string
  /** The returns of the shift. */
  totalReturns: string
  /** The sales of the shift minus its returns. */
  netSales: string
  /** The number of the non-void sales of the shift. */
  transactionCount: number
  /** The breakdown of the shift per method. */
  methodTotals: Record<string, ShiftMethodTotals>
}

/**
 * Reads the shift of the drawer: the opening balances and the sales of the
 * shift with their payment rows.
 *
 * The tenant is always part of the predicate (WSR-012): a row of another
 * company is a missing row.
 */
export async function loadShiftDrawerEntry(
  db: TenantDb,
  tenantId: string,
  openingEntryId: string,
): Promise<ShiftDrawerEntry | null> {
  const entry = await db.query.posOpeningEntries.findFirst({
    where: and(
      eq(posOpeningEntries.id, openingEntryId),
      eq(posOpeningEntries.tenantId, tenantId),
    ),
    with: {
      balances: true,
      sales: {
        with: {
          payments: true,
        },
      },
    },
  })

  if (!entry) return null

  return {
    balances: entry.balances.map((balance) => ({
      paymentMethod: balance.paymentMethod,
      openingAmount: balance.openingAmount,
    })),
    sales: entry.sales.map((sale) => ({
      id: sale.id,
      customerId: sale.customerId ?? null,
      status: sale.status,
      isReturn: sale.isReturn,
      total: sale.total,
      paidAmount: sale.paidAmount,
      paymentMethod: sale.paymentMethod,
      payments: (sale.payments ?? []).map((payment) => ({
        method: payment.method,
        amount: payment.amount,
        voidedAt: payment.voidedAt,
        reference: payment.reference ?? null,
      })),
    })),
  }
}

/**
 * Works out the drawer of a shift with the engine of the shift.
 *
 * The refunds of the shift and the overpayment that was credited to the credit
 * of a customer are read here, so the caller feeds the engine the same rows
 * the close of the shift feeds it.
 *
 * `excludeSaleId` leaves a sale out of the drawer: a return that is written
 * by this transaction is not part of the drawer yet, because its payment rows
 * and its refund rows do not exist yet either.
 */
export async function computeShiftDrawerSummary(input: {
  db: TenantDb
  tenantId: string
  entry: ShiftDrawerEntry
  currency: string
  /** A sale of this transaction that is not part of the drawer yet. */
  excludeSaleId?: string
}): Promise<ShiftDrawerSummary> {
  const { db, tenantId, entry, currency } = input
  const zero = roundMoney('0', currency)

  const sales = input.excludeSaleId
    ? entry.sales.filter((sale) => sale.id !== input.excludeSaleId)
    : entry.sales

  const saleIds = sales.map((sale) => sale.id)
  const returnSaleIds = sales
    .filter((sale) => sale.isReturn && sale.status !== 'void')
    .map((sale) => sale.id)

  const [refundRows, overpaymentRows] = await Promise.all([
    returnSaleIds.length > 0
      ? db
          .select({
            saleId: refunds.saleId,
            method: refunds.method,
            amount: refunds.amount,
          })
          .from(refunds)
          .where(and(
            eq(refunds.tenantId, tenantId),
            inArray(refunds.saleId, returnSaleIds),
          ))
      : Promise.resolve([]),
    saleIds.length > 0
      ? db
          .select({
            referenceId: customerCreditTransactions.referenceId,
            customerId: customerCreditTransactions.customerId,
            amount: customerCreditTransactions.amount,
          })
          .from(customerCreditTransactions)
          .where(and(
            eq(customerCreditTransactions.tenantId, tenantId),
            eq(customerCreditTransactions.type, 'overpayment'),
            eq(customerCreditTransactions.referenceType, 'sale'),
            inArray(customerCreditTransactions.referenceId, saleIds),
          ))
      : Promise.resolve([]),
  ])

  const refundsBySaleId = groupRefundsBySaleId(refundRows)
  const saleCustomerById = new Map(sales.map((sale) => [sale.id, sale.customerId ?? null]))
  const overpaymentBySaleId = sumCreditedOverpaymentsBySaleId(
    overpaymentRows,
    currency,
    saleCustomerById,
  )

  const shiftResult = computeShiftKeptByMethod({
    currency,
    sales: sales.map((sale) => ({
      status: sale.status,
      isReturn: sale.isReturn,
      total: toAmountText(sale.total),
      paidAmount: toAmountText(sale.paidAmount),
      paymentMethod: sale.paymentMethod,
      payments: (sale.payments ?? []).map((payment) => ({
        method: payment.method,
        amount: toAmountText(payment.amount),
        voidedAt: payment.voidedAt,
        reference: payment.reference ?? null,
      })),
      refunds: refundsBySaleId.get(sale.id) ?? [],
      creditedOverpayment: overpaymentBySaleId.get(sale.id) ?? null,
    })),
  })

  const { methods, textMap: openingByMethod } = resolveShiftOpeningBalances(entry.balances, currency)

  const expectedByMethod: Record<string, string> = {}
  for (const method of methods) {
    expectedByMethod[method] = addMoney(
      openingByMethod[method] ?? zero,
      shiftResult.keptByMethod[method] ?? zero,
      currency,
    )
  }

  // The cash of the drawer: the opening cash of the shift plus the cash the
  // shift kept. A shift that was opened without a cash balance starts at zero,
  // and a shift that was opened with a card balance only still holds the cash
  // its sales brought in.
  const expectedCash = addMoney(
    openingByMethod['cash'] ?? zero,
    shiftResult.keptByMethod['cash'] ?? zero,
    currency,
  )

  return {
    openingByMethod,
    methods,
    keptByMethod: shiftResult.keptByMethod,
    expectedByMethod,
    expectedCash,
    totalSales: shiftResult.totalSales,
    totalReturns: shiftResult.totalReturns,
    netSales: shiftResult.netSales,
    transactionCount: shiftResult.transactionCount,
    methodTotals: shiftResult.methodTotals,
  }
}
