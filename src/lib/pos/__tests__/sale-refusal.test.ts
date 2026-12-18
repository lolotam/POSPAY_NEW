import { classifyResponse } from '@/lib/pos/checkout-intent'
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

  it('never answers a refusal with the sentence of the server', () => {
    expect(saleRefusalAnswer(422, { code: 'SOMETHING_ELSE', error: 'Refused by the server' })).toEqual({
      kind: 'key',
      key: 'errors.refusalGeneric',
    })
  })
})
