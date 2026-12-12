/**
 * The metadata of every page of the landing site.
 *
 * A route file asks for its language and its page, and gets the title, the
 * description and the addresses of both languages of the same page. The words
 * come from the dictionaries, so the metadata never drifts from the page.
 *
 * The title is absolute, so the template of the root layout never wraps it,
 * and the social cards name PosPay and nothing else.
 *
 * The addresses that need a public origin — the canonical link, the social
 * card address and the social picture — are only written when the deployment
 * configures one. With no configured origin the page says nothing about a host
 * it does not know, rather than advertising a placeholder.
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
  salon: '/salon',
}

/** The picture the social cards of every page show. */
const SOCIAL_IMAGE = '/landing/hero-counter-1600.webp'

/** The hosts that are reached over http, not https. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

/**
 * The public origin of the landing site, or `null` when no deployment
 * variable names one.
 *
 * `NEXT_PUBLIC_LANDING_DOMAIN` wins; otherwise the base domain is used with
 * a `www` label, which is the host the middleware serves the landing site on.
 * A local base domain and the placeholder domain name no public origin, so
 * they resolve to `null`.
 */
export function resolveLandingOrigin(): URL | null {
  const rawLanding = process.env.NEXT_PUBLIC_LANDING_DOMAIN?.trim()
  const rawBase = process.env.NEXT_PUBLIC_BASE_DOMAIN?.trim()
  const raw =
    rawLanding ||
    (rawBase &&
    !LOCAL_HOSTS.has(rawBase.split(':')[0].toLowerCase()) &&
    rawBase.toLowerCase() !== 'example.com'
      ? `www.${rawBase}`
      : '')

  if (!raw) return null

  const host = raw
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase()
  const scheme = LOCAL_HOSTS.has(host) ? 'http' : 'https'

  try {
    return new URL(new URL(/^https?:\/\//i.test(raw) ? raw : `${scheme}://${raw}`).origin)
  } catch {
    return null
  }
}

/** The metadata of a page in a language. */
export function pageMetadata(locale: LandingLocale, key: PageKey): Metadata {
  const page = getDictionary(locale).pages[key]
  const path = PAGE_PATHS[key]
  const url = localizedHref(path, locale)
  const origin = resolveLandingOrigin()

  return {
    title: { absolute: page.title },
    description: page.description,
    ...(origin
      ? {
          alternates: {
            canonical: url,
            languages: {
              ar: localizedHref(path, 'ar'),
              en: localizedHref(path, 'en'),
            },
          },
        }
      : {}),
    openGraph: {
      type: 'website',
      siteName: 'PosPay',
      locale: locale === 'ar' ? 'ar_KW' : 'en_US',
      ...(origin ? { url, images: [SOCIAL_IMAGE] } : {}),
      title: page.title,
      description: page.description,
    },
    twitter: {
      card: origin ? 'summary_large_image' : 'summary',
      title: page.title,
      description: page.description,
      ...(origin ? { images: [SOCIAL_IMAGE] } : {}),
    },
  }
}
