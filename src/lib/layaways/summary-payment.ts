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

import { and, eq, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import { layawayPayments, layaways, payments, sales, type PaymentMethod } from '@/lib/db/schema'
import { compareMoney, roundMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import {
  isLayawaySummaryReference,
  isLayawaySummaryRow,
  layawayNoOfSummaryReference,
  layawaySummaryReference,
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
 * The reference of the summary row of the OLD completion.
 *
 * Before the marker was reserved, the completion wrote the summary of a
 * layaway as a free text: `Layaway payments from LAY-000001`. The row was
 * written with the method of the cash and with the receiver of the cashier
 * who completed the contract, so it looked like an ordinary receipt of cash.
 *
 * A return of such an invoice would pay the money of the customer back in
 * cash, even when the instalments were paid with a card. The reader of the
 * money of a sale therefore recognises this reference too, and proves it
 * against the contract it names, exactly like the new marker (fix round 3,
 * P1-c).
 */
export const LAYAWAY_LEGACY_REFERENCE_PREFIX = 'Layaway payments from '

/** The reference of the summary row of the old completion. */
export function legacyLayawaySummaryReference(layawayNo: string): string {
  return `${LAYAWAY_LEGACY_REFERENCE_PREFIX}${layawayNo}`
}

/**
 * The number of the layaway the old free text names, when it names one.
 */
export function legacyLayawayNoOfReference(reference: string | null | undefined): string | null {
  if (typeof reference !== 'string') return null
  if (!reference.startsWith(LAYAWAY_LEGACY_REFERENCE_PREFIX)) return null
  const layawayNo = reference.slice(LAYAWAY_LEGACY_REFERENCE_PREFIX.length).trim()
  return layawayNo.length > 0 ? layawayNo : null
}

/** The kind of the link a payment row carries to a layaway. */
export type LayawayLinkKind = 'marker' | 'legacy'

/** A link from a payment row to the layaway it stands for. */
export interface LayawayLink {
  /** Whether the link is the new marker or the old free text. */
  kind: LayawayLinkKind
  /** The contract the link names. */
  layawayNo: string
}

/**
 * The link a payment row carries, when it carries one.
 *
 * The row of the new marker is recognised by its reference AND by the
 * receiver it does not have: a receipt of a cashier that carries the very
 * same words is a real receipt and never a summary. The row of the old
 * completion carried the receiver of the cashier, so it is recognised by its
 * free text alone.
 *
 * A row that carries the RESERVED reference of the summary but names no
 * contract is a broken summary row, and it is a link that proves nothing
 * (fix round 4, P1-c): it is never an ordinary receipt. The reference of
 * the summary is reserved, so no cashier can write one, and a row that
 * carries it without a number says that the money of a layaway cannot be
 * found.
 */
export function layawayLinkOfRow(row: {
  reference?: string | null
  receivedBy?: string | null
}): LayawayLink | null {
  if (isLayawaySummaryRow(row)) {
    const layawayNo = layawayNoOfSummaryReference(row.reference ?? null)
    if (layawayNo) return { kind: 'marker', layawayNo }
    // The marker without a contract: the row proves nothing.
    return { kind: 'marker', layawayNo: '' }
  }
  if (isLayawaySummaryReference(row.reference ?? null)) {
    // The reserved reference without a contract: the row proves nothing, and
    // it is never an ordinary receipt. A receipt of a cashier that names a
    // contract is a real receipt, and the rule of the round before holds.
    if (!layawayNoOfSummaryReference(row.reference ?? null)) {
      return { kind: 'marker', layawayNo: '' }
    }
  }
  const legacyNo = legacyLayawayNoOfReference(row.reference ?? null)
  if (legacyNo) return { kind: 'legacy', layawayNo: legacyNo }
  return null
}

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

  // Several methods: the method of the header is the method of the LARGEST
  // SINGLE RECEIPT, and a tie is broken by the first receipt that carries it
  // (R08). The sum of a method is never the method of the header: three
  // thousand in cash and five thousand on a card make the invoice a card
  // invoice, even though the cash adds up to six thousand over two
  // instalments.
  let winnerMethod: PaymentMethod = tenders[0].method
  let winnerAmount = roundMoney('0', currency)
  for (const receipt of receipts) {
    const amount = moneyText(receipt.amount, currency)
    if (compareMoney(amount, '0', currency) <= 0) continue
    if (compareMoney(amount, winnerAmount, currency) > 0) {
      winnerAmount = amount
      winnerMethod = receipt.paymentMethod
    }
  }

  return { tenders, method: winnerMethod }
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
  /**
   * The amount the summary row carries, when the reader knows it.
   *
   * The summary stands for the money that was paid: a row that carries
   * another amount proves nothing.
   */
  summaryAmount?: string | null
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
  period?: { from: Date | null; until: Date | null; day: SQL }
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
      // The amount the summary carries: the money the instalments brought in.
      summaryAmount: payments.amount,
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
              filters.period.until ? lt(sales.createdAt, filters.period.until) : undefined,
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
 * The rows of a company that carry a link to a layaway, grouped by the
 * contract the link names.
 *
 * A link stands for ONE contract and ONE invoice: when two rows of the same
 * company carry a link to the same layaway (two summary rows on one invoice,
 * or the link of one contract on two invoices), the link proves nothing (the
 * reader cannot tell which invoice the instalments belong to), so no reader
 * may substitute the receipts for it.
 */
interface LayawayLinkRow {
  /** The number of the rows that carry a link to the contract. */
  rowCount: number
  /** The invoice that carries the link, when there is exactly one row. */
  saleId: string | null
  /** The kind of the link of that row. */
  kind: LayawayLinkKind | null
}

async function readLayawayLinkRows(
  db: DbLike,
  tenantId: string,
  layawayNos: readonly string[],
): Promise<Map<string, LayawayLinkRow>> {
  const linksByLayawayNo = new Map<string, LayawayLinkRow>()
  if (layawayNos.length === 0) return linksByLayawayNo

  // The links are found by their reference: the marker of the new completion
  // and the free text of the old one. Nothing else is read.
  const referenceFilters: SQL[] = [
    inArray(payments.reference, layawayNos.map(layawaySummaryReference)),
    inArray(payments.reference, layawayNos.map(legacyLayawaySummaryReference)),
  ]

  const rows = await db
    .select({
      saleId: payments.saleId,
      reference: payments.reference,
      receivedBy: payments.receivedBy,
    })
    .from(payments)
    .innerJoin(sales, and(eq(payments.saleId, sales.id), eq(sales.tenantId, tenantId)))
    .where(
      and(
        eq(payments.tenantId, tenantId),
        // A voided receipt is not a link, and a voided invoice is not an
        // invoice any more: the link of a voided invoice proves nothing.
        sql`${payments.voidedAt} IS NULL`,
        sql`${sales.status} != 'void'`,
        or(...referenceFilters),
      ),
    )

  for (const row of rows) {
    const link = layawayLinkOfRow(row)
    if (!link) continue
    const entry = linksByLayawayNo.get(link.layawayNo) ?? {
      rowCount: 0,
      saleId: null,
      kind: null,
    }
    entry.rowCount += 1
    entry.saleId = row.saleId
    entry.kind = link.kind
    linksByLayawayNo.set(link.layawayNo, entry)
  }
  return linksByLayawayNo
}

/**
 * A link from a payment row to a layaway, with the invoice it belongs to.
 */
export interface LayawayLinkInput {
  /** Whether the link is the new marker or the old free text. */
  kind: LayawayLinkKind
  /** The contract the link names. */
  layawayNo: string
  /** The invoice the link belongs to. */
  saleId: string
  /** The customer of the invoice, when the reader knows it. */
  customerId?: string | null
  /** The total of the invoice, when the reader knows it. */
  saleTotal?: string | null
  /** The amount the link row carries, when the reader knows it. */
  linkAmount?: string | null
}

/** What the proof of a link says. */
export interface LayawayLinkProof {
  /** The contract the link names, when it exists. */
  layawayId: string | null
  /** Whether the link proves the receipts of its contract. */
  proven: boolean
  /** The receipts the link stands for. */
  receipts: LayawayReceiptDetail[]
}

/**
 * The proof of the links of a reader: the receipts a link stands for, when
 * the link can be proven.
 *
 * A link is proven when the contract it names exists in the tenant, is
 * completed, belongs to the same customer as the invoice, carries the same
 * total, carries the same amount that was paid, and exactly ONE row of the
 * company links to it (fix round 3, P1-c and P2-1). A link that cannot be
 * proven stands for no tender at all.
 */
async function proveLayawayLinks(
  db: DbLike,
  tenantId: string,
  links: readonly LayawayLinkInput[],
  currency: string,
): Promise<Map<string, LayawayLinkProof>> {
  const proofs = new Map<string, LayawayLinkProof>()
  const layawayNos: string[] = []
  for (const link of links) {
    if (!layawayNos.includes(link.layawayNo)) layawayNos.push(link.layawayNo)
  }
  if (layawayNos.length === 0) return proofs

  const contracts = await db
    .select()
    .from(layaways)
    .where(and(eq(layaways.tenantId, tenantId), inArray(layaways.layawayNo, layawayNos)))

  const contractByLayawayNo = new Map<string, typeof layaways.$inferSelect>()
  for (const contract of contracts) {
    contractByLayawayNo.set(contract.layawayNo, contract)
  }

  const contractIds = contracts.map((contract: { id: string }) => contract.id)
  const receipts = contractIds.length > 0
    ? await db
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
            inArray(layawayPayments.layawayId, contractIds),
          ),
        )
        .orderBy(layawayPayments.createdAt, layawayPayments.id)
    : []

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

  const linkRows = await readLayawayLinkRows(db, tenantId, layawayNos)

  for (const link of links) {
    const contract = contractByLayawayNo.get(link.layawayNo)
    const unproven: LayawayLinkProof = {
      layawayId: contract?.id ?? null,
      proven: false,
      receipts: [],
    }

    if (!contract) {
      proofs.set(link.saleId, unproven)
      continue
    }
    if (contract.status !== 'completed') {
      proofs.set(link.saleId, unproven)
      continue
    }

    // The link stands for ONE invoice of the company: two rows that link to
    // the same contract prove nothing.
    const linkRow = linkRows.get(link.layawayNo)
    if (
      !linkRow ||
      linkRow.rowCount !== 1 ||
      linkRow.saleId !== link.saleId ||
      linkRow.kind !== link.kind
    ) {
      proofs.set(link.saleId, unproven)
      continue
    }

    // The customer of the invoice is the customer of the contract.
    if (!contract.customerId || contract.customerId !== link.customerId) {
      proofs.set(link.saleId, unproven)
      continue
    }

    // The total of the invoice is the total of the contract.
    if (link.saleTotal && compareMoney(contract.total, link.saleTotal, currency) !== 0) {
      proofs.set(link.saleId, unproven)
      continue
    }

    const paidText = moneyText(contract.paidAmount, currency)

    // The amount the link row carries is the money that was paid.
    if (link.linkAmount && compareMoney(link.linkAmount, paidText, currency) !== 0) {
      proofs.set(link.saleId, unproven)
      continue
    }

    // The receipts of the contract add up to the money that was paid.
    const contractReceipts = receiptsByLayawayId.get(contract.id) ?? []
    const receiptsTotal = sumMoney(
      contractReceipts.map((receipt) => moneyText(receipt.amount, currency)),
      currency,
    )
    if (compareMoney(receiptsTotal, paidText, currency) !== 0) {
      proofs.set(link.saleId, unproven)
      continue
    }

    proofs.set(link.saleId, {
      layawayId: contract.id,
      proven: true,
      receipts: contractReceipts,
    })
  }

  return proofs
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

  // The links of the rows, with the invoice they belong to. An invoice that
  // carries two links proves nothing: the reader cannot tell which one of
  // them stands for the instalments (fix round 3, P2-1).
  const links: LayawayLinkInput[] = []
  const linkCountBySaleId = new Map<string, number>()
  for (const row of rows) {
    const layawayNo = layawayNoOfSummaryReference(row.reference)
    if (!layawayNo) continue
    linkCountBySaleId.set(row.saleId, (linkCountBySaleId.get(row.saleId) ?? 0) + 1)
    links.push({
      kind: 'marker',
      layawayNo,
      saleId: row.saleId,
      customerId: row.customerId ?? null,
      saleTotal: row.saleTotal ?? null,
      linkAmount: row.summaryAmount ?? null,
    })
  }
  if (links.length === 0) return receiptsBySaleId

  const proofs = await proveLayawayLinks(db, tenantId, links, currency)

  for (const link of links) {
    if ((linkCountBySaleId.get(link.saleId) ?? 0) !== 1) continue
    const proof = proofs.get(link.saleId)
    if (!proof || !proof.proven || !proof.layawayId) continue

    receiptsBySaleId.set(link.saleId, {
      layawayId: proof.layawayId,
      layawayNo: link.layawayNo,
      receipts: proof.receipts,
    })
  }

  return receiptsBySaleId
}

/**
 * The rows of a reader, ONE row per invoice.
 *
 * Two rows of the same invoice stand for the same money, so the money of an
 * invoice is added once, by the first row that names it (fix round 3,
 * P2-1).
 */
export function oneSummaryRowPerSale<T extends { saleId: string }>(
  rows: readonly T[],
): T[] {
  const seen = new Set<string>()
  const unique: T[] = []
  for (const row of rows) {
    if (seen.has(row.saleId)) continue
    seen.add(row.saleId)
    unique.push(row)
  }
  return unique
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

  // The links of the rows: the marker of the new completion and the free text
  // of the old one. Both stand for the instalments of a contract, and both
  // are proved the same way (fix round 3, P1-c).
  const linkIndexes: number[] = []
  const links: LayawayLinkInput[] = []
  for (const [index, row] of rows.entries()) {
    const link = layawayLinkOfRow(row)
    if (!link) continue
    linkIndexes.push(index)
    links.push({
      kind: link.kind,
      layawayNo: link.layawayNo,
      saleId: sale.id,
      customerId: sale.customerId ?? null,
      saleTotal: sale.total ?? null,
      linkAmount: moneyText(row.amount, currency),
    })
  }

  if (linkIndexes.length === 0) {
    return { rows: plainRows, receipts: [], isLayawaySale: false, unverified: false }
  }

  // More than one link on the sale: nothing of it can be proven.
  if (linkIndexes.length > 1) {
    return {
      // The tenders of the sale are unknown, so no money is paid back on it:
      // not the money of the links, and not the money of an ordinary
      // receipt that sits beside them (fix round 4, P1-c).
      rows: [],
      receipts: [],
      isLayawaySale: true,
      unverified: true,
    }
  }

  const linkIndex = linkIndexes[0]
  const proofs = await proveLayawayLinks(db, tenantId, links, currency)
  const proof = proofs.get(sale.id)

  if (!proof || !proof.proven) {
    // The link could not be proven: it stands for no tender at all, and the
    // header of the sale may not stand in for it either. The tenders of the
    // sale are unknown as a whole, so no money is paid back on it: not the
    // money of the link, and not the money of an ordinary receipt that sits
    // beside it (fix round 4, P1-c).
    return {
      rows: [],
      receipts: [],
      isLayawaySale: true,
      unverified: true,
    }
  }

  const instalments = proof.receipts.map((receipt) => ({
    method: receipt.paymentMethod as string,
    amount: moneyText(receipt.amount, currency),
    appliedAmount: moneyText(receipt.amount, currency),
    voidedAt: null,
  }))

  const substituted = [
    ...plainRows.slice(0, linkIndex),
    ...instalments,
    ...plainRows.slice(linkIndex + 1),
  ]

  return {
    rows: substituted,
    receipts: proof.receipts,
    isLayawaySale: true,
    unverified: false,
  }
}
