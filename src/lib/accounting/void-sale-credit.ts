import { and, eq, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import {
  customerCreditTransactions,
  customers,
  journalEntries,
  journalEntryItems,
  paymentEntries,
  paymentEntryReferences,
  sales,
} from '@/lib/db/schema'
import { absMoney, addMoney, compareMoney, subMoney } from '@/lib/money'
import { assertRowInScope, type BranchScope } from '@/lib/branches/scope'

export class SpentOverpaymentError extends Error {
  constructor() {
    super('Cannot void the sale because the customer has already spent part of the credited overpayment.')
  }
}

/** The invoice still has an active allocation of a submitted accounting entry. */
export class SaleHasAccountingAllocationsError extends Error {
  constructor() {
    super('This sale has active accounting allocations and cannot be voided. The accountant must release the allocation first.')
  }
}

/**
 * Refuse the void while a submitted payment entry or journal entry still
 * allocates a positive stored amount to the sale.
 *
 * The active-source rules mirror src/lib/sales/outstanding.ts. The check is a
 * single read-only EXISTS query: it takes no row lock, no branch elevation,
 * sums nothing and rounds nothing, so even a stored 0.001 counts when the
 * display currency has two decimals. Draft and cancelled sources do not
 * count, and direct payment tenders are not accounting allocations.
 */
export async function assertNoActiveAccountingAllocations(
  tx: Pick<TenantDb, 'execute'>,
  sale: Pick<typeof sales.$inferSelect, 'id' | 'tenantId'>,
): Promise<void> {
  const result = await tx.execute(sql`
    SELECT (
      EXISTS (
        SELECT 1
        FROM ${paymentEntryReferences}
        INNER JOIN ${paymentEntries}
          ON ${paymentEntries.id} = ${paymentEntryReferences.paymentEntryId}
         AND ${paymentEntries.tenantId} = ${paymentEntryReferences.tenantId}
        WHERE ${paymentEntryReferences.tenantId} = ${sale.tenantId}
          AND ${paymentEntryReferences.referenceType} = 'sale'
          AND ${paymentEntryReferences.referenceId} = ${sale.id}
          AND ${paymentEntries.status} = 'submitted'
          AND CAST(${paymentEntryReferences.allocatedAmount} AS numeric) > 0
      )
      OR EXISTS (
        SELECT 1
        FROM ${paymentEntryReferences}
        INNER JOIN ${journalEntryItems}
          ON ${journalEntryItems.id} = ${paymentEntryReferences.sourceJeItemId}
         AND ${journalEntryItems.tenantId} = ${paymentEntryReferences.tenantId}
        INNER JOIN ${journalEntries}
          ON ${journalEntries.id} = ${journalEntryItems.journalEntryId}
         AND ${journalEntries.tenantId} = ${journalEntryItems.tenantId}
        WHERE ${paymentEntryReferences.tenantId} = ${sale.tenantId}
          AND ${paymentEntryReferences.referenceType} = 'sale'
          AND ${paymentEntryReferences.referenceId} = ${sale.id}
          AND ${journalEntries.status} = 'submitted'
          AND CAST(${paymentEntryReferences.allocatedAmount} AS numeric) > 0
      )
    ) AS active
  `)
  if (result.rows[0]?.active) throw new SaleHasAccountingAllocationsError()
}

/**
 * Lock the customer before stock so credit and loyalty reversals can share the same lock.
 *
 * Station 1.9b, B5: the reader takes the scope of the person. The customer and
 * the credit transactions of the customer carry no branch at all, so there is
 * no column to filter them on: the branch of the sale is what is checked, and
 * a sale of another branch is refused before anything is read.
 */
export async function prepareSaleVoid(
  scope: BranchScope,
  tx: Pick<TenantDb, 'query' | 'select'>,
  sale: Pick<typeof sales.$inferSelect, 'id' | 'tenantId' | 'customerId' | 'branchId'>,
  currency: string
) {
  if (!sale.customerId) return { customer: undefined, creditReversal: null }

  // The credit of a sale belongs to the branch of that sale: a scoped person
  // never reverses the credit of an invoice of another branch.
  assertRowInScope(scope, sale)

  const [customer] = await tx.select({ balance: customers.balance, loyaltyPoints: customers.loyaltyPoints })
    .from(customers)
    .where(and(eq(customers.id, sale.customerId), eq(customers.tenantId, sale.tenantId)))
    .for('update')
  const creditReversal = customer
    ? await getSaleCreditReversal(tx, sale, customer.balance || '0', currency)
    : null

  return { customer, creditReversal }
}

async function getSaleCreditReversal(
  tx: Pick<TenantDb, 'query'>,
  sale: Pick<typeof sales.$inferSelect, 'id' | 'tenantId'>,
  originalBalance: string,
  currency: string
): Promise<{ newBalance: string; balanceChange: string } | null> {
  const transactions = await tx.query.customerCreditTransactions.findMany({
    where: and(
      eq(customerCreditTransactions.tenantId, sale.tenantId),
      eq(customerCreditTransactions.referenceType, 'sale'),
      eq(customerCreditTransactions.referenceId, sale.id),
    ),
  })
  if (transactions.length === 0) return null

  let takeBack = '0'
  for (const transaction of transactions) {
    if (transaction.type === 'overpayment') {
      takeBack = addMoney(takeBack, absMoney(transaction.amount, currency), currency)
    } else if (transaction.type === 'use') {
      takeBack = subMoney(takeBack, absMoney(transaction.amount, currency), currency)
    }
  }

  if (compareMoney(takeBack, '0', currency) > 0 && compareMoney(originalBalance, takeBack, currency) < 0) {
    throw new SpentOverpaymentError()
  }
  return {
    newBalance: subMoney(originalBalance, takeBack, currency),
    balanceChange: subMoney('0', takeBack, currency),
  }
}
