/**
 * The classification of a call a provider refused, or could not answer.
 *
 * A provider that answers an error is not one thing: it may have read the
 * request and refused it (the request carries something it does not accept),
 * it may not know what it was asked about (the reference of the payment is
 * not one of its own), or it may be broken (the secret key and the
 * environment of the account do not match, the server of the provider is
 * down).
 *
 * The three are told apart here, by the provider, by the operation and by the
 * code of the answer, because they are answered differently:
 *
 * - a refused request is a 4xx: the member of the company has something to
 *   correct;
 * - a reference the provider does not know is a 4xx too: the reference is
 *   wrong, and the caller may send another one;
 * - a fault of the integration is a 502: the provider could not be reached,
 *   and sending the same request again would fail the same way.
 *
 * The generic rule ("a 400 or a 422 is a refusal") is not enough: Tap
 * answers 400 with the code 1101 when the secret key and the environment of
 * the account do not match, and that is a fault of the connection, not
 * something the member of the company can correct in the request.
 */

import {
  PROVIDER_REJECTED_CODE,
  PROVIDER_REFERENCE_NOT_FOUND_CODE,
  type GatewayProvider,
} from './types'

/** The operation the call was making. */
export type ProviderOperation = 'checkout' | 'status'

/** What a failed call to a provider was. */
export type ProviderFailureKind =
  /** The provider read the request and refused it. */
  | 'rejected'
  /** The provider does not know the reference it was asked about. */
  | 'reference_not_found'
  /** The provider could not be reached, or is broken. */
  | 'unreachable'

/**
 * The codes of Tap that name a fault of the integration.
 *
 * The list is the one of the documentation of the provider
 * (https://developers.tap.company/reference/charge-response-codes):
 *
 * - 1100: the headers of the call are missing;
 * - 1101: the secret key and the environment of the account do not match;
 * - 1151: the gateway of the provider timed out;
 * - 2101: the server of the provider is unavailable;
 * - 2104, 2105, 2106, 2107: the credentials of the account are refused;
 * - 2108: the account is not allowed to do what the call asks;
 * - 9999: the server of the provider failed.
 *
 * None of them is corrected by changing the request: the connection of the
 * company is what has to change.
 */
const TAP_INTEGRATION_FAULT_CODES: ReadonlySet<string> = new Set([
  '1100',
  '1101',
  '1151',
  '2101',
  '2104',
  '2105',
  '2106',
  '2107',
  '2108',
  '9999',
])

/**
 * What a failed call to a provider was.
 */
export function classifyProviderFailure(
  provider: GatewayProvider,
  operation: ProviderOperation,
  status: number,
  code: string | null,
): ProviderFailureKind {
  // The keys and the rights of the integration: the caller has nothing to
  // correct in the request, the connection is wrong.
  if (status === 401 || status === 403) return 'unreachable'

  // The quota of the provider: the caller has to wait it out.
  if (status === 429) return 'unreachable'

  // The provider itself.
  if (status >= 500) return 'unreachable'

  // The provider does not know what it was asked about. In a status query
  // the thing asked about is the reference of the payment, and the caller
  // may send another one. In a checkout the thing asked about is the call
  // itself, and the caller has nothing to correct.
  if (status === 404) {
    return operation === 'status' ? 'reference_not_found' : 'unreachable'
  }

  // The provider read the request and refused it: the request carries
  // something it does not accept, unless the code names a fault of the
  // integration itself.
  if (status === 400 || status === 422) {
    if (isIntegrationFaultCode(provider, code)) return 'unreachable'
    return 'rejected'
  }

  return 'unreachable'
}

/**
 * Whether the code of the answer names a fault of the integration.
 */
function isIntegrationFaultCode(provider: GatewayProvider, code: string | null): boolean {
  if (!code) return false
  if (provider === 'tap') return TAP_INTEGRATION_FAULT_CODES.has(code)
  return false
}

/**
 * The code the failure of a call carries.
 *
 * It is undefined for a fault of the integration: there is nothing the caller
 * can correct, so the failure carries no code of a refusal.
 */
export function providerFailureCode(kind: ProviderFailureKind): string | undefined {
  if (kind === 'rejected') return PROVIDER_REJECTED_CODE
  if (kind === 'reference_not_found') return PROVIDER_REFERENCE_NOT_FOUND_CODE
  return undefined
}

/**
 * The answer of a route to a failed call to a provider.
 *
 * The words of the provider never travel to the screen: the answer names the
 * kind of the failure and nothing else.
 */
export function providerFailureAnswer(error: unknown): {
  status: number
  body: Record<string, unknown>
} {
  if (isRejection(error)) {
    return {
      status: 422,
      body: {
        error: 'The payment provider rejected the request',
        code: 'PROVIDER_REJECTED',
        message: {
          en: 'The payment provider rejected the request',
          ar: 'رفض مزوّد الدفع الطلب',
        },
      },
    }
  }

  if (isReferenceNotFound(error)) {
    return {
      status: 404,
      body: {
        error: 'The payment provider does not know this payment',
        code: 'PAYMENT_NOT_FOUND',
      },
    }
  }

  return {
    status: 502,
    body: { error: 'The payment provider could not be reached' },
  }
}

/** Whether the failure was a refusal of the provider. */
function isRejection(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === PROVIDER_REJECTED_CODE
  )
}

/** Whether the failure was about a reference the provider does not know. */
function isReferenceNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === PROVIDER_REFERENCE_NOT_FOUND_CODE
  )
}
