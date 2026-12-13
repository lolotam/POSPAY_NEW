import { canonicalLockId, saleLockKeys } from '../sale-lock'

/**
 * QA-058, HIGH 2 (review round 2): the lock of the money of a sale.
 *
 * The lock is derived from the id of the sale. The id comes from the request
 * of the member of the company when a link is created, and from the row when
 * a payment of the sale is settled: PostgreSQL writes a uuid in lower case
 * and matches it without the case, so the two texts name the same sale and
 * have to name the same lock.
 */

const TENANT = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222'
const SALE = 'abcd1234-1111-4111-8111-111111111111'

describe('the lock of the money of a sale', () => {
  it('is the same lock for the same sale, whatever the case of its id', () => {
    expect(saleLockKeys(TENANT, SALE.toUpperCase())).toEqual(saleLockKeys(TENANT, SALE))
    expect(saleLockKeys(TENANT, ' ' + SALE + ' ')).toEqual(saleLockKeys(TENANT, SALE))
  })

  it('is another lock for another sale and for another company', () => {
    const other = 'abcd1234-1111-4111-8111-222222222222'
    expect(saleLockKeys(TENANT, other)).not.toEqual(saleLockKeys(TENANT, SALE))
    expect(saleLockKeys(OTHER_TENANT, SALE)).not.toEqual(saleLockKeys(TENANT, SALE))
  })

  it('writes an id the way PostgreSQL writes it', () => {
    expect(canonicalLockId(' ABCD1234-1111-4111-8111-111111111111 ')).toBe(
      'abcd1234-1111-4111-8111-111111111111',
    )
  })
})
