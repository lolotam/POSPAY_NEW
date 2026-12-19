import crypto from 'node:crypto'
import { fromMinor, toMinor } from '@/lib/money'
import { isSupportedCurrency, PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { tapKeyMatchesMode } from './connections'
import {
  GatewayError,
  type GatewayCheckout,
  type GatewayCheckoutRequest,
  type GatewayConnection,
  type GatewayEventKind,
  type GatewayEventPeek,
  type GatewayFetch,
  type GatewayRefundInfo,
  type GatewayRefundReference,
  type GatewayStatus,
  type GatewayStatusKey,
  type GatewayStatusResult,
  type GatewayVerifiedEvent,
  type GatewayWebhookHeaders,
  type PaymentGateway,
  providerStatusFailureMessage,
  readProviderCode,
} from './types'
import {
  classifyProviderFailure,
  providerFailureCode,
  type ProviderOperation,
} from './provider-failure'

/**
 * The Tap Payments connector.
 *
 * The connector is built from a connection only: it never reads the environment, so
 * the same code serves the platform connection and (later) a tenant connection. The
 * HTTP client is injected too, so a test never reaches the network.
 *
 * Documentation: https://developers.tap.company
 * - Create a charge: https://developers.tap.company/reference/create-a-charge
 * - Retrieve a charge: https://developers.tap.company/reference/retrieve-a-charges
 * - Charges and their statuses: https://developers.tap.company/reference/charges
 * - Webhook and the signature: https://developers.tap.company/docs/webhook
 */

/**
 * The host of the API of Tap.
 *
 * The host is the same for the sandbox and for the live environment: the key of
 * the account tells the two apart.
 */
export const TAP_BASE_URL = 'https://api.tap.company/v2/'

/** The header Tap signs its webhooks with. */
export const TAP_SIGNATURE_HEADER = 'hashstring'

/**
 * The source of the payment of Tap: the page of Tap, with KNET and cards.
 *
 * It answers with the url of the page of the payment, which is where the customer
 * has to go.
 */
export const TAP_CHECKOUT_SOURCE_ID = 'src_all'

/**
 * The statuses of a charge of Tap.
 *
 * `CAPTURED` is the only status that carries the money. `INITIATED` means the
 * customer is still paying. Every other status of the documentation is a
 * failure of this attempt.
 */
const TAP_STATUS_MAP: Record<string, GatewayStatus> = {
  CAPTURED: 'paid',
  INITIATED: 'pending',
  ABANDONED: 'failed',
  CANCELLED: 'failed',
  FAILED: 'failed',
  DECLINED: 'failed',
  RESTRICTED: 'failed',
  VOID: 'failed',
  TIMEDOUT: 'failed',
  UNKNOWN: 'failed',
}

/**
 * Maps the status of a charge of Tap to the status of the gateway layer.
 *
 * A status the documentation does not name is pending, never paid: the money may
 * still arrive, so nothing is closed on a guess.
 */
export function mapTapStatus(chargeStatus: string | null | undefined): GatewayStatus {
  const key = (chargeStatus ?? '').trim().toUpperCase()
  return TAP_STATUS_MAP[key] ?? 'pending'
}

/** The fields Tap signs, in the order it publishes them. */
export interface TapSignedFields {
  id: string
  amount: string
  currency: string
  gatewayReference: string
  paymentReference: string
  status: string
  created: string
}

/**
 * The canonical string Tap signs.
 *
 * The fields follow each other with no separator but the `x` of the name of the
 * field, as the provider publishes them:
 * `x_id{id}x_amount{amount}x_currency{currency}x_gateway_reference{…}`,
 * `x_payment_reference{…}x_status{status}x_created{created}`.
 *
 * The amount is written at the decimals of the currency of the transaction: the
 * body of the provider carries `1.0` and the signature carries `1.000` for the
 * Kuwaiti dinar.
 */
export function tapCanonicalString(fields: TapSignedFields): string {
  return (
    'x_id' +
    fields.id +
    'x_amount' +
    fields.amount +
    'x_currency' +
    fields.currency +
    'x_gateway_reference' +
    fields.gatewayReference +
    'x_payment_reference' +
    fields.paymentReference +
    'x_status' +
    fields.status +
    'x_created' +
    fields.created
  )
}

/** The hex HMAC-SHA256 of the canonical string, with the secret key of the account. */
export function tapSignature(canonical: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
}

/**
 * A constant-time comparison of two hex signatures.
 *
 * A signature that is not hex at all never matches, and two signatures of a
 * different length never match: the comparison itself is only made on buffers of
 * the same length.
 */
export function tapSignaturesMatch(expectedHex: string, receivedHex: string): boolean {
  const received = receivedHex.trim().toLowerCase()
  if (!/^[0-9a-f]+$/.test(received)) return false
  if (received.length !== expectedHex.length) return false
  return crypto.timingSafeEqual(
    Buffer.from(expectedHex, 'utf8'),
    Buffer.from(received, 'utf8'),
  )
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
 * The currencies of ISO 4217 that use three decimals.
 */
const TAP_THREE_DECIMAL_CURRENCIES = ['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD']

/**
 * The currencies of ISO 4217 that use no decimals at all.
 */
const TAP_ZERO_DECIMAL_CURRENCIES = ['JPY', 'KRW']

/**
 * The number of decimals the currency of a transaction uses.
 *
 * The provider signs the amount of a transaction at the decimals of the
 * currency of that transaction: a dollar is signed with two decimals and a
 * dinar with three. The decimals are therefore the ones of ISO 4217 and not
 * the ones of the currencies the product supports: a charge in a currency
 * the product does not support is still signed at the decimals of that
 * currency.
 */
export function tapAmountDecimals(currency: string | null | undefined): number {
  const code = (currency ?? '').trim().toUpperCase()
  if (TAP_THREE_DECIMAL_CURRENCIES.includes(code)) return 3
  if (TAP_ZERO_DECIMAL_CURRENCIES.includes(code)) return 0
  return 2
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
 * The currency the decimals of an amount are read with.
 *
 * The currency of the transaction decides. The event names its own currency,
 * and that currency is used even when the product does not support it: a
 * charge in dollars is signed in dollars. A transaction that names no
 * currency falls back to the currency of the account, and an account that
 * names none falls back to the currency of the platform.
 */
function resolvedCurrency(chargeCurrency: string | null, accountCurrency: string): string {
  const named = (chargeCurrency ?? '').trim().toUpperCase()
  if (named !== '') return named

  const account = (accountCurrency ?? '').trim().toUpperCase()
  if (account !== '') return account

  return PLATFORM_BILLING_CURRENCY
}

/**
 * The amount of a charge as the provider signs it: written at the decimals of the
 * currency, without ever rounding its value.
 */
function signedAmount(amountText: string, currency: string): string {
  const trimmed = (amountText ?? '').trim()
  const decimals = tapAmountDecimals(currency)

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed)
  if (!match) {
    // An amount that is not a decimal is signed as it came: the signature
    // then fails and the event is refused.
    return trimmed
  }

  const sign = match[1]
  const whole = match[2]
  const fraction = (match[3] ?? '').replace(/0+$/, '')

  // An amount with more decimals than the currency keeps them: the value is
  // never rounded into the amount of the order.
  if (fraction.length > decimals) return trimmed

  if (decimals === 0) return sign + whole

  return sign + whole + '.' + fraction.padEnd(decimals, '0')
}

/**
 * The moment the money arrived, as the provider says it.
 *
 * Tap publishes the moment of every step of the charge in `activities[]`, and the
 * capture is one of those steps: the earliest capture is the moment the money
 * arrived. The moment the charge was created is never used: a charge may sit
 * open for days.
 */
function readTapPaidAt(payload: unknown): Date | null {
  const activities = valueAtPath(payload, 'activities')
  if (!Array.isArray(activities)) return null

  const times: number[] = []
  for (const entry of activities) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const status = (textValue(record.status) ?? '').trim().toUpperCase()
    if (status !== 'CAPTURED') continue
    const moment = readTapMoment(record.created)
    if (moment) times.push(moment.getTime())
  }

  if (times.length > 0) return new Date(Math.min(...times))
  return null
}

/** A moment of Tap: milliseconds since the epoch, or a text of a date. */
function readTapMoment(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }

  const text = textValue(value)
  if (!text) return null

  if (/^\d+$/.test(text)) {
    const date = new Date(Number(text))
    return Number.isNaN(date.getTime()) ? null : date
  }

  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * The identity of an event of Tap, read without verifying it.
 *
 * Reading the identity is a lookup: it tells the pipeline which row the event
 * belongs to, so the row's own connection can verify the signature. Nothing is
 * written from it.
 */
export interface TapEvent extends GatewayEventPeek {
  /** The object of the payload: `charge`, `refund` or anything else. */
  object: string
}

/**
 * Reads the identity of an event of Tap out of its raw body.
 *
 * Tap names the event by the object of the payload. A charge is a payment of
 * ours, a refund is a refund of a payment of ours: both are applied. Any other
 * object carries no payment of ours, so it changes nothing.
 */
export function parseTapEvent(rawBody: string): TapEvent | null {
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return null
  }

  if (!payload || typeof payload !== 'object') return null

  const object = textValue((payload as Record<string, unknown>).object)
  if (!object) return null

  const kind: GatewayEventKind =
    object === 'charge' ? 'payment' : object === 'refund' ? 'refund' : 'unknown'

  return {
    eventCode: object,
    kind,
    handled: kind === 'payment' || kind === 'refund',
    orderRef: textValue(valueAtPath(payload, 'reference.order')),
    providerRef: textValue((payload as Record<string, unknown>).id),
    object,
    raw: payload,
  }
}

class TapGateway implements PaymentGateway {
  readonly provider = 'tap' as const

  private readonly connection: GatewayConnection
  private readonly fetchImpl: GatewayFetch

  constructor(connection: GatewayConnection, fetchImpl: GatewayFetch) {
    this.connection = connection
    this.fetchImpl = fetchImpl
  }

  private get authHeaders(): Record<string, string> {
    return {
      Authorization: 'Bearer ' + this.connection.credentials.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }
  }

  async createCheckout(request: GatewayCheckoutRequest): Promise<GatewayCheckout> {
    if (!this.connection.credentials.apiKey) {
      throw new GatewayError('The Tap connection carries no API key')
    }

    // The amount travels as a JSON number, as the contract of the provider asks.
    // It is built from the minor units: the exact decimal text is written first
    // and read back as a number, so 50.000 stays 50 and 12.345 stays 12.345.
    const amountText = fromMinor(request.amountMinor, request.currency)
    const amount = Number(amountText)
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new GatewayError('The amount of the checkout cannot be sent to Tap')
    }

    const phone = (request.customer.phone ?? '').trim()

    const body: Record<string, unknown> = {
      amount,
      // The currency of the charge is the currency of the order: the display
      // currency of the customer is never named here.
      currency: request.currency,
      source: { id: TAP_CHECKOUT_SOURCE_ID },
      // Our own reference travels with the charge, so the webhook finds the row.
      reference: { order: request.orderRef },
      customer: {
        first_name: request.customer.name,
        email: request.customer.email,
        ...(phone ? { phone: { number: phone } } : {}),
      },
      redirect: { url: request.callbackUrl },
      post: { url: this.webhookUrl(request) },
      metadata: { order_ref: request.orderRef },
    }

    const payload = await this.post('charges', body)

    const providerRef = textValue(valueAtPath(payload, 'id'))
    const redirectUrl = textValue(valueAtPath(payload, 'transaction.url'))

    if (!providerRef || !redirectUrl) {
      throw new GatewayError('Tap answered the checkout without a charge id and a payment url')
    }

    return {
      providerRef,
      redirectUrl,
      currency: readCurrency(valueAtPath(payload, 'currency')),
    }
  }

  verifyWebhook(
    rawBody: string,
    headers: GatewayWebhookHeaders,
  ): GatewayVerifiedEvent | null {
    const secret = this.connection.credentials.webhookSecret
    if (!secret) return null

    const signature = headers.get(TAP_SIGNATURE_HEADER)
    if (!signature) return null

    const parsed = parseTapEvent(rawBody)
    if (!parsed) return null

    const payload = parsed.raw
    const currency = readCurrency(valueAtPath(payload, 'currency'))
    const amountText = textValue(valueAtPath(payload, 'amount'))
    const amount =
      amountText === null
        ? ''
        : signedAmount(amountText, resolvedCurrency(currency, this.connection.baseCurrency))
    const gatewayReference = textValue(valueAtPath(payload, 'reference.gateway')) ?? ''
    const paymentReference = textValue(valueAtPath(payload, 'reference.payment')) ?? ''
    const id = textValue(valueAtPath(payload, 'id')) ?? ''
    const status = textValue(valueAtPath(payload, 'status')) ?? ''

    // The moment of the transaction is signed by the provider. It publishes
    // it in the transaction and at the root of the payload, and the two are
    // not always the same value, so both are tried and the one that verifies
    // the signature is the one that is kept.
    const createdCandidates = [
      textValue(valueAtPath(payload, 'transaction.created')),
      textValue(valueAtPath(payload, 'created')),
    ].filter((value): value is string => value !== null)

    const candidates = createdCandidates.length > 0 ? createdCandidates : ['']

    let created: string | null = null
    for (const candidate of candidates) {
      const canonical = tapCanonicalString({
        id,
        amount,
        currency: currency ?? '',
        gatewayReference,
        paymentReference,
        status,
        created: candidate,
      })

      const expected = tapSignature(canonical, secret)
      if (tapSignaturesMatch(expected, signature)) {
        created = candidate
        break
      }
    }

    if (created === null) return null

    const signedData: Record<string, unknown> = {
      id: id === '' ? null : id,
      amount,
      currency: currency ?? null,
      status: status === '' ? null : status,
      created,
    }
    if (gatewayReference !== '' || paymentReference !== '') {
      signedData.reference = {
        gateway: gatewayReference === '' ? null : gatewayReference,
        payment: paymentReference === '' ? null : paymentReference,
      }
    }

    return {
      eventCode: parsed.eventCode,
      kind: parsed.kind,
      // A verified event that carries no payment of ours changes nothing.
      handled: parsed.handled,
      orderRef: parsed.orderRef,
      providerRef: parsed.providerRef,
      paymentStatus: parsed.kind === 'payment' ? mapTapStatus(status) : undefined,
      amount: amount === '' ? null : amount,
      currency,
      // A refund of Tap carries the status of the refund and its amount in the
      // signed fields of the body.
      refundStatus: parsed.kind === 'refund' ? (textValue(valueAtPath(payload, 'status')) ?? null) : null,
      refundId: parsed.kind === 'refund' ? (textValue(valueAtPath(payload, 'id')) ?? null) : null,
      refundAmount: parsed.kind === 'refund' ? (amount === '' ? null : amount) : null,
      disputeStatus: null,
      disputeId: null,
      signedData,
      raw: payload,
    }
  }

  async fetchStatus(
    reference: string,
    keyType: GatewayStatusKey = 'providerRef',
  ): Promise<GatewayStatusResult> {
    if (keyType === 'orderRef') {
      // Tap knows a charge by its own id only: there is no lookup by the
      // reference we sent with it.
      throw new GatewayError(
        'Tap cannot look a payment up by our own order reference',
        undefined,
        'UNSUPPORTED_LOOKUP',
      )
    }

    const payload = await this.get('charges/' + encodeURIComponent(reference))

    const status = mapTapStatus(textValue(valueAtPath(payload, 'status')))

    // The currency of the charge is the currency of the order: the currency the
    // card settled in is never read.
    const baseCurrency = this.connection.baseCurrency
    // The currency of the charge, as the provider names it. A provider that
    // names no currency names none: the currency of the account is never put
    // in its place, or a charge in another currency would pass as a charge
    // of the currency of the plan.
    const currency = readCurrency(valueAtPath(payload, 'currency'))

    const amountText = textValue(valueAtPath(payload, 'amount'))
    if (amountText === null) {
      throw new GatewayError('Tap answered the status query without an amount')
    }

    // The amount is written at the decimals of the currency, so it compares
    // exactly with the amount of the order.
    const amount = signedAmount(amountText, resolvedCurrency(currency, baseCurrency))

    let amountMinor: bigint | null = null
    if (currency && isSupportedCurrency(currency)) {
      try {
        amountMinor = toMinor(amount, currency)
      } catch {
        amountMinor = null
      }
    }

    return {
      status,
      providerStatus: textValue(valueAtPath(payload, 'status')),
      amountMinor,
      currency: currency ?? null,
      baseCurrency,
      providerRef: textValue(valueAtPath(payload, 'id')) ?? reference,
      providerTransactionId: status === 'paid' ? textValue(valueAtPath(payload, 'id')) ?? undefined : undefined,
      orderRef: textValue(valueAtPath(payload, 'reference.order')) ?? '',
      amount,
      paidAt: readTapPaidAt(payload),
    }
  }

  /**
   * The refunds of a charge of Tap are not read in this release.
   *
   * A refund of Tap is a webhook of its own: the connector says so instead of
   * answering that a charge has no refund.
   */
  async fetchRefundStatus(_invoiceReference: string): Promise<GatewayRefundInfo[]> {
    throw new GatewayError('The refunds of Tap are not read in this release')
  }

  /**
   * Reads the charge a refund belongs to, server to server.
   *
   * The webhook of a refund of Tap names no charge of ours: it signs the refund
   * itself. The charge is therefore read from the provider, with the key of
   * the connection, and only that answer names a charge.
   *
   * It returns null when the provider names no charge: the event is then
   * refused, exactly like an event of an unknown reference.
   */
  async resolveRefundReference(refundId: string): Promise<GatewayRefundReference | null> {
    const id = (refundId ?? '').trim()
    if (id === '') return null

    if (!this.connection.credentials.apiKey) {
      throw new GatewayError('The Tap connection carries no API key')
    }

    const payload = await this.get('refunds/' + encodeURIComponent(id))

    const chargeId = textValue(valueAtPath(payload, 'charge_id'))
    if (!chargeId) return null

    const currency = readCurrency(valueAtPath(payload, 'currency'))
    const amountText = textValue(valueAtPath(payload, 'amount'))

    return {
      providerRef: chargeId,
      status: textValue(valueAtPath(payload, 'status')),
      amount:
        amountText === null
          ? null
          : signedAmount(amountText, resolvedCurrency(currency, this.connection.baseCurrency)),
      currency,
    }
  }

  /**
   * Where Tap sends its webhook.
   *
   * The caller passes it when it knows it. Without it the url is built from the
   * url the customer comes back to: the webhook of the platform lives on the
   * same host as that url.
   */
  private webhookUrl(request: GatewayCheckoutRequest): string {
    const given = (request.webhookUrl ?? '').trim()
    if (given !== '') return given

    // A company pays with its own account: its webhook is the route of that
    // company, and never the route of the platform. A company whose webhook
    // url cannot be built has no webhook at all, so the checkout is refused
    // instead of sending the money of a customer to the platform.
    if (this.connection.ownerScope === 'tenant') {
      throw new GatewayError(
        'The webhook url of the Tap payment of the company cannot be built',
      )
    }

    try {
      const url = new URL(request.callbackUrl)
      const path = url.pathname.replace(/\/api\/billing\/return$/, '')
      return url.origin + path + '/api/billing/webhook/tap'
    } catch {
      throw new GatewayError('The webhook url of the Tap payment cannot be built')
    }
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    return this.request(
      path,
      {
        method: 'POST',
        headers: this.authHeaders,
        body: JSON.stringify(body),
      },
      'checkout',
    )
  }

  private async get(path: string): Promise<unknown> {
    return this.request(
      path,
      {
        method: 'GET',
        headers: this.authHeaders,
      },
      'status',
    )
  }

  private async request(
    path: string,
    init: { method: string; headers: Record<string, string>; body?: string },
    operation: ProviderOperation,
  ): Promise<unknown> {
    let response
    try {
      response = await this.fetchImpl(TAP_BASE_URL + path, init)
    } catch (error) {
      throw new GatewayError(
        'Tap could not be reached: ' + (error instanceof Error ? error.message : String(error)),
      )
    }

    if (!response.ok) {
      // Only the status of the answer and the code of the provider are kept:
      // the body of a refusal is written by the provider and may carry the
      // data of the customer of the payment.
      const code = await readProviderCode(response)
      // The kind of the failure is decided with the provider, the operation
      // and the code of the answer: Tap answers 400 with the code 1101 when
      // the secret key and the environment of the account do not match, and
      // that is a fault of the connection, not a request the member of the
      // company can correct.
      const kind = classifyProviderFailure('tap', operation, response.status, code)
      throw new GatewayError(
        providerStatusFailureMessage('Tap', response.status, code),
        response.status,
        providerFailureCode(kind),
      )
    }

    try {
      return await response.json()
    } catch {
      throw new GatewayError('Tap answered with a body that is not JSON')
    }
  }
}

/**
 * Builds the Tap connector of a connection.
 *
 * The key of the account has to belong to the environment of the connection: a key
 * of the sandbox in a live connection (or the other way round) is a key of another
 * merchant, so the connector refuses it.
 */
export function createTapGateway(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
): PaymentGateway {
  if (!tapKeyMatchesMode(connection.credentials.apiKey, connection.mode)) {
    throw new GatewayError(
      'The secret key of Tap does not belong to the ' + connection.mode + ' environment',
    )
  }
  return new TapGateway(connection, fetchImpl)
}
