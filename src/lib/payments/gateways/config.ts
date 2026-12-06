import { createGateway } from './index'
import {
  isPlatformConnectionUsable,
  MYFATOORAH_BASE_CURRENCY,
  platformConnectionFromEnv,
  readGatewayMode,
  readMyfatoorahBaseCurrency,
} from './connections'
import { isConnectorVisible } from './visibility'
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

/** The providers the platform offers, in the order they are tried. */
export const PLATFORM_GATEWAY_PROVIDERS: readonly GatewayProvider[] = ['myfatoorah']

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
export function isGatewayConfigured(provider: GatewayProvider): boolean {
  return isPlatformGatewayCheckoutReady(platformConnectionFromEnv(provider))
}

/** Status of a single environment variable for a provider. Never carries values. */
export interface GatewayEnvVarStatus {
  name: string
  configured: boolean
  /** Optional status label when a default applies instead of Missing (e.g. "default: test"). */
  statusLabel?: string
  /** Optional requirement note (never an actual env value). */
  note?: string
}

/** What the platform may show about a provider. It never carries a secret. */
export interface GatewayStatus {
  provider: GatewayProvider
  configured: boolean
  /** The environment the provider would be used in; null when it is not configured. */
  mode: 'test' | 'live' | null
  /** Per-variable configured/missing status; never includes values. */
  envVars: GatewayEnvVarStatus[]
}

/**
 * Parses and validates `NEXT_PUBLIC_APP_URL` for payment gateway return/callback URLs.
 *
 * Requires an absolute `https:` URL. In `test` mode only, `http://localhost`
 * (with or without a port) is also accepted.
 */
export function parseGatewayAppUrl(
  rawUrl: string | undefined,
  mode: GatewayMode,
): URL | null {
  const trimmed = (rawUrl ?? '').trim()
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.username !== '' || parsed.password !== '') return null
  if (parsed.protocol === 'https:') return parsed
  if (mode === 'test' && parsed.protocol === 'http:' && parsed.hostname === 'localhost') {
    return parsed
  }
  return null
}

/**
 * Resolves the app base URL for payment gateway return/callback URLs.
 *
 * In `test` mode only, an unset `NEXT_PUBLIC_APP_URL` falls back to
 * `http://localhost:3000`. Whenever `NEXT_PUBLIC_APP_URL` is set (or in `live`
 * mode), it must pass `parseGatewayAppUrl`.
 */
export function resolveGatewayAppUrl(
  rawUrl: string | undefined,
  mode: GatewayMode,
): URL | null {
  const trimmed = (rawUrl ?? '').trim()
  const candidate =
    trimmed !== '' ? trimmed : mode === 'test' ? 'http://localhost:3000' : ''
  return parseGatewayAppUrl(candidate, mode)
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

function getProviderEnvVars(provider: GatewayProvider): GatewayEnvVarStatus[] {
  if (provider !== 'myfatoorah') return []

  const rawMode = (process.env.MYFATOORAH_MODE ?? '').trim().toLowerCase()
  const modeConfigured = rawMode === 'test' || rawMode === 'live'
  const effectiveMode = readGatewayMode(process.env.MYFATOORAH_MODE)
  const baseCurrency = readMyfatoorahBaseCurrency(process.env.MYFATOORAH_BASE_CURRENCY)

  return [
    {
      name: 'MYFATOORAH_API_KEY',
      configured: (process.env.MYFATOORAH_API_KEY ?? '').trim() !== '',
    },
    {
      name: 'MYFATOORAH_WEBHOOK_SECRET',
      configured: (process.env.MYFATOORAH_WEBHOOK_SECRET ?? '').trim() !== '',
    },
    {
      name: 'MYFATOORAH_MODE',
      configured: modeConfigured,
      ...(modeConfigured ? {} : { statusLabel: 'default: test' }),
    },
    {
      name: 'MYFATOORAH_BASE_CURRENCY',
      configured: baseCurrency === MYFATOORAH_BASE_CURRENCY,
      note: 'Must be ' + MYFATOORAH_BASE_CURRENCY,
    },
    {
      name: 'NEXT_PUBLIC_APP_URL',
      configured: parseGatewayAppUrl(process.env.NEXT_PUBLIC_APP_URL, effectiveMode) !== null,
      note: 'Required for return/callback URLs',
    },
  ]
}

/** The status of a provider, for the admin screen. */
export function getGatewayStatus(provider: GatewayProvider): GatewayStatus {
  const connection = platformConnectionFromEnv(provider)
  const configured = isPlatformGatewayCheckoutReady(connection)
  return {
    provider,
    configured,
    mode: configured ? connection.mode : null,
    envVars: getProviderEnvVars(provider),
  }
}

/** A provider the platform can pay with, and the connector that talks to it. */
export interface ActivePlatformGateway {
  connection: GatewayConnection
  gateway: PaymentGateway
}

/**
 * The platform provider that is configured, or null when none is.
 *
 * The visibility of the connector is not read here: this function answers
 * "is it set up", not "may the customer see it".
 */
export function getActivePlatformGateway(): ActivePlatformGateway | null {
  for (const provider of PLATFORM_GATEWAY_PROVIDERS) {
    const connection = platformConnectionFromEnv(provider)
    if (!isPlatformGatewayCheckoutReady(connection)) continue
    return { connection, gateway: createGateway(connection, gatewayFetchImpl) }
  }
  return null
}

/** Result of resolving a platform gateway for checkout, including failure reason. */
export type PlatformGatewayResolution =
  | { ready: true; active: ActivePlatformGateway }
  | { ready: false; reason: 'invalid_app_url' | 'unavailable' }

/**
 * Resolves the platform checkout gateway and reports why none was ready.
 *
 * When a provider has valid credentials, currency, and visibility, but fails
 * the shared readiness check due to `NEXT_PUBLIC_APP_URL`, returns
 * `reason: 'invalid_app_url'` so callers can log the server-side diagnostic.
 */
export async function resolvePlatformGatewayWithDiagnostics(): Promise<PlatformGatewayResolution> {
  let sawInvalidAppUrl = false
  for (const provider of PLATFORM_GATEWAY_PROVIDERS) {
    const connection = platformConnectionFromEnv(provider)
    // An account of the provider that declares no currency, or another one,
    // is not offered: the money of the customer would not be the money of the
    // plan.
    if (!isPlatformConnectionUsable(connection)) continue
    if (!(await isConnectorVisible(provider))) continue
    if (!isPlatformGatewayCheckoutReady(connection)) {
      sawInvalidAppUrl = true
      continue
    }
    return { ready: true, active: { connection, gateway: createGateway(connection, gatewayFetchImpl) } }
  }
  return { ready: false, reason: sawInvalidAppUrl ? 'invalid_app_url' : 'unavailable' }
}

/**
 * The platform provider a checkout may use: the first one that is configured
 * and visible.
 *
 * A provider that is switched off is skipped, and when no provider is left the
 * checkout answers that card payment is not available.
 */
export async function resolvePlatformGateway(): Promise<ActivePlatformGateway | null> {
  const resolution = await resolvePlatformGatewayWithDiagnostics()
  return resolution.ready ? resolution.active : null
}
