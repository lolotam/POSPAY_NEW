/**
 * The lock the row of the customer takes (station 4.11, Carbon round 4,
 * finding 5).
 *
 * The money of a returned deposit may become the store credit of the customer,
 * and the write of the credit takes the row of the customer FOR UPDATE. A
 * writer that took that row FOR SHARE and raised the lock afterwards met
 * another writer of the same customer on the two rows in the opposite order
 * (40P01): the lock is therefore taken FOR UPDATE from the start when the
 * operation may convert the money of the deposit into the credit of the
 * customer, and FOR SHARE otherwise (docs/pospay/LOCK_ORDER.md).
 *
 * The module is PURE on purpose: the plan of the lock is read and tested
 * without a database.
 */

/**
 * The lock the row of the customer takes for an operation of the refunds.
 *
 * @param input - The operation and the method of its instruction
 */
export function depositCustomerLockMode(input: { paying: boolean; method: string | null | undefined }): 'update' | 'share' {
  return input.paying && input.method === 'credit' ? 'update' : 'share'
}
