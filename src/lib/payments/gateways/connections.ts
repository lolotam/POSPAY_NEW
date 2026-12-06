import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { GATEWAY_PROVIDERS } from './types'
import type { GatewayConnection, GatewayMode, GatewayProvider } from './types'

/**
 * Where the connections of the platform come from.
 *
 * In this release the platform has exactly one source: the environment. A company
 * connection (a tenant paying its own gateway bill) comes later; the seam below is
 * where that source will plug in, so no caller has to change when it arrives.
 */

/**
 * The id of the platform connection of a provider.
 *
 * The mode is part of the id: a test payment and a live payment of the same
 * invoice number are two different payments, and the provider reference of one
 * is never the provider reference of the other.
 */
export function platformConnectionId(provider: GatewayProvider, mode: GatewayMode): string {
  return 'platform:' + provider + ':' + mode
}

/**
 * The ids of the platform connections of a provider.
 *
 * The route of the platform only accepts the rows of these connections: a row
 * of another connection is never read, not even to try a signature on it.
 */
export function platformConnectionIds(provider: GatewayProvider): string[] {
  return [platformConnectionId(provider, 'test'), platformConnectionId(provider, 'live')]
}

/** The parts of the id of a platform connection. */
export interface PlatformConnectionId {
  provider: GatewayProvider
  mode: GatewayMode
}

/**
 * Reads the id of a platform connection, or null when the id names another
 * owner or another provider.
 */
export function parsePlatformConnectionId(connectionId: string): PlatformConnectionId | null {
  const parts = connectionId.split(':')
  if (parts.length !== 3) return null
  if (parts[0] !== 'platform') return null
  const provider = parts[1] as GatewayProvider
  if (!GATEWAY_PROVIDERS.includes(provider)) return null
  const mode = parts[2] === 'live' ? 'live' : parts[2] === 'test' ? 'test' : null
  if (!mode) return null
  return { provider, mode }
}

/**
 * The base currency the platform expects of its MyFatoorah account.
 *
 * The provider writes every invoice in the base currency of the account, so
 * the amount of an invoice is only ours when the account is in the currency of
 * the plan. The value may be changed by the environment for an account that is
 * in another currency: the platform then refuses to take a payment instead of
 * granting a plan for money it did not receive.
 */
export const MYFATOORAH_BASE_CURRENCY = PLATFORM_BILLING_CURRENCY

/**
 * The base currency the MyFatoorah account of the platform declares.
 *
 * The environment has to name it, so an account that is not in the Kuwaiti
 * dinar can declare itself and be refused instead of being paid in another
 * currency.
 *
 * A value that is not there is no declaration at all: the currency of such an
 * account is unknown, and an account with an unknown currency may not take
 * money.
 */
export function readMyfatoorahBaseCurrency(raw?: string): string | null {
  const code = (raw ?? '').trim().toUpperCase()
  return code === '' ? null : code
}

/**
 * Whether a connection may settle a payment of a currency.
 *
 * The provider writes every invoice in the base currency of the account, so a
 * connection that declares no currency, or another one, may not settle a
 * payment of our own currency: the amount of the invoice is then an amount of
 * another money.
 */
export function connectionSettlesCurrency(
  connection: GatewayConnection,
  currency: string,
): boolean {
  return connection.baseCurrency !== '' && connection.baseCurrency === currency
}

/**
 * Whether the platform connection may take money for the plan.
 *
 * The account of the platform has to declare the currency of the plan. An
 * account that declares none, or another one, writes its invoices in a
 * currency that is not ours, so the platform refuses to take the payment
 * instead of granting a plan for money it did not receive.
 */
export function isPlatformConnectionUsable(
  connection: GatewayConnection | null,
): connection is GatewayConnection {
  if (!connection) return false
  return connectionSettlesCurrency(connection, MYFATOORAH_BASE_CURRENCY)
}

/** The environment a connection talks to. Anything but "live" is the sandbox. */
export function readGatewayMode(value: string | undefined): GatewayMode {
  return (value ?? '').trim().toLowerCase() === 'live' ? 'live' : 'test'
}

/**
 * The platform connection of a provider, built from the environment.
 *
 * Returns null when the provider is not configured, so a checkout can answer
 * "card payment is not available" instead of calling a provider without a key.
 *
 * The API key and the webhook secret are both required: without the secret no
 * webhook can be verified, and a payment that cannot be confirmed is not a payment
 * the platform may offer.
 */
export function platformConnectionFromEnv(provider: GatewayProvider): GatewayConnection | null {
  if (provider !== 'myfatoorah') return null

  const apiKey = (process.env.MYFATOORAH_API_KEY ?? '').trim()
  const webhookSecret = (process.env.MYFATOORAH_WEBHOOK_SECRET ?? '').trim()
  if (!apiKey || !webhookSecret) return null

  const mode = readGatewayMode(process.env.MYFATOORAH_MODE)

  return {
    id: platformConnectionId('myfatoorah', mode),
    ownerScope: 'platform',
    tenantId: null,
    provider: 'myfatoorah',
    mode,
    // The account of the platform declares the currency of its invoices. Every
    // amount the provider answers with is in this currency. An account that
    // declares none carries an empty currency, and every caller sees that it
    // may not settle our money.
    baseCurrency: readMyfatoorahBaseCurrency(process.env.MYFATOORAH_BASE_CURRENCY) ?? '',
    credentials: {
      apiKey,
      webhookSecret,
    },
  }
}

/**
 * The platform connection used for webhook verification.
 *
 * Unlike `platformConnectionFromEnv`, only `MYFATOORAH_WEBHOOK_SECRET` is required
 * here so verified refund and dispute events can still be flagged even when the
 * API key or base currency is missing. Payment webhooks still require full
 * configuration (`apiKey` and matching `baseCurrency`) before processing.
 */
export function platformWebhookConnectionFromEnv(
  provider: GatewayProvider,
): GatewayConnection | null {
  if (provider !== 'myfatoorah') return null

  const webhookSecret = (process.env.MYFATOORAH_WEBHOOK_SECRET ?? '').trim()
  if (!webhookSecret) return null

  const apiKey = (process.env.MYFATOORAH_API_KEY ?? '').trim()
  const mode = readGatewayMode(process.env.MYFATOORAH_MODE)

  return {
    id: platformConnectionId('myfatoorah', mode),
    ownerScope: 'platform',
    tenantId: null,
    provider: 'myfatoorah',
    mode,
    baseCurrency: readMyfatoorahBaseCurrency(process.env.MYFATOORAH_BASE_CURRENCY) ?? '',
    credentials: {
      apiKey,
      webhookSecret,
    },
  }
}

/**
 * The seam a tenant connection source will plug into.
 *
 * The webhook pipeline resolves the connection of the transaction it handles, so a
 * tenant payment is always verified with the secrets of the tenant that owns it.
 */
export interface ConnectionSource {
  /** The connection with this id, or null when it is gone. */
  getConnection(connectionId: string): Promise<GatewayConnection | null>
  /** The platform connection of a provider, or null when it is not configured. */
  getPlatformConnection(provider: GatewayProvider): Promise<GatewayConnection | null>
}

/** The connection source of this release: the environment. */
export const envConnectionSource: ConnectionSource = {
  async getConnection(connectionId: string): Promise<GatewayConnection | null> {
    const parsed = parsePlatformConnectionId(connectionId)
    if (!parsed) return null
    const connection = platformConnectionFromEnv(parsed.provider)
    if (!connection) return null
    // The connection of the row is the one that started the payment: a live
    // row is never verified with the secret of the sandbox, and the other way
    // round.
    if (connection.mode !== parsed.mode) return null
    return connection
  },
  async getPlatformConnection(provider: GatewayProvider): Promise<GatewayConnection | null> {
    return platformConnectionFromEnv(provider)
  },
}

/**
 * Webhook connection source: resolves connections as long as the webhook secret
 * exists, allowing verified refunds/disputes to be flagged even without an API key.
 */
export const envWebhookConnectionSource: ConnectionSource = {
  async getConnection(connectionId: string): Promise<GatewayConnection | null> {
    const parsed = parsePlatformConnectionId(connectionId)
    if (!parsed) return null
    const connection = platformWebhookConnectionFromEnv(parsed.provider)
    if (!connection) return null
    if (connection.mode !== parsed.mode) return null
    return connection
  },
  async getPlatformConnection(provider: GatewayProvider): Promise<GatewayConnection | null> {
    return platformWebhookConnectionFromEnv(provider)
  },
}
