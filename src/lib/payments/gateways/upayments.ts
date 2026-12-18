import crypto from 'node:crypto'
import { fromMinor, toMinor } from '@/lib/money'
import { isSupportedCurrency } from '@/lib/money/currencies'
import {
  GatewayError,
  type GatewayCheckout,
  type GatewayCheckoutRequest,
  type GatewayConnection,
  type GatewayEventKind,
  type GatewayEventPeek,
  type GatewayFetch,
  type GatewayMode,
  type GatewayRefundInfo,
  type GatewayRefundReference,
  type GatewayStatus,
  type GatewayStatusKey,
  type GatewayStatusResult,
  type GatewayVerifiedEvent,
  type GatewayWebhookHeaders,
  type PaymentGateway,
  PROVIDER_REJECTED_CODE,
  findProviderCode,
  providerRefusalMessage,
  providerStatusFailureMessage,
  readProviderCode,
} from './types'
import {
  classifyProviderFailure,
  providerFailureCode,
  type ProviderOperation,
} from './provider-failure'

/**
 * The UPayments connector.
 *
 * The connector is built from a connection only: it never reads the environment, so
 * the same code serves the platform connection and (later) a tenant connection. The
 * HTTP client is injected too, so a test never reaches the network.
 *
 * Documentation: https://developers.upayments.com
 * - Add a charge: https://developers.upayments.com/reference/addcharge
 * - Check a payment status: https://developers.upayments.com/reference/checkpaymentstatus
 * - The webhook: https://developers.upayments.com/reference/webhook
 * - Validating an incoming webhook signature:
 *   https://developers.upayments.com/reference/validating-incoming-webhook-signatures
 * - The signature of an outgoing call:
 *   https://developers.upayments.com/reference/hmac-authentication
 */

/**
 * The host of the API of UPayments, per environment.
 *
 * The sandbox and the live environment live on two hosts: the account of one of
 * them never talks to the other one.
 */
export const UPAYMENTS_BASE_URLS: Record<GatewayMode, string> = {
  sandbox: 'https://sandboxapi.upayments.com/api/v1/',
  live: 'https://uapi.upayments.com/api/v1/',
}

/**
 * The domain the hosted checkout of UPayments lives under.
 *
 * The session of the payment is read out of the address of the checkout, and
 * only out of an address UPayments owns: a text that names another host names
 * no session of the provider, and a session that was read from a host nobody
 * controls is not a session of ours.
 */
export const UPAYMENTS_CHECKOUT_DOMAIN = 'upayments.com'

/**
 * Whether a host belongs to UPayments.
 *
 * The host is the one of the domain itself or one of its subdomains: the
 * checkout of the sandbox lives on a host of its own
 * (`sandbox.upayments.com`), and a host that only ends with the name of the
 * domain belongs to nobody.
 */
export function isUpaymentsCheckoutHost(host: string): boolean {
  const name = (host ?? '').trim().toLowerCase()
  if (name === '') return false
  return name === UPAYMENTS_CHECKOUT_DOMAIN || name.endsWith('.' + UPAYMENTS_CHECKOUT_DOMAIN)
}

/**
 * The session of the payment, read out of the address of the checkout.
 *
 * The documented answer of UPayments puts the session in the address of the
 * checkout and nowhere else:
 *
 *   { "status": true, "data": { "link": "https://sandbox.upayments.com?session_id=..." } }
 *
 * The session is what the provider can be asked about before any attempt
 * exists: the track id of an attempt only exists from the moment the customer
 * chose a payment method.
 *
 * The address is only read when it is an https address of UPayments. A text
 * that names another host is never the address of the provider, and the
 * session of another host is not a session of ours.
 */
export function readUpaymentsSessionFromLink(link: string): string | null {
  let url: URL
  try {
    url = new URL((link ?? '').trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (!isUpaymentsCheckoutHost(url.hostname)) return null

  const session = (url.searchParams.get('session_id') ?? '').trim()
  return session === '' ? null : session
}

/**
 * The path every call of the API lives under.
 *
 * The signature of an outgoing call does not cover this prefix: the provider
 * signs the path of the call as it is written after it. The prefix is therefore
 * never part of a signed string.
 */
export const UPAYMENTS_API_PATH_PREFIX = '/api/v1/'

/**
 * The url of a call of the API, and the path the provider signs.
 *
 * The provider signs the path of the call as it is written after /api/v1/ :
 * the prefix is not part of the signed string, and neither is
 * the leading slash. Both are built here, so a call can never be signed
 * with a path that is not the one that is called.
 */
export interface UpaymentsCall {
  /** The url the call goes to. */
  url: string
  /** The path the provider signs: the path of the call after /api/v1/. */
  signedPath: string
}

/** Builds the url of a call and the path the provider signs, from one text. */
export function upaymentsCall(baseUrl: string, path: string): UpaymentsCall {
  const relative = path.replace(/^\/+/, '')
  return { url: baseUrl + relative, signedPath: relative }
}

/** The header UPayments signs its webhooks with. */
export const UPAYMENTS_SIGNATURE_HEADER = 'X-Signature'

/** The header UPayments writes the moment of the signature in. */
export const UPAYMENTS_TIMESTAMP_HEADER = 'X-Timestamp'

/**
 * How far the moment of a webhook may be from the moment of the server, in
 * seconds.
 *
 * A notification that arrives with an old moment is a replay of an old
 * notification, and one that arrives with a moment of the future is a guess.
 * Both are refused.
 */
export const UPAYMENTS_WEBHOOK_MAX_AGE_SECONDS = 300

/**
 * The longest reference the provider accepts in `order.id`.
 *
 * The reference of our own order travels in two fields of the body, and the
 * provider accepts a different number of characters in each of them. A longer
 * reference is refused instead of being cut: a cut reference is not the
 * reference of the order any more.
 */
export const UPAYMENTS_MAX_ORDER_ID_LENGTH = 40

/** The longest reference the provider accepts in `reference.id`. */
export const UPAYMENTS_MAX_REFERENCE_ID_LENGTH = 35

/**
 * The results of a transaction of UPayments, as the provider names them.
 *
 * `CAPTURED` is the only result that carries the money. A result that names a
 * failure is a failure of this attempt: the customer may still pay the same
 * invoice again. `REFUND` is the signal that the money went back.
 */
const UPAYMENTS_RESULT_MAP: Record<string, GatewayStatus> = {
  CAPTURED: 'paid',
  'NOT CAPTURED': 'failed',
  CANCELED: 'failed',
  CANCELLED: 'failed',
  FAILED: 'failed',
  DECLINED: 'failed',
  VOIDED: 'failed',
  ERROR: 'failed',
  REFUND: 'refunded',
  AUTHORIZED: 'pending',
  APPROVED: 'pending',
  PENDING: 'pending',
}

/**
 * Maps the result of a transaction of UPayments to the status of the gateway
 * layer.
 *
 * A result the documentation does not name is pending, never paid: the money
 * may still arrive, so nothing is closed on a guess.
 */
export function mapUpaymentsResult(result: string | null | undefined): GatewayStatus {
  const key = (result ?? '').trim().toUpperCase()
  if (key === '') return 'pending'
  return UPAYMENTS_RESULT_MAP[key] ?? 'pending'
}

/**
 * The signature of a call or of a webhook of UPayments.
 *
 * The string the provider signs is the moment of the call, the method of the
 * call, the path of the call and the body of the call, with no separator but
 * the method itself. The result is written in base64.
 */
export function upaymentsSignature(
  timestamp: string,
  method: string,
  path: string,
  rawBody: string,
  secret: string,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(timestamp + method + path + rawBody, 'utf8')
    .digest('base64')
}

/** Decodes a base64 signature, or null when the text is not one. */
function decodeBase64(value: string): Buffer | null {
  const text = (value ?? '').trim()
  if (text === '') return null
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null
  const buffer = Buffer.from(text, 'base64')
  if (buffer.length === 0) return null
  return buffer
}

/**
 * A constant-time comparison of two base64 signatures.
 *
 * Both signatures are decoded first: two signatures of a different length never
 * match, and the comparison itself is only made on buffers of the same length.
 */
export function upaymentsSignaturesMatch(expected: string, received: string): boolean {
  const left = decodeBase64(expected)
  const right = decodeBase64(received)
  if (!left || !right) return false
  if (left.length !== right.length) return false
  return crypto.timingSafeEqual(left, right)
}

/** Reads a dotted path out of a parsed JSON payload. */
function valueAtPath(root: unknown, path: string): unknown {
  let current: unknown = root
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

/**
 * The exact text of a value the provider sent.
 *
 * A number becomes its shortest round-trip decimal text, so `12.345` stays
 * `12.345` and never becomes a float the money module has to guess about.
 */
function textValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/**
 * The boolean a provider writes, when it writes one.
 *
 * It is null when the provider names no boolean: nothing is decided on a
 * guess.
 */
function readBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value !== 0 : null
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true') return true
    if (text === 'false') return false
  }
  return null
}

/**
 * The first of the paths that names a value.
 *
 * The provider publishes a field under several names in its answers; the
 * documented one is tried first and the others are only fallbacks.
 */
function firstText(root: unknown, paths: readonly string[]): string | null {
  for (const path of paths) {
    const value = textValue(valueAtPath(root, path))
    if (value !== null) return value
  }
  return null
}

/**
 * The currency of a payload, as the provider names it.
 *
 * The code is trimmed and written in upper case: the provider names a
 * currency, never a spelling of it.
 */
function readCurrency(value: unknown): string | null {
  const text = textValue(value)
  if (!text) return null
  const code = text.trim().toUpperCase()
  return code === '' ? null : code
}

/**
 * The mobile of the customer, as the provider wants it.
 *
 * The provider takes a number with the country code and nothing else: the
 * spaces and the dashes of our own form are removed, the international
 * prefix 00 becomes a plus, and a local number of Kuwait gets the country
 * of the account. A value that is not a number the provider accepts is left
 * out of the body.
 */
export function normalizeUpaymentsMobile(value: string | undefined): string | null {
  const text = (value ?? '').trim()
  if (text === '') return null
  const digits = text.replace(/\D+/g, '')
  if (digits === '') return null

  let candidate: string
  if (text.startsWith('+')) {
    candidate = '+' + digits
  } else if (text.startsWith('00')) {
    // The international prefix of many countries is 00.
    candidate = '+' + digits.slice(2)
  } else {
    candidate = digits
  }

  // A local number of Kuwait carries no country code: the country of the
  // account is added to it.
  if (/^\d{8}$/.test(candidate)) {
    candidate = '+965' + candidate
  }

  // The provider takes a number with the country code and nothing else: a
  // number that is not one of those is left out of the body.
  if (!/^\+[1-9]\d{6,14}$/.test(candidate)) return null

  return candidate
}

/**
 * The moment of a transaction, as the provider says it.
 *
 * A moment that names no zone is a moment of Kuwait: the provider writes its
 * transactions in the time of its own country. A moment that names a zone is
 * kept as it is, and a moment that names no moment at all is nothing.
 */
export function readUpaymentsMoment(value: unknown): Date | null {
  const text = textValue(value)
  if (!text) return null

  // A moment with a zone of its own is read as it is written.
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const date = new Date(text)
    return Number.isNaN(date.getTime()) ? null : date
  }

  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?$/.exec(
      text,
    )
  // A text that is not a moment is no moment at all: it is never read as
  // one, because a moment that is guessed is a wrong moment.
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4] ?? '0')
  const minute = Number(match[5] ?? '0')
  const second = Number(match[6] ?? '0')
  const fraction = match[7]

  if (month < 1 || month > 12) return null
  if (day < 1 || day > 31) return null
  if (hour > 23 || minute > 59 || second > 59) return null

  // The fraction of a second may carry more digits than the millisecond
  // holds: the ones that are too many are dropped.
  const millis = fraction ? Number(fraction.slice(0, 3).padEnd(3, '0')) : 0

  // Kuwait is at +03:00 the whole year: it has no daylight saving time.
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, millis)

  const date = new Date(utc - 3 * 60 * 60 * 1000)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * The identity of an event of UPayments, read without verifying it.
 *
 * Reading the identity is a lookup: it tells the pipeline which row the event
 * belongs to, so the row's own connection can verify the signature. Nothing is
 * written from it.
 */
export interface UpaymentsEvent extends GatewayEventPeek {
  /** The result of the transaction, as the provider names it. */
  result: string | null
}

/**
 * Reads the identity of an event of UPayments out of its raw body.
 *
 * The track id is the reference of the provider for the transaction, and it is
 * the only field every notification carries: a body without one names no
 * transaction of ours.
 */
export function parseUpaymentsEvent(rawBody: string): UpaymentsEvent | null {
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return null
  }

  if (!payload || typeof payload !== 'object') return null

  const record = payload as Record<string, unknown>
  const providerRef = firstText(record, ['track_id', 'trackId'])
  if (!providerRef) return null

  // Our own reference of the order travels in the field the provider
  // echoes it in. The id of the order of the provider is its own number and
  // is never ours: a payment of another merchant would carry ours by
  // accident, and the row of another order would be paid.
  const orderRef = firstText(record, ['requested_order_id', 'merchant_requested_order_id'])
  const result = textValue(record.result)

  const kind: GatewayEventKind =
    (result ?? '').trim().toUpperCase() === 'REFUND' ? 'refund' : 'payment'

  return {
    eventCode: result ?? 'payment',
    kind,
    handled: true,
    orderRef,
    providerRef,
    result,
    raw: payload,
  }
}

/** The options of the connector. A test injects its own clock. */
export interface UpaymentsGatewayOptions {
  /** The clock of the connector, in milliseconds since the epoch. */
  now?: () => number
}

class UpaymentsGateway implements PaymentGateway {
  readonly provider = 'upayments' as const

  private readonly connection: GatewayConnection
  private readonly fetchImpl: GatewayFetch
  private readonly now: () => number

  constructor(
    connection: GatewayConnection,
    fetchImpl: GatewayFetch,
    options: UpaymentsGatewayOptions = {},
  ) {
    this.connection = connection
    this.fetchImpl = fetchImpl
    this.now = options.now ?? (() => Date.now())
  }

  private get baseUrl(): string {
    return UPAYMENTS_BASE_URLS[this.connection.mode]
  }

  private get secret(): string {
    return this.connection.credentials.webhookSecret
  }

  async createCheckout(request: GatewayCheckoutRequest): Promise<GatewayCheckout> {
    if (!this.connection.credentials.apiKey) {
      throw new GatewayError('The UPayments connection carries no API key')
    }
    if (!this.secret) {
      // The call is signed with the secret key of the account: without it the
      // provider refuses the call, so the connector refuses it first.
      throw new GatewayError('The UPayments connection carries no secret key')
    }

    const orderRef = (request.orderRef ?? '').trim()
    if (orderRef === '') {
      throw new GatewayError('The order reference of the payment is empty')
    }
    if (orderRef.length > UPAYMENTS_MAX_ORDER_ID_LENGTH) {
      throw new GatewayError(
        'The order reference of UPayments is longer than the ' +
          String(UPAYMENTS_MAX_ORDER_ID_LENGTH) +
          ' characters it accepts',
      )
    }
    if (orderRef.length > UPAYMENTS_MAX_REFERENCE_ID_LENGTH) {
      throw new GatewayError(
        'The order reference of UPayments is longer than the ' +
          String(UPAYMENTS_MAX_REFERENCE_ID_LENGTH) +
          ' characters it accepts as a reference',
      )
    }

    // The amount travels as a JSON number, as the contract of the provider asks.
    // It is built from the minor units: the exact decimal text is written first
    // and read back as a number, so 50.000 stays 50 and 12.345 stays 12.345.
    const amountText = fromMinor(request.amountMinor, request.currency)
    const amount = Number(amountText)
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new GatewayError('The amount of the checkout cannot be sent to UPayments')
    }

    const mobile = normalizeUpaymentsMobile(request.customer.phone)

    const body: Record<string, unknown> = {
      order: {
        id: orderRef,
        reference: orderRef,
        description: 'PosPay yearly plan',
        currency: request.currency,
        amount,
      },
      reference: { id: orderRef },
      language: request.language === 'AR' ? 'ar' : 'en',
      customer: {
        uniqueId: orderRef,
        name: request.customer.name,
        email: request.customer.email,
        ...(mobile ? { mobile } : {}),
      },
      returnUrl: request.callbackUrl,
      cancelUrl: request.errorUrl,
      notificationUrl: this.notificationUrl(request),
      // The provider asks for the tokens of the payment method; the customer
      // chooses the method on the page of the provider, so there are none yet.
      tokens: {},
    }

    const payload = await this.request('POST', 'charge', body)

    // An answer that says the provider refused is a refusal: the provider
    // read the request and said no, so the call reached it. The code of the
    // provider is kept, and the words it wrote in its own message are not.
    const status = valueAtPath(payload, 'status')
    if (status === false) {
      throw new GatewayError(
        providerRefusalMessage('UPayments', findProviderCode(payload)),
        undefined,
        PROVIDER_REJECTED_CODE,
      )
    }
    if (status !== true) {
      // An answer that does not say whether the request was accepted is not
      // an answer anybody can use: it is a fault of the integration, and the
      // caller is told that the provider could not be reached.
      throw new GatewayError(
        'UPayments answered the checkout without saying whether it was accepted',
      )
    }

    const redirectUrl = firstText(payload, [
      'data.link',
      'data.paymentUrl',
      'paymentUrl',
      'payment_link',
    ])
    if (!redirectUrl) {
      throw new GatewayError('UPayments answered the checkout without a payment link')
    }

    // The track id only exists once the customer chose a payment method, so
    // the row of the payment may carry none.
    const providerRef = firstText(payload, ['track_id', 'trackId', 'data.track_id'])

    // The session id is the reference of the payment from the moment the
    // checkout was made: it is what the provider can be asked about before
    // any attempt exists (https://developers.upayments.com/reference/checkpaymentstatus).
    //
    // The documented answer of the provider puts the session in the address
    // of the checkout and nowhere else, so the address is read first. The
    // address is only read when it is the address of UPayments: a text that
    // names another host names no session of ours.
    const providerSessionId =
      readUpaymentsSessionFromLink(redirectUrl) ??
      firstText(payload, [
        'data.session_id',
        'session_id',
        'data.sessionId',
        'sessionId',
      ])

    return {
      providerRef,
      redirectUrl,
      // The answer of a charge names no currency: the currency of the invoice
      // is the currency of the order.
      currency: null,
      providerSessionId,
    }
  }

  verifyWebhook(rawBody: string, headers: GatewayWebhookHeaders): GatewayVerifiedEvent | null {
    const secret = this.secret
    if (!secret) return null

    const signature = headers.get(UPAYMENTS_SIGNATURE_HEADER)
    const timestamp = headers.get(UPAYMENTS_TIMESTAMP_HEADER)
    if (!signature || !timestamp) return null

    const stamp = timestamp.trim()
    if (!/^\d+$/.test(stamp)) return null

    const seconds = Number(stamp)
    if (!Number.isFinite(seconds)) return null

    // A notification of another moment is a replay: it is refused.
    const now = Math.floor(this.now() / 1000)
    if (Math.abs(now - seconds) > UPAYMENTS_WEBHOOK_MAX_AGE_SECONDS) return null

    // The url the provider signs is the url we gave it at the checkout. It is
    // never built from the host of the request: a party that knows our host
    // must not be able to sign a notification of its own.
    const notificationUrl = (this.connection.webhookUrl ?? '').trim()
    if (notificationUrl === '') return null

    const expected = upaymentsSignature(stamp, 'POST', notificationUrl, rawBody, secret)
    if (!upaymentsSignaturesMatch(expected, signature)) return null

    const parsed = parseUpaymentsEvent(rawBody)
    if (!parsed) return null

    const payload = parsed.raw as Record<string, unknown>
    const result = parsed.result
    const amount = firstText(payload, ['total_price', 'amount'])
    const currency = readCurrency(valueAtPath(payload, 'currency_type') ?? payload.currency)

    return {
      eventCode: parsed.eventCode,
      kind: parsed.kind,
      handled: parsed.handled,
      orderRef: parsed.orderRef,
      providerRef: parsed.providerRef,
      paymentStatus: parsed.kind === 'payment' ? mapUpaymentsResult(parsed.result) : undefined,
      amount,
      currency,
      refundStatus: parsed.kind === 'refund' ? result : null,
      refundId: parsed.kind === 'refund' ? parsed.providerRef : null,
      refundAmount: parsed.kind === 'refund' ? amount : null,
      disputeStatus: null,
      disputeId: null,
      // The provider says when nothing will change any more: the payment
      // link expired and no other attempt can be made on it.
      terminal: readBoolean(payload.isTerminalStatus),
      // The whole body of the notification is signed, so the whole body is
      // the signed data.
      signedData: payload,
      raw: parsed.raw,
    }
  }

  async fetchStatus(
    reference: string,
    keyType: GatewayStatusKey = 'providerRef',
  ): Promise<GatewayStatusResult> {
    if (keyType === 'orderRef') {
      // UPayments knows a transaction by its track id only: there is no
      // lookup by the reference we sent with it.
      throw new GatewayError(
        'UPayments cannot look a payment up by our own order reference',
        undefined,
        'UNSUPPORTED_LOOKUP',
      )
    }

    const key = (reference ?? '').trim()
    if (key === '') {
      throw new GatewayError('The reference of the payment is empty')
    }

    // The provider knows a transaction by the track id of the attempt, and by
    // the session the attempts belong to. The session is the reference to ask
    // about when no attempt exists yet: it is the payment from the moment the
    // checkout was made, and the attempts of that session are its attempts.
    const { transaction, orderRef } =
      keyType === 'sessionRef'
        ? await this.readSession(key)
        : await this.readTransaction(key)

    const result = textValue(transaction.result)
    const status = mapUpaymentsResult(result)

    // The currency of the transaction decides. The currency of the account is
    // never put in its place: a payment in another currency would pass as a
    // payment of the currency of the plan.
    const currency = readCurrency(transaction.currency_type ?? transaction.currency)

    const amountText = textValue(transaction.total_price ?? transaction.amount)
    if (amountText === null) {
      throw new GatewayError('UPayments answered the status query without an amount')
    }

    let amountMinor: bigint | null = null
    if (currency && isSupportedCurrency(currency)) {
      try {
        amountMinor = toMinor(amountText, currency)
      } catch {
        amountMinor = null
      }
    }

    return {
      status,
      providerStatus: result,
      amountMinor,
      currency,
      baseCurrency: this.connection.baseCurrency,
      providerRef: textValue(transaction.track_id) ?? key,
      providerTransactionId: status === 'paid' ? textValue(transaction.track_id) ?? undefined : undefined,
      // The reference of our order is the one the provider calls
      // merchant_requested_order_id: its own order_id is its own number.
      orderRef,
      amount: amountText,
      paidAt: readUpaymentsMoment(transaction.transaction_date),
      // The provider says when nothing will change any more: the payment
      // link expired and no other attempt can be made.
      terminal: readBoolean(transaction.isTerminalStatus),
    }
  }

  /**
   * The refunds of a transaction of UPayments are not read in this release.
   *
   * UPayments sends no webhook of a refund: a refund is a matter of the super
   * admin, and the connector says so instead of answering that a payment has
   * no refund.
   */
  async fetchRefundStatus(_invoiceReference: string): Promise<GatewayRefundInfo[]> {
    throw new GatewayError(
      'The refunds of UPayments are not read in this release',
      undefined,
      'UNSUPPORTED',
    )
  }

  /**
   * Reads the charge a refund belongs to, server to server.
   *
   * The whole body of the notification of UPayments is signed, so the track id
   * it carries is the reference of the transaction itself. The transaction is
   * read again from the provider, and only a transaction the provider calls a
   * refund names a charge: anything else names none, and the event is then
   * refused like an event of an unknown reference.
   */
  async resolveRefundReference(refundId: string): Promise<GatewayRefundReference | null> {
    const trackId = (refundId ?? '').trim()
    if (trackId === '') return null

    const { transaction, orderRef } = await this.readTransaction(trackId)

    const result = textValue(transaction.result)
    if ((result ?? '').trim().toUpperCase() !== 'REFUND') return null

    return {
      providerRef: textValue(transaction.track_id) ?? trackId,
      status: result,
      amount: textValue(transaction.total_price ?? transaction.amount),
      currency: readCurrency(transaction.currency_type ?? transaction.currency),
      // The order reference the provider confirmed: the row of the charge is
      // found by it when the row carries no reference of the provider.
      orderRef,
    }
  }

  /**
   * Where UPayments sends its webhook.
   *
   * The connection carries it: it is the url we gave the provider at the
   * checkout, and the signature of a notification covers it.
   */
  private notificationUrl(request?: GatewayCheckoutRequest): string {
    const fromConnection = (this.connection.webhookUrl ?? '').trim()
    if (fromConnection !== '') return fromConnection

    const fromRequest = (request?.webhookUrl ?? '').trim()
    if (fromRequest !== '') return fromRequest

    throw new GatewayError('The webhook url of the UPayments payment cannot be built')
  }

  /**
   * Reads a transaction of UPayments from the provider.
   *
   * The answer of the provider carries the transaction under data.transaction.
   */
  private async readTransaction(
    trackId: string,
  ): Promise<{
    transaction: Record<string, unknown>
    payload: unknown
    orderRef: string
  }> {
    return this.readStatus('get-payment-status/' + encodeURIComponent(trackId))
  }

  /**
   * Reads the session of a payment of UPayments.
   *
   * The provider knows the payment of a session by the session id, and the
   * session is what a checkout is: the attempts of the customer belong to it.
   * It is the reference to ask about when the row of the link carries no
   * attempt yet, and it is the reference that survives a failed attempt.
   */
  private async readSession(
    sessionId: string,
  ): Promise<{
    transaction: Record<string, unknown>
    payload: unknown
    orderRef: string
  }> {
    return this.readStatus(
      'get-payment-status?session_id=' + encodeURIComponent(sessionId),
    )
  }

  /**
   * Reads a transaction of UPayments from the provider.
   *
   * The answer of the provider carries the transaction under data.transaction.
   */
  private async readStatus(path: string): Promise<{
    transaction: Record<string, unknown>
    payload: unknown
    orderRef: string
  }> {
    const payload = await this.request('GET', path, undefined, 'status')

    // The same rule as the checkout: a refusal the provider states is a
    // refusal, and an answer that states nothing is an answer nobody can use.
    const status = valueAtPath(payload, 'status')
    if (status === false) {
      throw new GatewayError(
        providerRefusalMessage('UPayments', findProviderCode(payload), 'the status query'),
        undefined,
        PROVIDER_REJECTED_CODE,
      )
    }
    if (status !== true) {
      throw new GatewayError(
        'UPayments answered the status query without saying whether it was accepted',
      )
    }

    const transaction = valueAtPath(payload, 'data.transaction')
    if (!transaction || typeof transaction !== 'object') {
      throw new GatewayError('UPayments answered the status query without a transaction')
    }

    const record = transaction as Record<string, unknown>

    // The reference of our own order is the one the provider calls
    // merchant_requested_order_id. It is never an empty text: a payment of
    // another order would then pass the check of the pipeline.
    const orderRef = textValue(record.merchant_requested_order_id)
    if (!orderRef) {
      throw new GatewayError(
        'UPayments answered the status query without the order reference of ours',
      )
    }

    return { transaction: record, payload, orderRef }
  }

  /**
   * Makes a call to the provider.
   *
   * Every call is signed: the moment of the call, the method of the call, the
   * path of the call and the body of the call are signed with the secret key of
   * the account.
   */
  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    operation: ProviderOperation = 'checkout',
  ): Promise<unknown> {
    const apiKey = this.connection.credentials.apiKey
    if (!apiKey) {
      throw new GatewayError('The UPayments connection carries no API key')
    }
    const secret = this.secret
    if (!secret) {
      // The call is signed with the secret key of the account: without it
      // the provider refuses the call, so the connector refuses it first.
      throw new GatewayError('The UPayments connection carries no secret key')
    }

    const rawBody = body === undefined ? '' : JSON.stringify(body)
    const call = upaymentsCall(this.baseUrl, path)
    const timestamp = String(Math.floor(this.now() / 1000))
    const signature = upaymentsSignature(timestamp, method, call.signedPath, rawBody, secret)

    // The two headers of the format are sent on every call, the one with a
    // body and the one without: the provider refuses a call that asks for
    // another format.
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [UPAYMENTS_TIMESTAMP_HEADER]: timestamp,
      [UPAYMENTS_SIGNATURE_HEADER]: signature,
    }

    const init: { method: string; headers: Record<string, string>; body?: string } = {
      method,
      headers,
    }
    if (body !== undefined) init.body = rawBody

    let response
    try {
      response = await this.fetchImpl(call.url, init)
    } catch (error) {
      throw new GatewayError(
        'UPayments could not be reached: ' +
          (error instanceof Error ? error.message : String(error)),
      )
    }

    if (!response.ok) {
      // Only the status of the answer and the code of the provider are kept:
      // the body of a refusal is written by the provider and may carry the
      // data of the customer of the payment.
      //
      // The kind of the failure is decided here, with the provider, the
      // operation and the code of the answer: a reference the provider does
      // not know is a 4xx, and a fault of the provider is a 502.
      const code = await readProviderCode(response)
      const kind = classifyProviderFailure(
        'upayments',
        operation,
        response.status,
        code,
      )
      throw new GatewayError(
        providerStatusFailureMessage('UPayments', response.status, code),
        response.status,
        providerFailureCode(kind),
      )
    }

    try {
      return await response.json()
    } catch {
      throw new GatewayError('UPayments answered with a body that is not JSON')
    }
  }
}

/**
 * Builds the UPayments connector of a connection.
 *
 * The connector never reads the environment: the connection carries the keys
 * of the account and the environment it talks to.
 */
export function createUpaymentsGateway(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
  options?: UpaymentsGatewayOptions,
): PaymentGateway {
  return new UpaymentsGateway(connection, fetchImpl, options ?? {})
}
