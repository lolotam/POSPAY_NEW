import type { ErrorCode, ErrorIssue, ErrorParams } from '@/lib/errors/catalogue'

/**
 * The public outcome of a failed delivery.
 *
 * A failure inside a successful HTTP response is still a failure a person has
 * to act on, so it carries the code of the catalogue. The code is produced at
 * the branch that knows the cause, never by reading the sentence of a
 * provider.
 */
export interface DeliveryFailure {
  /** The public outcome of the failure. */
  issue: ErrorIssue
  /** The safe sentence of the legacy human field. */
  text: string
}

/** The channel of a delivery. */
export type DeliveryChannel = 'sms' | 'email'

/**
 * The safe sentence of a delivery that the provider refused.
 *
 * The provider answer and the message of an exception stay in the diagnostics
 * and in the log of the send; they never reach a public field.
 */
export const PROVIDER_FAILURE_TEXT: Record<DeliveryChannel, string> = {
  sms: 'SMS delivery failed',
  email: 'Email delivery failed',
}

/** The safe sentence of a failure whose cause is not known. */
export const UNKNOWN_FAILURE_TEXT = 'Message could not be sent'

/**
 * The failure of a channel whose provider refused the delivery.
 *
 * @param channel The channel that failed.
 */
export function providerDeliveryFailure(channel: DeliveryChannel): DeliveryFailure {
  return {
    issue: { code: channel === 'sms' ? 'SMS_DELIVERY_FAILED' : 'EMAIL_DELIVERY_FAILED' },
    text: PROVIDER_FAILURE_TEXT[channel],
  }
}

/** The failure of a delivery whose cause could not be established. */
export function unknownDeliveryFailure(): DeliveryFailure {
  return { issue: { code: 'DELIVERY_FAILED' }, text: UNKNOWN_FAILURE_TEXT }
}

/**
 * The failure of a delivery refused by a quota of the application.
 *
 * @param retryAfterSeconds The wait the quota asked for, when it named one.
 */
export function rateLimitedDeliveryFailure(retryAfterSeconds?: number): DeliveryFailure {
  const issue: ErrorIssue =
    retryAfterSeconds !== undefined && Number.isInteger(retryAfterSeconds) && retryAfterSeconds >= 0
      ? { code: 'DELIVERY_RATE_LIMITED', params: { retryAfterSeconds } }
      : { code: 'DELIVERY_RATE_LIMITED' }

  return { issue, text: 'Delivery quota reached' }
}

/**
 * A failure of a known cause.
 *
 * @param code The public code of the outcome.
 * @param text The safe sentence of the legacy human field.
 * @param params The parameters the code allows.
 */
export function deliveryFailure(
  code: ErrorCode,
  text: string,
  params?: ErrorParams,
): DeliveryFailure {
  const issue: ErrorIssue =
    params && Object.keys(params).length > 0 ? { code, params } : { code }

  return { issue, text }
}
