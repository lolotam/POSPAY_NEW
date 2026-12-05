import { cookies } from 'next/headers'
import { getRequestConfig } from 'next-intl/server'
import { LOCALE_COOKIE, resolveLocale, toAppLocale } from './config'
import { getSignedInAccountLanguage } from './account-language'
import { loadMessages } from './messages'

/**
 * The language of one request: the `pp_locale` cookie, then the signed-in
 * account's preference, then Arabic. Only the app-side layouts call into
 * next-intl, so the static landing site never runs this.
 */
export default getRequestConfig(async () => {
  const store = await cookies()
  const cookieValue = store.get(LOCALE_COOKIE)?.value
  const accountLanguage = toAppLocale(cookieValue) ? null : await getSignedInAccountLanguage()
  const locale = resolveLocale(cookieValue, accountLanguage)

  return {
    locale,
    messages: await loadMessages(locale),
  }
})
