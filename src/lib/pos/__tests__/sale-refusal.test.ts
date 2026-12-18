import { classifyResponse, CONFLICT_422_CODES } from '@/lib/pos/checkout-intent'
import {
  DEPOSIT_ERROR_CODES,
  depositRefusalMessageKey,
  readDepositErrorCode,
  saleRefusalAnswer,
} from '@/lib/pos/sale-refusal'
import enPosCheckout from '../../../../messages/en/posCheckout.json'

/**
 * Station 4.11: the excess of the deposit has to be chosen by the cashier.
 *
 * The server refuses the sale with DEPOSIT_EXCESS_REQUIRED, a 422 (the
 * refusal of the request, never a conflict of the world), and the screen
 * answers that refusal with the prompt of the choice and not with a failure
 * of the sale.
 */
describe('the refusal of the excess of a deposit at the point of sale', () => {
  it('answers a 422 of the excess with the prompt of the excess and not with a conflict of the sale', () => {
    const body = { code: 'DEPOSIT_EXCESS_REQUIRED' }

    // The refusal of the request is not a conflict of the key: the server
    // certainly wrote nothing, and the cashier has to fix the request.
    expect(classifyResponse(422, { body })).toBe('rejected')

    // The screen answers the refusal with the sentence of the code of the
    // deposit, and not with the generic sentence of a conflict of the sale.
    expect(saleRefusalAnswer(422, body)).toEqual({
      kind: 'key',
      key: 'errors.deposit.DEPOSIT_EXCESS_REQUIRED',
    })
  })

  it('names the excess in the sentence the cashier reads', () => {
    const sentence = enPosCheckout.errors.deposit.DEPOSIT_EXCESS_REQUIRED
    expect(sentence).toMatch(/excess/i)
    expect(sentence).not.toMatch(/conflict|fail/i)
  })

  it('keeps the conflict of the idempotency key a conflict', () => {
    expect(classifyResponse(422)).toBe('conflict')
    expect(classifyResponse(422, { body: { error: 'Idempotency-Key reused with a different request' } })).toBe('conflict')
    expect(classifyResponse(422, { body: { code: 'IDEMPOTENCY_CONFLICT' } })).toBe('conflict')
  })

  it('answers a 409 of the excess the same way as the 422', () => {
    const body = { code: 'DEPOSIT_EXCESS_REQUIRED' }
    expect(classifyResponse(409, { body })).toBe('rejected')
    expect(saleRefusalAnswer(409, body)).toEqual({
      kind: 'key',
      key: 'errors.deposit.DEPOSIT_EXCESS_REQUIRED',
    })
  })

  it('gives every code of the deposit its own sentence and never the sentence of the server', () => {
    for (const code of DEPOSIT_ERROR_CODES) {
      expect(readDepositErrorCode({ code })).toBe(code)
      expect(depositRefusalMessageKey(code)).toBe(`errors.deposit.${code}`)
      expect(saleRefusalAnswer(422, { code, error: 'Refused by the server' })).toEqual({
        kind: 'key',
        key: `errors.deposit.${code}`,
      })
    }
    expect(readDepositErrorCode({ code: 'SOMETHING_ELSE' })).toBeUndefined()
  })


  /**
   * Station 4.11 (Carbon round 4, finding 7) and the condition of the owner on
   * the 422 of the checkout: a 422 that names a change of the world is a
   * conflict of the cart (the cart has to be read again), and every other 422
   * is a refusal of the request (the cashier has to fix it).
   *
   * The table is the list of the codes of POST /api/sales. Every code of the
   * table is pinned to its own answer, so a code that moves from one column to
   * the other fails here.
   */
  it.each([
    ['DEPOSIT_CHANGED', 'conflict'],
    ['DEPOSIT_CHECKOUT_CHANGED', 'conflict'],
    ['DEPOSIT_CHECKOUT_BALANCE', 'conflict'],
    ['DEPOSIT_CHECKOUT_LINES', 'conflict'],
    ['DEPOSIT_EXCESS_CHANGED', 'conflict'],
    ['DEPOSIT_EXCESS_METHOD', 'conflict'],
    ['DEPOSIT_REFUND_CHANGED', 'conflict'],
    ['DEPOSIT_REFUND_SOURCE_UNAVAILABLE', 'conflict'],
    ['DEPOSIT_ALREADY_COLLECTED', 'conflict'],
    ['DEPOSIT_AMOUNT_CHANGED', 'conflict'],
    ['DEPOSIT_APPROVAL_CHANGED', 'conflict'],
    ['DEPOSIT_BRANCH_CHANGED', 'conflict'],
    ['DEPOSIT_LINK_CHANGED', 'conflict'],
    ['DEPOSIT_REFUND_UNCERTAIN', 'conflict'],
    ['DEPOSIT_TRANSFER_ALREADY_USED', 'conflict'],
    ['DEPOSIT_WAMD_CHANGED', 'conflict'],
    ['SPLIT_TOTAL_CHANGED', 'conflict'],
    ['DEPOSIT_EXCESS_REQUIRED', 'rejected'],
    ['DEPOSIT_PROVIDER_REVIEW', 'rejected'],
    ['DEPOSIT_SHIFT_REQUIRED', 'rejected'],
    ['DEPOSIT_DRAWER_SHORT', 'rejected'],
    ['DEPOSIT_TENDER_UNAVAILABLE', 'rejected'],
    ['DEPOSIT_GL_ACCOUNTS_MISSING', 'rejected'],
    ['DEPOSIT_GL_ACCOUNTS_INVALID', 'rejected'],
    ['DEPOSIT_POSTING_EVIDENCE_REQUIRED', 'rejected'],
    ['DEPOSIT_INVALID_AMOUNT', 'rejected'],
    ['DEPOSIT_INVALID_BALANCE', 'rejected'],
    ['DEPOSIT_REMAINING_CAP', 'rejected'],
    ['DEPOSIT_ILLEGAL_STATE', 'rejected'],
    ['DEPOSIT_CURRENCY_UNSUPPORTED', 'rejected'],
    ['DEPOSIT_INVALID_UUID', 'rejected'],
    ['DEPOSIT_CREDIT_UNAVAILABLE', 'rejected'],
  ] as const)('answers the 422 of %s as %s', (code, expected) => {
    expect(classifyResponse(422, { body: { code } })).toBe(expected)
  })

  it('keeps the allow-list and the table of the codes in one piece', () => {
    // Every code of the allow-list is pinned by the table above: a code that
    // is added to the list without a row in the table fails here.
    const pinned = new Set([
      'DEPOSIT_CHANGED',
      'DEPOSIT_CHECKOUT_CHANGED',
      'DEPOSIT_CHECKOUT_BALANCE',
      'DEPOSIT_CHECKOUT_LINES',
      'DEPOSIT_EXCESS_CHANGED',
      'DEPOSIT_EXCESS_METHOD',
      'DEPOSIT_REFUND_CHANGED',
      'DEPOSIT_REFUND_SOURCE_UNAVAILABLE',
      'DEPOSIT_ALREADY_COLLECTED',
      'DEPOSIT_AMOUNT_CHANGED',
      'DEPOSIT_APPROVAL_CHANGED',
      'DEPOSIT_BRANCH_CHANGED',
      'DEPOSIT_LINK_CHANGED',
      'DEPOSIT_REFUND_UNCERTAIN',
      'DEPOSIT_TRANSFER_ALREADY_USED',
      'DEPOSIT_WAMD_CHANGED',
      'SPLIT_TOTAL_CHANGED',
    ])
    expect([...CONFLICT_422_CODES].sort()).toEqual([...pinned].sort())
  })

  it('answers the conflict of the key of the write with a conflict', () => {
    // The write of the key answers with a sentence of the server and not with
    // a code: a 422 without a code is the conflict of the key.
    expect(classifyResponse(422, { body: { error: 'Idempotency-Key reused with a different request' } })).toBe('conflict')
    expect(classifyResponse(422)).toBe('conflict')
    expect(classifyResponse(422, { body: { code: 'IDEMPOTENCY_CONFLICT' } })).toBe('conflict')
  })

  it('answers a 409 with a refusal of the request, whatever its code is', () => {
    expect(classifyResponse(409, { body: { code: 'DEPOSIT_CHANGED' } })).toBe('rejected')
    expect(classifyResponse(409, { body: { code: 'SPLIT_TOTAL_CHANGED' } })).toBe('rejected')
    expect(classifyResponse(409, { body: { code: 'DEPOSIT_EXCESS_REQUIRED' } })).toBe('rejected')
    expect(classifyResponse(409, { body: { error: 'Held sale was changed by another cashier' } })).toBe('rejected')
  })

  it('never answers a refusal with the sentence of the server', () => {
    expect(saleRefusalAnswer(422, { code: 'SOMETHING_ELSE', error: 'Refused by the server' })).toEqual({
      kind: 'key',
      key: 'errors.refusalGeneric',
    })
  })
})
