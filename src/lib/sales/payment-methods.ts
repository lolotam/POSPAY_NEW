import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { payments, sales } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { notLegacyHeaderPinRow } from '@/lib/sales/outstanding'
import { paymentRowsInTenderOrder } from '@/lib/sales/payment-order'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { isLayawaySummaryRow, readLayawaySummaryTenders } from '@/lib/layaways/summary-payment'

/**
 * The methods an invoice was really paid with (fix round 2, R20).
 *
 * The header of a sale carries ONE method, so an invoice that was settled with
 * several tenders (3.000 in cash and 2.000 on a card) says only the first one.
 * The list of the sales shows the method of the invoice beside its amount, so
 * the header was lying about the money that came in: the cashier read "cash"
 * for an invoice that was half card.
 *
 * The truth is in the payment rows of the sale: the write path of the sale
 * writes one row per tender, in the order the cashier gave them (station 3.4).
 * This reading answers the DISTINCT methods of those rows, in that order.
 *
 * The rules of the reading:
 *
 * - A receipt that was voided is not money that came in: it is left out.
 * - A receipt that settled nothing of the invoice (its applied part is zero)
 *   is not a method the invoice was paid with: it is left out. A receipt that
 *   was written before the column existed carries no applied part, and it
 *   settled the whole of what it carried: it stays.
 * - The row that pins the money a sale carried on its header before the
 *   tenders existed is not a tender: it is the header of the sale under
 *   another name. It is left out, so an old sale that was paid before the
 *   tenders existed falls back to the method of its header.
 * - A return keeps the method of its header (fix round 1): the caller decides
 *   that, not this reading.
 *
 * The reading is one query for the whole page: a query per row of the list
 * would be an N+1 on every page of the list.
 */
export async function readSalePaymentMethods(
  db: TenantDb,
  tenantId: string,
  saleIds: readonly string[],
): Promise<Map<string, string[]>> {
  const methodsBySaleId = new Map<string, string[]>()
  if (saleIds.length === 0) return methodsBySaleId

  const rows = await db
    .select({
      saleId: payments.saleId,
      method: payments.method,
      reference: payments.reference,
      // The marker of a summary is the reference AND the receiver the row of
      // the system does not have: a receipt of a cashier that carries the very
      // same words is a real receipt (fix round 1, item 6).
      receivedBy: payments.receivedBy,
      // The customer and the total of the sale of the receipt: the proof
      // that the summary really stands for the contract it names (fix round
      // 1, item 6). The sale is read as a part of the row, so the reading of
      // the page stays ONE query of the payments of the page.
      customerId: sql<string | null>`(SELECT ${sales.customerId} FROM ${sales} WHERE ${sales.id} = ${payments.saleId} AND ${sales.tenantId} = ${tenantId})`,
      saleTotal: sql<string | null>`(SELECT ${sales.total} FROM ${sales} WHERE ${sales.id} = ${payments.saleId} AND ${sales.tenantId} = ${tenantId})`,
    })
    .from(payments)
    .where(
      and(
        // The tenant of the read is the tenant of the session: a payment row
        // of another company is never read, whatever the database answers.
        eq(payments.tenantId, tenantId),
        // ONE uuid[] parameter, never one per id (station 1.9c.ii).
        sql`${payments.saleId} = ANY(${sql.param([...saleIds])}::uuid[])`,
        // A voided receipt is not money that came in.
        isNull(payments.voidedAt),
        // A receipt that settled nothing of the invoice is not a method the
        // invoice was paid with. A receipt without an applied part settled
        // everything it carried.
        or(isNull(payments.appliedAmount), sql`${payments.appliedAmount} > 0`),
        // The row that pins the money of the header is not a tender.
        notLegacyHeaderPinRow(),
      ),
    )
    // The order of the tenders is the order the cashier gave them: the
    // shared definition of that order (station 3.4, decision D3) is used
    // here, so the list of the sales and the screen of the invoice read the
    // tenders of a sale in the same order.
    .orderBy(...paymentRowsInTenderOrder)

  // The summary of a layaway is not a tender: the methods of the invoice are
  // the methods of the receipts the summary stands for (R06, R08).
  const summaryRows: Array<{
    saleId: string
    reference: string | null
    customerId: string | null
    saleTotal: string | null
  }> = []

  for (const row of rows) {
    if (isLayawaySummaryRow(row)) {
      summaryRows.push({
        saleId: row.saleId,
        reference: row.reference,
        customerId: row.customerId,
        saleTotal: row.saleTotal,
      })
      continue
    }
    const methods = methodsBySaleId.get(row.saleId)
    if (!methods) {
      methodsBySaleId.set(row.saleId, [row.method])
      continue
    }
    if (!methods.includes(row.method)) methods.push(row.method)
  }

  if (summaryRows.length > 0) {
    const currency = await getTenantCurrency(db, tenantId)
    const tendersBySaleId = await readLayawaySummaryTenders(db, tenantId, summaryRows, currency)
    for (const [saleId, tenders] of tendersBySaleId) {
      const methods: string[] = []
      for (const tender of tenders) {
        if (!methods.includes(tender.method)) methods.push(tender.method)
      }
      if (methods.length > 0) methodsBySaleId.set(saleId, methods)
    }
  }

  return methodsBySaleId
}
