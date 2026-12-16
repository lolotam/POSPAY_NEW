/** @jest-environment node */
import RootLayout from '../layout'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'
import { headers, cookies } from 'next/headers'
import { getSignedInAccountLanguage } from '@/i18n/account-language'

jest.mock('next/font/google', () => ({ Inter: () => ({ variable: 'font' }) }))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }))
jest.mock('@/i18n/account-language', () => ({ getSignedInAccountLanguage: jest.fn() }))
jest.mock('@/components/providers/ThemeProvider', () => ({ ThemeProvider: () => null }))
jest.mock('@/components/providers/ErrorCaptureProvider', () => ({ ErrorCaptureProvider: () => null }))
jest.mock('@/components/providers/ProductThemeScope', () => ({ ProductThemeScope: () => null }))
jest.mock('@/components/consent/AnalyticsConsent', () => ({ AnalyticsConsent: () => null }))

jest.mock('@/lib/edge-db', () => ({ edgeDb: {} }))

async function documentTag() {
  const markup = renderToStaticMarkup(await RootLayout({ children: null }))
  return markup.match(/<html\b[^>]*>/)?.[0]
}

it.each([
  ['ar','en','ar','rtl'], ['en','ar','en','ltr'], ['invalid','en','en','ltr'],
  [undefined,null,'ar','rtl'], [undefined,'en','en','ltr'],
] as const)('renders cookie %p and account %p as %s/%s', async (cookie, account, lang, dir) => {
  jest.mocked(headers).mockResolvedValue(new Headers())
  ;(cookies as jest.Mock).mockResolvedValue({ get: (key: string) => key === 'pp_locale' && cookie ? { value: cookie } : undefined })
  ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(account)
  const tag = await documentTag()
  expect(tag).toContain(`lang="${lang}"`)
  expect(tag).toContain(`dir="${dir}"`)
})

it.each([
  ['/en', 'ar', 'en', 'ltr'],
  ['/en/features', 'ar', 'en', 'ltr'],
  ['/features', 'en', 'ar', 'rtl'],
] as const)('uses landing path %s despite cookie %s', async (path, cookie, lang, dir) => {
  const host = 'www.pospay.systems'
  const response = await middleware(new NextRequest(`https://${host}${path}`, { headers: { host } }))
  const forwarded = new Headers()
  const prefix = 'x-middleware-request-'
  response.headers.forEach((value, key) => {
    if (key.startsWith(prefix)) forwarded.set(key.slice(prefix.length), value)
  })
  jest.mocked(headers).mockResolvedValue(forwarded)
  ;(cookies as jest.Mock).mockResolvedValue({ get: (key: string) => key === 'pp_locale' ? { value: cookie } : undefined })
  const tag = await documentTag()
  expect(tag).toContain(`lang="${lang}"`)
  expect(tag).toContain(`dir="${dir}"`)
  expect(tag).toContain('data-theme="pospay"')
})
