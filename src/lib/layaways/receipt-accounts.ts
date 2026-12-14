/**
 * The accounts the receipts of a layaway credited (station layaway cash, R07).
 *
 * The money of a layaway enters the store through its instalments, and every
 * instalment credited the account of the advance that was configured when it
 * was collected. The setting may change between the instalment and the
 * completion or the forfeiture, so the accounts that carry the money of a
 * layaway are the ones the ledger recorded and never the default of today.
 *
 * Two routes read them: the completion settles the sale of the layaway
 * against them, and the forfeiture debits the forfeited part from them. The
 * read lives here, once, so the two routes cannot drift apart.
 */

import { and, asc, eq } from 'drizzle-orm'
import { glEntries, layawayPayments } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { addMoney, compareMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

/**
 * One account the receipts of a layaway credited, and what it carries.
 *
 * The amount is decimal text at the decimals of the currency of the tenant.
 */
export interface LayawayReceiptCredit {
  accountId: string
  amount: string
}

/**
 * The accounts the receipts of a layaway credited, and what each of them
 * carries, in the order the money arrived.
 *
 * The order is the order of the receipts: the accounts come out in the order
 * the receipts credited them, so a share that is a tie is given to the
 * account of the earlier receipt.
 *
 * @param tx The handle of the caller (a transaction).
 * @param tenantId The company of the layaway.
 * @param layawayId The layaway whose receipts are read.
 * @param currency The currency of the tenant: it decides the decimals every
 *   amount is read at.
 */
export async function readLayawayReceiptCredits(
  tx: Pick<TenantDb, 'select'>,
  tenantId: string,
  layawayId: string,
  currency: string,
): Promise<LayawayReceiptCredit[]> {
  // The receipts of the layaway, in the order the customer paid them.
  const receipts = await tx
    .select({ id: layawayPayments.id, amount: layawayPayments.amount })
    .from(layawayPayments)
    .where(and(
      eq(layawayPayments.tenantId, tenantId),
      eq(layawayPayments.layawayId, layawayId),
    ))
    .orderBy(asc(layawayPayments.createdAt), asc(layawayPayments.id))

  // The credits the ledger wrote for those receipts, in the order it wrote
  // them: every receipt posts one credit to the account of the advance.
  const creditRows = await tx
    .select({ id: glEntries.id, accountId: glEntries.accountId, credit: glEntries.credit })
    .from(glEntries)
    .where(and(
      eq(glEntries.tenantId, tenantId),
      eq(glEntries.voucherType, 'layaway_payment'),
      eq(glEntries.voucherId, layawayId),
    ))
    .orderBy(asc(glEntries.createdAt), asc(glEntries.id))

  // A receipt that was never posted has no credit: the ledger keeps no row
  // for it. The credits that carry money are matched to the receipts by their
  // amount, in the order of the receipts, so the accounts come out in the
  // order the money arrived.
  const credits = creditRows
    .map((row) => ({ ...row, amount: moneyText(row.credit, currency) }))
    .filter((row) => compareMoney(row.amount, '0', currency) > 0)

  const claimed = new Set<string>()
  const order: string[] = []
  const totals = new Map<string, string>()

  const credit = (accountId: string, amount: string): void => {
    const known = totals.get(accountId)
    if (known === undefined) {
      totals.set(accountId, amount)
      order.push(accountId)
      return
    }
    totals.set(accountId, addMoney(known, amount, currency))
  }

  for (const receipt of receipts) {
    const wanted = moneyText(receipt.amount, currency)
    const row = credits.find((candidate) => !claimed.has(candidate.id) && candidate.amount === wanted)
    if (!row) continue
    claimed.add(row.id)
    credit(row.accountId, row.amount)
  }

  // A credit that no receipt claims (a row of an old ledger) keeps its money
  // in the store, so it is kept at the end of the list.
  for (const row of credits) {
    if (claimed.has(row.id)) continue
    credit(row.accountId, row.amount)
  }

  return order.map((accountId) => ({ accountId, amount: totals.get(accountId) ?? '0' }))
}
