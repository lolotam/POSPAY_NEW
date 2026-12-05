import { cookies } from 'next/headers'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages } from 'next-intl/server'
import { LOCALE_COOKIE, toAppLocale } from '@/i18n/config'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import { AppLocale } from './AppLocale'

/**
 * The translation provider of the app-side layouts (company app, account,
 * super admin, sign-in pages). The landing site is never wrapped, so it stays
 * static and keeps its own URL-based dictionary.
 */
export async function AppIntlProvider({ children }: { children: React.ReactNode }) {
  const [locale, messages, store] = await Promise.all([getLocale(), getMessages(), cookies()])

  // Only a language taken from the account is cached in the cookie. The
  // product default is not a choice: caching it would hide the account's
  // language after the next sign-in.
  const hasCookie = toAppLocale(store.get(LOCALE_COOKIE)?.value) !== null
  const fromAccount = !hasCookie && toAppLocale(await getSignedInAccountLanguage()) === locale

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <AppLocale persist={fromAccount} />
      {children}
    </NextIntlClientProvider>
  )
}
