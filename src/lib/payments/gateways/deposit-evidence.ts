import { depositStoredAmount } from '@/lib/appointments/deposits/balance'
import type { GatewayProvider, GatewayStatusResult, GatewayVerifiedEvent } from './types'

export function depositCaptureMismatch(attempt: {
  provider: GatewayProvider; orderRef: string; providerRef: string | null; amount: string; currency: string
}, status: GatewayStatusResult, event: GatewayVerifiedEvent) {
  if (!status.providerTransactionId?.trim() || status.providerTransactionId.length > 200) return 'payment_id_missing'
  if (attempt.provider === 'myfatoorah' && !event.providerTransactionId) return 'signed_payment_id_missing'
  if (event.providerTransactionId && event.providerTransactionId !== status.providerTransactionId) {
    return 'payment_id_mismatch'
  }
  if (status.orderRef !== attempt.orderRef || (event.orderRef && event.orderRef !== attempt.orderRef)) {
    return 'order_mismatch'
  }
  if (!event.providerRef || status.providerRef !== event.providerRef ||
      (attempt.provider !== 'upayments' && attempt.providerRef && attempt.providerRef !== status.providerRef)) {
    return 'provider_reference_mismatch'
  }
  const signedTotals = attempt.provider !== 'myfatoorah'
  if (attempt.currency !== status.currency || attempt.currency !== status.baseCurrency ||
      (signedTotals && event.currency && event.currency !== attempt.currency)) return 'currency_mismatch'
  try {
    const expected = depositStoredAmount(attempt.amount, attempt.currency)
    if (expected <= BigInt(0) || status.amountMinor !== expected ||
        depositStoredAmount(status.amount, attempt.currency) !== expected ||
        (signedTotals && event.amount !== null && depositStoredAmount(event.amount, attempt.currency) !== expected)) {
      return 'amount_mismatch'
    }
  } catch {
    return 'amount_mismatch'
  }
  return null
}
