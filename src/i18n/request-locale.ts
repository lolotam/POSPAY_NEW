import { cookies } from 'next/headers'
import { type AppLocale, LOCALE_COOKIE, resolveLocale, toAppLocale } from './config'

/**
 * The language of one request: the `pp_locale` cookie, then the signed-in
 * account's preference, then Arabic. The pages (through next-intl) and the API
 * routes that write text for the person read it here, so both agree.
 *
 * A page finds its account from the area it shows. An API route passes the
 * account of the session it already checked (`accountId`), so the language
 * comes from that session, never from another area's session in the browser.
 */
export async function readRequestLocale(options: { accountId?: string | null } = {}): Promise<AppLocale> {
  const cookieValue = (await cookies()).get(LOCALE_COOKIE)?.value

  let accountLanguage: string | null = null
  if (!toAppLocale(cookieValue)) {
    try {
      // Loaded on demand: the account lookup pulls in the account sign-in,
      // which only a request without a language cookie needs.
      const lookup = await import('./account-language')
      if (options.accountId !== undefined) {
        accountLanguage = options.accountId ? await lookup.accountLanguageById(options.accountId) : null
      } else {
        accountLanguage = await lookup.getSignedInAccountLanguage()
      }
    } catch {
      accountLanguage = null
    }
  }
  return resolveLocale(cookieValue, accountLanguage)
}
