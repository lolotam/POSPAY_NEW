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
export const MYFATOORAH_BASE_CURRENCY = 'KWD'

/**
 * The base currency the MyFatoorah account of the platform is in.
 *
 * The environment may name it, so an account that is not in the Kuwaiti dinar
 * can declare itself and be refused instead of being paid in another currency.
 */
export function readMyfatoorahBaseCurrency(raw?: string): string {
  const code = (raw ?? '').trim().toUpperCase()
  return code === '' ? MYFATOORAH_BASE_CURRENCY : code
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
    // amount the provider answers with is in this currency.
    baseCurrency: readMyfatoorahBaseCurrency(process.env.MYFATOORAH_BASE_CURRENCY),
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
