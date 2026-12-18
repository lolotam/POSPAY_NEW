import crypto from 'node:crypto'
import { fromMinor, toMinor } from '@/lib/money'
import {
  GatewayError,
  type GatewayCheckout,
  type GatewayCheckoutRequest,
  type GatewayConnection,
  type GatewayEventKind,
  type GatewayEventPeek,
  type GatewayFetch,
  type GatewayRefundInfo,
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

/** The API v2 hosts. The sandbox host is the trial one; the live host is the Kuwait one. */
export const MYFATOORAH_BASE_URLS = {
  sandbox: 'https://apitest.myfatoorah.com/v2',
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
 * The kind of the event of the provider, in the neutral names of this layer.
 *
 * The pipeline branches on the kind and never on the name the provider gives
 * its own events: the name is the name of this provider only.
 */
export const MYFATOORAH_EVENT_KINDS: Record<string, GatewayEventKind> = {
  PAYMENT_STATUS_CHANGED: 'payment',
  REFUND_STATUS_CHANGED: 'refund',
  DISPUTE_STATUS_CHANGED: 'dispute',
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

/**
 * The statuses of a transaction that successfully took the money.
 *
 * MyFatoorah publishes `Succss` (the provider's spelling in GetPaymentStatus)
 * and `Paid`/`Success`. InProgress, Failed, and other non-success attempts
 * must be ignored when computing when the payment succeeded.
 */
const SUCCESS_TRANSACTION_STATUSES = ['SUCCSS', 'SUCCESS', 'PAID']

/** Reads a moment of time out of the text of the provider. */
function readDate(value: unknown): Date | null {
  const text = textValue(value)
  if (!text) return null
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * The moment the provider says the money arrived.
 *
 * Uses only the date of a transaction with a success status (`Succss`/`Paid`),
 * picking the earliest successful one if there are several. Ignores
 * `InProgress` and `Failed` attempts. Returns null when no successful
 * transaction has a date so the caller falls back to the check time.
 */
function readProviderPaidAt(data: unknown): Date | null {
  const transactions = valueAtPath(data, 'InvoiceTransactions')
  const list = Array.isArray(transactions) ? transactions : []

  const times: number[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const status = textValue(record.TransactionStatus)?.trim().toUpperCase() ?? ''
    if (!SUCCESS_TRANSACTION_STATUSES.includes(status)) continue
    const date =
      readDate(record.TransactionDate) ?? readDate(record.PaymentDate) ?? readDate(record.PaidDate)
    if (date) times.push(date.getTime())
  }

  if (times.length > 0) return new Date(Math.min(...times))

  return null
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
 * Extracts only the fields covered by the provider's webhook signature,
 * preserving their nested `Data` structure and omitting all unsigned fields.
 */
function pickSignedData(
  data: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const field of fields) {
    const value = valueAtPath(data, field)
    if (value === undefined) continue
    const segments = field.split('.')
    let cursor: Record<string, unknown> = result
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i]
      const existing = cursor[segment]
      if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
        cursor[segment] = {}
      }
      cursor = cursor[segment] as Record<string, unknown>
    }
    cursor[segments[segments.length - 1]] = value
  }
  return result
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

  // Refund and dispute events must only look up rows using the signed invoice
  // reference from the documented signature fields:
  // - REFUND_STATUS_CHANGED signs `ReferencedInvoice.Id` (no orderRef is signed)
  // - DISPUTE_STATUS_CHANGED signs `Invoice.Id` (and `Invoice.ExternalIdentifier`)
  let orderRef: string | null
  let providerRef: string | null
  if (eventCode === 'REFUND_STATUS_CHANGED') {
    orderRef = null
    providerRef = textValue(valueAtPath(data, 'ReferencedInvoice.Id'))
  } else if (eventCode === 'DISPUTE_STATUS_CHANGED') {
    orderRef = textValue(valueAtPath(data, 'Invoice.ExternalIdentifier'))
    providerRef = textValue(valueAtPath(data, 'Invoice.Id'))
  } else {
    orderRef = firstString(data, ORDER_REFERENCE_PATHS)
    providerRef = firstString(data, PROVIDER_REFERENCE_PATHS)
  }

  return {
    eventCode,
    kind: MYFATOORAH_EVENT_KINDS[eventCode] ?? 'unknown',
    handled: (MYFATOORAH_APPLIED_EVENT_CODES as readonly string[]).includes(eventCode),
    orderRef,
    providerRef,
    data,
    raw: payload,
  }
}

/**
 * The currency of the invoice, when the provider names one in a field of its own.
 *
 * The currency of a transaction is never the currency of the invoice: a card
 * may settle in another currency, and the invoice keeps its own. So the
 * currency of a transaction is never read, not even as a fallback.
 *
 * The display value is never read either. The display value ("0.510 KD") is the
 * amount of the invoice shown in the currency the customer sees, which is
 * another currency when the account has one: pairing it with the amount of the
 * invoice lets an amount of one currency pass for an amount of another. The
 * amount of an invoice is in the base currency of the account, so the base
 * currency is what the amount is read with.
 *
 * When the invoice names no currency of its own, the answer is null: the base
 * currency of the connection is the currency of the invoice then.
 */
function explicitInvoiceCurrency(data: unknown): string | null {
  return normalizeMyfatoorahCurrency(
    firstString(data, [
      ['Currency'],
      ['InvoiceCurrency'],
      ['BaseCurrency'],
      ['Invoice', 'Currency'],
      ['Invoice', 'BaseCurrency'],
    ]),
  )
}

/**
 * The currency of the invoice the provider made, when the answer names it.
 *
 * The answer of the provider does not always carry a currency; when it does,
 * it has to be the currency of the order. The display value is never read
 * here: it names the currency the customer sees, not the currency of the
 * invoice.
 */
function checkoutCurrency(data: unknown): string | null {
  return explicitInvoiceCurrency(data)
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

    // The currency of the invoice is the base currency of the merchant account
    // and nothing else: the provider takes it from the account. The display
    // currency is therefore never named here. Naming it would let a display
    // currency pass for the currency of the invoice, and the money of the
    // customer would not be the money of the plan. The base currency of the
    // connection decides instead: a checkout of an account that is not in the
    // currency of the plan is refused before the invoice is made.
    const body: Record<string, unknown> = {
      InvoiceValue: amount,
      CustomerName: request.customer.name,
      CustomerEmail: request.customer.email,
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

    const payload = await this.post('/SendPayment', body, 'checkout')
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

    const signedData = pickSignedData(parsed.data, fields)
    const isRefund = parsed.eventCode === 'REFUND_STATUS_CHANGED'
    const isDispute = parsed.eventCode === 'DISPUTE_STATUS_CHANGED'

    // For refund events, only Amount.ValueInBaseCurrency is signed (BaseCurrency is NOT).
    // For dispute events, neither amount nor currency is signed.
    const signedAmount = isDispute
      ? null
      : textValue(valueAtPath(parsed.data, 'Amount.ValueInBaseCurrency'))
    const signedCurrency =
      isRefund || isDispute
        ? null
        : normalizeMyfatoorahCurrency(
            firstString(parsed.data, [
              ['Amount', 'BaseCurrency'],
              ['ReferencedInvoice', 'BaseCurrency'],
              ['Invoice', 'BaseCurrency'],
              ['Currency'],
            ]),
          )

    return {
      eventCode: parsed.eventCode,
      kind: parsed.kind,
      handled: true,
      orderRef: parsed.orderRef,
      providerRef: parsed.providerRef,
      paymentStatus: !isRefund && !isDispute
        ? mapMyfatoorahStatus(textValue(valueAtPath(parsed.data, 'Invoice.Status'))) : undefined,
      providerTransactionId: !isRefund && !isDispute
        ? textValue(valueAtPath(parsed.data, 'Transaction.PaymentId')) : null,
      amount: signedAmount,
      currency: signedCurrency,
      refundStatus: isRefund ? firstString(parsed.data, [['Refund', 'Status']]) : null,
      refundId: isRefund ? textValue(valueAtPath(parsed.data, 'Refund.Id')) : null,
      // Full refund handling moves to a later PR.
      refundAmount: isRefund ? signedAmount : null,
      disputeStatus: isDispute ? firstString(parsed.data, [['Dispute', 'Status']]) : null,
      disputeId: isDispute
        ? textValue(valueAtPath(parsed.data, 'Dispute.DisputeTransactionId'))
        : null,
      signedData,
      raw: parsed.raw,
    }
  }

  async fetchStatus(
    reference: string,
    keyType: GatewayStatusKey = 'providerRef',
  ): Promise<GatewayStatusResult> {
    // The key of this layer maps to the key the provider knows: the id of
    // the invoice, or the reference we sent with it.
    const payload = await this.post(
      '/GetPaymentStatus',
      {
        Key: reference,
        KeyType: keyType === 'orderRef' ? 'CustomerReference' : 'InvoiceId',
      },
      'status',
    )
    const data = payloadData(payload)

    const invoiceStatus =
      typeof data.InvoiceStatus === 'string' ? data.InvoiceStatus : null
    const status = mapMyfatoorahStatus(invoiceStatus)

    // The currency of the invoice. The amount of the invoice is in the base
    // currency of the account, so the amount is read with that currency and
    // never with the currency of the display value. When the provider names a
    // currency of its own, it is the currency of the invoice and it has to be
    // the currency of the order.
    const baseCurrency = this.connection.baseCurrency
    const currency = explicitInvoiceCurrency(data) ?? baseCurrency

    // The amount of the invoice, as the number the provider publishes. The display value
    // is never read as an amount: it carries the currency with it ("0.510 KD").
    //
    // The text stays the text of the provider: MyFatoorah publishes the amount as
    // an exact decimal of the currency of the account, and the comparison of the
    // pipeline is exact, so two texts of one amount are one amount. An amount
    // with more decimals than the currency keeps them, so a wrong amount can
    // never pass for the amount of the order.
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

    // The moment the money arrived. The provider publishes it with the
    // invoice; when it publishes none, the moment of the check is the moment
    // of the answer. The moment the invoice was opened is never used: an
    // invoice may sit open for days.
    const paidAt = readProviderPaidAt(data) ?? (status === 'paid' ? new Date() : null)
    const transactions = valueAtPath(data, 'InvoiceTransactions')
    const paidIds = Array.isArray(transactions) ? transactions.flatMap(transaction => {
      const result = textValue(valueAtPath(transaction, 'TransactionStatus'))?.trim().toUpperCase() ?? ''
      const id = textValue(valueAtPath(transaction, 'PaymentId'))
      return SUCCESS_TRANSACTION_STATUSES.includes(result) && id ? [id] : []
    }) : []
    const paymentIds = [...new Set(paidIds)]

    return {
      status,
      providerStatus: invoiceStatus,
      amountMinor,
      currency,
      baseCurrency,
      providerRef: textValue(data.InvoiceId) ?? reference,
      providerTransactionId: status === 'paid' && paymentIds.length === 1 ? paymentIds[0] : undefined,
      orderRef,
      amount,
      paidAt,
    }
  }

  /**
   * Reads the refunds of an invoice from the provider.
   *
   * The answer is read server to server, so it is trusted as a confirmation of
   * what the signed fields of the webhook already say, never as a decision of
   * its own.
   */
  async fetchRefundStatus(invoiceReference: string): Promise<GatewayRefundInfo[]> {
    const payload = await this.post(
      '/GetRefundStatus',
      {
        Key: invoiceReference,
        KeyType: 'InvoiceId',
      },
      'status',
    )
    const data = payloadData(payload)
    const list = Array.isArray(data.RefundStatusResult) ? data.RefundStatusResult : []

    return list
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
      .map((entry) => ({
        status: textValue(entry.RefundStatus) ?? '',
        amount: textValue(entry.RefundAmount) ?? textValue(entry.Amount) ?? '',
        currency: normalizeMyfatoorahCurrency(textValue(entry.BaseCurrency)),
      }))
  }

  private async post(
    path: string,
    body: unknown,
    operation: ProviderOperation,
  ): Promise<unknown> {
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
      // Only the status of the answer and the code of the provider are kept:
      // the body of a refusal is written by the provider and may carry the
      // data of the customer of the payment.
      const code = await readProviderCode(response)
      // The kind of the failure is decided with the provider, the operation
      // and the code of the answer: a fault of the provider is a 502, and
      // only a refusal of the request is a 4xx.
      const kind = classifyProviderFailure(
        'myfatoorah',
        operation,
        response.status,
        code,
      )
      throw new GatewayError(
        providerStatusFailureMessage('MyFatoorah', response.status, code),
        response.status,
        providerFailureCode(kind),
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
        // The provider read the request and said no: the call reached it. Only
        // the code of the provider is kept; the message it wrote in its own
        // words is never kept.
        throw new GatewayError(
          providerRefusalMessage('MyFatoorah', findProviderCode(envelope)),
          undefined,
          PROVIDER_REJECTED_CODE,
        )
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
