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

/** Who owns the money of a transaction: the platform itself, or a tenant. */
export type GatewayOwnerScope = 'platform' | 'tenant'

/** The provider environment a connection talks to. */
export type GatewayMode = 'test' | 'live'

/** The secrets a connector needs. They live on the connection, never in the database. */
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
  credentials: GatewayCredentials
}

/** The outcome of a payment, as the gateway layer reports it. */
export type GatewayStatus = 'paid' | 'failed' | 'pending' | 'refunded' | 'charged_back'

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
  language: 'EN' | 'AR'
}

/** The provider's answer to a checkout request. */
export interface GatewayCheckout {
  /** The provider's own id for the payment (the invoice id for MyFatoorah). */
  providerRef: string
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
  handled: true
  /** The amount the event carries, as the exact decimal text the provider sent. */
  amount: string | null
  /** The currency the event carries. */
  currency: string | null
  /** The status of a refund event, as the provider reports it. */
  refundStatus: string | null
  /** The amount a refund event refunded, in the currency of the account. */
  refundAmount: string | null
  /** The value of the invoice the refund belongs to. */
  invoiceValue: string | null
  /** What is left of the invoice after the refund. */
  remainingValue: string | null
  /** The status of a dispute event, as the provider reports it. */
  disputeStatus: string | null
}

/**
 * The key a status query asks about.
 *
 * The provider knows an invoice by its own id and by the reference we sent
 * with it. The reference is the one that is always there: the id of the
 * invoice is only written once the provider answered.
 */
export type GatewayStatusKey = 'InvoiceId' | 'CustomerReference'

/** The status of a payment, read from the provider. */
export interface GatewayStatusResult {
  status: GatewayStatus
  /** The amount in minor units of the currency; null when the currency is unknown. */
  amountMinor: bigint | null
  /**
   * The currency of the invoice, or null when the provider did not name one.
   *
   * It is never taken from the currency of a transaction: a card may settle in
   * another currency, and the invoice keeps its own.
   */
  currency: string | null
  providerRef: string
  orderRef: string
  /** The exact decimal text the provider reported; the authority for the comparison. */
  amount: string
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
}

/** The HTTP request a connector makes. */
export interface GatewayRequestInit {
  method?: string
  headers?: Record<string, string>
  body?: string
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

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'GatewayError'
    this.status = status
  }
}

/** Re-exported so a caller can type an amount without importing the money module. */
export type { MoneyInput }
