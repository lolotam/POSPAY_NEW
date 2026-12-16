/** @jest-environment node */
import RootLayout from '../layout'
import { cookies } from 'next/headers'
import { getSignedInAccountLanguage } from '@/i18n/account-language'

jest.mock('next/font/google', () => ({ Inter: () => ({ variable: 'font' }) }))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: async () => new Headers() }))
jest.mock('@/i18n/account-language', () => ({ getSignedInAccountLanguage: jest.fn() }))
jest.mock('@/components/providers/ThemeProvider', () => ({ ThemeProvider: () => null }))
jest.mock('@/components/providers/ErrorCaptureProvider', () => ({ ErrorCaptureProvider: () => null }))
jest.mock('@/components/providers/ProductThemeScope', () => ({ ProductThemeScope: () => null }))
jest.mock('@/components/consent/AnalyticsConsent', () => ({ AnalyticsConsent: () => null }))

it('resolves each document independently before the boot script runs', async () => {
  for (const [cookie, account, lang, dir] of [
    ['ar','en','ar','rtl'], ['en','ar','en','ltr'], ['invalid','en','en','ltr'],
    [undefined,null,'ar','rtl'], [undefined,'en','en','ltr'],
  ] as const) {
    ;(cookies as jest.Mock).mockResolvedValue({ get: (key: string) => key === 'pp_locale' && cookie ? { value: cookie } : undefined })
    ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(account)
    const html = await RootLayout({ children: null })
    expect(html.props).toMatchObject({ lang, dir })
    expect(html.props.children[0].props.children.type).toBe('script')
  }
})