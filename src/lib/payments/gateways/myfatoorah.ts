import crypto from 'node:crypto'
import { fromMinor, toMinor } from '@/lib/money'
import {
  GatewayError,
  type GatewayCheckout,
  type GatewayCheckoutRequest,
  type GatewayConnection,
  type GatewayEventPeek,
  type GatewayFetch,
  type GatewayStatus,
  type GatewayStatusKey,
  type GatewayStatusResult,
  type GatewayVerifiedEvent,
  type GatewayWebhookHeaders,
  type PaymentGateway,
} from './types'

/**
 * The MyFatoorah API v2 connector.
 *
 * The connector is built from a connection only: it never reads the environment, so
 * the same code serves the platform connection and (later) a tenant connection. The
 * HTTP client is injected too, so a test never reaches the network.
 *
 * Documentation: https://docs.myfatoorah.com
 * - SendPayment: https://docs.myfatoorah.com/docs/send-payment
 * - GetPaymentStatus: https://docs.myfatoorah.com/docs/get-payment-status
 * - Webhook V2: https://docs.myfatoorah.com/docs/webhook-v2
 */

/** The API v2 hosts. The test host is the sandbox; the live host is the Kuwait one. */
export const MYFATOORAH_BASE_URLS = {
  test: 'https://apitest.myfatoorah.com/v2',
  live: 'https://api.myfatoorah.com/v2',
} as const

/** The header MyFatoorah signs its webhooks with. */
export const MYFATOORAH_SIGNATURE_HEADER = 'MyFatoorah-Signature'

/**
 * The event codes MyFatoorah publishes in `Event.Code`, which is a number.
 *
 * The name of the event is in `Event.Name`; the code is what the connector reads.
 */
export const MYFATOORAH_EVENT_CODES: Record<number, string> = {
  1: 'PAYMENT_STATUS_CHANGED',
  2: 'REFUND_STATUS_CHANGED',
  3: 'BALANCE_TRANSFERRED',
  4: 'SUPPLIER_STATUS_CHANGED',
  5: 'RECURRING_UPDATES',
  6: 'DISPUTE_STATUS_CHANGED',
  7: 'SUPPLIER_UPDATE_REQUEST_CHANGED',
}

/**
 * The events this connector applies. The other codes are acknowledged with a 200 and
 * change nothing, because they carry no payment of ours.
 */
export const MYFATOORAH_APPLIED_EVENT_CODES = [
  'PAYMENT_STATUS_CHANGED',
  'REFUND_STATUS_CHANGED',
  'DISPUTE_STATUS_CHANGED',
] as const

/**
 * The fields MyFatoorah signs, per event, in the order the provider publishes them.
 * The canonical string is these fields as Key=Value joined by a comma, and the
 * signature is the base64 of an HMAC-SHA256 of that string with the webhook secret.
 */
export const MYFATOORAH_SIGNATURE_FIELDS: Record<string, readonly string[]> = {
  PAYMENT_STATUS_CHANGED: [
    'Invoice.Id',
    'Invoice.Status',
    'Transaction.Status',
    'Transaction.PaymentId',
    'Invoice.ExternalIdentifier',
  ],
  REFUND_STATUS_CHANGED: [
    'Refund.Id',
    'Refund.Status',
    'Amount.ValueInBaseCurrency',
    'ReferencedInvoice.Id',
  ],
  DISPUTE_STATUS_CHANGED: [
    'Dispute.DisputeTransactionId',
    'Dispute.Status',
    'Invoice.Id',
    'Invoice.Status',
    'Transaction.Status',
    'Transaction.PaymentId',
    'Invoice.ExternalIdentifier',
  ],
}

/**
 * The status of an invoice, as MyFatoorah reports it.
 *
 * The invoice decides, never a single transaction: an invoice with a failed attempt and
 * a later successful one is `Paid`, and an invoice that is still `Pending` is not
 * failed because one of its attempts failed.
 */
const INVOICE_STATUS_MAP: Record<string, GatewayStatus> = {
  PAID: 'paid',
  PENDING: 'pending',
  CANCELED: 'failed',
  CANCELLED: 'failed',
  EXPIRED: 'failed',
}

/**
 * Maps the status MyFatoorah reports for an invoice to the status of the gateway layer.
 *
 * A missing or unknown status is pending: the money may still arrive, so nothing is
 * closed on a guess.
 */
export function mapMyfatoorahStatus(invoiceStatus: string | null | undefined): GatewayStatus {
  const key = (invoiceStatus ?? '').trim().toUpperCase()
  return INVOICE_STATUS_MAP[key] ?? 'pending'
}

/**
 * The currency codes MyFatoorah reports. `KD` is its short code for the Kuwaiti dinar,
 * so it is the same currency as `KWD`.
 */
export function normalizeMyfatoorahCurrency(value: string | null | undefined): string | null {
  const code = (value ?? '').trim().toUpperCase()
  if (code === '') return null
  if (code === 'KD') return 'KWD'
  return code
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

/** The text a signed field contributes: a missing value is an empty value. */
function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** The canonical string MyFatoorah signs for an event. */
export function myfatoorahCanonicalString(data: unknown, fields: readonly string[]): string {
  return fields.map((field) => field + '=' + canonicalValue(valueAtPath(data, field))).join(',')
}

/** The base64 HMAC-SHA256 of the canonical string. */
export function myfatoorahSignature(canonical: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('base64')
}

/** A constant-time comparison of two signatures. */
function signaturesMatch(expected: string, received: string): boolean {
  const expectedBuffer = Buffer.from(expected, 'utf8')
  const receivedBuffer = Buffer.from(received, 'utf8')
  if (expectedBuffer.length !== receivedBuffer.length) return false
  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
}

/** The payload the provider answers with, whether it nests it under Data or not. */
function payloadData(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === 'object') {
    const data = (payload as Record<string, unknown>).Data
    if (data && typeof data === 'object') return data as Record<string, unknown>
    return payload as Record<string, unknown>
  }
  return {}
}

/**
 * The exact text of a value the provider sent.
 *
 * A number becomes its shortest round-trip decimal text, so `12.345` stays `12.345`
 * and never becomes a float the money module has to guess about.
 */
function textValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** The first of the given paths that carries a non-empty string. */
function firstString(
  data: unknown,
  paths: ReadonlyArray<readonly string[]>,
): string | null {
  for (const path of paths) {
    const value = valueAtPath(data, path.join('.'))
    if (typeof value === 'string' && value !== '') return value
  }
  return null
}

/** The paths our order reference travels back on. */
const ORDER_REFERENCE_PATHS: ReadonlyArray<readonly string[]> = [
  ['CustomerReference'],
  ['Invoice', 'ExternalIdentifier'],
  ['ReferencedInvoice', 'ExternalIdentifier'],
  ['Customer', 'CustomerIdentifier'],
]

/** The paths the provider's own reference for the payment travels back on. */
const PROVIDER_REFERENCE_PATHS: ReadonlyArray<readonly string[]> = [
  ['Invoice', 'Id'],
  ['ReferencedInvoice', 'Id'],
  ['Refund', 'InvoiceId'],
]

/**
 * The identity of a MyFatoorah event, read without verifying it.
 *
 * Reading the identity is a lookup: it tells the pipeline which row the event belongs
 * to, so the row's own connection can verify the signature. Nothing is written from it.
 */
export interface MyfatoorahEvent extends GatewayEventPeek {
  /** The data object of the event. */
  data: Record<string, unknown>
}

/**
 * Reads the identity of a MyFatoorah event out of its raw body.
 *
 * `Event.Code` is a number, as the provider publishes it. The code decides whether the
 * event is one of ours: the payment, the refund and the dispute are applied, the other
 * codes are acknowledged and change nothing.
 */
export function parseMyfatoorahEvent(rawBody: string): MyfatoorahEvent | null {
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return null
  }

  const rawCode = valueAtPath(payload, 'Event.Code')
  const numericCode =
    typeof rawCode === 'number' && Number.isFinite(rawCode)
      ? rawCode
      : typeof rawCode === 'string' && /^\d+$/.test(rawCode.trim())
        ? Number(rawCode.trim())
        : null
  if (numericCode === null) return null

  const eventCode = MYFATOORAH_EVENT_CODES[numericCode] ?? 'EVENT_' + String(numericCode)
  const data = payloadData(payload)

  return {
    eventCode,
    handled: (MYFATOORAH_APPLIED_EVENT_CODES as readonly string[]).includes(eventCode),
    orderRef: firstString(data, ORDER_REFERENCE_PATHS),
    providerRef: firstString(data, PROVIDER_REFERENCE_PATHS),
    data,
    raw: payload,
  }
}

/**
 * The currency of the invoice, from the fields of the invoice itself.
 *
 * The currency of a transaction is never the currency of the invoice: a card
 * may settle in another currency, and the invoice keeps its own. So the
 * currency of a transaction is never read, not even as a fallback.
 *
 * When the invoice names no currency of its own, the answer is null: a payment
 * whose currency cannot be read is a payment whose currency does not match,
 * and it is settled by a person instead of granting a plan.
 */
function invoiceCurrency(data: unknown): string | null {
  const direct = normalizeMyfatoorahCurrency(
    firstString(data, [
      ['Currency'],
      ['InvoiceCurrency'],
      ['BaseCurrency'],
      ['Invoice', 'Currency'],
      ['Invoice', 'BaseCurrency'],
      ['Amount', 'BaseCurrency'],
    ]),
  )
  if (direct) return direct

  // The display value of the invoice carries the currency of the invoice with
  // it: "0.510 KD".
  return currencyFromDisplayValue(textValue(valueAtPath(data, 'InvoiceDisplayValue')))
}

/**
 * The currency at the end of a display value, such as "0.510 KD".
 *
 * The display value is the only field of a status answer that names a currency
 * next to the amount of the invoice.
 */
export function currencyFromDisplayValue(display: string | null): string | null {
  if (!display) return null
  const parts = display.replace(/,/g, '').trim().split(/\s+/)
  const last = parts[parts.length - 1] ?? ''
  // The provider writes the short code of the Kuwaiti dinar ("KD") as well as
  // the ISO code ("KWD"), so both are accepted.
  if (!/^[A-Za-z]{2,3}$/.test(last)) return null
  return normalizeMyfatoorahCurrency(last)
}

/**
 * The currency of the invoice the provider made, when the answer names it.
 *
 * The answer of the provider does not always carry a currency; when it does,
 * it has to be the currency of the order.
 */
function checkoutCurrency(data: unknown): string | null {
  const direct = normalizeMyfatoorahCurrency(
    firstString(data, [
      ['Currency'],
      ['InvoiceCurrency'],
      ['BaseCurrency'],
      ['Invoice', 'Currency'],
      ['Invoice', 'BaseCurrency'],
    ]),
  )
  if (direct) return direct
  return currencyFromDisplayValue(textValue(valueAtPath(data, 'InvoiceDisplayValue')))
}

/**
 * The mobile number MyFatoorah accepts.
 *
 * It refuses a number longer than eleven characters, so a number that does not fit is
 * left out. The invoice link travels in the response body (`LNK`), so the mobile number
 * is never needed for the payment to work.
 */
function myfatoorahMobile(phone: string | undefined): string | null {
  const value = (phone ?? '').trim()
  if (value === '') return null
  if (value.length > 11) return null
  if (!/^(?:\+)?[0-9]{3,14}$/.test(value)) return null
  return value
}

class MyfatoorahGateway implements PaymentGateway {
  readonly provider = 'myfatoorah' as const

  private readonly connection: GatewayConnection
  private readonly fetchImpl: GatewayFetch

  constructor(connection: GatewayConnection, fetchImpl: GatewayFetch) {
    this.connection = connection
    this.fetchImpl = fetchImpl
  }

  private get baseUrl(): string {
    return MYFATOORAH_BASE_URLS[this.connection.mode]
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
      throw new GatewayError('The MyFatoorah connection carries no API key')
    }

    // The amount travels as a JSON number, as the provider's contract asks. It is built
    // from the minor units: the exact decimal text is written first and read back as a
    // number, so 50.000 stays 50 and 12.345 stays 12.345.
    const amountText = fromMinor(request.amountMinor, request.currency)
    const amount = Number(amountText)
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new GatewayError('The amount of the checkout cannot be sent to MyFatoorah')
    }

    const mobile = myfatoorahMobile(request.customer.phone)

    const body: Record<string, unknown> = {
      InvoiceValue: amount,
      CustomerName: request.customer.name,
      CustomerEmail: request.customer.email,
      // The currency of the invoice. The provider takes the currency of the
      // invoice from the account of the merchant, and this is the field its
      // contract offers to name it: the answer is checked against it.
      DisplayCurrencyIso: request.currency,
      // The link travels in the response body only.
      NotificationOption: 'LNK',
      // Our order reference travels both ways: it comes back as the customer reference
      // and, through the customer identifier, as the external identifier of the invoice.
      CustomerReference: request.orderRef,
      CustomerIdentifier: request.orderRef,
      CallBackUrl: request.callbackUrl,
      ErrorUrl: request.errorUrl,
      Language: request.language,
      InvoiceItems: [
        {
          ItemName: 'Subscription plan',
          Quantity: 1,
          UnitPrice: amount,
        },
      ],
    }
    if (mobile) body.CustomerMobile = mobile

    const payload = await this.post('/SendPayment', body)
    const data = payloadData(payload)

    // The invoice id comes back as a number; it is stored as text.
    const providerRef = textValue(data.InvoiceId)
    const redirectUrl = typeof data.InvoiceURL === 'string' ? data.InvoiceURL : null

    if (!providerRef || !redirectUrl) {
      throw new GatewayError('MyFatoorah answered the checkout without an invoice id and invoice url')
    }

    return { providerRef, redirectUrl, currency: checkoutCurrency(data) }
  }

  verifyWebhook(
    rawBody: string,
    headers: GatewayWebhookHeaders,
  ): GatewayVerifiedEvent | null {
    const secret = this.connection.credentials.webhookSecret
    if (!secret) return null

    const signature = headers.get(MYFATOORAH_SIGNATURE_HEADER)
    if (!signature) return null

    const parsed = parseMyfatoorahEvent(rawBody)
    if (!parsed || !parsed.handled) return null

    const fields = MYFATOORAH_SIGNATURE_FIELDS[parsed.eventCode]
    if (!fields) return null

    const canonical = myfatoorahCanonicalString(parsed.data, fields)
    const expected = myfatoorahSignature(canonical, secret)
    if (!signaturesMatch(expected, signature)) return null

    return {
      eventCode: parsed.eventCode,
      handled: true,
      orderRef: parsed.orderRef,
      providerRef: parsed.providerRef,
      amount: textValue(valueAtPath(parsed.data, 'Amount.ValueInBaseCurrency')),
      currency: normalizeMyfatoorahCurrency(
        firstString(parsed.data, [
          ['Amount', 'BaseCurrency'],
          ['Invoice', 'BaseCurrency'],
          ['Currency'],
        ]),
      ),
      refundStatus: firstString(parsed.data, [['Refund', 'Status']]),
      // The refund of the documentation: what was refunded, what the invoice
      // was worth and what is left of it. A refund that leaves something on
      // the invoice is a part of the money, not the money.
      refundAmount: firstString(parsed.data, [['Amount', 'ValueInBaseCurrency']]),
      invoiceValue: firstString(parsed.data, [['ReferencedInvoice', 'ValueInBaseCurrency']]),
      remainingValue: firstString(parsed.data, [
        ['ReferencedInvoice', 'RemainingValueInBaseCurrency'],
      ]),
      disputeStatus: firstString(parsed.data, [['Dispute', 'Status']]),
      raw: parsed.raw,
    }
  }

  async fetchStatus(
    reference: string,
    keyType: GatewayStatusKey = 'InvoiceId',
  ): Promise<GatewayStatusResult> {
    const payload = await this.post('/GetPaymentStatus', {
      Key: reference,
      KeyType: keyType,
    })
    const data = payloadData(payload)

    const invoiceStatus =
      typeof data.InvoiceStatus === 'string' ? data.InvoiceStatus : null
    const status = mapMyfatoorahStatus(invoiceStatus)

    // The currency of the invoice, from the fields of the invoice itself. It is
    // never the currency of our own row and never the currency of a
    // transaction: when the invoice names none, the payment does not match.
    const currency = invoiceCurrency(data)

    // The amount of the invoice, as the number the provider publishes. The display value
    // is never read as an amount: it carries the currency with it ("0.510 KD").
    const amount = textValue(data.InvoiceValue)
    if (amount === null) {
      throw new GatewayError('MyFatoorah answered the status query without an amount')
    }

    let amountMinor: bigint | null = null
    if (currency) {
      try {
        amountMinor = toMinor(amount, currency)
      } catch {
        amountMinor = null
      }
    }

    const orderRef =
      firstString(data, [
        ['CustomerReference'],
        ['Invoice', 'CustomerReference'],
        ['Invoice', 'ExternalIdentifier'],
      ]) ?? ''

    return {
      status,
      amountMinor,
      currency,
      providerRef: textValue(data.InvoiceId) ?? reference,
      orderRef,
      amount,
    }
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    let response
    try {
      response = await this.fetchImpl(this.baseUrl + path, {
        method: 'POST',
        headers: this.authHeaders,
        body: JSON.stringify(body),
      })
    } catch (error) {
      throw new GatewayError(
        'MyFatoorah could not be reached: ' +
          (error instanceof Error ? error.message : String(error)),
      )
    }

    if (!response.ok) {
      throw new GatewayError(
        'MyFatoorah answered with status ' + String(response.status),
        response.status,
      )
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new GatewayError('MyFatoorah answered with a body that is not JSON')
    }

    // The provider wraps every answer in an envelope that says whether it worked.
    if (payload && typeof payload === 'object') {
      const envelope = payload as Record<string, unknown>
      if (envelope.IsSuccess === false) {
        const message = typeof envelope.Message === 'string' ? envelope.Message : 'unknown error'
        throw new GatewayError('MyFatoorah refused the request: ' + message)
      }
    }

    return payload
  }
}

/** Builds the MyFatoorah connector of a connection. */
export function createMyfatoorahGateway(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
): PaymentGateway {
  return new MyfatoorahGateway(connection, fetchImpl)
}
