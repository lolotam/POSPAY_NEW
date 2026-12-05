import type { ReactElement, ReactNode } from 'react'
import { render, type RenderOptions } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import type { AppLocale } from '@/i18n/config'
import { NAMESPACES, type AppMessages } from '@/i18n/messages'

/** Every namespace of a language, read synchronously. */
function loadMessagesSync(locale: AppLocale): AppMessages {
  const entries = NAMESPACES.map((namespace) => [
    namespace,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(`../../messages/${locale}/${namespace}.json`),
  ])
  return Object.fromEntries(entries) as unknown as AppMessages
}

/**
 * The app's translation provider for component tests. English by default, so
 * a test that pins today's English text keeps passing.
 */
export function IntlTestProvider({ locale = 'en', children }: { locale?: AppLocale; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} messages={loadMessagesSync(locale)} timeZone="Asia/Kuwait">
      {children}
    </NextIntlClientProvider>
  )
}

export function renderWithIntl(
  ui: ReactElement,
  { locale = 'en', ...options }: { locale?: AppLocale } & Omit<RenderOptions, 'wrapper'> = {},
) {
  return render(ui, {
    ...options,
    wrapper: ({ children }) => <IntlTestProvider locale={locale}>{children}</IntlTestProvider>,
  })
}
