import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { gatewayAppBaseUrl } from './app-url'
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
 * The mode is part of the id: a sandbox payment and a live payment of the same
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
 *
 * The sandbox used to be written as `test` in the id. The rows of the payments
 * that started before the rename still carry it, so the old id is still read:
 * a payment of the sandbox keeps resolving after the rename.
 */
export function platformConnectionIds(provider: GatewayProvider): string[] {
  return [
    platformConnectionId(provider, 'sandbox'),
    'platform:' + provider + ':test',
    platformConnectionId(provider, 'live'),
  ]
}

/**
 * The platform connections of one environment, of every provider.
 *
 * The pipeline compares the payments of one environment with each other, not
 * the payments of one connection: a payment of MyFatoorah and a payment of Tap
 * are two ways of paying for the same plan, so they compete with each other.
 * The sandbox and the live environment stay apart: they are two different
 * environments, and a payment of one of them is never a duplicate of a payment
 * of the other one.
 */
export function platformConnectionIdsForMode(mode: GatewayMode): string[] {
  const ids: string[] = []
  for (const provider of GATEWAY_PROVIDERS) {
    if (mode === 'live') {
      ids.push(platformConnectionId(provider, 'live'))
      continue
    }
    ids.push(platformConnectionId(provider, 'sandbox'))
    // The rows that started before the rename still carry the old name.
    ids.push('platform:' + provider + ':test')
  }
  return ids
}

/**
 * The environment a connection id names, when it names one.
 *
 * The id of a platform connection ends with the name of its environment. A
 * connection of a tenant names its environment the same way, so the payments of
 * two environments of the same company never compete with each other.
 */
export function connectionIdMode(connectionId: string): GatewayMode | null {
  const parts = (connectionId ?? '').split(':')
  if (parts.length < 2) return null
  return normalizeGatewayMode(parts[parts.length - 1])
}

/** The parts of the id of a platform connection. */
export interface PlatformConnectionId {
  provider: GatewayProvider
  mode: GatewayMode
}

/**
 * Reads the id of a platform connection, or null when the id names another
 * owner or another provider.
 *
 * The name of the sandbox used to be `test`: it is read as the sandbox.
 */
export function parsePlatformConnectionId(connectionId: string): PlatformConnectionId | null {
  const parts = connectionId.split(':')
  if (parts.length !== 3) return null
  if (parts[0] !== 'platform') return null
  const provider = parts[1] as GatewayProvider
  if (!GATEWAY_PROVIDERS.includes(provider)) return null
  const mode = normalizeGatewayMode(parts[2])
  if (!mode) return null
  return { provider, mode }
}

/**
 * The base currency the platform expects of the account of a provider.
 *
 * The provider writes every invoice in the base currency of the account, so
 * the amount of an invoice is only ours when the account is in the currency of
 * the plan. The value may be changed by the environment for an account that is
 * in another currency: the platform then refuses to take a payment instead of
 * granting a plan for money it did not receive.
 */
export const PLATFORM_BASE_CURRENCY = PLATFORM_BILLING_CURRENCY

/**
 * The prefix of the environment variables of every provider.
 *
 * The environment of a provider is read by its own prefix, so a provider is
 * added to the platform without touching the reading of the others:
 * `MYFATOORAH_*`, `TAP_*`, `UPAYMENTS_*`.
 */
export const PROVIDER_ENV_PREFIX: Record<GatewayProvider, string> = {
  myfatoorah: 'MYFATOORAH',
  tap: 'TAP',
  upayments: 'UPAYMENTS',
}

/** The name of the environment variable that declares the base currency of a provider. */
export function providerBaseCurrencyEnvName(provider: GatewayProvider): string {
  return PROVIDER_ENV_PREFIX[provider] + '_BASE_CURRENCY'
}

/** The name of the environment variable that names the environment of a provider. */
export function providerModeEnvName(provider: GatewayProvider): string {
  return PROVIDER_ENV_PREFIX[provider] + '_MODE'
}

/**
 * The base currency the account of a provider declares.
 *
 * The environment has to name it, so an account that is not in the Kuwaiti
 * dinar can declare itself and be refused instead of being paid in another
 * currency.
 *
 * A value that is not there is no declaration at all: the currency of such an
 * account is unknown, and an account with an unknown currency may not take
 * money.
 */
export function readBaseCurrency(provider: GatewayProvider, raw?: string): string | null {
  const value = raw ?? process.env[providerBaseCurrencyEnvName(provider)]
  const code = (value ?? '').trim().toUpperCase()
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
  return connectionSettlesCurrency(connection, PLATFORM_BASE_CURRENCY)
}

/**
 * The names of the environments, and the name each of them used to have.
 *
 * The sandbox used to be called `test`. The old name is still read, so a
 * deployment that names its environment `test` keeps working, and so do the
 * rows of the payments that started before the rename.
 */
export const GATEWAY_MODE_NAMES: Record<string, GatewayMode> = {
  sandbox: 'sandbox',
  test: 'sandbox',
  live: 'live',
}

/**
 * Reads the name of an environment, or null when the name is not one of them.
 *
 * The name is read as it is written: the environment of a provider is a
 * decision of the deployment, not a guess.
 */
export function normalizeGatewayMode(value: string | null | undefined): GatewayMode | null {
  const key = (value ?? '').trim().toLowerCase()
  if (key === '') return null
  return GATEWAY_MODE_NAMES[key] ?? null
}

/**
 * The environment a connection talks to, as the environment names it.
 *
 * This is the fallback of the environment only: the mode of a connector is
 * stored in the system settings, and the environment is read when the settings
 * say nothing about that provider.
 *
 * Anything but "live" is the sandbox: a provider that names no environment at
 * all is a provider that takes no real money.
 */
export function readGatewayMode(provider: GatewayProvider, raw?: string): GatewayMode {
  const value = raw ?? process.env[providerModeEnvName(provider)]
  return normalizeGatewayMode(value) ?? 'sandbox'
}

/**
 * The prefix of the secret key of Tap, per environment.
 *
 * Tap uses one host for both environments and tells them apart by the key.
 */
export const TAP_KEY_PREFIXES: Record<GatewayMode, string> = {
  sandbox: 'sk_test_',
  live: 'sk_live_',
}

/**
 * Whether the secret key of Tap belongs to the environment of the connection.
 *
 * A key of the sandbox in a live connection (or the other way round) is a key
 * of another merchant, so the connection refuses it.
 */
export function tapKeyMatchesMode(key: string, mode: GatewayMode): boolean {
  return key.startsWith(TAP_KEY_PREFIXES[mode])
}

/** The secrets of a connection of one environment. */
export interface GatewayModeCredentials {
  apiKey: string
  webhookSecret: string
}

/** The exact value of an environment variable, without its spaces. */
function envValue(name: string): string {
  return (process.env[name] ?? '').trim()
}

/**
 * The environment the legacy variables of MyFatoorah belong to.
 *
 * The variables `MYFATOORAH_API_KEY` and `MYFATOORAH_WEBHOOK_SECRET` name no
 * environment. The variable `MYFATOORAH_MODE` does, and it is read as the
 * environment of the legacy variables: a deployment that names no environment
 * at all is a deployment of the sandbox.
 */
export function legacyMyfatoorahMode(): GatewayMode {
  return normalizeGatewayMode(process.env.MYFATOORAH_MODE) ?? 'sandbox'
}

/**
 * The environment the legacy secret key of Tap belongs to.
 *
 * The variable `TAP_SECRET_KEY` names no environment either; `TAP_MODE`
 * names it, and it is read the same way.
 */
export function legacyTapMode(): GatewayMode {
  return normalizeGatewayMode(process.env.TAP_MODE) ?? 'sandbox'
}

/**
 * The secrets of MyFatoorah of one environment.
 *
 * Every environment has its own variables. The legacy variables are the
 * secrets of the environment the legacy variable names, and only when the
 * explicit variables of that environment are not set: a deployment that moves
 * to the explicit variables loses nothing.
 */
export function myfatoorahCredentialsForMode(mode: GatewayMode): GatewayModeCredentials {
  const legacyMode = legacyMyfatoorahMode()
  const legacyApiKey = legacyMode === mode ? envValue('MYFATOORAH_API_KEY') : ''
  const legacySecret = legacyMode === mode ? envValue('MYFATOORAH_WEBHOOK_SECRET') : ''

  if (mode === 'live') {
    return {
      apiKey: envValue('MYFATOORAH_LIVE_API_KEY') || legacyApiKey,
      webhookSecret: envValue('MYFATOORAH_LIVE_WEBHOOK_SECRET') || legacySecret,
    }
  }

  return {
    apiKey: envValue('MYFATOORAH_SANDBOX_API_KEY') || legacyApiKey,
    webhookSecret: envValue('MYFATOORAH_SANDBOX_WEBHOOK_SECRET') || legacySecret,
  }
}

/**
 * The secret key of Tap of one environment.
 *
 * Tap signs its webhooks with the secret key of the account: the key that
 * serves the calls serves the webhooks too, so the key is carried twice.
 *
 * The key of an environment has to carry the prefix of that environment: a
 * key of the sandbox in a live connection is a key of another merchant.
 */
export function tapCredentialsForMode(mode: GatewayMode): GatewayModeCredentials {
  const legacyMode = legacyTapMode()
  const legacyKey = legacyMode === mode ? envValue('TAP_SECRET_KEY') : ''

  const key =
    mode === 'live'
      ? envValue('TAP_LIVE_SECRET_KEY') || legacyKey
      : envValue('TAP_SANDBOX_SECRET_KEY') || legacyKey

  return { apiKey: key, webhookSecret: key }
}

/**
 * The secrets of UPayments of one environment.
 *
 * UPayments signs its webhooks and its outgoing calls with the secret key of
 * the account, and the key of the account serves the calls: the two keys are
 * never one key. The secret key is never taken from the API key: a missing
 * secret means an environment that is not set up, not an environment that
 * signs with another key.
 */
export function upaymentsCredentialsForMode(mode: GatewayMode): GatewayModeCredentials {
  if (mode === 'live') {
    return {
      apiKey: envValue('UPAYMENTS_LIVE_API_KEY'),
      webhookSecret: envValue('UPAYMENTS_LIVE_SECRET_KEY'),
    }
  }

  return {
    apiKey: envValue('UPAYMENTS_SANDBOX_API_KEY'),
    webhookSecret: envValue('UPAYMENTS_SANDBOX_SECRET_KEY'),
  }
}

/**
 * Where the provider sends its webhook, for a provider of one environment.
 *
 * The url is built from the address of the application and never from the
 * host of a request: the signature of a notification covers this url, so a
 * url a party chose must never be signed.
 *
 * It is empty when the address of the application is not a usable one: the
 * connector then refuses the payment instead of sending the provider to a
 * page that does not exist.
 */
export function platformWebhookUrl(
  provider: GatewayProvider,
  mode: GatewayMode,
): string {
  const base = gatewayAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL, mode)
  if (base === '') return ''
  return base + '/api/billing/webhook/' + provider
}

/**
 * Whether a provider is set up for one environment.
 *
 * It says nothing about the currency of the account and nothing about the
 * visibility of the connector: it says only that the secrets of that
 * environment are there.
 */
export function isModeConfigured(provider: GatewayProvider, mode: GatewayMode): boolean {
  if (provider === 'myfatoorah') {
    const credentials = myfatoorahCredentialsForMode(mode)
    return credentials.apiKey !== '' && credentials.webhookSecret !== ''
  }

  if (provider === 'tap') {
    const credentials = tapCredentialsForMode(mode)
    return credentials.apiKey !== '' && tapKeyMatchesMode(credentials.apiKey, mode)
  }

  if (provider === 'upayments') {
    // The secret key signs the webhooks and the outgoing calls: an
    // environment without it is not set up at all.
    const credentials = upaymentsCredentialsForMode(mode)
    return credentials.apiKey !== '' && credentials.webhookSecret !== ''
  }

  return false
}

/**
 * Whether the platform may take real money with a provider.
 *
 * The live environment is allowed when the secrets of that environment are
 * there, and for no other reason: a connector is not switched to live before
 * it is set up for it.
 */
export function isLiveAllowed(provider: GatewayProvider): boolean {
  return isModeConfigured(provider, 'live')
}

/**
 * The platform connection of a provider in one environment.
 *
 * The connection is built from the environment only: the secrets of an
 * environment are never taken from another one, and the id of the connection
 * names the environment it talks to.
 *
 * Returns null when the provider is not configured for that environment, so a
 * checkout can answer "card payment is not available" instead of calling a
 * provider without a key.
 */
export function platformConnectionForMode(
  provider: GatewayProvider,
  mode: GatewayMode,
): GatewayConnection | null {
  if (provider === 'myfatoorah') {
    const credentials = myfatoorahCredentialsForMode(mode)
    if (!credentials.apiKey || !credentials.webhookSecret) return null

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
      baseCurrency: readBaseCurrency('myfatoorah') ?? '',
      credentials,
      webhookUrl: platformWebhookUrl('myfatoorah', mode),
    }
  }

  if (provider === 'tap') {
    const credentials = tapCredentialsForMode(mode)
    if (!credentials.apiKey) return null
    if (!tapKeyMatchesMode(credentials.apiKey, mode)) return null

    return {
      id: platformConnectionId('tap', mode),
      ownerScope: 'platform',
      tenantId: null,
      provider: 'tap',
      mode,
      baseCurrency: readBaseCurrency('tap') ?? '',
      credentials,
      webhookUrl: platformWebhookUrl('tap', mode),
    }
  }

  if (provider === 'upayments') {
    const credentials = upaymentsCredentialsForMode(mode)
    // The secret key signs the outgoing calls too, so an environment without
    // it cannot take a payment at all.
    if (!credentials.apiKey || !credentials.webhookSecret) return null

    return {
      id: platformConnectionId('upayments', mode),
      ownerScope: 'platform',
      tenantId: null,
      provider: 'upayments',
      mode,
      baseCurrency: readBaseCurrency('upayments') ?? '',
      credentials,
      webhookUrl: platformWebhookUrl('upayments', mode),
    }
  }

  return null
}

/**
 * The platform connection used for webhook verification, in one environment.
 *
 * Unlike `platformConnectionForMode`, only the webhook secret is required
 * here so verified refund and dispute events can still be flagged even when the
 * API key or base currency is missing. Payment webhooks still require full
 * configuration (`apiKey` and matching `baseCurrency`) before processing.
 */
export function platformWebhookConnectionForMode(
  provider: GatewayProvider,
  mode: GatewayMode,
): GatewayConnection | null {
  if (provider === 'myfatoorah') {
    const credentials = myfatoorahCredentialsForMode(mode)
    if (!credentials.webhookSecret) return null

    return {
      id: platformConnectionId('myfatoorah', mode),
      ownerScope: 'platform',
      tenantId: null,
      provider: 'myfatoorah',
      mode,
      baseCurrency: readBaseCurrency('myfatoorah') ?? '',
      credentials: {
        apiKey: credentials.apiKey,
        webhookSecret: credentials.webhookSecret,
      },
    }
  }

  if (provider === 'tap') {
    // Tap signs its webhooks with the secret key of the account: the key that
    // serves the calls serves the webhooks too.
    const credentials = tapCredentialsForMode(mode)
    if (!credentials.webhookSecret) return null
    if (!tapKeyMatchesMode(credentials.webhookSecret, mode)) return null

    return {
      id: platformConnectionId('tap', mode),
      ownerScope: 'platform',
      tenantId: null,
      provider: 'tap',
      mode,
      baseCurrency: readBaseCurrency('tap') ?? '',
      credentials,
    }
  }

  if (provider === 'upayments') {
    // Only the secret key is needed to verify a notification: the key that
    // serves the calls is not needed to read the signature of one.
    const credentials = upaymentsCredentialsForMode(mode)
    if (!credentials.webhookSecret) return null

    // The signature of a notification of UPayments covers the url of the
    // webhook: a url that cannot be built is a connection that can never
    // verify anything.
    const webhookUrl = platformWebhookUrl('upayments', mode)
    if (webhookUrl === '') return null

    return {
      id: platformConnectionId('upayments', mode),
      ownerScope: 'platform',
      tenantId: null,
      provider: 'upayments',
      mode,
      baseCurrency: readBaseCurrency('upayments') ?? '',
      credentials: {
        apiKey: credentials.apiKey,
        webhookSecret: credentials.webhookSecret,
      },
      webhookUrl,
    }
  }

  return null
}

/**
 * Whether a provider can verify a webhook at all.
 *
 * The route of the platform asks it before it reads the body: without a
 * webhook secret no signature can be verified. The question is asked of every
 * environment, because a payment of the sandbox keeps arriving after the
 * platform moved to the live environment.
 */
export function platformWebhookConfigured(provider: GatewayProvider): boolean {
  if (provider === 'myfatoorah') {
    return (
      myfatoorahCredentialsForMode('sandbox').webhookSecret !== '' ||
      myfatoorahCredentialsForMode('live').webhookSecret !== ''
    )
  }

  if (provider === 'tap') {
    // A key of the wrong environment is a key of another merchant: the
    // connection of that environment refuses it, so the provider is not
    // configured for webhooks either.
    return (
      platformWebhookConnectionForMode('tap', 'sandbox') !== null ||
      platformWebhookConnectionForMode('tap', 'live') !== null
    )
  }

  if (provider === 'upayments') {
    return (
      platformWebhookConnectionForMode('upayments', 'sandbox') !== null ||
      platformWebhookConnectionForMode('upayments', 'live') !== null
    )
  }

  return false
}

/**
 * The platform connection of a provider, in the environment the environment
 * names.
 *
 * The environment is only a fallback: the mode of a connector is stored in the
 * system settings. This function is the reading of the environment alone.
 */
export function platformConnectionFromEnv(
  provider: GatewayProvider,
  mode?: GatewayMode,
): GatewayConnection | null {
  return platformConnectionForMode(provider, mode ?? readGatewayMode(provider))
}

/**
 * The platform connection used for webhook verification, in the environment the
 * environment names.
 *
 * The environment is only a fallback: the mode of a connector is stored in the
 * system settings. This function is the reading of the environment alone.
 */
export function platformWebhookConnectionFromEnv(
  provider: GatewayProvider,
  mode?: GatewayMode,
): GatewayConnection | null {
  return platformWebhookConnectionForMode(provider, mode ?? readGatewayMode(provider))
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
    // The connection of the row is the one that started the payment: a live row
    // is never verified with the secret of the sandbox, and the other way
    // round. The environment of the row decides, never the environment of the
    // moment: a payment of the sandbox keeps being verified after the platform
    // moved to the live environment.
    return platformConnectionForMode(parsed.provider, parsed.mode)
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
    return platformWebhookConnectionForMode(parsed.provider, parsed.mode)
  },
  async getPlatformConnection(provider: GatewayProvider): Promise<GatewayConnection | null> {
    return platformWebhookConnectionFromEnv(provider)
  },
}
