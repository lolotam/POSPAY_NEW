import type { Metadata } from 'next'
import '@/components/landing/landing.css'
import { getDictionary } from '@/components/landing/i18n'
import { DEFAULT_LOCALE } from '@/components/landing/i18n/types'
import { LandingShell } from '@/components/landing/shell/LandingShell'
import { PLATFORM_DOMAIN } from '@/lib/config/contact'

/** The hosts that are reached over http, not https. */
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1']

/** The host of a value that may carry a scheme, a path and a port. */
function hostOf(value: string): string {
  return value
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase()
}

/**
 * The origin of the landing site, for canonical and social addresses.
 *
 * `NEXT_PUBLIC_LANDING_DOMAIN` is a bare hostname in this deployment, so a
 * scheme is added when it is missing and a local host gets `http`. A value
 * that cannot be parsed falls back to a neutral origin rather than throwing
 * during the build.
 */
function landingOrigin(): URL {
  const platform = PLATFORM_DOMAIN.trim()
  const configured = process.env.NEXT_PUBLIC_LANDING_DOMAIN?.trim() ?? ''
  const host =
    configured || (LOCAL_HOSTS.includes(hostOf(platform)) ? platform : `www.${platform}`)
  const scheme = LOCAL_HOSTS.includes(hostOf(host)) ? 'http' : 'https'
  const candidate = /^https?:\/\//i.test(host) ? host : `${scheme}://${host}`

  try {
    return new URL(candidate)
  } catch {
    return new URL('https://www.example.com')
  }
}

const home = getDictionary(DEFAULT_LOCALE).pages.home

/**
 * The metadata every landing route starts from.
 *
 * The root layout carries the upstream product and company name in its title
 * template, its authors, its publisher and its social cards. A landing route
 * overrides all of it here, so no page of this site ever names another
 * product.
 */
export const metadata: Metadata = {
  metadataBase: landingOrigin(),
  title: { default: 'PosPay', template: '%s' },
  description: home.description,
  applicationName: 'PosPay',
  authors: [{ name: 'PosPay' }],
  creator: 'PosPay',
  publisher: 'PosPay',
  openGraph: {
    type: 'website',
    siteName: 'PosPay',
    title: 'PosPay',
    description: home.description,
    images: ['/landing/hero-counter-1600.webp'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PosPay',
    description: home.description,
    images: ['/landing/hero-counter-1600.webp'],
  },
  other: { 'application-name': 'PosPay' },
}

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  // The year is computed once on the server, so a page built in December and
  // hydrated in January shows the same copyright line in both renders.
  const year = new Date().getFullYear()

  return <LandingShell year={year}>{children}</LandingShell>
}
