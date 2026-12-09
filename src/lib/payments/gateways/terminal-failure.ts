import type { GatewayProvider, GatewayStatusResult } from './types'

/**
 * The statuses of MyFatoorah that mean the invoice can no longer be paid.
 *
 * The invoice decides, never a single transaction: an invoice that was
 * cancelled or that expired takes no money any more.
 */
const MYFATOORAH_TERMINAL_STATUSES = new Set(['CANCELED', 'CANCELLED', 'EXPIRED'])

/**
 * The statuses of Tap that mean the charge can no longer be paid.
 *
 * `UNKNOWN` is not one of them: a charge the provider does not describe may
 * still capture, so it is never a reason to close it.
 */
const TAP_TERMINAL_STATUSES = new Set([
  'ABANDONED',
  'CANCELLED',
  'VOID',
  'TIMEDOUT',
  'FAILED',
  'DECLINED',
  'RESTRICTED',
])

/**
 * Whether the provider says the payment can no longer be made.
 *
 * The status of the gateway layer is a summary: two providers say "failed" for
 * things that are not the same. A failed attempt that can still be paid is not
 * a payment that can no longer be made, so the name the provider gave decides.
 *
 * UPayments is never terminal: it names every attempt with a reference of its
 * own, and the documentation of the provider says that the customer may pay
 * the same invoice again after a failed attempt.
 */
export function isTerminalNotPaid(
  provider: GatewayProvider,
  status: GatewayStatusResult,
): boolean {
  if (status.status !== 'failed') return false

  const raw = (status.providerStatus ?? '').trim().toUpperCase()
  if (raw === '') return false

  if (provider === 'myfatoorah') return MYFATOORAH_TERMINAL_STATUSES.has(raw)
  if (provider === 'tap') return TAP_TERMINAL_STATUSES.has(raw)
  return false
}
