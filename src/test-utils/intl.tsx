import type { ReactElement, ReactNode } from 'react'
import { render, type RenderOptions } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import type { AppLocale } from '@/i18n/config'
import enCommon from '../../messages/en/common.json'
import enNav from '../../messages/en/nav.json'
import arCommon from '../../messages/ar/common.json'
import arNav from '../../messages/ar/nav.json'

const MESSAGES = {
  en: { common: enCommon, nav: enNav },
  ar: { common: arCommon, nav: arNav },
}

/**
 * The app's translation provider for component tests. English by default, so
 * a test that pins today's English text keeps passing.
 */
export function IntlTestProvider({ locale = 'en', children }: { locale?: AppLocale; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Kuwait">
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
