/**
 * The advance accounts the receipts of a layaway credited (station layaway
 * cash, R07).
 *
 * The money of a layaway enters the store through its instalments, and every
 * instalment credited the account of the advance that was configured when it
 * was collected. The setting may change between the instalment and the
 * forfeiture, so the accounts that carry the money of a layaway are the ones
 * the ledger recorded and never the default of today.
 *
 * HOW THE ADVANCE LEGS ARE FOUND
 *
 * The voucher of a receipt of a layaway has two legs (`postLayawayPaymentToGL`
 * in `src/lib/accounting/auto-post.ts`): the DEBIT of the cash or the bank, and
 * the CREDIT of the advance. Only the credit of the advance carries the party
 * of the customer (`partyType = 'customer'`); the cash and the bank legs carry
 * no party at all. The advance legs of a layaway are therefore exactly the rows
 * of the voucher whose party is the customer.
 *
 * A reversal keeps the party of the row it reverses (`reverseGLEntries` in
 * `src/lib/accounting/gl.ts` copies `partyType` and `partyId`), so the reversal
 * of a receipt is a DEBIT on the same account with the same party. The net of
 * an account (its credits minus its debits) is therefore what the layaway
 * really leaves behind, and a reversed receipt shows up as a net that is not
 * the money of the layaway.
 *
 * THE SPLIT IS PER ACCOUNT, NOT PER RECEIPT (accepted deviation)
 *
 * The rows of the ledger carry no reference to the receipt that wrote them, so
 * the money cannot be tied back to the receipt that brought it in: the proof
 * and the forfeit are per account. Linking a ledger row to its receipt is
 * R09/R10.
 */

import { and, asc, eq } from 'drizzle-orm'
import { glEntries } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { addMoney, compareMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

/**
 * One account the receipts of a layaway credited, and what it carries.
 *
 * The amount is decimal text at the decimals of the currency of the tenant.
 */
export interface LayawayAdvanceBalance {
  accountId: string
  amount: string
}

/**
 * What the advance accounts of a layaway carry, and whether they can be
 * trusted.
 */
export interface LayawayAdvanceBalances {
  /** The accounts the receipts credited, in the order the money arrived. */
  accounts: LayawayAdvanceBalance[]
  /**
   * EVERY account the advance legs of the layaway name, in the order of the
   * first leg: the accounts of `accounts` (what they carry) and the accounts
   * whose net is zero or negative (they carry nothing, or they carry less
   * than nothing).
   *
   * A caller that refuses an account which took part in the receipts of the
   * layaway reads this list, and not `accounts`: an account whose net is zero
   * was still credited by a receipt, and an account whose net is negative was
   * credited and then debited.
   */
  advanceAccountIds: string[]
  /** What those accounts carry together. */
  total: string
  /**
   * An account whose net is negative: the money of the layaway was taken out
   * of it (a reversed receipt), so it cannot fund a debit.
   */
  negative: boolean
}

/**
 * The advance accounts of a layaway, and what each of them carries.
 *
 * The net of an account is the sum of its credits minus the sum of its
 * debits, read exactly. An account whose net is zero carries nothing and is
 * dropped; an account whose net is negative is reported through `negative`
 * and is never debited.
 *
 * The accounts come out in the order of their FIRST CREDIT ROW (the order the
 * money arrived), so a share that is a tie goes to the account of the earlier
 * receipt.
 *
 * @param tx The handle of the caller (a transaction).
 * @param tenantId The company of the layaway.
 * @param layawayId The layaway whose receipts are read.
 * @param currency The currency of the tenant: it decides the decimals every
 *   amount is read at.
 */
export async function readLayawayAdvanceBalances(
  tx: Pick<TenantDb, 'select'>,
  tenantId: string,
  layawayId: string,
  currency: string,
): Promise<LayawayAdvanceBalances> {
  // The advance legs of the receipts of the layaway: the rows of the vouchers
  // of the receipts whose party is the customer. The cash and the bank legs
  // carry no party, and the legs of every other voucher carry another party,
  // so this read never sees the money of the drawer.
  const rows = await tx
    .select({
      id: glEntries.id,
      accountId: glEntries.accountId,
      debit: glEntries.debit,
      credit: glEntries.credit,
    })
    .from(glEntries)
    .where(and(
      eq(glEntries.tenantId, tenantId),
      eq(glEntries.voucherType, 'layaway_payment'),
      eq(glEntries.voucherId, layawayId),
      eq(glEntries.partyType, 'customer'),
    ))
    .orderBy(asc(glEntries.createdAt), asc(glEntries.id))

  const order: string[] = []
  const nets = new Map<string, string>()
  const firstCredit = new Map<string, number>()

  rows.forEach((row, index) => {
    const accountId = row.accountId
    const credit = moneyText(row.credit, currency)
    const debit = moneyText(row.debit, currency)
    const net = nets.get(accountId) ?? '0'
    nets.set(accountId, subMoney(addMoney(net, credit, currency), debit, currency))
    if (!order.includes(accountId)) order.push(accountId)
    // The place of an account in the list is the place of its first credit:
    // the order the money arrived in.
    if (compareMoney(credit, '0', currency) > 0 && !firstCredit.has(accountId)) {
      firstCredit.set(accountId, index)
    }
  })

  let negative = false
  const accounts: LayawayAdvanceBalance[] = []
  for (const accountId of order) {
    const amount = nets.get(accountId) ?? '0'
    if (compareMoney(amount, '0', currency) < 0) {
      // The money of the layaway was taken out of this account (a reversed
      // receipt). It cannot fund a debit, and it is a proof that the ledger
      // and the receipts do not agree.
      negative = true
      continue
    }
    if (compareMoney(amount, '0', currency) === 0) continue
    accounts.push({ accountId, amount })
  }

  accounts.sort(
    (left, right) =>
      (firstCredit.get(left.accountId) ?? 0) - (firstCredit.get(right.accountId) ?? 0),
  )

  return {
    accounts,
    advanceAccountIds: order,
    total: sumMoney(accounts.map((account) => account.amount), currency),
    negative,
  }
}
