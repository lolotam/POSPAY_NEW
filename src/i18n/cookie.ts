import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, type AppLocale } from './config'

/**
 * Writes the language cookie from the browser. In production the cookie is
 * set on the parent domain, so the app domain and every company subdomain
 * read the same choice (the same rule the auth cookies follow).
 */
export function writeLocaleCookie(locale: AppLocale, hostname = window.location.hostname): void {
  setLocaleCookie(locale, LOCALE_COOKIE_MAX_AGE, hostname)
}

/**
 * Forgets the language on sign-out, so a shared till does not keep the last
 * user's choice: the next sign-in reads that user's account again.
 */
export function clearLocaleCookie(hostname = window.location.hostname): void {
  setLocaleCookie('', 0, hostname)
}

function setLocaleCookie(value: string, maxAge: number, hostname: string): void {
  const parts = [
    `${LOCALE_COOKIE}=${value}`,
    'path=/',
    `max-age=${maxAge}`,
    'samesite=lax',
  ]
  const host = hostname.toLowerCase()
  if (host === 'pospay.systems' || host.endsWith('.pospay.systems')) {
    parts.push('domain=.pospay.systems', 'secure')
  }
  document.cookie = parts.join('; ')
}

/** Marks, for this tab, that the user picked the language themselves. */
const CHOSEN_KEY = 'pp_locale_chosen'

export function markLocaleChosen(): void {
  try {
    sessionStorage.setItem(CHOSEN_KEY, '1')
  } catch {
    // Without storage the choice still holds until the next sign-in.
  }
}

/**
 * On sign-in, keeps a language picked in this tab (on the sign-in page) and
 * drops any other, so the account's saved language takes over.
 */
export function settleLocaleOnSignIn(): void {
  let chosen = false
  try {
    chosen = sessionStorage.getItem(CHOSEN_KEY) === '1'
    sessionStorage.removeItem(CHOSEN_KEY)
  } catch {
    chosen = false
  }
  if (!chosen) clearLocaleCookie()
}

export function readLocaleCookie(cookieString = document.cookie): string | null {
  const match = cookieString.split(/;\s*/).find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
  return match ? match.slice(LOCALE_COOKIE.length + 1) : null
}
