import { and, eq, isNotNull } from 'drizzle-orm'
import {
  journalEntries,
  journalEntryItems,
  paymentEntries,
  paymentEntryReferences,
  payments,
} from '@/lib/db/schema'
import { compareMoney, subMoney, sumMoney } from '@/lib/money'

/**
 * What a sale has been paid, and what is still due.
 *
 * The money of a sale comes from three places: the payments of the sale, the
 * payment entries that were allocated to it and the journal entries that were
 * reconciled with it. Every one of them is a payment of the sale, so the
 * amount that is still due is the total of the sale minus all of them.
 *
 * The reading lives here and not in a route, because two places need it and
 * they have to agree: the screen of the sale and the application of a payment
 * that arrived from a provider.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/** The three sources of the money of a sale. */
export interface SalePaymentAllocations {
  /** The payments of the sale that were not voided. */
  directPaid: string
  /** The payment entries that were allocated to the sale. */
  peAllocated: string
  /** The journal entries that were reconciled with the sale. */
  jeAllocated: string
}

/** The money of a sale: what was paid and what is due. */
export interface SalePaymentTotals {
  /** Everything that was paid for the sale. */
  totalPaid: string
  /** What is still due. It is never below zero. */
  outstanding: string
}

/**
 * Reads the three sources of the money of a sale.
 */
export async function readSalePaymentAllocations(
  db: DbLike,
  tenantId: string,
  saleId: string,
  currency: string,
): Promise<SalePaymentAllocations> {
  const salePayments = await db.query.payments.findMany({
    where: and(eq(payments.saleId, saleId), eq(payments.tenantId, tenantId)),
  })

  const peRefs = await db
    .select({ allocatedAmount: paymentEntryReferences.allocatedAmount })
    .from(paymentEntryReferences)
    .innerJoin(paymentEntries, eq(paymentEntryReferences.paymentEntryId, paymentEntries.id))
    .where(
      and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'sale'),
        eq(paymentEntryReferences.referenceId, saleId),
        eq(paymentEntries.status, 'submitted'),
      ),
    )

  const jeRefs = await db
    .select({ allocatedAmount: paymentEntryReferences.allocatedAmount })
    .from(paymentEntryReferences)
    .innerJoin(journalEntryItems, eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id))
    .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'sale'),
        eq(paymentEntryReferences.referenceId, saleId),
        isNotNull(paymentEntryReferences.sourceJeItemId),
        // A journal entry that was cancelled is not a payment of the sale.
        eq(journalEntries.status, 'submitted'),
      ),
    )

  return {
    directPaid: sumMoney(
      salePayments.filter((payment: { voidedAt: Date | null }) => !payment.voidedAt).map((payment: { amount: string }) => payment.amount),
      currency,
    ),
    peAllocated: sumMoney(
      peRefs.map((ref: { allocatedAmount: string }) => ref.allocatedAmount),
      currency,
    ),
    jeAllocated: sumMoney(
      jeRefs.map((ref: { allocatedAmount: string }) => ref.allocatedAmount),
      currency,
    ),
  }
}

/**
 * What a sale has been paid and what is still due.
 */
export function saleOutstanding(
  total: string,
  allocations: SalePaymentAllocations,
  currency: string,
): SalePaymentTotals {
  const totalPaid = sumMoney(
    [allocations.directPaid, allocations.peAllocated, allocations.jeAllocated],
    currency,
  )
  const outstanding =
    compareMoney(total, totalPaid, currency) > 0 ? subMoney(total, totalPaid, currency) : '0'
  return { totalPaid, outstanding }
}
