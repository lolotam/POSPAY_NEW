import { cookies } from 'next/headers'
import { type AppLocale, DEFAULT_LOCALE, LOCALE_COOKIE, resolveLocale, toAppLocale } from './config'

/**
 * The language of one request: the `pp_locale` cookie, then the signed-in
 * account's preference, then Arabic. The pages (through next-intl) and the API
 * routes that write text for the person read it here, so both agree.
 */
export async function readRequestLocale(): Promise<AppLocale> {
  let cookieValue: string | undefined
  try {
    cookieValue = (await cookies()).get(LOCALE_COOKIE)?.value
  } catch {
    // Outside a request (a job, a script) there is no cookie to read.
    return DEFAULT_LOCALE
  }

  let accountLanguage: string | null = null
  if (!toAppLocale(cookieValue)) {
    try {
      // Loaded on demand: the account lookup pulls in the account sign-in,
      // which only a request without a language cookie needs.
      const { getSignedInAccountLanguage } = await import('./account-language')
      accountLanguage = await getSignedInAccountLanguage()
    } catch {
      accountLanguage = null
    }
  }
  return resolveLocale(cookieValue, accountLanguage)
}
