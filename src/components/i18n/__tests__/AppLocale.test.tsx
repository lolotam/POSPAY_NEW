import { render } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { AppLocale } from '../AppLocale'

/**
 * Dialogs, menus and toasts mount on document.body, outside the content wrapper
 * of AppIntlProvider, so they read their language and direction from <html>.
 * AppLocale is what keeps <html> right after hydration.
 */
describe('AppLocale: <html> for content that mounts on document.body', () => {
  afterEach(() => {
    document.documentElement.lang = 'en'
    document.documentElement.dir = 'ltr'
    document.body.innerHTML = ''
  })

  it.each<['ar' | 'en', string]>([
    ['ar', 'rtl'],
    ['en', 'ltr'],
  ])('sets lang %s and dir %s on <html>, so a body-level portal inherits it', (locale, dir) => {
    render(
      <NextIntlClientProvider locale={locale} messages={{}}>
        <AppLocale />
      </NextIntlClientProvider>,
    )

    const portal = document.createElement('div')
    document.body.appendChild(portal)

    expect(document.documentElement.lang).toBe(locale)
    expect(document.documentElement.dir).toBe(dir)
    expect(portal.closest('[dir]')?.getAttribute('dir')).toBe(dir)
    expect(portal.closest('[lang]')?.getAttribute('lang')).toBe(locale)
  })
})
