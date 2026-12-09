/**
 * The contract of the payment gateway layer.
 *
 * One code path, two owners: the platform bills through a platform connection, a
 * company pays through a tenant connection. A connection carries the credentials and
 * the owner it belongs to, and a connector is built from a connection only. A connector
 * never reads the environment, so the same code serves both owners.
 */

import type { MoneyInput } from '@/lib/money'

/** The payment providers the platform can talk to. */
export type GatewayProvider = 'myfatoorah' | 'tap' | 'upayments'

/** Every provider the platform knows, in the order they are offered. */
export const GATEWAY_PROVIDERS: readonly GatewayProvider[] = [
  'myfatoorah',
  'tap',
  'upayments',
]

/** Whether a name is one of the providers the platform knows. */
export function isGatewayProvider(value: string): value is GatewayProvider {
  return (GATEWAY_PROVIDERS as readonly string[]).includes(value)
}

/**
 * The traits of every provider the platform knows.
 *
 * A trait is a fact about a provider that changes how the pipeline treats
 * it. It is named here, once, so the pipeline never has to ask which
 * provider it is talking about.
 */
export const PROVIDER_TRAITS: Record<GatewayProvider, GatewayConnectorTraits> = {
  myfatoorah: { providerRefPerAttempt: false, canLookupByOrderRef: true },
  tap: { providerRefPerAttempt: false, canLookupByOrderRef: false },
  upayments: { providerRefPerAttempt: true, canLookupByOrderRef: false },
}

/** The traits of one provider. */
export function providerTraits(provider: GatewayProvider): GatewayConnectorTraits {
  return PROVIDER_TRAITS[provider]
}

/** Who owns the money of a transaction: the platform itself, or a tenant. */
export type GatewayOwnerScope = 'platform' | 'tenant'

/**
 * The provider environment a connection talks to.
 *
 * The sandbox is the environment of the trials; the live one takes real money.
 * The name of the sandbox used to be `test`: it is still read as an alias, so the
 * rows of the payments that started before the rename keep resolving.
 */
export type GatewayMode = 'sandbox' | 'live'

/**
 * The secrets a connector needs. They live on the connection.
 *
 * The connection of the platform carries the secrets of the environment. The
 * connection of a company carries the secrets the company entered: they are
 * stored encrypted in the database and are read through the connection source,
 * so no connector ever reads them from anywhere else.
 */
export interface GatewayCredentials {
  apiKey: string
  webhookSecret: string
  merchantId?: string
}

/**
 * A usable gateway account: which provider, which owner, which environment and
 * which secrets. The id is stable and is stored on the transaction row, so a webhook
 * can be verified with the very connection the payment was started with.
 */
export interface GatewayConnection {
  id: string
  ownerScope: GatewayOwnerScope
  tenantId: string | null
  provider: GatewayProvider
  mode: GatewayMode
  /**
   * The base currency of the merchant account this connection talks to.
   *
   * The provider writes every invoice in the base currency of the account, and
   * the amount of the invoice ("InvoiceValue") is in that currency. The
   * connection therefore declares it: an amount is never read together with
   * the currency of the display, which is another currency altogether.
   */
  baseCurrency: string
  credentials: GatewayCredentials
  /**
   * Where the provider sends its webhook.
   *
   * The url is built once, from the address of the application, and it is
   * the very url the signature of a notification covers: a connector that
   * builds it from the host of the request would sign a url a party chose.
   */
  webhookUrl?: string
}

/**
 * What a connector can do that the pipeline has to know about.
 *
 * The pipeline is written once for every provider, so the traits that change
 * how it behaves are named here instead of being read out of the body of a
 * provider.
 */
export interface GatewayConnectorTraits {
  /**
   * Whether the provider names every attempt at a payment with a reference of
   * its own.
   *
   * UPayments generates a track id for every attempt: an attempt that failed
   * and a later attempt that paid carry different track ids, and only the
   * track id of the attempt that paid names the money that arrived.
   *
   * A provider whose reference names the payment itself (the invoice of
   * MyFatoorah, the charge of Tap) keeps one reference for the whole payment.
   */
  providerRefPerAttempt: boolean
  /**
   * Whether the provider can look a payment up by the reference we sent
   * with it.
   *
   * A provider that cannot says so with a `GatewayError` of the code
   * `UNSUPPORTED_LOOKUP`. A path that has nothing else to ask about then
   * answers with what it knows and asks nobody.
   */
  canLookupByOrderRef: boolean
}

/** The outcome of a payment, as the gateway layer reports it. */
export type GatewayStatus = 'paid' | 'failed' | 'pending' | 'refunded' | 'charged_back'

/**
 * What kind of event a webhook carries.
 *
 * The kind is the neutral name of the event, and the pipeline branches on it
 * and never on the name a provider gives its own events. A provider that
 * names its events in its own words (MyFatoorah) and a provider that names
 * them by the object of the payload (Tap) both map them to one of these.
 *
 * `unknown` is an event that carries no payment of ours: it is acknowledged
 * and changes nothing.
 */
export type GatewayEventKind = 'payment' | 'refund' | 'dispute' | 'unknown'

/** Who is paying. */
export interface GatewayCustomer {
  name: string
  email: string
  phone?: string
}

/** A request to start a payment. */
export interface GatewayCheckoutRequest {
  /** The amount in minor units of the currency (KWD has three decimals). */
  amountMinor: bigint
  currency: string
  /** Our own reference for the order; it travels to the provider and back. */
  orderRef: string
  customer: GatewayCustomer
  /** Where the provider sends the customer back after a payment. */
  callbackUrl: string
  /** Where the provider sends the customer back after a failure. */
  errorUrl: string
  /**
   * Where the provider sends its webhook.
   *
   * A provider that notifies us (Tap) needs it in the body of the payment,
   * so the caller passes it. A provider that carries the answer in the link
   * (MyFatoorah) ignores it.
   */
  webhookUrl?: string
  language: 'EN' | 'AR'
}

/** The provider's answer to a checkout request. */
export interface GatewayCheckout {
  /**
   * The provider's own id for the payment (the invoice id for MyFatoorah).
   *
   * It is null when the provider names no id yet: UPayments only names the
   * track id of a transaction once the customer chose a payment method. The
   * row of the payment then carries none, and the webhook fills it.
   */
  providerRef: string | null
  /** Where the customer has to go to pay. */
  redirectUrl: string
  /**
   * The currency of the invoice, when the provider names it.
   *
   * It is null when the provider answers without one: the caller then trusts
   * the currency it asked for.
   */
  currency: string | null
}

/**
 * The identity of a webhook event, read without verifying it.
 *
 * The pipeline needs the identity of the event before it can verify anything: the row
 * carries the connection the payment was started with, and only that connection's secret
 * can verify the signature. Reading the identity is therefore a lookup, never a write.
 */
export interface GatewayEventPeek {
  /** The provider's event name, e.g. PAYMENT_STATUS_CHANGED or DISPUTE_STATUS_CHANGED. */
  eventCode: string
  /** What the event is, in the neutral names of this layer. */
  kind: GatewayEventKind
  /** Our order reference, when the provider echoed it back. */
  orderRef: string | null
  /** The provider's reference for the payment. */
  providerRef: string | null
  /** Whether the pipeline applies this event. The other events change nothing. */
  handled: boolean
  /** The parsed event, for the audit trail. */
  raw: unknown
}

/**
 * A webhook that passed the signature check.
 *
 * It carries the identity of the payment (our order reference and the provider's
 * reference) and nothing else: the status of the payment is always read from the
 * provider again, server to server, and never taken from the body of the webhook.
 */
export interface GatewayVerifiedEvent extends GatewayEventPeek {
  /**
   * Whether the event carries a payment of ours.
   *
   * A verified event of an object this release does not apply (a Tap refund)
   * is verified and still changes nothing: its kind is `unknown`.
   */
  handled: boolean
  /** The amount the event carries, as the exact decimal text the provider sent. */
  amount: string | null
  /** The currency the event carries. */
  currency: string | null
  /** The status of a refund event, as the provider reports it. */
  refundStatus: string | null
  /** The provider's id for a refund event (`Refund.Id`). */
  refundId: string | null
  /**
   * The amount a refund event refunded, in the currency of the account.
   *
   * Full refund handling moves to a later PR.
   */
  refundAmount: string | null
  /** The status of a dispute event, as the provider reports it. */
  disputeStatus: string | null
  /** The provider's id for a dispute event (`Dispute.DisputeTransactionId`). */
  disputeId: string | null
  /**
   * The subset of `Data` fields covered by the webhook signature for this event type.
   *
   * Used for refund and dispute audit logs (`events` and `last_event`) so unsigned
   * fields such as `BaseCurrency` or dispute `Amount` are never persisted as verified.
   */
  signedData?: Record<string, unknown> | null
}

/**
 * The key a status query asks about.
 *
 * The provider knows a payment by its own id and by the reference we sent
 * with it. The reference is the one that is always there: the id of the
 * payment is only written once the provider answered.
 *
 * The names are the ones of this layer, not the ones of a provider: every
 * connector maps them to the key its own provider understands. A connector
 * that cannot look a payment up by our reference says so with a
 * `GatewayError` of the code `UNSUPPORTED_LOOKUP`.
 */
export type GatewayStatusKey = 'providerRef' | 'orderRef'

/** The status of a payment, read from the provider. */
export interface GatewayStatusResult {
  status: GatewayStatus
  /**
   * The status the provider reported, in its own words.
   *
   * The status of this layer is a summary, and two providers say "failed" for
   * things that are not the same: a failed attempt that can still be paid is
   * not a payment that can no longer be made. A path that has to tell the two
   * apart reads this name and never the summary.
   */
  providerStatus?: string | null
  /** The amount in minor units of the currency; null when the currency is unknown. */
  amountMinor: bigint | null
  /**
   * The currency of the invoice, or null when the provider did not name one.
   *
   * It is never taken from the currency of a transaction: a card may settle in
   * another currency, and the invoice keeps its own. It is never taken from
   * the display value either: that is the currency the invoice is shown in,
   * which is another currency when the account has one.
   */
  currency: string | null
  /**
   * The base currency of the merchant account the invoice belongs to.
   *
   * The amount of the invoice is in this currency, so a payment is only ours
   * when this currency is the currency of our own order.
   */
  baseCurrency: string
  providerRef: string
  orderRef: string
  /** The exact decimal text the provider reported; the authority for the comparison. */
  amount: string
  /**
   * The moment the money arrived, as the provider says it.
   *
   * It is the time of the payment, never the time the invoice was made: an
   * invoice may sit open for days, and a payment is compared with another
   * payment by the moments their money arrived.
   *
   * It is null when the provider names no time at all.
   */
  paidAt: Date | null
}

/**
 * A refund of the provider, as its own answer reports it.
 *
 * It is a confirmation read from the provider server to server: the webhook
 * body is signed, but this answer is not, so it may only confirm what the
 * signed fields already say.
 */
/**
 * The charge a refund belongs to, as the provider answers it server to server.
 *
 * A provider that does not sign the reference of the charge (Tap) sends the
 * refund in a webhook that names no charge of ours. The charge is then read
 * from the provider, and only the answer of the provider is trusted for it.
 */
export interface GatewayRefundReference {
  /** The provider reference of the charge the refund belongs to. */
  providerRef: string
  /**
   * Our own order reference of the charge, as the provider confirmed it.
   *
   * A provider that names every attempt with a reference of its own gives
   * the reference of the refund and not the one of the charge: the order
   * reference is then the only way to find the row of the charge.
   */
  orderRef?: string | null
  /** The status of the refund, as the provider reports it. */
  status: string | null
  /** The amount that was refunded, as the exact decimal text. */
  amount: string | null
  /** The currency of the refund. */
  currency: string | null
}

export interface GatewayRefundInfo {
  /** The status of the refund, as the provider reports it. */
  status: string
  /** The amount that was refunded, as the exact decimal text. */
  amount: string
  /** The base currency of the account the refund belongs to. */
  currency: string | null
}

/** The headers a webhook carries. A Headers object satisfies this. */
export interface GatewayWebhookHeaders {
  get(name: string): string | null
}

/** A provider connector. */
export interface PaymentGateway {
  readonly provider: GatewayProvider
  /** Starts a payment and returns where the customer has to go. */
  createCheckout(request: GatewayCheckoutRequest): Promise<GatewayCheckout>
  /** Verifies a webhook signature. Returns null when the signature is missing or wrong. */
  verifyWebhook(rawBody: string, headers: GatewayWebhookHeaders): GatewayVerifiedEvent | null
  /**
   * Reads the status of a payment from the provider.
   *
   * The reference is the id of the invoice or our own order reference, which
   * the provider knows as the customer reference of the invoice.
   */
  fetchStatus(reference: string, keyType?: GatewayStatusKey): Promise<GatewayStatusResult>
  /**
   * Reads the refunds of an invoice from the provider.
   *
   * A decision never depends on it alone: the signed fields of the webhook
   * decide, and this answer may only confirm them.
   */
  fetchRefundStatus(invoiceReference: string): Promise<GatewayRefundInfo[]>
  /**
   * Reads the charge a refund belongs to, server to server.
   *
   * A provider that signs the reference of the charge (MyFatoorah) does not
   * need it: the webhook carries it. A provider that does not (Tap) sends a
   * webhook that names no charge of ours, so the charge is read from the
   * provider with the key of the connection.
   *
   * It returns null when the provider names no charge: the event is then
   * refused, like an event of an unknown reference.
   */
  resolveRefundReference?(refundId: string): Promise<GatewayRefundReference | null>
}

/** The HTTP request a connector makes. */
export interface GatewayRequestInit {
  method?: string
  headers?: Record<string, string>
  body?: string
  /**
   * The signal that stops the call.
   *
   * A call to a provider that hangs must not hold the request of a person
   * forever: the caller gives the call a deadline, and the provider that did
   * not answer in time is a provider that could not be reached.
   */
  signal?: AbortSignal
}

/** The HTTP answer a connector reads. */
export interface GatewayHttpResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
  text(): Promise<string>
}

/**
 * The HTTP client a connector uses. It is always injected, so a test never
 * reaches the network.
 */
export type GatewayFetch = (
  url: string,
  init?: GatewayRequestInit,
) => Promise<GatewayHttpResponse>

/** The default HTTP client: the platform fetch, wrapped in the connector's shape. */
export const defaultGatewayFetch: GatewayFetch = (url, init) =>
  fetch(url, init as RequestInit) as unknown as Promise<GatewayHttpResponse>

/** A gateway call that failed: the provider refused, or answered something unusable. */
export class GatewayError extends Error {
  readonly status: number | undefined
  /**
   * The code of the failure, when the caller has to tell one failure from
   * another: `UNSUPPORTED_LOOKUP` says that the connector cannot look a
   * payment up by the key that was asked for.
   */
  readonly code: string | undefined

  constructor(message: string, status?: number, code?: string) {
    super(message)
    this.name = 'GatewayError'
    this.status = status
    this.code = code
  }
}

/** Re-exported so a caller can type an amount without importing the money module. */
export type { MoneyInput }
