/**
 * The credit limit of a customer and the debt it covers (R3).
 *
 * Owner decision A (2026-12-14): a credit limit that is set is a rule, not a
 * figure on a screen. A sale that puts an amount on the account of a customer
 * is refused when the money the customer would owe after it is more than the
 * limit of the customer. A customer with no limit (NULL) is never refused:
 * there is no ceiling to cross.
 *
 * The debt of a customer is the money of every invoice of the customer that
 * is not settled yet: the product reads it with the ONE definition of the
 * money of a sale (`readSalePaymentAllocationsBatch` and `saleOutstanding`),
 * so the limit is checked against the very figure the screen of the invoice
 * and the ledger show.
 *
 * The debt of a customer is a property of the customer and not of a branch: a
 * sale of another branch is part of it, and a payment of another branch
 * settles it. The read therefore lifts the branch scope of the transaction
 * for the time of the read, and it writes nothing.
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`.
 */

import { and, eq, ne } from 'drizzle-orm'
import { sales } from '@/lib/db/schema'
import { addMoney, compareMoney, roundMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { COMPANY_SCOPE, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { readSalePaymentAllocationsBatch, saleOutstanding } from '@/lib/sales/outstanding'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The money a customer still owes, in every branch of the company.
 *
 * This read-only aggregate keeps invoice and allocation rows inside the
 * lifted scope. The caller receives only the sum after the scope is restored.
 *
 * The invoices that were voided and the returns are left out: a voided
 * invoice was never a debt and a return is the opposite of a debt. The
 * returns that took a part of the receivable down are read with the invoices
 * they belong to, the way every other reader of the money of a sale reads
 * them.
 *
 * @param db - The handle of the caller, inside its own transaction
 * @param tenantId - The company of the customer
 * @param customerId - The customer whose debt is read
 * @param currency - The currency of the company
 */
export async function customerUnpaidBalance(
  db: TenantDb,
  tenantId: string,
  customerId: string,
  currency: string,
): Promise<string> {
  const zero = roundMoney('0', currency)

  return withScopeElevated(db as unknown as ScopeElevationClient, async () => {
    const saleRows = await db
      .select({
        id: sales.id,
        total: sales.total,
        paidAmount: sales.paidAmount,
        status: sales.status,
      })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        eq(sales.customerId, customerId),
        eq(sales.isReturn, false),
        ne(sales.status, 'void'),
      ))

    if (saleRows.length === 0) return zero

    const allocations = await readSalePaymentAllocationsBatch(
      COMPANY_SCOPE,
      db,
      tenantId,
      saleRows,
      currency,
    )

    return sumMoney(saleRows.map((row) => {
      const allocationsOfSale = allocations.get(row.id)
      if (!allocationsOfSale) return zero
      return saleOutstanding(
        moneyText(row.total, currency),
        allocationsOfSale,
        currency,
      ).outstanding
    }), currency)
  })
}

/**
 * Whether a sale breaks the credit limit of a customer.
 *
 * The limit is the ceiling of the debt of the customer, and the sale adds its
 * own on-account part to it. A limit that is not set (NULL) never breaks.
 *
 * @param unpaidBalance - The money the customer owes today
 * @param saleOnAccount - The part of the sale that is put on the account
 * @param creditLimit - The limit of the customer, or null when there is none
 * @param currency - The currency of the company
 */
export function breaksCreditLimit(
  unpaidBalance: string,
  saleOnAccount: string,
  creditLimit: string | null | undefined,
  currency: string,
): boolean {
  if (creditLimit === null || creditLimit === undefined) return false
  const projected = addMoney(unpaidBalance, saleOnAccount, currency)
  return compareMoney(projected, creditLimit, currency) > 0
}
