import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages } from 'next-intl/server'
import { AppLocale } from './AppLocale'

/**
 * The translation provider of the app-side layouts (company app, account,
 * super admin, sign-in pages). The landing site is never wrapped, so it stays
 * static and keeps its own URL-based dictionary.
 */
export async function AppIntlProvider({ children }: { children: React.ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()])

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <AppLocale />
      {children}
    </NextIntlClientProvider>
  )
}
