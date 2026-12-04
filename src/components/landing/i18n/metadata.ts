/**
 * The metadata of every page of the landing site.
 *
 * A route file asks for its language and its page, and gets the title, the
 * description and the addresses of both languages of the same page. The words
 * come from the dictionaries, so the metadata never drifts from the page.
 *
 * The title is absolute, so the template of the root layout never wraps it,
 * and the social cards name PosPay and nothing else.
 */

import type { Metadata } from 'next'
import { getDictionary } from './dictionary'
import { localizedHref } from './locale'
import type { LandingLocale, PageKey } from './types'

/** The path of every page, without its language prefix. */
const PAGE_PATHS: Record<PageKey, string> = {
  home: '/',
  features: '/features',
  pricing: '/pricing',
  about: '/about',
  contact: '/contact',
  privacy: '/privacy',
  terms: '/terms',
  retail: '/retail',
  restaurant: '/restaurant',
  supermarket: '/supermarket',
  'auto-service': '/auto-service',
  dealership: '/dealership',
}

/** The picture the social cards of every page show. */
const SOCIAL_IMAGE = '/landing/hero-counter-1600.webp'

/** The metadata of a page in a language. */
export function pageMetadata(locale: LandingLocale, key: PageKey): Metadata {
  const page = getDictionary(locale).pages[key]
  const path = PAGE_PATHS[key]
  const url = localizedHref(path, locale)

  return {
    title: { absolute: page.title },
    description: page.description,
    alternates: {
      canonical: url,
      languages: {
        ar: localizedHref(path, 'ar'),
        en: localizedHref(path, 'en'),
      },
    },
    openGraph: {
      type: 'website',
      siteName: 'PosPay',
      locale: locale === 'ar' ? 'ar_KW' : 'en_US',
      url,
      title: page.title,
      description: page.description,
      images: [SOCIAL_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title: page.title,
      description: page.description,
      images: [SOCIAL_IMAGE],
    },
  }
}
