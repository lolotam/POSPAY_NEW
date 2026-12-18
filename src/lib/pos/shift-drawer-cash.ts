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
 * The detail route, close route and return path read the drawer through this
 * module. Closed details can restrict the calculation to the closing time.
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`. No
 * amount is ever carried as a JS float.
 */

import { and, eq, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import { compareMoney } from '@/lib/money'
import { customerCreditTransactions, payments, posClosingEntries, posOpeningEntries, refunds, sales as saleTable,
  serviceDepositEvents } from '@/lib/db/schema'
import type { PaymentMethod } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { addMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { notLayawaySummaryRow } from '@/lib/layaways/summary-payment'
import {
  computeShiftKeptByMethod,
  groupRefundsBySaleId,
  activeShiftMethods,
  resolveShiftBreakdownMethods,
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
  /**
   * The part of the receipt that settled the invoice (station 3.4, fix round 7).
   *
   * The cash of a receipt that was handed over for more than the invoice owed
   * is the share that settled it: the change the cashier gave back never
   * stayed in the drawer (fix round 3, HIGH-3).
   */
  appliedAmount?: string | null
  /**
   * The person who received the money. NULL on the rows the system writes
   * itself: the engine of the shift tells a system row from a receipt of a
   * person by this column, never by the words of the reference alone.
   */
  receivedBy?: string | null
  /**
   * The shift whose drawer holds this row (owner decision B). NULL means the
   * row was written before the column existed: such a row is read through its
   * sale, the way every row was read before.
   */
  posOpeningEntryId?: string | null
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
  /**
   * The payment rows of sales that do NOT belong to this shift but whose money
   * was collected in it (owner decision B).
   */
  extraPayments?: readonly ShiftDrawerPaymentRow[]
  depositCashPayouts?: readonly string[]
  closingTime?: SQL
}

/** The drawer of a shift: what is expected in it, per method. */
export interface ShiftDrawerSummary {
  /** The opening balance of every method of the shift, in exact decimal text. */
  openingByMethod: Record<string, string>
  /** The methods shown in the shift breakdown. */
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
  closingEntryId?: string,
): Promise<ShiftDrawerEntry | null> {
  // Keep timestamp-without-timezone comparisons in SQL. Qualify the inner
  // columns here so Drizzle's relational aliases only apply to the outer rows.
  const closingTime = closingEntryId
    ? sql`(SELECT closing.closing_time FROM ${posClosingEntries} AS closing WHERE closing.tenant_id = ${tenantId} AND closing.id = ${closingEntryId} AND closing.opening_entry_id = ${openingEntryId})`
    : undefined
  const entry = await db.query.posOpeningEntries.findFirst({
    where: and(
      eq(posOpeningEntries.id, openingEntryId),
      eq(posOpeningEntries.tenantId, tenantId),
    ),
    with: {
      balances: {where:(balance)=>eq(balance.tenantId,tenantId)},
      sales: {
        where: (sale) => and(eq(sale.tenantId,tenantId),closingTime ? lte(sale.createdAt, closingTime) : undefined),
        with: {
          payments: {
            where:(payment)=>eq(payment.tenantId,tenantId),
            extras: (payment) => ({
              withinShiftSnapshot: sql<boolean>`${closingTime ? lte(payment.createdAt, closingTime) : sql`true`}`.as('within_shift_snapshot'),
            }),
          },
        },
      },
    },
  })

  if (!entry) return null

  // Owner decision B: a payment counts in this shift when it names this shift,
  // or, for a row written before the column existed (NULL), when its sale
  // belongs to this shift. A row of a sale of this shift that names ANOTHER
  // shift was collected in that other drawer, so it is left out here.
  const belongsToThisShift = (payment: { posOpeningEntryId?: string | null; splitCollectionUnassigned?:boolean }): boolean =>
    !payment.splitCollectionUnassigned && (payment.posOpeningEntryId == null || payment.posOpeningEntryId === openingEntryId)

  // The money that was collected in this shift against a sale of another
  // shift: the drawer holds it, the sale is not a sale of this shift.
  //
  // The row of such a collection carries the branch of the INVOICE (station
  // 1.8), which may be a branch the person who closes this shift may not see,
  // and the money tables hide the rows of the other branches. The read
  // therefore runs with the branch scope lifted for the time of the read: the
  // drawer of a shift holds every payment that names it, wherever the invoice
  // lives. The read writes nothing and the scope of the transaction is
  // restored right after it.
  const foreignRows = await withScopeElevated(db as unknown as ScopeElevationClient, async () =>
    db
      .select({
        method: payments.method,
        amount: payments.amount,
        appliedAmount: payments.appliedAmount,
        voidedAt: payments.voidedAt,
        reference: payments.reference,
        receivedBy: payments.receivedBy,
        posOpeningEntryId: payments.posOpeningEntryId,
      })
      .from(payments)
      .innerJoin(saleTable, and(eq(saleTable.id, payments.saleId), eq(saleTable.tenantId, tenantId)))
      .where(
        and(
          eq(payments.tenantId, tenantId),
          eq(payments.posOpeningEntryId, openingEntryId),
          // A summary of a layaway is not money of a drawer: the completion
          // takes no money (R06, R08).
          notLayawaySummaryRow(),
          or(isNull(saleTable.posOpeningEntryId), ne(saleTable.posOpeningEntryId, openingEntryId)),
          closingTime ? lte(payments.createdAt, closingTime) : undefined,
        ),
      ),
  )

  return {
    closingTime,
    balances: entry.balances.map((balance) => ({
      paymentMethod: balance.paymentMethod,
      openingAmount: balance.openingAmount,
    })),
    sales: entry.sales.map((sale) => {
      const rows = sale.payments ?? []
      const mine = rows.filter((payment) => payment.withinShiftSnapshot && belongsToThisShift(payment))
      return {
        id: sale.id,
        customerId: sale.customerId ?? null,
        status: sale.status,
        isReturn: sale.isReturn,
        total: sale.total,
        // A later receipt can update the header. Once there are rows, only
        // receipts of this drawer and within its closing snapshot count.
        paidAmount: rows.length > 0 && mine.length === 0 ? '0' : sale.paidAmount,
        paymentMethod: sale.paymentMethod,
        payments: mine.map((payment) => ({
          method: payment.method,
          amount: payment.amount,
          appliedAmount:
            payment.appliedAmount === null || payment.appliedAmount === undefined
              ? null
              : String(payment.appliedAmount),
          voidedAt: payment.voidedAt,
          reference: payment.reference ?? null,
          receivedBy: payment.receivedBy ?? null,
          posOpeningEntryId: payment.posOpeningEntryId ?? null,
        })),
      }
    }),
    depositCashPayouts: await db.select({ amount: serviceDepositEvents.amount }).from(serviceDepositEvents)
      .where(and(eq(serviceDepositEvents.tenantId, tenantId), eq(serviceDepositEvents.branchId, entry.branchId),
        eq(serviceDepositEvents.posOpeningEntryId, openingEntryId), eq(serviceDepositEvents.kind, 'refund'),
        eq(serviceDepositEvents.method, 'cash'),
        closingTime ? sql`${serviceDepositEvents.occurredAt} <= (${closingTime} AT TIME ZONE 'UTC')` : undefined,
      )).then(rows => rows.map(row => row.amount)),
    extraPayments: [...foreignRows.map((row) => ({
      method: row.method,
      amount: row.amount,
      appliedAmount: row.appliedAmount === null || row.appliedAmount === undefined
        ? null
        : String(row.appliedAmount),
      voidedAt: row.voidedAt,
      reference: row.reference ?? null,
      receivedBy: row.receivedBy ?? null,
      posOpeningEntryId: row.posOpeningEntryId ?? null,
    })), ...await db.select({
      method: serviceDepositEvents.method,
      amount: serviceDepositEvents.amount,
      appliedAmount: serviceDepositEvents.amount,
      voidedAt: sql<null>`NULL`,
      reference: sql<null>`NULL`,
      receivedBy: serviceDepositEvents.actorId,
      posOpeningEntryId: serviceDepositEvents.posOpeningEntryId,
    }).from(serviceDepositEvents).where(and(
      eq(serviceDepositEvents.tenantId, tenantId), eq(serviceDepositEvents.branchId, entry.branchId),
      eq(serviceDepositEvents.posOpeningEntryId, openingEntryId),
      inArray(serviceDepositEvents.kind, ['collect', 'adjust_in']),
      closingTime ? sql`${serviceDepositEvents.occurredAt} <= (${closingTime} AT TIME ZONE 'UTC')` : undefined,
    )).then(rows => rows.flatMap(row => row.method ? [{ ...row, method: row.method }] : []))],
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

  const [refundRows, overpaymentRows, advanceRows] = await Promise.all([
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
            entry.closingTime ? lte(refunds.createdAt, entry.closingTime) : undefined,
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
            entry.closingTime ? lte(customerCreditTransactions.createdAt, entry.closingTime) : undefined,
          ))
      : Promise.resolve([]),
    saleIds.length ? db.select({ saleId: serviceDepositEvents.saleId, amount: serviceDepositEvents.amount })
      .from(serviceDepositEvents).where(and(eq(serviceDepositEvents.tenantId, tenantId),
        inArray(serviceDepositEvents.saleId, saleIds), eq(serviceDepositEvents.kind, 'apply'))) : Promise.resolve([]),
  ])
  const advances = new Map<string, string>()
  for (const advance of advanceRows) {
    if (advance.saleId) advances.set(advance.saleId, addMoney(advances.get(advance.saleId) ?? '0', advance.amount, currency))
  }

  const refundsBySaleId = groupRefundsBySaleId(refundRows)
  const saleCustomerById = new Map(sales.map((sale) => [sale.id, sale.customerId ?? null]))
  const overpaymentBySaleId = sumCreditedOverpaymentsBySaleId(
    overpaymentRows,
    currency,
    saleCustomerById,
  )

  const shiftResult = computeShiftKeptByMethod({
    currency,
    extraPayments: (input.entry.extraPayments ?? []).map((payment) => ({
      method: payment.method,
      amount: toAmountText(payment.amount),
      appliedAmount: payment.appliedAmount === null || payment.appliedAmount === undefined
        ? null
        : toAmountText(payment.appliedAmount),
      voidedAt: payment.voidedAt,
      reference: payment.reference ?? null,
      receivedBy: payment.receivedBy ?? null,
    })),
    sales: sales.map((sale) => ({
      status: sale.status,
      isReturn: sale.isReturn,
      total: toAmountText(sale.total),
      paidAmount: !advances.has(sale.id) ? toAmountText(sale.paidAmount)
        : compareMoney(sale.paidAmount, advances.get(sale.id)!, currency) > 0
          ? subMoney(sale.paidAmount, advances.get(sale.id)!, currency) : '0',
      paymentMethod: sale.paymentMethod,
      payments: (sale.payments ?? []).map((payment) => ({
        method: payment.method,
        amount: toAmountText(payment.amount),
        // The part of the receipt that settled the invoice: the cash of the
        // drawer is that share, and the change the cashier gave back never
        // stayed in the drawer (fix round 4, item 2).
        appliedAmount:
          payment.appliedAmount === null || payment.appliedAmount === undefined
            ? null
            : toAmountText(payment.appliedAmount),
        voidedAt: payment.voidedAt,
        reference: payment.reference ?? null,
        receivedBy: payment.receivedBy ?? null,
      })),
      refunds: refundsBySaleId.get(sale.id) ?? [],
      creditedOverpayment: overpaymentBySaleId.get(sale.id) ?? null,
    })),
  })

  const { textMap: openingByMethod } = resolveShiftOpeningBalances(entry.balances, currency)
  const depositPayout = sumMoney(entry.depositCashPayouts ?? [], currency)
  shiftResult.keptByMethod.cash = subMoney(shiftResult.keptByMethod.cash ?? zero, depositPayout, currency)
  const cash = shiftResult.methodTotals.cash
  if (cash) {
    cash.returns = addMoney(cash.returns, depositPayout, currency)
    cash.netSales = subMoney(cash.netSales, depositPayout, currency)
  }
  const methods = resolveShiftBreakdownMethods([
    ...entry.balances.flatMap((balance) => balance.paymentMethod ? [balance.paymentMethod] : []),
    ...sales.flatMap((sale) => sale.payments.map((payment) => payment.method)),
    ...(entry.extraPayments ?? []).map((payment) => payment.method),
    ...refundRows.flatMap((row) => row.method ? [row.method] : []),
    ...activeShiftMethods(shiftResult.methodTotals),
  ])

  const expectedByMethod: Record<string, string> = {}
  for (const method of methods) {
    expectedByMethod[method] = addMoney(
      openingByMethod[method] ?? zero,
      shiftResult.keptByMethod[method] ?? zero,
      currency,
    )
  }

  return {
    openingByMethod,
    methods,
    keptByMethod: shiftResult.keptByMethod,
    expectedByMethod,
    expectedCash: expectedByMethod.cash,
    totalSales: shiftResult.totalSales,
    totalReturns: shiftResult.totalReturns,
    netSales: shiftResult.netSales,
    transactionCount: shiftResult.transactionCount,
    methodTotals: shiftResult.methodTotals,
  }
}
