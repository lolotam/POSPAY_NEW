import { fromMinor } from '@/lib/money'
import { tapKeyMatchesMode } from './connections'
import { MYFATOORAH_BASE_URLS } from './myfatoorah'
import { TAP_BASE_URL } from './tap'
import {
  UPAYMENTS_BASE_URLS,
  UPAYMENTS_SIGNATURE_HEADER,
  UPAYMENTS_TIMESTAMP_HEADER,
  upaymentsCall,
  upaymentsSignature,
} from './upayments'
import type { GatewayConnection, GatewayFetch, GatewayHttpResponse } from './types'

/**
 * The read-only test of a connection.
 *
 * The test asks the provider one question that costs nothing and takes no
 * money: a charge that does not exist, an invoice of the smallest possible
 * amount, a payment that does not exist. It never creates a payment.
 *
 * What a status means is decided per provider: a status that one provider
 * uses to say "your key is good" (a charge that does not exist, a payment
 * that does not exist) is a refusal for another one. The table of every
 * provider is in the test of this file.
 *
 * The answer of the provider is never stored and never returned: only the
 * status of the call is read, so a body of the provider that carries a secret
 * of ours never reaches a log or a screen. The body of MyFatoorah is read
 * for one thing only: it answers 200 for a refused key too, and only the
 * body tells the two apart.
 */

/** What the test of a connection concluded. */
export type ConnectionTestOutcome =
  /** The provider accepted the credentials. */
  | 'accepted'
  /** The provider refused the credentials. */
  | 'rejected'
  /** The provider could not be reached, or answered with a failure of its own. */
  | 'not_verified'

/** The result of the test of a connection. */
export interface ConnectionTestResult {
  outcome: ConnectionTestOutcome
  /** The status the provider answered with, when it answered at all. */
  status: number | null
}

/**
 * How long a test may take before the call to the provider is given up.
 *
 * A provider that hangs must not hold the request of the person who is
 * setting the connection up: the answer of a provider that did not answer in
 * time is a provider that could not be reached.
 */
export const CONNECTION_TEST_TIMEOUT_MS = 10_000

/**
 * A charge of Tap that does not exist.
 *
 * The id has to look like an id of Tap, so the provider answers "no such
 * charge" and not "this is not an id at all".
 */
const TAP_TEST_CHARGE_ID = 'ch_0123456789abcdef01234567'

/**
 * A payment of UPayments that does not exist.
 *
 * UPayments names a payment with a track id of its own; this one is a well
 * formed track id of no payment.
 */
const UPAYMENTS_TEST_TRACK_ID = 'b0a1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b'

/**
 * The signal that stops the call of a test.
 *
 * The signal is created for every call, so a provider that hangs is given up
 * on and never holds the request of the company.
 */
function timeoutSignal(): AbortSignal {
  const withTimeout = AbortSignal as typeof AbortSignal & {
    timeout?: (ms: number) => AbortSignal
  }
  if (typeof withTimeout.timeout === 'function') {
    return withTimeout.timeout(CONNECTION_TEST_TIMEOUT_MS)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CONNECTION_TEST_TIMEOUT_MS) as unknown as {
    unref?: () => void
  }
  if (typeof timer.unref === 'function') timer.unref()
  return controller.signal
}

/**
 * The statuses that mean the provider could not answer.
 *
 * A request that timed out, a provider that is too busy and a provider that
 * failed on its own side say nothing about the credentials: they are not
 * verified, and they are not refused either.
 */
function isUnavailable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

/**
 * Makes the call of the test.
 *
 * A call that never reached the provider answers null: the provider could
 * not be reached, and the credentials are not refused by that.
 */
async function callProvider(
  fetchImpl: GatewayFetch,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
): Promise<GatewayHttpResponse | null> {
  try {
    return await fetchImpl(url, { ...init, signal: timeoutSignal() })
  } catch {
    return null
  }
}

/**
 * Reads the flag of success of the body of MyFatoorah.
 *
 * The body is read for one thing only, and it is never kept: null means the
 * body says nothing about the success of the call.
 */
async function readSuccessFlag(response: GatewayHttpResponse): Promise<boolean | null> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return null
  }
  if (!body || typeof body !== 'object') return null

  const flag = (body as { IsSuccess?: unknown }).IsSuccess
  if (flag === true) return true
  if (flag === false) return false
  return null
}

/**
 * Asks MyFatoorah whether the credentials are good.
 *
 * The call asks for an invoice of the smallest unit of the currency of the
 * account: it never takes money, and a provider that accepts it has accepted
 * the key.
 *
 * MyFatoorah answers 200 for a refused key too, so the body decides: only
 * `IsSuccess: true` is an accepted key. A refusal of another kind (401,
 * 403, 404, 422) is a refused key, and a provider that failed or did not
 * answer in time is a key that could not be verified.
 *
 * Documentation: https://docs.myfatoorah.com/docs/initiate-payment
 */
async function testMyfatoorah(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
): Promise<ConnectionTestResult> {
  const currency = connection.baseCurrency || 'KWD'
  const amount = Number(fromMinor(BigInt(1), currency))
  if (!Number.isFinite(amount) || amount <= 0) {
    return { outcome: 'not_verified', status: null }
  }

  const response = await callProvider(
    fetchImpl,
    MYFATOORAH_BASE_URLS[connection.mode] + '/InitiatePayment',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + connection.credentials.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ InvoiceAmount: amount, CurrencyIso: currency }),
    },
  )
  if (!response) return { outcome: 'not_verified', status: null }

  const status = response.status
  if (status !== 200) {
    if (isUnavailable(status)) return { outcome: 'not_verified', status }
    return { outcome: 'rejected', status }
  }

  const success = await readSuccessFlag(response)
  if (success === true) return { outcome: 'accepted', status }
  if (success === false) return { outcome: 'rejected', status }
  return { outcome: 'not_verified', status }
}

/**
 * Asks Tap whether the credentials are good.
 *
 * The call reads a charge that does not exist: a provider that answers "no
 * such charge" (404) or refuses the request of a charge it cannot read
 * (400) has accepted the key, and a provider that answers 401 or 403 has
 * refused it.
 *
 * The key of Tap names the environment of the merchant, so a key of the
 * sandbox in a live connection is a key of another merchant: the test
 * refuses it without asking the provider at all.
 *
 * Documentation: https://developers.tap.company/reference/retrieve-a-charges
 */
async function testTap(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
): Promise<ConnectionTestResult> {
  if (!tapKeyMatchesMode(connection.credentials.apiKey, connection.mode)) {
    return { outcome: 'rejected', status: null }
  }

  const response = await callProvider(
    fetchImpl,
    TAP_BASE_URL + 'charges/' + encodeURIComponent(TAP_TEST_CHARGE_ID),
    {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + connection.credentials.apiKey,
        Accept: 'application/json',
      },
    },
  )
  if (!response) return { outcome: 'not_verified', status: null }

  const status = response.status
  if (status === 200 || status === 400 || status === 404) {
    return { outcome: 'accepted', status }
  }
  if (isUnavailable(status)) return { outcome: 'not_verified', status }
  return { outcome: 'rejected', status }
}

/**
 * Asks UPayments whether the credentials are good.
 *
 * The call is signed like every call of UPayments: the moment, the method,
 * the path and the body are signed with the secret key of the account. It
 * reads a payment that does not exist, so a provider that answers "no such
 * payment" (404) or refuses the request of a payment it cannot read (400)
 * has accepted the key.
 *
 * Documentation: https://upayments.com.sa/developer/portal/
 */
async function testUpayments(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
): Promise<ConnectionTestResult> {
  const secret = connection.credentials.webhookSecret
  if (!secret) return { outcome: 'not_verified', status: null }

  const call = upaymentsCall(
    UPAYMENTS_BASE_URLS[connection.mode],
    'get-payment-status/' + encodeURIComponent(UPAYMENTS_TEST_TRACK_ID),
  )
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = upaymentsSignature(timestamp, 'GET', call.signedPath, '', secret)

  const response = await callProvider(fetchImpl, call.url, {
    method: 'GET',
    headers: {
      Authorization: 'Bearer ' + connection.credentials.apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [UPAYMENTS_TIMESTAMP_HEADER]: timestamp,
      [UPAYMENTS_SIGNATURE_HEADER]: signature,
    },
  })
  if (!response) return { outcome: 'not_verified', status: null }

  const status = response.status
  if (status === 200 || status === 201 || status === 400 || status === 404) {
    return { outcome: 'accepted', status }
  }
  if (isUnavailable(status)) return { outcome: 'not_verified', status }
  return { outcome: 'rejected', status }
}

/**
 * Tests a connection without touching any money.
 *
 * The result says three things, and nothing else: the credentials were
 * accepted, they were refused, or they could not be verified.
 */
export async function testConnection(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
): Promise<ConnectionTestResult> {
  if (!connection.credentials.apiKey) {
    return { outcome: 'not_verified', status: null }
  }

  if (connection.provider === 'myfatoorah') return testMyfatoorah(connection, fetchImpl)
  if (connection.provider === 'tap') return testTap(connection, fetchImpl)
  if (connection.provider === 'upayments') return testUpayments(connection, fetchImpl)

  return { outcome: 'not_verified', status: null }
}
