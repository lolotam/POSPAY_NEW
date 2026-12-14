/**
 * The summary payment row of a completed layaway (station layaway cash, R06
 * and R08).
 *
 * Completing a layaway creates one paid sale and ONE payment row for the money
 * the instalments brought in. That row is a SUMMARY, not a tender: the money
 * entered the store when the instalments were collected, and the completion
 * takes no money at all. A row that counts as a tender would count the money of
 * the layaway twice: once through the receipts of the instalments and once
 * through the summary.
 *
 * The row is marked with a RESERVED reference, the way the rows that pin the
 * money of the header of a sale are marked (`LEGACY_HEADER`,
 * `LEGACY_HEADER_PRIOR_ROWS` in `src/lib/utils/pos-calculations.ts`). The
 * marker needs no migration: the column that carries it exists already, and
 * the reference is reserved in the schema of the payment references, so no
 * cashier can write a row that pretends to be a summary.
 *
 * The reference carries the number of the layaway, so every reader that meets
 * a summary can find the contract it stands for and read the receipts it
 * really stands for. The receipts are the truth of the money: the reports show
 * them instead of the summary, so the money of a layaway is counted once, by
 * the receipt that brought it in.
 */

import { and, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm'
import { layawayPayments, layaways, payments, sales, type PaymentMethod } from '@/lib/db/schema'
import { compareMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import {
  isLayawaySummaryRow,
  layawayNoOfSummaryReference,
  LAYAWAY_SUMMARY_REFERENCE_PREFIX,
  LAYAWAY_SUMMARY_REFERENCE_PREFIX_LENGTH,
} from '@/lib/layaways/summary-reference'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/**
 * The marker of the summary lives in a module of its own, so a screen can
 * reserve the reference without loading the ledger of the company.
 */
export {
  LAYAWAY_SUMMARY_REFERENCE_PREFIX,
  LAYAWAY_SUMMARY_REFERENCE_PREFIX_LENGTH,
  isLayawaySummaryReference,
  isLayawaySummaryRow,
  layawayNoOfSummaryReference,
  layawaySummaryReference,
} from '@/lib/layaways/summary-reference'

/**
 * The SQL condition that matches the marker of the summary LITERALLY.
 *
 * The prefix of the marker carries an underscore and a colon: a LIKE would
 * read the underscore as a wildcard and the row of a receipt that carries
 * `LAYAWAYXSUMMARY:...` would be read as a summary. The prefix is compared
 * with `left(reference, n)`, so it is the prefix itself and nothing else.
 *
 * The row of the system carries no receiver (`receivedBy IS NULL`), so a
 * receipt of a cashier that carries the very same words is never a summary
 * (the rule of `isLegacyHeaderPinRow`).
 */
const prefixLength = sql.raw(String(LAYAWAY_SUMMARY_REFERENCE_PREFIX_LENGTH))

/**
 * The SQL condition that leaves the summary rows out of a read of the payment
 * rows.
 *
 * A summary is not a tender, so no reader of the money of a tender may count
 * it. The readers of the money of a SALE still count it: the row settles the
 * invoice of the layaway, and the balance that is still due on that invoice is
 * zero because the layaway was paid in full.
 */
export function notLayawaySummaryRow(): SQL {
  return sql`(${payments.reference} IS NULL OR left(${payments.reference}, ${prefixLength}) <> ${LAYAWAY_SUMMARY_REFERENCE_PREFIX} OR ${payments.receivedBy} IS NOT NULL)`
}

/**
 * The SQL condition that keeps ONLY the summary rows of a read of the payment
 * rows.
 */
export function layawaySummaryRow(): SQL {
  return sql`left(${payments.reference}, ${prefixLength}) = ${LAYAWAY_SUMMARY_REFERENCE_PREFIX} AND ${payments.receivedBy} IS NULL`
}

/** One tender of a layaway: the method of a receipt and the amount it carried. */
export interface LayawayReceiptTender {
  method: PaymentMethod
  amount: string
}

/** One receipt of a layaway, as the readers of the money see it. */
export interface LayawayReceiptRow {
  paymentMethod: PaymentMethod
  amount: string
}

/**
 * The tenders of the receipts of a layaway, in the order of the receipts.
 *
 * The receipts are read in the order they were taken (`createdAt`, then the
 * id), so the first receipt of a tie is the one that decides (R08).
 */
export function summariseLayawayReceipts(
  receipts: readonly LayawayReceiptRow[],
  currency: string,
): { tenders: LayawayReceiptTender[]; method: PaymentMethod } {
  const byMethod = new Map<PaymentMethod, string>()
  const order: PaymentMethod[] = []

  for (const receipt of receipts) {
    const amount = moneyText(receipt.amount, currency)
    if (compareMoney(amount, '0', currency) <= 0) continue
    if (!byMethod.has(receipt.paymentMethod)) {
      byMethod.set(receipt.paymentMethod, amount)
      order.push(receipt.paymentMethod)
    } else {
      byMethod.set(
        receipt.paymentMethod,
        sumMoney([byMethod.get(receipt.paymentMethod)!, amount], currency),
      )
    }
  }

  const tenders: LayawayReceiptTender[] = order.map((method) => ({
    method,
    amount: byMethod.get(method)!,
  }))

  if (tenders.length === 0) {
    return { tenders, method: 'cash' }
  }
  if (tenders.length === 1) {
    return { tenders, method: tenders[0].method }
  }

  // Several methods: the method of the largest receipt wins, and a tie is
  // broken by the first receipt that carries it (R08).
  let winner = tenders[0]
  for (const tender of tenders) {
    if (compareMoney(tender.amount, winner.amount, currency) > 0) {
      winner = tender
    }
  }

  return { tenders, method: winner.method }
}

/** The summary of the layaway, as the completion writes it. */
export interface LayawaySummaryOrigin {
  /** The contract the summary stands for. */
  layawayId: string
  layawayNo: string
  /** The receipts the summary stands for. */
  tenders: LayawayReceiptTender[]
}

/**
 * The summary rows a reader met, with the sale they belong to.
 *
 * The reader hands the rows it read; the reader of the module answers the
 * tenders each of them stands for.
 */
export interface LayawaySummaryRowInput {
  /** The sale the summary belongs to. */
  saleId: string
  /** The reference of the summary row. */
  reference: string | null
  /** The customer of the sale, when the reader knows it. */
  customerId?: string | null
  /** The total of the sale, when the reader knows it. */
  saleTotal?: string | null
}

/** A summary row, with the context a reader of the money needs. */
export interface LayawaySummaryContextRow extends LayawaySummaryRowInput {
  /** The day of the sale the summary belongs to. */
  date: string
  /** The branch the summary was taken in. */
  branchId: string | null
}

/**
 * The filters of a reader that meets the summaries of a period.
 */
export interface LayawaySummaryFilters {
  /** The first day of the period. */
  fromDate?: string
  /** The last day of the period. */
  toDate?: string
  /** The branch the summaries are filtered on. */
  branchId?: string | null
  /** The branch the filter names: the branch of the payment row or the branch of the sale. */
  branchOn?: 'payment' | 'sale'
  /**
   * The instants and the day of a sale the caller already cut its period
   * with (the zone of the tenant). When given, they win over the days above,
   * so the summaries fall on the same days as the tenders of the caller.
   */
  period?: { from: Date | null; to: Date | null; day: SQL }
}

/**
 * The summary rows of a period, with the context the readers of the money
 * need.
 *
 * The filters of the caller are the ones of the reader: the same tenant, the
 * same days, the same branch and the same rules about the void sales and the
 * returns. The extra conditions of the caller are added to the read, so every
 * reader keeps its own rules.
 */
export async function readLayawaySummaryRows(
  db: DbLike,
  tenantId: string,
  filters: LayawaySummaryFilters,
  extra: Array<SQL | undefined> = [],
): Promise<LayawaySummaryContextRow[]> {
  const branchColumn = filters.branchOn === 'sale' ? sales.branchId : payments.branchId
  const extraConditions = extra.filter((condition): condition is SQL => condition !== undefined)

  const rows = await db
    .select({
      saleId: payments.saleId,
      reference: payments.reference,
      customerId: sales.customerId,
      saleTotal: sales.total,
      date: (filters.period?.day ?? sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`) as SQL<string>,
      branchId: payments.branchId,
    })
    .from(payments)
    .innerJoin(sales, and(eq(payments.saleId, sales.id), eq(sales.tenantId, tenantId)))
    .where(
      and(
        eq(payments.tenantId, tenantId),
        // Only the summaries: the rows that stand for the receipts.
        layawaySummaryRow(),
        // A voided receipt is not money that came in.
        sql`${payments.voidedAt} IS NULL`,
        ...(filters.period
          ? [
              filters.period.from ? gte(sales.createdAt, filters.period.from) : undefined,
              filters.period.to ? lte(sales.createdAt, filters.period.to) : undefined,
            ]
          : [
              filters.fromDate ? gte(sales.createdAt, new Date(filters.fromDate)) : undefined,
              filters.toDate ? lte(sales.createdAt, new Date(filters.toDate + 'T23:59:59')) : undefined,
            ]),
        filters.branchId ? eq(branchColumn, filters.branchId) : undefined,
        ...extraConditions,
      ),
    )

  return rows as LayawaySummaryContextRow[]
}

/** One receipt of a layaway, with the identity it carries. */
export interface LayawayReceiptDetail {
  /** The id of the receipt. */
  id: string
  /** The method the money of the receipt came in with. */
  paymentMethod: PaymentMethod
  /** The amount the receipt carried. */
  amount: string
  /** The moment the receipt was taken. */
  createdAt: Date | null
}

/** The receipts a summary stands for, and the contract they belong to. */
export interface LayawaySummaryReceipts {
  /** The contract the summary stands for. */
  layawayId: string
  layawayNo: string
  /** The receipts of the contract, in the order they were taken. */
  receipts: LayawayReceiptDetail[]
}

/**
 * The sales that carry a summary of a layaway, grouped by the contract the
 * summary names.
 *
 * A summary stands for ONE contract and ONE invoice: when two invoices of the
 * same company carry the summary of the same layaway, the summary proves
 * nothing (the reader cannot tell which invoice the instalments belong to),
 * so no reader may substitute the receipts for it.
 */
async function readSummarySalesByLayawayNo(
  db: DbLike,
  tenantId: string,
): Promise<Map<string, Set<string>>> {
  const rows = await db
    .select({ saleId: payments.saleId, reference: payments.reference })
    .from(payments)
    .innerJoin(sales, and(eq(payments.saleId, sales.id), eq(sales.tenantId, tenantId)))
    .where(
      and(
        eq(payments.tenantId, tenantId),
        layawaySummaryRow(),
        // A voided invoice is not an invoice any more: the summary of a voided
        // invoice proves nothing.
        sql`${sales.status} != 'void'`,
      ),
    )

  const salesByLayawayNo = new Map<string, Set<string>>()
  for (const row of rows) {
    const layawayNo = layawayNoOfSummaryReference(row.reference)
    if (!layawayNo) continue
    const set = salesByLayawayNo.get(layawayNo) ?? new Set<string>()
    set.add(row.saleId)
    salesByLayawayNo.set(layawayNo, set)
  }
  return salesByLayawayNo
}

/**
 * The receipts the summaries of the rows stand for, keyed by the sale.
 *
 * A summary is only trusted when the contract it names proves it: the layaway
 * exists in the tenant, it is completed, it belongs to the same customer as
 * the sale, its total is the total of the sale, its receipts add up to the
 * amount that was paid, and exactly ONE invoice of the company carries the
 * summary of that contract. A row that cannot be proven is not a summary of
 * anything: it stands for no tender at all.
 */
export async function readLayawaySummaryReceipts(
  db: DbLike,
  tenantId: string,
  rows: readonly LayawaySummaryRowInput[],
  currency: string,
): Promise<Map<string, LayawaySummaryReceipts>> {
  const receiptsBySaleId = new Map<string, LayawaySummaryReceipts>()
  if (rows.length === 0) return receiptsBySaleId

  const layawayNos: string[] = []
  for (const row of rows) {
    const layawayNo = layawayNoOfSummaryReference(row.reference)
    if (layawayNo && !layawayNos.includes(layawayNo)) layawayNos.push(layawayNo)
  }
  if (layawayNos.length === 0) return receiptsBySaleId

  const contracts = await db
    .select()
    .from(layaways)
    .where(and(eq(layaways.tenantId, tenantId), inArray(layaways.layawayNo, layawayNos)))

  const contractByLayawayNo = new Map<string, typeof layaways.$inferSelect>()
  for (const contract of contracts) {
    contractByLayawayNo.set(contract.layawayNo, contract)
  }

  const receipts = await db
    .select({
      id: layawayPayments.id,
      layawayId: layawayPayments.layawayId,
      paymentMethod: layawayPayments.paymentMethod,
      amount: layawayPayments.amount,
      createdAt: layawayPayments.createdAt,
    })
    .from(layawayPayments)
    .where(
      and(
        eq(layawayPayments.tenantId, tenantId),
        inArray(
          layawayPayments.layawayId,
          contracts.map((contract: { id: string }) => contract.id),
        ),
      ),
    )
    .orderBy(layawayPayments.createdAt, layawayPayments.id)

  const receiptsByLayawayId = new Map<string, LayawayReceiptDetail[]>()
  for (const receipt of receipts) {
    const list = receiptsByLayawayId.get(receipt.layawayId) ?? []
    list.push({
      id: receipt.id,
      paymentMethod: receipt.paymentMethod,
      amount: receipt.amount,
      createdAt: receipt.createdAt,
    })
    receiptsByLayawayId.set(receipt.layawayId, list)
  }

  // The invoices that carry a summary of a contract: exactly one, or the
  // summary proves nothing.
  const salesByLayawayNo = await readSummarySalesByLayawayNo(db, tenantId)

  for (const row of rows) {
    const layawayNo = layawayNoOfSummaryReference(row.reference)
    if (!layawayNo) continue

    const contract = contractByLayawayNo.get(layawayNo)
    if (!contract) continue
    if (contract.status !== 'completed') continue
    if (row.customerId && contract.customerId !== row.customerId) continue
    if (row.saleTotal && compareMoney(contract.total, row.saleTotal, currency) !== 0) continue

    const carryingSales = salesByLayawayNo.get(layawayNo)
    if (!carryingSales || carryingSales.size !== 1) continue

    const contractReceipts = receiptsByLayawayId.get(contract.id) ?? []
    const receiptsTotal = sumMoney(
      contractReceipts.map((receipt) => moneyText(receipt.amount, currency)),
      currency,
    )
    if (compareMoney(receiptsTotal, moneyText(contract.paidAmount, currency), currency) !== 0) {
      continue
    }

    receiptsBySaleId.set(row.saleId, {
      layawayId: contract.id,
      layawayNo: contract.layawayNo,
      receipts: contractReceipts,
    })
  }

  return receiptsBySaleId
}

/**
 * The tenders the summaries of the rows stand for, keyed by the sale.
 */
export async function readLayawaySummaryTenders(
  db: DbLike,
  tenantId: string,
  rows: readonly LayawaySummaryRowInput[],
  currency: string,
): Promise<Map<string, LayawayReceiptTender[]>> {
  const tendersBySaleId = new Map<string, LayawayReceiptTender[]>()
  const receiptsBySaleId = await readLayawaySummaryReceipts(db, tenantId, rows, currency)

  for (const [saleId, receipts] of receiptsBySaleId) {
    const { tenders } = summariseLayawayReceipts(
      receipts.receipts.map((receipt) => ({
        paymentMethod: receipt.paymentMethod,
        amount: receipt.amount,
      })),
      currency,
    )
    if (tenders.length === 0) continue
    tendersBySaleId.set(saleId, tenders)
  }

  return tendersBySaleId
}

/**
 * The origin of a summary: the contract it stands for and the tenders of its
 * receipts. It is the reading of ONE summary, for the caller that already
 * knows the sale.
 */
export async function readLayawaySummaryOrigin(
  db: DbLike,
  tenantId: string,
  row: LayawaySummaryRowInput,
  currency: string,
): Promise<LayawaySummaryOrigin | null> {
  const tenders = await readLayawaySummaryTenders(db, tenantId, [row], currency)
  const found = tenders.get(row.saleId)
  if (!found) return null

  const layawayNo = layawayNoOfSummaryReference(row.reference)
  if (!layawayNo) return null

  const [contract] = await db
    .select()
    .from(layaways)
    .where(and(eq(layaways.tenantId, tenantId), eq(layaways.layawayNo, layawayNo)))
    .limit(1)
  if (!contract) return null

  return { layawayId: contract.id, layawayNo: contract.layawayNo, tenders: found }
}

/** One payment row of a sale, as the money of a tender reads it. */
export interface SaleTenderRow {
  method: string
  amount: string
  /** The part of the receipt that settled the invoice. */
  appliedAmount?: string | null
  /** The moment the receipt was voided, when it was. */
  voidedAt?: Date | string | null
  /** The reference of the receipt, when the reader knows it. */
  reference?: string | null
  /** The person who received the money, when the reader knows it. */
  receivedBy?: string | null
}

/** The result of the substitution of a summary by the receipts it stands for. */
export interface LayawayTenderSubstitution {
  /** The rows the money of the sale is read from. */
  rows: Array<{
    method: string
    amount: string
    appliedAmount?: string | null
    voidedAt?: Date | string | null
  }>
  /** The receipts the summary stands for. */
  receipts: LayawayReceiptDetail[]
  /** Whether the sale carries a summary of a layaway at all. */
  isLayawaySale: boolean
  /**
   * Whether the summary could not be proven.
   *
   * A summary that cannot be proven is not a tender: the sale carries no
   * money tender at all, so no money is paid back on it (a return of such a
   * sale goes to the store credit of the customer, and never to a drawer).
   */
  unverified: boolean
}

/**
 * The tenders of a sale, with the summary of a layaway replaced by the
 * instalments it stands for.
 *
 * The summary of a layaway is NOT a tender: the money of the layaway came in
 * through its instalments, and the completion took no money at all. A reader
 * of the money of a tender therefore reads the instalments instead of the
 * summary, so the money of a layaway is capped by the tenders that really
 * brought it in.
 *
 * When the summary cannot be proven (the contract is gone, the customer or
 * the total do not match, or a second invoice carries the same summary), the
 * summary is left out of the tenders AND the sale is marked unverified: no
 * money may be paid back on a sale whose tenders are unknown, and the header
 * of the sale may not be used as a tender either.
 */
export async function substituteLayawayTenders(
  db: DbLike,
  tenantId: string,
  sale: { id: string; customerId?: string | null; total?: string | null },
  rows: readonly SaleTenderRow[],
  currency: string,
): Promise<LayawayTenderSubstitution> {
  const plainRows = rows.map((row) => ({
    method: row.method,
    amount: row.amount,
    appliedAmount: row.appliedAmount ?? null,
    voidedAt: row.voidedAt ?? null,
  }))

  const summaryIndexes: number[] = []
  for (const [index, row] of rows.entries()) {
    if (isLayawaySummaryRow(row)) summaryIndexes.push(index)
  }

  if (summaryIndexes.length === 0) {
    return { rows: plainRows, receipts: [], isLayawaySale: false, unverified: false }
  }

  // More than one summary on the sale: nothing of it can be proven.
  if (summaryIndexes.length > 1) {
    return {
      rows: plainRows.filter((_row, index) => !summaryIndexes.includes(index)),
      receipts: [],
      isLayawaySale: true,
      unverified: true,
    }
  }

  const summaryIndex = summaryIndexes[0]
  const summaryRow = rows[summaryIndex]

  const receiptsBySaleId = await readLayawaySummaryReceipts(
    db,
    tenantId,
    [
      {
        saleId: sale.id,
        reference: summaryRow.reference ?? null,
        customerId: sale.customerId ?? null,
        saleTotal: sale.total ?? null,
      },
    ],
    currency,
  )
  const found = receiptsBySaleId.get(sale.id)

  if (!found) {
    return {
      rows: plainRows.filter((_row, index) => index !== summaryIndex),
      receipts: [],
      isLayawaySale: true,
      unverified: true,
    }
  }

  const instalments = found.receipts.map((receipt) => ({
    method: receipt.paymentMethod as string,
    amount: moneyText(receipt.amount, currency),
    appliedAmount: moneyText(receipt.amount, currency),
    voidedAt: null,
  }))

  const substituted = [
    ...plainRows.slice(0, summaryIndex),
    ...instalments,
    ...plainRows.slice(summaryIndex + 1),
  ]

  return {
    rows: substituted,
    receipts: found.receipts,
    isLayawaySale: true,
    unverified: false,
  }
}
