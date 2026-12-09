import { randomBytes } from 'node:crypto'

/**
 * The reference of the order of a payment of a company.
 *
 * The reference travels to the provider and back, so it has to stay short
 * (UPayments allows 35 characters) and it has to name the company without
 * naming the sale: the sale is named by the row of the transaction.
 *
 * The shape is `S-<8 hex of the tenant>-<12 random base32>`: 23 characters,
 * and the random part carries 60 bits, so two links of two sales of the same
 * company never share a reference.
 */

/** The alphabet of the random part: the base32 of RFC 4648, in lower case. */
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** The length of the random part of the reference. */
const RANDOM_LENGTH = 12

/** The longest reference a provider accepts. */
export const MAX_ORDER_REF_LENGTH = 35

/**
 * The reference of the order of a payment of a company.
 */
export function tenantOrderRef(tenantId: string): string {
  const tenantPart = (tenantId ?? '').replace(/-/g, '').slice(0, 8).toLowerCase()
  const bytes = randomBytes(RANDOM_LENGTH)
  let random = ''
  for (const byte of bytes) {
    random += BASE32[byte % BASE32.length]
  }
  return 'S-' + tenantPart + '-' + random
}
