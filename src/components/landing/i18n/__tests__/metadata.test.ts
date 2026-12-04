/** @jest-environment node */

import { pageMetadata } from '@/components/landing/i18n/metadata'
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
]

const LOCALES: LandingLocale[] = ['ar', 'en']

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
    expect(pageMetadata('ar', 'features').alternates?.canonical).toBe('/features')
    expect(pageMetadata('en', 'features').alternates?.canonical).toBe('/en/features')
  })
})
