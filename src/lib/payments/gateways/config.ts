import { createGateway } from './index'
import { isPlatformConnectionUsable, platformConnectionFromEnv } from './connections'
import { isConnectorVisible } from './visibility'
import {
  defaultGatewayFetch,
  type GatewayConnection,
  type GatewayFetch,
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
 * A provider is configured when its secrets are there and when the account of
 * the provider declares the currency of the plan: an account that declares no
 * currency, or another one, is not an account the platform may take money of.
 */
export function isGatewayConfigured(provider: GatewayProvider): boolean {
  return isPlatformConnectionUsable(platformConnectionFromEnv(provider))
}

/** What the platform may show about a provider. It never carries a secret. */
export interface GatewayStatus {
  provider: GatewayProvider
  configured: boolean
  /** The environment the provider would be used in; null when it is not configured. */
  mode: 'test' | 'live' | null
}

/** The status of a provider, for the admin screen. */
export function getGatewayStatus(provider: GatewayProvider): GatewayStatus {
  const connection = platformConnectionFromEnv(provider)
  const configured = isPlatformConnectionUsable(connection)
  return {
    provider,
    configured,
    mode: configured ? connection.mode : null,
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
    if (!isPlatformConnectionUsable(connection)) continue
    return { connection, gateway: createGateway(connection, gatewayFetchImpl) }
  }
  return null
}

/**
 * The platform provider a checkout may use: the first one that is configured
 * and visible.
 *
 * A provider that is switched off is skipped, and when no provider is left the
 * checkout answers that card payment is not available.
 */
export async function resolvePlatformGateway(): Promise<ActivePlatformGateway | null> {
  for (const provider of PLATFORM_GATEWAY_PROVIDERS) {
    const connection = platformConnectionFromEnv(provider)
    // An account of the provider that declares no currency, or another one,
    // is not offered: the money of the customer would not be the money of the
    // plan.
    if (!isPlatformConnectionUsable(connection)) continue
    if (!(await isConnectorVisible(provider))) continue
    return { connection, gateway: createGateway(connection, gatewayFetchImpl) }
  }
  return null
}
