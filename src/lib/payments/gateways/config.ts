import { createGateway } from './index'
import {
  isModeConfigured,
  myfatoorahCredentialsForMode,
  tapCredentialsForMode,
  tapKeyMatchesMode,
  upaymentsCredentialsForMode,
  isPlatformConnectionUsable,
  legacyMyfatoorahMode,
  legacyTapMode,
  PLATFORM_BASE_CURRENCY,
  platformConnectionForMode,
  readBaseCurrency,
  readGatewayMode,
} from './connections'
import { isConnectorVisible } from './visibility'
import { resolveGatewayAppUrl } from './app-url'
import { readConnectorMode, readPrimaryConnector } from './settings'
import {
  defaultGatewayFetch,
  type GatewayConnection,
  type GatewayFetch,
  type GatewayMode,
  type GatewayProvider,
  type PaymentGateway,
} from './types'

/**
 * The configuration of the platform gateways.
 *
 * The secrets come from the environment only; nothing secret is stored in the
 * database. A connector never reads the environment itself: it is built from a
 * connection, and the connection is built here or in the connection source.
 */

/**
 * The providers the platform offers.
 *
 * The order is the order they are shown in; it is not a priority: the
 * connector the platform pays with is the one the super admin chose, and the
 * checkout uses only that one.
 */
export const PLATFORM_GATEWAY_PROVIDERS: readonly GatewayProvider[] = [
  'myfatoorah',
  'tap',
  'upayments',
]

/**
 * The HTTP client the platform gateways use.
 *
 * It is a seam: a test replaces it, so no test ever reaches the network. The
 * platform never replaces it outside a test.
 */
let gatewayFetchImpl: GatewayFetch = defaultGatewayFetch

/** Replaces the HTTP client the platform gateways use. */
export function setGatewayFetchImpl(impl: GatewayFetch): void {
  gatewayFetchImpl = impl
}

/** Restores the default HTTP client. */
export function resetGatewayFetchImpl(): void {
  gatewayFetchImpl = defaultGatewayFetch
}

/** The HTTP client the platform gateways use right now. */
export function getGatewayFetchImpl(): GatewayFetch {
  return gatewayFetchImpl
}

/**
 * Whether a provider is configured well enough to take a payment.
 *
 * A provider is configured when its secrets are there, the account declares the
 * plan currency, and `NEXT_PUBLIC_APP_URL` satisfies the checkout return URL check.
 */
export async function isGatewayConfigured(provider: GatewayProvider): Promise<boolean> {
  const mode = await readConnectorMode(provider)
  // An environment that cannot be read is no environment at all: the
  // connector is not ready, and the platform takes no card payment with it.
  if (!mode) return false
  return isPlatformGatewayCheckoutReady(platformConnectionForMode(provider, mode))
}

/** Status of a single environment variable for a provider. Never carries values. */
export interface GatewayEnvVarStatus {
  name: string
  configured: boolean
  /** Optional status label when a default applies instead of Missing (e.g. "default: sandbox"). */
  statusLabel?: string
  /** Optional requirement note (never an actual env value). */
  note?: string
}

/** What the platform may show about a provider. It never carries a secret. */
export interface GatewayStatus {
  provider: GatewayProvider
  configured: boolean
  /**
   * The environment the provider is in, as it is stored.
   *
   * It is told even when the provider is not ready: the admin has to see
   * which environment the platform is in. It is null only when the
   * environment cannot be read at all.
   */
  mode: GatewayMode | null
  /** The state of every environment of the provider. */
  modes: GatewayModeStatus[]
  /** Per-variable configured/missing status; never includes values. */
  envVars: GatewayEnvVarStatus[]
}

/** The state of one environment of a provider. */
export interface GatewayModeStatus {
  mode: GatewayMode
  /** Whether the secrets of that environment are there. */
  configured: boolean
}

/**
 * Single shared readiness predicate used by both the admin settings card and
 * the billing checkout route.
 *
 * A platform connection is ready only when its credentials and base currency
 * are usable AND `NEXT_PUBLIC_APP_URL` resolves to a valid return/callback URL
 * for the active gateway mode.
 */
export function isPlatformGatewayCheckoutReady(
  connection: GatewayConnection | null,
  rawAppUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
): connection is GatewayConnection {
  if (!isPlatformConnectionUsable(connection)) return false
  return resolveGatewayAppUrl(rawAppUrl, connection.mode) !== null
}

/**
 * The check a platform connector failed, as the admin is told it.
 *
 * - `hidden`: the connector is hidden from the customers.
 * - `no_mode`: the environment of the connector could not be read.
 * - `no_key`: the secrets of that environment are not there.
 * - `key_prefix`: the key of Tap belongs to the other environment.
 * - `currency`: the account does not declare the currency of the plan.
 * - `app_url`: `NEXT_PUBLIC_APP_URL` is not a usable return url for that environment.
 */
export type PlatformConnectorProblem =
  | 'hidden'
  | 'no_mode'
  | 'no_key'
  | 'key_prefix'
  | 'currency'
  | 'app_url'

/**
 * The first check a platform connector fails in one environment, or null
 * when it is ready to take a payment.
 *
 * It answers the same question as `isPlatformGatewayCheckoutReady` of the
 * connection of that environment, and says which part of the answer is no.
 * It never carries a value of the environment.
 */
export function platformConnectorProblem(
  provider: GatewayProvider,
  mode: GatewayMode,
  rawAppUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
): Exclude<PlatformConnectorProblem, 'hidden' | 'no_mode'> | null {
  if (provider === 'tap') {
    const key = tapCredentialsForMode(mode).apiKey
    if (key === '') return 'no_key'
    if (!tapKeyMatchesMode(key, mode)) return 'key_prefix'
  } else {
    const credentials =
      provider === 'myfatoorah'
        ? myfatoorahCredentialsForMode(mode)
        : upaymentsCredentialsForMode(mode)
    if (credentials.apiKey === '' || credentials.webhookSecret === '') return 'no_key'
  }

  if (readBaseCurrency(provider) !== PLATFORM_BASE_CURRENCY) return 'currency'
  if (resolveGatewayAppUrl(rawAppUrl, mode) === null) return 'app_url'
  return null
}

/**
 * The status of one environment variable, and the legacy variable it falls
 * back to.
 *
 * The legacy variables name no environment: they are the secrets of the
 * environment the legacy mode variable names. The card says which variable is
 * really there, and never what it is.
 */
function envVarStatus(
  name: string,
  explicitValue: string,
  legacyName: string | null,
): GatewayEnvVarStatus {
  if (explicitValue !== '') return { name, configured: true }
  if (legacyName !== null && (process.env[legacyName] ?? '').trim() !== '') {
    return { name, configured: true, statusLabel: 'legacy: ' + legacyName }
  }
  return { name, configured: false }
}

/**
 * The environment variables of a provider, and whether each of them is there.
 *
 * The values are never shown: the card says which variable is missing and
 * what it has to be, and never what it is.
 */
function getProviderEnvVars(
  provider: GatewayProvider,
  activeMode: GatewayMode,
): GatewayEnvVarStatus[] {
  if (provider === 'myfatoorah') {
    const rawMode = (process.env.MYFATOORAH_MODE ?? '').trim().toLowerCase()
    const modeConfigured = rawMode === 'sandbox' || rawMode === 'test' || rawMode === 'live'
    const baseCurrency = readBaseCurrency('myfatoorah')
    const legacyMode = legacyMyfatoorahMode()

    return [
      envVarStatus(
        'MYFATOORAH_SANDBOX_API_KEY',
        (process.env.MYFATOORAH_SANDBOX_API_KEY ?? '').trim(),
        legacyMode === 'sandbox' ? 'MYFATOORAH_API_KEY' : null,
      ),
      envVarStatus(
        'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
        (process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET ?? '').trim(),
        legacyMode === 'sandbox' ? 'MYFATOORAH_WEBHOOK_SECRET' : null,
      ),
      envVarStatus(
        'MYFATOORAH_LIVE_API_KEY',
        (process.env.MYFATOORAH_LIVE_API_KEY ?? '').trim(),
        legacyMode === 'live' ? 'MYFATOORAH_API_KEY' : null,
      ),
      envVarStatus(
        'MYFATOORAH_LIVE_WEBHOOK_SECRET',
        (process.env.MYFATOORAH_LIVE_WEBHOOK_SECRET ?? '').trim(),
        legacyMode === 'live' ? 'MYFATOORAH_WEBHOOK_SECRET' : null,
      ),
      {
        name: 'MYFATOORAH_MODE',
        configured: modeConfigured,
        ...(modeConfigured ? {} : { statusLabel: 'default: sandbox' }),
      },
      {
        name: 'MYFATOORAH_BASE_CURRENCY',
        configured: baseCurrency === PLATFORM_BASE_CURRENCY,
        note: 'Must be ' + PLATFORM_BASE_CURRENCY,
      },
      {
        name: 'NEXT_PUBLIC_APP_URL',
        // The url is checked for the environment the connector is in: the
        // local url is only a url of the sandbox.
        configured: resolveGatewayAppUrl(process.env.NEXT_PUBLIC_APP_URL, activeMode) !== null,
        note: 'Required for return/callback URLs',
      },
    ]
  }

  if (provider === 'tap') {
    const rawMode = (process.env.TAP_MODE ?? '').trim().toLowerCase()
    const modeConfigured = rawMode === 'sandbox' || rawMode === 'test' || rawMode === 'live'
    const baseCurrency = readBaseCurrency('tap')
    const legacyMode = legacyTapMode()

    return [
      envVarStatus(
        'TAP_SANDBOX_SECRET_KEY',
        (process.env.TAP_SANDBOX_SECRET_KEY ?? '').trim(),
        legacyMode === 'sandbox' ? 'TAP_SECRET_KEY' : null,
      ),
      envVarStatus(
        'TAP_LIVE_SECRET_KEY',
        (process.env.TAP_LIVE_SECRET_KEY ?? '').trim(),
        legacyMode === 'live' ? 'TAP_SECRET_KEY' : null,
      ),
      {
        name: 'TAP_MODE',
        configured: modeConfigured,
        ...(modeConfigured ? {} : { statusLabel: 'default: sandbox' }),
      },
      {
        name: 'TAP_BASE_CURRENCY',
        configured: baseCurrency === PLATFORM_BASE_CURRENCY,
        note: 'Must be ' + PLATFORM_BASE_CURRENCY,
      },
      {
        name: 'NEXT_PUBLIC_APP_URL',
        // The url is checked for the environment the connector is in: the
        // local url is only a url of the sandbox.
        configured: resolveGatewayAppUrl(process.env.NEXT_PUBLIC_APP_URL, activeMode) !== null,
        note: 'Required for return/callback URLs',
      },
    ]
  }

  if (provider === 'upayments') {
    const rawMode = (process.env.UPAYMENTS_MODE ?? '').trim().toLowerCase()
    const modeConfigured = rawMode === 'sandbox' || rawMode === 'test' || rawMode === 'live'
    const baseCurrency = readBaseCurrency('upayments')

    return [
      envVarStatus(
        'UPAYMENTS_SANDBOX_API_KEY',
        (process.env.UPAYMENTS_SANDBOX_API_KEY ?? '').trim(),
        null,
      ),
      envVarStatus(
        'UPAYMENTS_SANDBOX_SECRET_KEY',
        (process.env.UPAYMENTS_SANDBOX_SECRET_KEY ?? '').trim(),
        null,
      ),
      envVarStatus(
        'UPAYMENTS_LIVE_API_KEY',
        (process.env.UPAYMENTS_LIVE_API_KEY ?? '').trim(),
        null,
      ),
      envVarStatus(
        'UPAYMENTS_LIVE_SECRET_KEY',
        (process.env.UPAYMENTS_LIVE_SECRET_KEY ?? '').trim(),
        null,
      ),
      {
        name: 'UPAYMENTS_MODE',
        configured: modeConfigured,
        ...(modeConfigured ? {} : { statusLabel: 'default: sandbox' }),
      },
      {
        name: 'UPAYMENTS_BASE_CURRENCY',
        configured: baseCurrency === PLATFORM_BASE_CURRENCY,
        note: 'Must be ' + PLATFORM_BASE_CURRENCY,
      },
      {
        name: 'NEXT_PUBLIC_APP_URL',
        // The url is checked for the environment the connector is in: the
        // local url is only a url of the sandbox.
        configured: resolveGatewayAppUrl(process.env.NEXT_PUBLIC_APP_URL, activeMode) !== null,
        note: 'Required for return/callback URLs',
      },
    ]
  }

  return []
}

/**
 * The status of a provider, for the admin screen.
 *
 * It says which environment the provider talks to now, and whether every
 * environment is set up. The secrets themselves are never in the answer.
 */
export async function getGatewayStatus(provider: GatewayProvider): Promise<GatewayStatus> {
  // The environment the connector is in is read from the settings of the
  // platform. It is told even when the connector is not ready: a connector
  // that is in the live environment without the keys of the live
  // environment is still in the live environment, and the admin has to see
  // that.
  const activeMode = await readConnectorMode(provider)
  const connection = activeMode ? platformConnectionForMode(provider, activeMode) : null
  const configured = isPlatformGatewayCheckoutReady(connection)
  return {
    provider,
    configured,
    mode: activeMode,
    modes: (['sandbox', 'live'] as const).map((entry) => ({
      mode: entry,
      configured: isModeConfigured(provider, entry),
    })),
    // The variables of the card are those of the environment the connector
    // is in. When that environment cannot be read at all, the variables of
    // the deployment are shown: the card never shows a value, only whether
    // a variable is there.
    envVars: getProviderEnvVars(provider, activeMode ?? readGatewayMode(provider)),
  }
}

/** A provider the platform can pay with, and the connector that talks to it. */
export interface ActivePlatformGateway {
  connection: GatewayConnection
  gateway: PaymentGateway
}

/**
 * Why the platform may not take a card payment.
 *
 * - `no_primary`: no connector was chosen as the primary one.
 * - `primary_hidden`: the primary connector is hidden from the customers.
 * - `primary_not_configured`: the primary connector has no secrets for the
 *   environment it is in, or its account is not in the currency of the plan.
 * - `invalid_app_url`: everything is there but the return url is not.
 */
export type PlatformGatewayResolution =
  | { ready: true; active: ActivePlatformGateway }
  | {
      ready: false
      reason:
        | 'no_primary'
        | 'primary_hidden'
        | 'primary_not_configured'
        | 'invalid_app_url'
        | 'unavailable'
    }

/**
 * Resolves the platform checkout gateway and reports why none was ready.
 *
 * The platform pays with one connector only: the one the super admin chose
 * as the primary one. There is no fallback: a platform that takes a card
 * payment with an account nobody chose is a platform that takes money in the
 * wrong place, so the checkout answers that card payment is not available and
 * says why in the log of the server.
 */
export async function resolvePlatformGatewayWithDiagnostics(): Promise<PlatformGatewayResolution> {
  const provider = await readPrimaryConnector()
  if (!provider) return { ready: false, reason: 'no_primary' }

  // A connector the customers may not see is not offered: the checkout of a
  // card payment has to be a page of the platform.
  if (!(await isConnectorVisible(provider))) {
    return { ready: false, reason: 'primary_hidden' }
  }

  const mode = await readConnectorMode(provider)
  // The environment of the connector could not be read: the platform does
  // not know which account would take the money, so it takes none.
  if (!mode) return { ready: false, reason: 'unavailable' }
  const connection = platformConnectionForMode(provider, mode)
  if (!connection) return { ready: false, reason: 'primary_not_configured' }

  // An account of the provider that declares no currency, or another one, is
  // not offered: the money of the customer would not be the money of the plan.
  if (!isPlatformConnectionUsable(connection)) {
    return { ready: false, reason: 'primary_not_configured' }
  }

  if (!isPlatformGatewayCheckoutReady(connection)) {
    return { ready: false, reason: 'invalid_app_url' }
  }

  return {
    ready: true,
    active: { connection, gateway: createGateway(connection, gatewayFetchImpl) },
  }
}

/**
 * The platform provider a checkout may use: the primary one, when it is set up.
 *
 * A connector that is switched off is not used, and when the primary one is
 * not ready the checkout answers that card payment is not available.
 */
export async function resolvePlatformGateway(): Promise<ActivePlatformGateway | null> {
  const resolution = await resolvePlatformGatewayWithDiagnostics()
  return resolution.ready ? resolution.active : null
}

// The address of the application is read and validated in one module: the
// card, the checkout and the connections all read it the same way.
export { parseGatewayAppUrl, resolveGatewayAppUrl } from './app-url'