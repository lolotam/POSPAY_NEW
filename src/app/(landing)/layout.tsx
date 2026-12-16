import type { Metadata } from 'next'
import '@/components/landing/landing.css'
import { getDictionary } from '@/components/landing/i18n'
import { resolveLandingOrigin } from '@/components/landing/i18n/metadata'
import { DEFAULT_LOCALE } from '@/components/landing/i18n/types'
import { LandingShell } from '@/components/landing/shell/LandingShell'

export const dynamic = 'force-static'

/** The picture the social cards of the landing site show. */
const SOCIAL_IMAGE = '/landing/hero-counter-1600.webp'

const home = getDictionary(DEFAULT_LOCALE).pages.home

/**
 * The public origin of the landing site, or `null` when the deployment names
 * none.
 *
 * `null` is written out on purpose: it stops the base of the root layout from
 * reaching a landing page, so no page of this site advertises a host it does
 * not serve.
 */
const origin = resolveLandingOrigin()

/**
 * The metadata every landing route starts from.
 *
 * The root layout carries another product and company name in its title
 * template, its authors, its publisher and its social cards. A landing route
 * overrides all of it here, so no page of this site ever names another
 * product.
 */
export const metadata: Metadata = {
  metadataBase: origin,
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
    ...(origin ? { images: [SOCIAL_IMAGE] } : {}),
  },
  twitter: {
    card: origin ? 'summary_large_image' : 'summary',
    title: 'PosPay',
    description: home.description,
    ...(origin ? { images: [SOCIAL_IMAGE] } : {}),
  },
  other: { 'application-name': 'PosPay' },
}

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  // The year is computed once on the server, so a page built in December and
  // hydrated in January shows the same copyright line in both renders.
  const year = new Date().getFullYear()

  return <LandingShell year={year}>{children}</LandingShell>
}
