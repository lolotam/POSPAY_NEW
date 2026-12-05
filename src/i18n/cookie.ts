import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, type AppLocale } from './config'

/**
 * Writes the language cookie from the browser. In production the cookie is
 * set on the parent domain, so the app domain and every company subdomain
 * read the same choice (the same rule the auth cookies follow).
 */
export function writeLocaleCookie(locale: AppLocale, hostname = window.location.hostname): void {
  const parts = [
    `${LOCALE_COOKIE}=${locale}`,
    'path=/',
    `max-age=${LOCALE_COOKIE_MAX_AGE}`,
    'samesite=lax',
  ]
  const host = hostname.toLowerCase()
  if (host === 'pospay.systems' || host.endsWith('.pospay.systems')) {
    parts.push('domain=.pospay.systems', 'secure')
  }
  document.cookie = parts.join('; ')
}

export function readLocaleCookie(cookieString = document.cookie): string | null {
  const match = cookieString.split(/;\s*/).find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
  return match ? match.slice(LOCALE_COOKIE.length + 1) : null
}
