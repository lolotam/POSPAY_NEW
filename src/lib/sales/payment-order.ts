/**
 * The order of the payment rows of a sale (station 3.4, decision D3).
 *
 * Every tender of a sale is written in one transaction, so all the payment
 * rows share the same `created_at` and their id (a random uuid) cannot
 * order them. The order of the tenders is therefore the order the cashier
 * gave them in, and it is kept in the column `sort_order` of the row.
 *
 * One definition decides that order, so the sale screen and the return of the
 * sale always see the same tenders in the same order. The remainder of a
 * proportional split of a refund lands on the last tender of that order, on
 * both sides of the return.
 */

import { asc } from 'drizzle-orm'
import { payments } from '@/lib/db/schema'

/**
 * The order of the payment rows of a sale: the moment they were made, the
 * order of the tender inside the sale, then their id.
 */
export const paymentRowsInTenderOrder = [
  asc(payments.createdAt),
  asc(payments.sortOrder),
  asc(payments.id),
]
