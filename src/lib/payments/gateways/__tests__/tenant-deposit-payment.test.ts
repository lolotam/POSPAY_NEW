import { depositCaptureMismatch } from '../deposit-evidence'
import type { GatewayStatusResult, GatewayVerifiedEvent } from '../types'

const charge = {
  status: 'paid', providerTransactionId: 'charge-1', providerRef: 'charge-1',
  orderRef: 'merchant-order', amount: '2.500', amountMinor: BigInt(2500), currency: 'KWD',
  baseCurrency: 'KWD', paidAt: null,
} satisfies GatewayStatusResult
const event = { kind: 'payment', handled: true, providerRef: 'charge-1', orderRef: 'merchant-order',
  amount: '2.5', currency: 'KWD' } as GatewayVerifiedEvent
const attempt = { provider: 'tap', orderRef: 'merchant-order', providerRef: 'charge-1',
  amount: '2.500', currency: 'KWD' } as const

describe('verified service deposit capture evidence', () => {
  it('accepts the same successful provider payment across notification IDs', () => {
    expect(depositCaptureMismatch(attempt, charge, event)).toBeNull()
    expect(depositCaptureMismatch(attempt, charge, { ...event, raw: { eventId: 'redelivery' } })).toBeNull()
  })

  it.each([
    [{ orderRef: 'another-tenant-order' }, 'order_mismatch'],
    [{ amount: '2.501', amountMinor: BigInt(2501) }, 'amount_mismatch'],
    [{ amount: '2.5001' }, 'amount_mismatch'],
    [{ currency: 'USD' }, 'currency_mismatch'],
    [{ providerTransactionId: undefined }, 'payment_id_missing'],
  ] as const)('rejects substituted inquiry evidence %o', (changes, reason) => {
    expect(depositCaptureMismatch(attempt, { ...charge, ...changes }, event)).toBe(reason)
  })
})
