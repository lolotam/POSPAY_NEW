/** @jest-environment node */

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import type { NextResponse } from 'next/server'
import { headers, cookies } from 'next/headers'
import RootLayout from '../layout'
import { middleware, config as middlewareConfig } from '@/middleware'
import { edgeDb } from '@/lib/edge-db'
import { getSignedInAccountLanguage } from '@/i18n/account-language'
import nextConfig from '../../../next.config'

jest.mock('next/font/google', () => ({ Inter: () => ({ variable: 'font' }) }))
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }))
jest.mock('@/i18n/account-language', () => ({ getSignedInAccountLanguage: jest.fn() }))
jest.mock('@/components/providers/ThemeProvider', () => ({ ThemeProvider: () => null }))
jest.mock('@/components/providers/ErrorCaptureProvider', () => ({ ErrorCaptureProvider: () => null }))
jest.mock('@/components/providers/ProductThemeScope', () => ({ ProductThemeScope: () => null }))
jest.mock('@/components/consent/AnalyticsConsent', () => ({ AnalyticsConsent: () => null }))
jest.mock('@/lib/edge-db', () => ({
  edgeDb: { getTenantBySlug: jest.fn(async () => null) },
}))
jest.mock('next-intl/plugin', () => ({
  __esModule: true,
  default: () => <T,>(config: T) => config,
}))

const APP_ORIGIN = 'https://app.pospay.systems'
const TENANT_ORIGIN = 'https://amira-salon.pospay.systems'
const ARABIC_FONT_PREFIX = '/fonts/ibm-plex-sans-arabic/'
const ARABIC_PRELOAD_WEIGHTS = ['400', '600'] as const
const OMITTED_PRELOAD_WEIGHTS = ['500', '700'] as const

type RenderOptions = {
  cookie?: string
  accountLanguage?: string | null
  tenant?: { id: string; slug: string } | null
}

function arabicFontHref(weight: string): string {
  return `${ARABIC_FONT_PREFIX}ibm-plex-sans-arabic-arabic-${weight}.woff2`
}

function forwardedRequestHeaders(request: NextRequest, response: NextResponse): Headers {
  const overrideList = response.headers.get('x-middleware-override-headers')
  if (overrideList === null) {
    return new Headers(request.headers)
  }

  const allowed = new Set(
    overrideList
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  )
  const forwarded = new Headers()
  const prefix = 'x-middleware-request-'
  response.headers.forEach((value, key) => {
    if (!key.startsWith(prefix)) return
    const name = key.slice(prefix.length)
    if (allowed.has(name.toLowerCase())) {
      forwarded.set(name, value)
    }
  })
  return forwarded
}

async function renderWithMiddleware(url: string, options: RenderOptions = {}): Promise<string> {
  const host = new URL(url).host
  const request = new NextRequest(url, { headers: { host } })
  jest.mocked(edgeDb.getTenantBySlug).mockResolvedValue(options.tenant ?? null)
  const response = await middleware(request)

  expect(response.status).toBe(200)
  expect(response.headers.get('location')).toBeNull()

  jest.mocked(headers).mockResolvedValue(forwardedRequestHeaders(request, response))
  ;(cookies as jest.Mock).mockResolvedValue({
    get: (key: string) =>
      key === 'pp_locale' && options.cookie ? { value: options.cookie } : undefined,
  })
  ;(getSignedInAccountLanguage as jest.Mock).mockResolvedValue(options.accountLanguage ?? null)

  return renderToStaticMarkup(await RootLayout({ children: null }))
}

function htmlTagOf(markup: string): string {
  const match = markup.match(/<html\b[^>]*>/)
  expect(match).not.toBeNull()
  return match?.[0] ?? ''
}

function headOf(markup: string): string {
  const match = markup.match(/<head[^>]*>([\s\S]*?)<\/head>/i)
  expect(match).not.toBeNull()
  return match?.[1] ?? ''
}

function htmlAttribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  if (!match) return null
  return match[1] ?? match[2] ?? null
}

function crossOriginAttribute(tag: string): string | null {
  const valued = /\scrossorigin\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(tag)
  if (valued) {
    return valued[1] ?? valued[2] ?? valued[3] ?? ''
  }
  if (/\scrossorigin(?=[\s/>]|$)/i.test(tag)) {
    return ''
  }
  return null
}

function preloadLinksIn(markup: string): string[] {
  const links = markup.match(/<link\b[^>]*>/gi) ?? []
  return links.filter((tag) => (htmlAttribute(tag, 'rel') ?? '').toLowerCase() === 'preload')
}

function arabicFontPreloadHrefs(markup: string): string[] {
  return preloadLinksIn(markup)
    .map((tag) => htmlAttribute(tag, 'href') ?? '')
    .filter((href) => href.startsWith(ARABIC_FONT_PREFIX))
}

function assertArabicPreloads(markup: string): void {
  const preloads = preloadLinksIn(headOf(markup))

  for (const weight of ARABIC_PRELOAD_WEIGHTS) {
    const href = arabicFontHref(weight)
    const links = preloads.filter((tag) => htmlAttribute(tag, 'href') === href)
    expect(links).toHaveLength(1)
    const link = links[0] ?? ''
    expect((htmlAttribute(link, 'as') ?? '').toLowerCase()).toBe('font')
    expect((htmlAttribute(link, 'type') ?? '').toLowerCase()).toBe('font/woff2')
    const co = crossOriginAttribute(link)
    expect(co).not.toBeNull()
    expect((co ?? '').toLowerCase()).toMatch(/^(?:anonymous)?$/)
  }

  const hrefs = arabicFontPreloadHrefs(markup).sort()
  expect(hrefs).toEqual([arabicFontHref('400'), arabicFontHref('600')])
  for (const weight of OMITTED_PRELOAD_WEIGHTS) {
    expect(hrefs).not.toContain(arabicFontHref(weight))
  }

  for (const href of hrefs) {
    expect(href.endsWith('.woff2')).toBe(true)
    const filePath = path.resolve(__dirname, '../../../public', href.replace(/^\/+/, ''))
    expect(existsSync(filePath)).toBe(true)
    expect(statSync(filePath).size).toBeGreaterThan(0)
  }
}

function assertNoArabicPreloads(markup: string): void {
  expect(arabicFontPreloadHrefs(markup)).toEqual([])
}

describe('RootLayout Arabic font preload scoping', () => {
  it.each([
    ['explicit pp_locale=ar cookie', 'ar', null],
    ['unset cookie with no account language', undefined, null],
  ] as const)('preloads Arabic 400 and 600 on /account with %s', async (_label, cookie, accountLanguage) => {
    const markup = await renderWithMiddleware(`${APP_ORIGIN}/account`, {
      cookie,
      accountLanguage,
    })
    const htmlTag = htmlTagOf(markup)

    expect(htmlTag).toContain('data-theme="pospay"')
    expect(htmlTag).toContain('lang="ar"')
    expect(htmlTag).toContain('dir="rtl"')
    assertArabicPreloads(markup)

    const head = headOf(markup)
    const scriptMatch = head.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)
    expect(scriptMatch).not.toBeNull()
    expect((scriptMatch?.[1] ?? '').trim().length).toBeGreaterThan(0)
  })

  const scopedRoutes: Array<[string, string, { id: string; slug: string } | null]> = [
    ['tenant subdomain dashboard', `${TENANT_ORIGIN}/dashboard`, { id: 't1', slug: 'amira-salon' }],
    ['sys-control', 'https://www.pospay.systems/sys-control', null],
  ]

  it.each(scopedRoutes)('preloads Arabic 400 and 600 on %s', async (_label, url, tenant) => {
    const markup = await renderWithMiddleware(url, { cookie: 'ar', tenant })
    const htmlTag = htmlTagOf(markup)

    expect(htmlTag).toContain('data-theme="pospay"')
    expect(htmlTag).toContain('lang="ar"')
    expect(htmlTag).toContain('dir="rtl"')
    assertArabicPreloads(markup)
  })

  const unscopedOrEnglishRoutes: Array<{ label: string; url: string; cookie: string; lang: 'ar' | 'en' }> = [
    { label: 'English /account', url: `${APP_ORIGIN}/account`, cookie: 'en', lang: 'en' },
    {
      label: 'English landing /en even with pp_locale=ar',
      url: 'https://www.pospay.systems/en',
      cookie: 'ar',
      lang: 'en',
    },
    {
      label: 'unscoped /login even with pp_locale=ar',
      url: `${APP_ORIGIN}/login`,
      cookie: 'ar',
      lang: 'ar',
    },
  ]

  it.each(unscopedOrEnglishRoutes)('omits Arabic preloads on $label', async ({ url, cookie, lang }) => {
    const markup = await renderWithMiddleware(url, { cookie })
    expect(htmlTagOf(markup)).toContain(`lang="${lang}"`)
    assertNoArabicPreloads(markup)
  })
})

describe('next.config.ts font caching and config integrity', () => {
  it('serves /fonts/:path* with immutable long-lived cache headers', async () => {
    const rules = await nextConfig.headers?.()
    expect(rules).toBeDefined()
    const fontRule = (rules ?? []).find((rule) => rule.source === '/fonts/:path*')
    expect(fontRule).toBeDefined()
    expect(fontRule?.headers).toEqual(
      expect.arrayContaining([
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
      ]),
    )
  })

  it('keeps existing security headers on /:path*', async () => {
    const rules = await nextConfig.headers?.()
    const rootRule = (rules ?? []).find((rule) => rule.source === '/:path*')
    expect(rootRule).toBeDefined()
    const headersByKey = new Map(
      (rootRule?.headers ?? []).map((header): [string, string] => [header.key, header.value]),
    )
    expect(headersByKey.get('Content-Security-Policy')).toContain("font-src 'self'")
    expect(headersByKey.get('X-Content-Type-Options')).toBe('nosniff')
    expect(headersByKey.get('X-Frame-Options')).toBe('SAMEORIGIN')
  })

  it('keeps the production TypeScript gate from PR #477', () => {
    expect(nextConfig.typescript).toEqual({
      ignoreBuildErrors: false,
      tsconfigPath: 'tsconfig.build.json',
    })
  })
})

describe('pospay-theme.css Arabic font contract', () => {
  const css = readFileSync(path.resolve(__dirname, '../pospay-theme.css'), 'utf8')
  const fontFaceBlocks = Array.from(
    css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g),
    (match) => match[1] ?? '',
  )
  const arabicFontFaces = fontFaceBlocks.filter((block) =>
    /font-family\s*:\s*["']PosPay Arabic["']\s*;/.test(block),
  )

  it('declares all four Arabic weights with swap, exact URLs, and Arabic-only unicode ranges', () => {
    expect(arabicFontFaces).toHaveLength(4)

    for (const weight of ['400', '500', '600', '700'] as const) {
      const block = arabicFontFaces.find((candidate) =>
        new RegExp(`font-weight\\s*:\\s*${weight}\\s*;`).test(candidate),
      )
      expect(block).toBeDefined()
      const normalized = (block ?? '').replace(/\s+/g, ' ').trim()
      expect(normalized).toContain(
        `url("/fonts/ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-${weight}.woff2")`,
      )
      expect(normalized).toContain('format("woff2")')
      expect(normalized).toContain('font-display: swap')
      expect(normalized).toMatch(/unicode-range\s*:\s*[^;]*U\+0600-06FF/i)
      expect(normalized).not.toMatch(/U\+0000-00FF/i)
    }
  })

  it('puts PosPay Arabic before Inter in --pp-font-sans and applies it to pospay body', () => {
    const fontSansDeclaration = css.match(/--pp-font-sans\s*:\s*([^;]+);/)?.[1] ?? ''
    const arabicPosition = fontSansDeclaration.search(/["']PosPay Arabic["']/)
    const interPosition = fontSansDeclaration.indexOf('var(--font-inter)')

    expect(arabicPosition).toBeGreaterThanOrEqual(0)
    expect(interPosition).toBeGreaterThan(arabicPosition)

    const bodyRule =
      css.match(/html\[data-theme=["']pospay["']\]\s+body\s*\{([\s\S]*?)\}/)?.[1] ?? ''
    expect(bodyRule.replace(/\s+/g, ' ')).toMatch(
      /font-family\s*:\s*var\(--pp-font-sans\)\s*;/,
    )
  })
})

describe('middleware matcher font exclusion', () => {
  it('excludes fonts from middleware so tenant rewrites never touch woff2 files', () => {
    expect(middlewareConfig.matcher.length).toBeGreaterThan(0)
    const pattern = middlewareConfig.matcher[0] ?? ''

    expect(pattern).toContain('|fonts|')
    const excludedSegments = pattern.match(/\(\?!([^)]*)\)/)?.[1]?.split('|') ?? []
    expect(excludedSegments).toContain('fonts')
  })
})
