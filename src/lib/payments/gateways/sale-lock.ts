import crypto from 'node:crypto'
import { sql } from 'drizzle-orm'

/**
 * The lock of the money of one sale.
 *
 * A link of a sale reads what is still due on the sale and then writes the row
 * of the link, while the settlement of a link of the same sale writes the
 * payment and closes the old link. Read and written apart, the two can
 * interleave: the settlement takes the money of the old link after the read of
 * the creation and before its insert, and the new link then asks the customer
 * for money that was already taken.
 *
 * Both paths take this lock first, before any row of a table is locked, and
 * hold it until their transaction ends. The lock is per sale and per company,
 * so it never makes two different sales wait for each other.
 *
 * It comes before every table lock of both paths, so the order of the locks is
 * the same on both sides and the two can never deadlock:
 *
 *   the lock of the sale -> gateway_transactions -> sales -> customers -> payments
 *
 * (the order of the tables is the one of `src/lib/billing/lock-order.ts`).
 * A path that locks a table before it takes the lock of the sale would break
 * that order, so the lock of the sale is always the first statement of the
 * transaction.
 */

/** The handle a lock is taken on: the transaction of the company, or a step of it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LockHandle = any

/**
 * The two keys of the lock of a sale.
 *
 * They are derived from the company and the sale, so every path that locks the
 * same sale of the same company takes the same lock, and no other lock is ever
 * taken by accident: an advisory lock of two 32-bit keys is shared with every
 * other advisory lock of the database, so the keys are namespaced by a text
 * only this module writes.
 */
export function saleLockKeys(tenantId: string, saleId: string): [number, number] {
  const digest = crypto
    .createHash('sha256')
    .update(
      'pospay:sale-payment:' +
        canonicalLockId(tenantId) +
        ':' +
        canonicalLockId(saleId),
    )
    .digest()
  return [digest.readInt32BE(0), digest.readInt32BE(4)]
}

/**
 * The canonical text of an id a lock is derived from.
 *
 * PostgreSQL compares a uuid without caring about the case of its letters, so
 * 'A1B2...' and 'a1b2...' name the very same row. A lock key that kept the
 * case of the text would be two different locks for one sale: the path that
 * creates a link takes the id from the request of the member of the company
 * (which may be written in any case), and the path that settles a payment
 * takes it from the row (which PostgreSQL hands back in lower case). The two
 * would never meet, and the race the lock exists for would happen.
 *
 * The id is therefore written the way PostgreSQL writes it: lower case, and
 * without the spaces around it.
 */
export function canonicalLockId(id: string): string {
  return (id ?? '').trim().toLowerCase()
}

/**
 * Takes the lock of the money of a sale, until the transaction ends.
 *
 * It is the first statement of the transaction of a path that reads what is
 * still due on a sale or settles a payment of it, so the read and the write of
 * the two paths never interleave.
 */
export async function lockSaleForPayment(
  db: LockHandle,
  tenantId: string,
  saleId: string,
): Promise<void> {
  const [first, second] = saleLockKeys(tenantId, saleId)
  await db.execute(sql`SELECT pg_advisory_xact_lock(${first}, ${second})`)
}
