/** @jest-environment node */

import { pageMetadata, resolveLandingOrigin } from '@/components/landing/i18n/metadata'
import sitemap from '@/app/sitemap'
import { ar } from '@/components/landing/i18n/ar'
import { en } from '@/components/landing/i18n/en'
import type { LandingLocale, PageKey } from '@/components/landing/i18n/types'

const PAGE_KEYS: PageKey[] = [
  'home',
  'features',
  'pricing',
  'about',
  'contact',
  'privacy',
  'terms',
  'retail',
  'restaurant',
  'supermarket',
  'auto-service',
  'dealership',
  'salon',
]

const LOCALES: LandingLocale[] = ['ar', 'en']

const originalLandingDomain = process.env.NEXT_PUBLIC_LANDING_DOMAIN
const originalBaseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN

/** Points the deployment variables at a value, or clears them. */
function setDomains(landing: string | undefined, base: string | undefined) {
  if (landing === undefined) delete process.env.NEXT_PUBLIC_LANDING_DOMAIN
  else process.env.NEXT_PUBLIC_LANDING_DOMAIN = landing

  if (base === undefined) delete process.env.NEXT_PUBLIC_BASE_DOMAIN
  else process.env.NEXT_PUBLIC_BASE_DOMAIN = base
}

afterEach(() => setDomains(originalLandingDomain, originalBaseDomain))

describe('resolveLandingOrigin', () => {
  it.each([
    ['www.pospay.systems', undefined, 'https://www.pospay.systems'],
    ['https://www.pospay.systems', undefined, 'https://www.pospay.systems'],
    ['www.pospay.systems/', undefined, 'https://www.pospay.systems'],
    ['www.pospay.systems/en', undefined, 'https://www.pospay.systems'],
    ['WWW.PosPay.Systems:443', undefined, 'https://www.pospay.systems'],
    [undefined, 'pospay.systems', 'https://www.pospay.systems'],
    ['marketing.pospay.systems', 'pospay.systems', 'https://marketing.pospay.systems'],
    ['localhost:3000', undefined, 'http://localhost:3000'],
    ['127.0.0.1:3000', undefined, 'http://127.0.0.1:3000'],
  ])('reads landing=%p base=%p as %p', (landing, base, expected) => {
    setDomains(landing, base)
    expect(resolveLandingOrigin()?.origin).toBe(expected)
  })

  it.each([
    [undefined, undefined],
    ['', undefined],
    ['   ', undefined],
    [undefined, 'localhost'],
    [undefined, 'localhost:3000'],
    [undefined, '127.0.0.1'],
    [undefined, 'example.com'],
  ])('names no public origin for landing=%p base=%p', (landing, base) => {
    setDomains(landing, base)
    expect(resolveLandingOrigin()).toBeNull()
  })
})

describe('pageMetadata', () => {
  it.each(LOCALES.flatMap((locale) => PAGE_KEYS.map((key) => [locale, key] as const)))(
    'returns an absolute title for %s/%s, so the root template cannot wrap it',
    (locale, key) => {
      const metadata = pageMetadata(locale, key)
      const dictionary = locale === 'ar' ? ar : en

      expect(metadata.title).toEqual({ absolute: dictionary.pages[key].title })
    },
  )

  it.each(LOCALES.flatMap((locale) => PAGE_KEYS.map((key) => [locale, key] as const)))(
    'names PosPay as the site of the social card of %s/%s',
    (locale, key) => {
      const metadata = pageMetadata(locale, key)
      const dictionary = locale === 'ar' ? ar : en

      expect(metadata.openGraph?.siteName).toBe('PosPay')
      expect(metadata.openGraph?.title).toBe(dictionary.pages[key].title)
      expect(metadata.openGraph?.description).toBe(dictionary.pages[key].description)
      expect(metadata.twitter).toBeDefined()
      expect(metadata.twitter?.title).toBe(dictionary.pages[key].title)
      expect(metadata.twitter?.description).toBe(dictionary.pages[key].description)
    },
  )

  it('never lets the title of the root layout reach a landing page', () => {
    for (const locale of LOCALES) {
      for (const key of PAGE_KEYS) {
        const metadata = pageMetadata(locale, key)
        const title = metadata.title as { absolute: string }

        expect(typeof title.absolute).toBe('string')
        expect(title.absolute).not.toMatch(/retail ?smart/i)
      }
    }
  })

  it('reads the locale of the social card from the language of the page', () => {
    expect(pageMetadata('ar', 'home').openGraph?.locale).toBe('ar_KW')
    expect(pageMetadata('en', 'home').openGraph?.locale).toBe('en_US')
  })

  it('keeps the canonical address of the page in its own language', () => {
    setDomains('www.pospay.systems', undefined)

    expect(pageMetadata('ar', 'features').alternates?.canonical).toBe('/features')
    expect(pageMetadata('en', 'features').alternates?.canonical).toBe('/en/features')
  })

  it('writes the social picture and the social address when a public origin is configured', () => {
    setDomains('www.pospay.systems', undefined)
    const metadata = pageMetadata('en', 'contact')

    expect(metadata.openGraph?.url).toBe('/en/contact')
    expect(metadata.openGraph?.images).toEqual(['/landing/hero-counter-1600.webp'])
    expect(metadata.twitter?.images).toEqual(['/landing/hero-counter-1600.webp'])
    expect((metadata.twitter as { card?: string }).card).toBe('summary_large_image')
  })

  it('names no host at all when no public origin is configured', () => {
    setDomains(undefined, undefined)

    for (const locale of LOCALES) {
      for (const key of PAGE_KEYS) {
        const metadata = pageMetadata(locale, key)

        expect(metadata.alternates).toBeUndefined()
        expect(metadata.openGraph?.url).toBeUndefined()
        expect(metadata.openGraph?.images).toBeUndefined()
        expect(metadata.twitter?.images).toBeUndefined()
        expect((metadata.twitter as { card?: string }).card).toBe('summary')
      }
    }
  })

  it('never writes a placeholder host', () => {
    for (const [landing, base] of [
      [undefined, undefined],
      [undefined, 'example.com'],
      [undefined, 'localhost'],
    ] as const) {
      setDomains(landing, base)

      for (const locale of LOCALES) {
        for (const key of PAGE_KEYS) {
          expect(JSON.stringify(pageMetadata(locale, key))).not.toMatch(/example\.com/i)
        }
      }
    }
  })
})

it('includes both salon destinations in the sitemap', () => {
  const paths = sitemap().map(entry => new URL(entry.url).pathname)
  for (const path of ['/salon', '/en/salon']) {
    expect(paths.filter(candidate => candidate === path)).toHaveLength(1)
  }
})
