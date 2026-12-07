import type { GatewayMode } from './types'

/**
 * The address of the application, as the payment gateways need it.
 *
 * The address is read from the environment and validated here, so no caller
 * ever builds a url of a return or a webhook out of an unvalidated value.
 */

/**
 * Parses and validates `NEXT_PUBLIC_APP_URL` for payment gateway return/callback URLs.
 *
 * Requires an absolute `https:` URL. In the sandbox only, `http://localhost`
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
  if (mode === 'sandbox' && parsed.protocol === 'http:' && parsed.hostname === 'localhost') {
    return parsed
  }
  return null
}

/**
 * Resolves the app base URL for payment gateway return/callback URLs.
 *
 * In the sandbox only, an unset `NEXT_PUBLIC_APP_URL` falls back to
 * `http://localhost:3000`. Whenever `NEXT_PUBLIC_APP_URL` is set (or in the
 * live environment), it must pass `parseGatewayAppUrl`.
 */
export function resolveGatewayAppUrl(
  rawUrl: string | undefined,
  mode: GatewayMode,
): URL | null {
  const trimmed = (rawUrl ?? '').trim()
  const candidate =
    trimmed !== '' ? trimmed : mode === 'sandbox' ? 'http://localhost:3000' : ''
  return parseGatewayAppUrl(candidate, mode)
}

/**
 * The base address of the application, without a trailing slash.
 *
 * It is the address every url of the platform is built on: the url the
 * customer comes back to and the url the provider sends its webhook to.
 */
export function gatewayAppBaseUrl(rawUrl: string | undefined, mode: GatewayMode): string {
  const parsed = resolveGatewayAppUrl(rawUrl, mode)
  if (!parsed) return ''
  return parsed.origin + parsed.pathname.replace(/\/+$/, '')
}
