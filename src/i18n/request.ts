import { getRequestConfig } from 'next-intl/server'
import { readRequestLocale } from './request-locale'
import { loadMessages } from './messages'

/**
 * The language of one request: the `pp_locale` cookie, then the signed-in
 * account's preference, then Arabic (see request-locale.ts). Only the app-side
 * layouts call into next-intl, so the static landing site never runs this.
 */
export default getRequestConfig(async () => {
  const locale = await readRequestLocale()

  return {
    locale,
    messages: await loadMessages(locale),
  }
})
