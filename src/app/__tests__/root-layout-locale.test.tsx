/** @jest-environment node */
import RootLayout, { metadata } from '../layout'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'
import { headers, cookies } from 'next/headers'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import {
  POSPAY_PHASE2_ENABLED,
  RESERVED_SUBDOMAINS,
  buildThemeBootScript,
  resolveBaseDomain,
} from '@/lib/navigation/product-theme'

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
  ['/', 'en', 'ar', 'rtl'],
  ['/en/pricing', 'ar', 'en', 'ltr'],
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

it('does not leak locale across sequential differently localized requests', async () => {
  const sequence = [
    { cookie: 'ar', account: 'en', lang: 'ar', dir: 'rtl' },
    { cookie: 'en', account: 'ar', lang: 'en', dir: 'ltr' },
    { cookie: 'ar', account: 'en', lang: 'ar', dir: 'rtl' },
    { cookie: undefined, account: 'en', lang: 'en', dir: 'ltr' },
    { cookie: undefined, account: null, lang: 'ar', dir: 'rtl' },
  ] as const

  for (const step of sequence) {
    jest.mocked(headers).mockResolvedValue(new Headers())
    ;(cookies as jest.Mock).mockResolvedValue({
      get: (key: string) => (key === 'pp_locale' && step.cookie ? { value: step.cookie } : undefined),
    })
    ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(step.account)
    const tag = await documentTag()
    expect(tag).toContain(`lang="${step.lang}"`)
    expect(tag).toContain(`dir="${step.dir}"`)
  }
})

it('retains the theme boot script in <head> before <body> and preserves static metadata', async () => {
  jest.mocked(headers).mockResolvedValue(new Headers())
  ;(cookies as jest.Mock).mockResolvedValue({ get: () => undefined })
  ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(null)

  const markup = renderToStaticMarkup(await RootLayout({ children: null }))
  const headStart = markup.indexOf('<head>')
  const headEnd = markup.indexOf('</head>')
  const bodyStart = markup.indexOf('<body')

  expect(headStart).toBeGreaterThan(-1)
  expect(headEnd).toBeGreaterThan(headStart)
  expect(bodyStart).toBeGreaterThan(headEnd)

  const headMarkup = markup.slice(headStart, headEnd + '</head>'.length)
  const scriptMatch = headMarkup.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)
  expect(scriptMatch).not.toBeNull()
  const scriptContent = scriptMatch?.[1] ?? ''
  expect(scriptContent.trim().length).toBeGreaterThan(0)
  expect(scriptContent).toBe(
    buildThemeBootScript({
      enabled: POSPAY_PHASE2_ENABLED,
      baseDomain: resolveBaseDomain(),
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })
  )

  expect(metadata).toBeDefined()
  expect(metadata.metadataBase).toBeInstanceOf(URL)
  expect(
    metadata.metadataBase instanceof URL ? metadata.metadataBase.origin : null
  ).toBe('https://pospay.systems')
  expect(metadata.title).toMatchObject({
    default: 'PosPay System - AI-Powered POS & Business Management',
  })
})
