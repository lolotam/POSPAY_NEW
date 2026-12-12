import { cookies } from 'next/headers'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages } from 'next-intl/server'
import { LOCALE_COOKIE, dirOf, toAppLocale } from '@/i18n/config'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import { renewRequestClock } from '@/i18n/formatting-clock'
import { AppLocale } from './AppLocale'
import { FormattingClockProvider } from './FormattingClockProvider'

/**
 * The translation provider of the app-side layouts (company app, account,
 * super admin, sign-in pages). The landing site is never wrapped, so it stays
 * static and keeps its own URL-based dictionary.
 */
export async function AppIntlProvider({ children }: { children: React.ReactNode }) {
  const [locale, messages, store] = await Promise.all([getLocale(), getMessages(), cookies()])

  // One clock for the whole request: every relative time of the screen is
  // measured from the same instant, and the client hydrates with it. The
  // epoch belongs to the request, so the server adapter of the same request
  // measures from the same instant.
  const referenceTime = await renewRequestClock()

  // Only a language taken from the account is cached in the cookie. The
  // product default is not a choice: caching it would hide the account's
  // language after the next sign-in.
  const hasCookie = toAppLocale(store.get(LOCALE_COOKIE)?.value) !== null
  const fromAccount = !hasCookie && toAppLocale(await getSignedInAccountLanguage()) === locale

  // The head boot script only sees the cookie. When the server resolved the
  // language from the account, this script corrects <html> as the body is
  // parsed, before the first paint. `locale` is only ever 'ar' or 'en'.
  const htmlScript = `document.documentElement.lang=${JSON.stringify(locale)};document.documentElement.dir=${JSON.stringify(dirOf(locale))};`

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {fromAccount ? <script dangerouslySetInnerHTML={{ __html: htmlScript }} /> : null}
      <AppLocale persist={fromAccount} />
      {/* The language and direction of this request are in the HTML the server sends, so a page
          read without scripts, by a crawler or by a screen reader before hydration is already
          right. A wrapper is used instead of the <html> element because reading the request in
          the root layout would turn the static landing pages into dynamic ones. */}
      <div lang={locale} dir={dirOf(locale)} style={{ display: 'contents' }}>
          <FormattingClockProvider referenceTime={referenceTime}>{children}</FormattingClockProvider>
      </div>
    </NextIntlClientProvider>
  )
}
