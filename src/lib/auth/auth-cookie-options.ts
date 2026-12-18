import { isLocalhost } from '@/lib/http/tenant-host'
import { DEFAULT_BASE_DOMAIN, normalizeLandingHost } from '@/lib/navigation/product-theme'

/**
 * The scope the NextAuth cookies are set with.
 *
 * NextAuth reads the cookies config once at module load, so the scope is
 * decided from the environment, not per request. It follows the configured
 * base domain rather than NODE_ENV alone: a production build served on
 * localhost (the local E2E run) must still get cookies the browser keeps,
 * or the sign-in fails with MissingCSRF. NEXT_PUBLIC_ values are inlined at
 * next build, so the base domain is fixed when the app is built (a local E2E
 * build must be built with NEXT_PUBLIC_BASE_DOMAIN=localhost).
 */
export type AuthCookieScope = {
  /** The Domain attribute of the auth cookies, or undefined for host-only cookies. */
  domain: string | undefined
  /** Whether the auth cookies carry the Secure flag. */
  secure: boolean
}

export function authCookieScope(): AuthCookieScope {
  if (process.env.NODE_ENV !== 'production') {
    // Local development: no domain restriction, no Secure requirement.
    return { domain: undefined, secure: false }
  }

  // The host a scheme, a path, a port, surrounding spaces and capitals aside,
  // shared with the theme decision; an empty or hostless value falls back to
  // the default base domain.
  const normalized = normalizeLandingHost(process.env.NEXT_PUBLIC_BASE_DOMAIN || DEFAULT_BASE_DOMAIN)
  const base = normalized ? normalized.replace(/^\.+|\.+$/g, '') : ''
  const host = base || DEFAULT_BASE_DOMAIN
  if (isLocalhost(host)) {
    // A production build served on localhost: the browser drops domain and
    // Secure cookies there, so scope them to the host instead.
    return { domain: undefined, secure: false }
  }

  return { domain: '.' + host, secure: true }
}
