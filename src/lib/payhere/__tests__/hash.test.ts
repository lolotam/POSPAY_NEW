/** @jest-environment node */
import crypto from 'crypto'
import { PAYHERE_CONFIG } from '../config'
import { verifyNotificationHash } from '../hash'

function computePayhereSignature(
  merchantId: string,
  merchantSecret: string,
  orderId: string,
  amount: string,
  currency: string,
  statusCode: string
): string {
  const secretHash = crypto
    .createHash('md5')
    .update(merchantSecret)
    .digest('hex')
    .toUpperCase()

  return crypto
    .createHash('md5')
    .update(merchantId + orderId + amount + currency + statusCode + secretHash)
    .digest('hex')
    .toUpperCase()
}

describe('verifyNotificationHash (PB2)', () => {
  const orderId = 'ORD-HASH-TEST-1'
  const amount = '100.00'
  const currency = 'LKR'
  const statusCode = '2'

  test.each([
    { scenario: 'merchantId empty and secret set', merchantId: '', merchantSecret: 'test-secret-not-real' },
    { scenario: 'merchantId set and secret empty', merchantId: 'TEST_MERCHANT', merchantSecret: '' },
    { scenario: 'both merchantId and secret empty', merchantId: '', merchantSecret: '' },
  ])(
    'rejects matching signature when $scenario',
    ({ merchantId, merchantSecret }) => {
      const origId = PAYHERE_CONFIG.merchantId
      const origSecret = PAYHERE_CONFIG.merchantSecret
      try {
        PAYHERE_CONFIG.merchantId = merchantId
        PAYHERE_CONFIG.merchantSecret = merchantSecret

        const sig = computePayhereSignature(
          merchantId,
          merchantSecret,
          orderId,
          amount,
          currency,
          statusCode
        )

        expect(verifyNotificationHash(orderId, amount, currency, statusCode, sig)).toBe(false)
      } finally {
        PAYHERE_CONFIG.merchantId = origId
        PAYHERE_CONFIG.merchantSecret = origSecret
      }
    }
  )

  it('accepts a valid signature and rejects a tampered one when configured', () => {
    const origId = PAYHERE_CONFIG.merchantId
    const origSecret = PAYHERE_CONFIG.merchantSecret
    try {
      PAYHERE_CONFIG.merchantId = 'TEST_MERCHANT'
      PAYHERE_CONFIG.merchantSecret = 'test-secret-not-real'

      const validSig = computePayhereSignature(
        PAYHERE_CONFIG.merchantId,
        PAYHERE_CONFIG.merchantSecret,
        orderId,
        amount,
        currency,
        statusCode
      )

      expect(verifyNotificationHash(orderId, amount, currency, statusCode, validSig)).toBe(true)
      expect(verifyNotificationHash(orderId, amount, currency, statusCode, 'TAMPERED_SIGNATURE')).toBe(false)
    } finally {
      PAYHERE_CONFIG.merchantId = origId
      PAYHERE_CONFIG.merchantSecret = origSecret
    }
  })
})
